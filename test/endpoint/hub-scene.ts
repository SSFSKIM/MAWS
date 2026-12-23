// The hub as the question sheet's walk (C6.3 M4, sheet-hub-walk.local.test.ts) and peer-rpc.local.test.ts meet it: desk-hub's Worker in Miniflare
// (miniflare-hub.ts) with an org of two members, A (the hub's admin, every machine's owner) with a phone (`web-cards`, a
// passkey) and B; both members' push subscriptions; every text frame an endpoint sends the hub on its machine socket,
// read where `ws` sends it; endpoints enrolled through their command line; app sockets to a machine as either member;
// the pushes decrypted; and sminos on an endpoint's RL10 socket (fake-sminos.ts), which relays its projects to the hub
// and uploads their log events. One scene per suite file: it patches `ws`'s `send` until `stop`.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { base64urlEncode, generateSigningKey, keyId, type OrgState, type SignedOrgState, type SigningKey } from 'org-protocol';
import { encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey, type Listings as HubListings } from 'desk-hub/protocol';
import WebSocket from 'ws';
import { expect } from 'vitest';
import { SoftwareAuthenticator } from '../../apps/org-protocol/test-support/authenticator.ts';
import { decrypt, userAgent, type UserAgent } from '../../apps/desk-hub/test/support/push';
import { createEndpoint, type Endpoint, type EndpointOptions } from '../../src/endpoint';
import type { FakeServices } from './fake-services';
import { ADMIN, credentials, ORG, startMiniflareHub, type LocalHub } from './miniflare-hub';
import { endorsed, genesis, memberId, newDevice, successor, type TestDevice } from './org-fixtures';
import { FakeSminos } from './rl10/fake-sminos';

export { ADMIN, credentials, ORG } from './miniflare-hub';

export const uuid = () => crypto.randomUUID();
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function until<T>(check: () => T | Promise<T>, what: string, ms = 15_000): Promise<NonNullable<T>> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await sleep(25);
  }
}

export type Frame = { t: string } & Record<string, unknown>;
export type Presence = { t: 'presence'; online: boolean; pending: Record<string, { project: string; kind: string; pending: number }> };
/** A text frame an endpoint sent the hub, and the machine ref whose socket sent it. */
export type Up = { ref: string; frame: Frame };
/** A push the hub sent, as the phone it went to decrypts it: its text, and the notice it parses to. */
export type Pushed = { to: 'A' | 'B'; notice: Record<string, unknown>; text: string };

export interface HubScene {
  hub: LocalHub;
  /** A, the hub's admin and every machine's owner; B, a member, by id and by email. */
  A: string;
  B: string;
  MEMBER_B: string;
  /** A's Mac (a native device, the org's first) and B's. */
  a1: TestDevice;
  b1: TestDevice;
  /** A's phone, its passkey and the org's chain it was added in. */
  aw: TestDevice;
  passkey: SoftwareAuthenticator;
  chain: SignedOrgState[];
  /** Every text frame each endpoint sent the hub, in order. */
  up: Up[];
  /** The text frames `ref` sent the hub from index `from` of `up` on, but its heartbeats. */
  sentBy(ref: string, from?: number): Frame[];
  /**
   * An endpoint over `services`, enrolled through its command line as `name` and listed in the org state, owned by A,
   * its heartbeat 300 ms so the hub's `hb-ack` confirms within a second.
   */
  enrolled(services: FakeServices, name: string, options: EndpointOptions, cleanup?: () => void): Promise<Endpoint>;
  /** sminos on the RL10 socket of `services`' endpoint, welcomed (its hello advertising nothing); closed at `stop`. */
  sminos(services: FakeServices): Promise<FakeSminos>;
  /** The listings the hub holds of `ref`'s sessions. */
  listingsOf(ref: string): Promise<HubListings['listings']>;
  /** Every push since index `from` of the hub's, as the phone it went to decrypts it (one to neither phone left out). */
  pushedSince(from: number): Promise<Pushed[]>;
  /** An app socket to the machine as `who` (an email), and every text frame it receives, in order (its first presence awaited). */
  appSocket(ref: string, who: string): Promise<Frame[]>;
  stop(): Promise<void>;
}

export async function startHubScene(): Promise<HubScene> {
  const { hub, stop: stopHub } = await startMiniflareHub();
  hub.expectRuntimeLog(/[\s\S]*/); // every line the hub's runtime writes is kept, for a suite to read
  const up: Up[] = [];
  const machineOf = new WeakMap<WebSocket, string>();
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (this: WebSocket, data: unknown, ...rest: unknown[]) {
    const options = rest[0] as { binary?: boolean } | undefined;
    if (this.url.endsWith('/machine/socket') && (typeof data === 'string' || options?.binary === false)) {
      const frame = JSON.parse(typeof data === 'string' ? data : Buffer.from(data as Uint8Array).toString('utf8')) as Frame;
      if (frame.t === 'hello' && typeof frame.machine === 'string') machineOf.set(this, frame.machine);
      const ref = machineOf.get(this);
      if (ref !== undefined) up.push({ ref, frame });
    }
    return (send as (...args: unknown[]) => void).call(this, data, ...rest);
  } as typeof send;

  const A = ((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { member: { id: string } }).member.id;
  const B = memberId();
  const MEMBER_B = 'b@example.com';
  const a1 = await newDevice('a1');
  const b1 = await newDevice('b1');
  const recovery: SigningKey = await generateSigningKey();
  const chain: SignedOrgState[] = [await genesis(ORG, A, a1, recovery)];
  expect((await hub.fetchAs(ADMIN, '/api/org/state', { body: chain[0] })).status).toBe(201);
  const accept = async (edit: (s: OrgState) => void): Promise<void> => {
    const next = await successor(chain.at(-1)!, [a1], edit);
    const response = await hub.fetchAs(ADMIN, '/api/org/state', { body: next });
    if (response.status !== 201) throw new Error(`state: ${response.status} ${await response.text()}`);
    chain.push(next);
  };
  // A's phone: a web-cards device with a passkey, endorsed by A's Mac
  const phone = await newDevice('aw', 'web-cards');
  const passkey = new SoftwareAuthenticator(await generateSigningKey(), base64urlEncode(crypto.getRandomValues(new Uint8Array(16))), new URL(hub.url).hostname);
  const card = { ...phone.device, passkey: passkey.passkey };
  delete card.stepUpPub;
  const aw: TestDevice = await endorsed(ORG, A, { ...phone, device: card }, a1);
  await accept((s) => {
    s.members.find((m) => m.id === A)!.devices.push(aw.device);
    s.members.push({ id: B, email: MEMBER_B, role: 'member', devices: [b1.device] });
  });
  const [phoneA, phoneB] = await Promise.all([userAgent(`https://push.test/hub-walk-a-${uuid()}`), userAgent(`https://push.test/hub-walk-b-${uuid()}`)]);
  for (const [who, ua] of [[ADMIN, phoneA], [MEMBER_B, phoneB]] as const) {
    expect((await hub.fetchAs(who, '/api/push/subscriptions', { method: 'PUT', body: { endpoint: ua.endpoint, keys: ua.keys } })).status).toBe(200);
  }

  const started: Array<{ endpoint: Endpoint; cleanup: () => void }> = [];
  const sockets: WebSocket[] = [];
  const sminoses: FakeSminos[] = [];

  return {
    hub,
    A,
    B,
    MEMBER_B,
    a1,
    b1,
    aw,
    passkey,
    chain,
    up,

    sentBy(ref: string, from = 0): Frame[] {
      return up.slice(from).flatMap((u) => (u.ref === ref && u.frame.t !== 'hb' ? [u.frame] : []));
    },

    async enrolled(services: FakeServices, name: string, options: EndpointOptions, cleanup: () => void = () => {}): Promise<Endpoint> {
      const endpoint = createEndpoint({ build: 'c6-3-m4-walk', sleep: (ms) => sleep(Math.min(ms, 50)), ...options });
      await endpoint.start(services);
      started.push({ endpoint, cleanup: () => (services.cleanup(), cleanup()) });
      const ref = services.machine.ref;
      await hub.timing(`ref:${ref}`, { heartbeatMs: 300, leaseMs: 3000 });
      const issued = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
      const code = encodeEnrollmentCodeV2({ hub: hub.url, token: issued.token, roots: [await keyId(a1.stepUp.pub)], recoveryPub: recovery.pub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
      const enrolling = endpoint.cli('enroll', ['--name', name, '--wait', '30', '--json'], code);
      const key = await until(async () => {
        const response = await hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
        return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
      }, 'the posted key');
      await accept((s) => {
        s.machines.push({ name, ref, pub: key.pub, owners: [A] });
        s.machineNames.push({ name, ref });
      });
      expect((await enrolling).code).toBe(0);
      await until(() => endpoint.hub.connected, 'the hub link’s welcome');
      return endpoint;
    },

    async sminos(services: FakeServices): Promise<FakeSminos> {
      const path = join(services.machine.stateDir, 'rl10.json');
      await until(() => fs.existsSync(path), 'rl10.json');
      const info = JSON.parse(fs.readFileSync(path, 'utf8')) as { socket: string; token: string };
      const sminos = await FakeSminos.open(info.socket);
      sminoses.push(sminos);
      sminos.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities: [], token: info.token, sminos: { version: 'hub-walk' }, policy: { read_only: false, ceiling: 'settings' } });
      await sminos.next((frame) => frame.t === 'welcome', 'the RL10 welcome');
      return sminos;
    },

    async listingsOf(ref: string): Promise<HubListings['listings']> {
      return ((await (await hub.fetchAs(ADMIN, '/api/listings')).json()) as HubListings).listings.filter((l) => l.body.machine === ref);
    },

    async pushedSince(from: number): Promise<Pushed[]> {
      const out: Pushed[] = [];
      for (const push of hub.pushes.slice(from)) {
        const ua: UserAgent | null = push.endpoint === phoneA.endpoint ? phoneA : push.endpoint === phoneB.endpoint ? phoneB : null;
        if (ua === null) continue;
        const text = new TextDecoder().decode(await decrypt(ua, push.body));
        out.push({ to: ua === phoneA ? 'A' : 'B', notice: JSON.parse(text) as Record<string, unknown>, text });
      }
      return out;
    },

    async appSocket(ref: string, who: string): Promise<Frame[]> {
      const socket = new WebSocket(`${hub.url.replace(/^http/, 'ws')}/api/machines/${encodeURIComponent(ref)}/socket`, { headers: credentials(who) });
      sockets.push(socket);
      const frames: Frame[] = [];
      socket.on('message', (data, isBinary) => {
        if (!isBinary) frames.push(JSON.parse(String(data)) as Frame);
      });
      await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
      await until(() => frames.some((frame) => frame.t === 'presence'), 'the socket’s first presence');
      return frames;
    },

    async stop(): Promise<void> {
      WebSocket.prototype.send = send;
      for (const sminos of sminoses) sminos.close();
      for (const socket of sockets) socket.terminate();
      for (const run of started) await run.endpoint.stop();
      for (const run of started) run.cleanup();
      await stopHub();
    },
  };
}

/** Every file under `dir`, as bytes, read now; one the runtime removed between the listing and its read is left out. */
export function persisted(dir: string): Array<{ path: string; bytes: Buffer }> {
  const out: Array<{ path: string; bytes: Buffer }> = [];
  for (const path of fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    const full = join(dir, path);
    try {
      if (fs.statSync(full).isFile()) out.push({ path, bytes: fs.readFileSync(full) });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return out;
}

/** A lane A `member` frame of sminos's, a terminal session owned by the machine's owners (`@machine`). */
export function terminalMember(session: string, project: string, fields: Record<string, unknown> = {}): Frame {
  return { t: 'member', session, alias: 'asker', project, lane: 'A', state: 'waiting', title: 'Asks on its sheet', cwd: '/work/hub-walk', owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' }, ...fields };
}
