// RL1 and the Machine object's relay (O11 M6; Interfaces §C): a v2 machine holds one WebSocket, `/machine/socket`, held
// by the Machine object its ref addresses, carrying the log plane DX2 carried until O14 M5b, `hb`/`hb-ack` with the
// lease, its listings and `notify`, and the channel multiplex; an app's socket, `/api/machines/<name or ref>/socket`,
// opens channels through it, and the object relays their bytes unread. The name's Machine object counts the
// generations; both socket kinds hibernate, and what they carry survives an eviction.
import { generateSigningKey, keyId, base64urlEncode, type SignedOrgState, type SigningKey } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeEndpoint } from '../fake-machine/endpoint';
import { enrollV2, listing, type V2Machine } from '../fake-machine/org';
import { echoCheck, echoPayloads, RelayApp } from '../fake-machine/relay-app';
import { newNonce } from '../src/protocol/codes';
import { encodeEnrollmentCodeV2 } from '../src/protocol/identity';
import type { LogEvent } from '../src/protocol/log';
import { BrowserClient, enroll, GridClient, refusal, waitFor } from './support/clients';
import { ADMIN, credentials, ORG, startLocalHub, type LocalHub } from './support/local';
import { genesis, memberId, newDevice, next, revokedDevice, signedBy, type TestDevice } from './support/org';
import { decrypt, userAgent, type UserAgent } from './support/push';

let hub: LocalHub;
let a1: TestDevice;
let recovery: SigningKey;
let head: SignedOrgState;
let A: string;
const B = memberId();
const MEMBER_B = 'b@example.com';
/** The suite's main machine, enrolled the v2 way and listed in the state. */
let mini: V2Machine;
let b1: TestDevice;
const PROJECT = '7c1d2c3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const SESSION = '17646a1b-2f5e-4c1d-8a3b-9c0d1e2f3a4b';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function accept(edit: Parameters<typeof next>[1]): Promise<void> {
  const s = await signedBy(await next(head, edit), a1);
  const response = await hub.fetchAs(ADMIN, '/api/org/state', { body: s });
  if (response.status !== 201) throw new Error(`state: ${response.status} ${await response.text()}`);
  head = s;
}

/** A machine enrolled the v2 way under `name` (a code built here, as the admin's app builds one). */
async function v2(name: string): Promise<V2Machine> {
  const response = await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} });
  const { token } = (await response.json()) as { token: string };
  const code = encodeEnrollmentCodeV2({ hub: hub.url, token, roots: [await keyId(a1.stepUp!.pub)], recoveryPub: recovery.pub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
  return enrollV2(code, name);
}

/** A v2 machine the org state lists, as RL1 needs (a ref only its key posted routes nowhere). */
async function listed(name: string): Promise<V2Machine> {
  const machine = await v2(name);
  await accept((s) => {
    s.machines.push({ name, ref: machine.ref, pub: machine.key.pub, owners: [A] });
    s.machineNames.push({ name, ref: machine.ref });
  });
  return machine;
}

const endpointOf = (machine: V2Machine, options: Partial<ConstructorParameters<typeof FakeEndpoint>[0]> = {}) =>
  new FakeEndpoint({ hub: hub.url, credentials: machine.credentials, ref: machine.ref, ...options });
const appOf = (machine: string, who = ADMIN) => RelayApp.open(hub.url, machine, credentials(who));
/** The Machine object an RL1 machine's sockets are held by. */
const relayName = (machine: V2Machine) => `ref:${machine.ref}`;
const bytesOf = (seed: number, size: number) => {
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) out[i] = (seed * 31 + i * 7) & 0xff;
  return out;
};
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
/** How many machines hold a project online, as the grid last said; each summary from `from` on. */
const summaries = (grid: GridClient, project: string, from = 0) =>
  grid.frames.slice(from).flatMap((f) => (f.t === 'summary' && f.project.id === project ? [f.project] : f.t === 'grid' ? f.projects.filter((p) => p.id === project) : []));
const onlineIn = (grid: GridClient, project: string) => summaries(grid, project).at(-1)?.machines_online;

beforeAll(async () => {
  hub = await startLocalHub();
  A = ((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { member: { id: string } }).member.id;
  a1 = await newDevice('a1');
  recovery = await generateSigningKey();
  head = await signedBy(await genesis(ORG, A, ADMIN, a1, recovery), a1);
  expect((await hub.fetchAs(ADMIN, '/api/org/state', { body: head })).status).toBe(201);
  mini = await v2('mini');
  b1 = await newDevice('b1', 'web-cards');
  await accept((s) => {
    s.members.push({ id: B, email: MEMBER_B, role: 'member', devices: [b1.device] });
    s.machines.push({ name: 'mini', ref: mini.ref, pub: mini.key.pub, owners: [A] });
    s.machineNames.push({ name: 'mini', ref: mini.ref });
  });
});
afterAll(() => hub?.close());

describe('the endpoint socket', () => {
  it('is refused 409 no-ref for a machine the hub holds no ref of, and a hello naming another ref is closed', async () => {
    const v1 = await enroll(hub, ADMIN, 'v1-only');
    expect(await refusal(await hub.fetchAs(v1, '/machine/socket'))).toBe('409 no-ref');
    const stranger = endpointOf({ ...mini, ref: 'AAAAAAAAAAAAAAAAAAAAAA' });
    // Its `connect` rejects only ten seconds on, when no welcome came; the close is what says so at once.
    stranger.connect().catch(() => {});
    await waitFor(() => (stranger.ends.length > 0 ? true : undefined), 15_000);
    expect(stranger.ends[0]).toMatchObject({ code: 4400, reason: 'wrong-machine' });
  });
});

describe('push from RL1 (acceptance 5)', () => {
  let phoneA: UserAgent;
  let phoneB: UserAgent;
  const subscribe = (who: string, ua: UserAgent, device?: string) =>
    hub.fetchAs(who, '/api/push/subscriptions', { method: 'PUT', body: { endpoint: ua.endpoint, keys: ua.keys, ...(device === undefined ? {} : { device }) } });
  const pushedTo = async (from: number) => {
    const out = new Map<string, unknown>();
    for (const push of hub.pushes.slice(from)) {
      const ua = [phoneA, phoneB].find((u) => u.endpoint === push.endpoint)!;
      out.set(push.endpoint, JSON.parse(new TextDecoder().decode(await decrypt(ua, push.body))));
    }
    return out;
  };

  beforeAll(async () => {
    [phoneA, phoneB] = await Promise.all([userAgent('https://push.test/rl1-a'), userAgent('https://push.test/rl1-b')]);
    expect((await subscribe(ADMIN, phoneA, 'a1')).status).toBe(200);
    expect((await subscribe(MEMBER_B, phoneB, 'b1')).status).toBe(200);
  });

  it('a notify for a session its listing gives owner A reaches only A’s device, carrying only {project, machine, session, kind}', async () => {
    const endpoint = endpointOf(mini);
    await endpoint.connect();
    const app = await appOf('mini');
    endpoint.listing(await listing(mini, SESSION, 1, { owners: [A], project: PROJECT, lane: 'B', state: 'waiting', title: 'relay' }));
    const from = hub.pushes.length;
    endpoint.notify(SESSION, PROJECT, 'waiting', 2);
    await waitFor(() => (hub.pushes.length > from ? true : undefined));
    await sleep(300);
    const pushed = await pushedTo(from);
    expect([...pushed.keys()]).toEqual([phoneA.endpoint]);
    expect(pushed.get(phoneA.endpoint)).toEqual({ project: PROJECT, machine: mini.ref, session: SESSION, kind: 'waiting' });
    // The count is kept for badges and told to the machine's app sockets.
    await app.until(() => (app.presence.at(-1)?.pending[SESSION]?.pending === 2 ? true : undefined), 'the pending count');
    expect(app.presence.at(-1)).toMatchObject({ online: true, pending: { [SESSION]: { project: PROJECT, kind: 'waiting', pending: 2 } } });
    // Settled: no push, and the count is gone.
    const settledFrom = hub.pushes.length;
    endpoint.notify(SESSION, PROJECT, 'settled', 0);
    await app.until(() => (app.presence.at(-1)?.pending[SESSION] === undefined ? true : undefined), 'the count cleared');
    await sleep(200);
    expect(hub.pushes.length).toBe(settledFrom);
    app.close();
    endpoint.close();
  });

  it('does not push again through the log plane: an RL1 upload of a fresh message pushes nothing', async () => {
    const endpoint = endpointOf(mini);
    await endpoint.connect();
    await endpoint.project(PROJECT, 'relay-demo');
    const writer = `mini/${SESSION}`;
    const from = hub.pushes.length;
    const mac = { nonce: newNonce(), value: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) };
    endpoint.upload(PROJECT, [{ ts: new Date().toISOString(), writer, seq: 1, kind: 'message', text: 'done', from: 'maws-1', to: 'host', mac } as unknown as LogEvent]);
    const browser = await BrowserClient.open(hub, ADMIN, PROJECT);
    browser.send({ t: 'resume', after: 0 });
    await browser.next((f) => f.t === 'log' && f.events.some((e) => e.event.writer === writer), 'the message stored');
    await sleep(500);
    expect(hub.pushes.length).toBe(from);
    browser.close();
    endpoint.close();
  });
});

describe('channels (acceptance 3)', () => {
  it('carries 100 frames of 1 B to 256 KiB byte-identical and in order, through the name or the ref', async () => {
    const endpoint = endpointOf(mini);
    await endpoint.connect();
    const app = await appOf('mini');
    // What the endpoint received on the channel, kept as it arrived (the endpoint forgets a closed channel's).
    const there: Uint8Array[] = [];
    endpoint.onData = (_channel, payload) => there.push(payload);
    const sent = echoPayloads(100);
    const checked = await echoCheck(app, sent);
    expect(there.length).toBe(100);
    expect(there.every((payload, i) => same(payload, sent[i]))).toBe(true);
    const channel = checked.channel;
    app.close();

    const byRef = await appOf(mini.ref);
    const second = await byRef.openChannel();
    expect(second).toBeGreaterThan(channel);
    byRef.send(second, bytesOf(7, 10));
    await byRef.until(() => (byRef.received.get(second)?.length === 1 ? true : undefined), 'the echo by ref');
    byRef.close();
    endpoint.close();
  });

  it('refuses a message over 1 MiB, closing the socket with 1009', async () => {
    const endpoint = endpointOf(mini);
    await endpoint.connect();
    const app = await appOf('mini');
    const channel = await app.openChannel();
    app.send(channel, new Uint8Array(1024 * 1024));
    await app.until(() => app.ended, 'the close');
    expect(app.ended).toMatchObject({ code: 1009, reason: 'too-large' });
    // The endpoint hears the app's channel closed.
    await waitFor(() => (endpoint.closes.some((c) => c.channel === channel && c.reason === 'app-gone') ? true : undefined));
    endpoint.close();
  });

  it('answers an open with no endpoint connected by its close, and data on a channel the socket does not hold likewise', async () => {
    const app = await appOf('mini');
    app.ping();
    await app.until(() => (app.pongs === 1 ? true : undefined), 'the pong');
    const channel = await app.openChannel();
    await app.until(() => app.closes.find((c) => c.channel === channel), 'the refusal');
    expect(app.closes.find((c) => c.channel === channel)?.reason).toBe('endpoint-gone');
    app.send(424242, bytesOf(1, 4));
    await app.until(() => app.closes.find((c) => c.channel === 424242), 'unknown-channel');
    expect(app.closes.find((c) => c.channel === 424242)?.reason).toBe('unknown-channel');
    app.close();
  });

  it('takes a channel’s data and its close from the socket that opened it alone', async () => {
    const endpoint = endpointOf(mini);
    await endpoint.connect();
    const app = await appOf('mini');
    const other = await appOf('mini', MEMBER_B);
    const channel = await app.openChannel();
    other.send(channel, bytesOf(1, 4));
    other.closeChannel(channel);
    await other.until(() => other.closes.find((c) => c.channel === channel), 'the refusal');
    expect(other.closes.find((c) => c.channel === channel)?.reason).toBe('unknown-channel');
    // The channel is still its opener's, and carried nothing of the other's.
    app.send(channel, bytesOf(2, 8));
    await app.until(() => (app.received.get(channel)?.length ? true : undefined), 'the echo');
    expect(app.received.get(channel)).toEqual([bytesOf(2, 8)]);
    for (const socket of [app, other]) socket.close();
    endpoint.close();
  });

  it('closes an app’s channels when the endpoint reconnects, under a higher generation, and the channel opens again', async () => {
    const endpoint = endpointOf(mini, { reconnect: true });
    const { generation } = await endpoint.connect();
    const app = await appOf('mini');
    const channel = await app.openChannel();
    await waitFor(() => (endpoint.channels.has(channel) ? true : undefined));
    endpoint.drop(4000, 'going away');
    await app.until(() => app.closes.find((c) => c.channel === channel), 'the channel’s close');
    expect(app.closes.find((c) => c.channel === channel)?.reason).toBe('endpoint-gone');
    await waitFor(() => (endpoint.isOpen && endpoint.generation > generation ? true : undefined), 10_000);
    await app.until(() => (app.presence.at(-1)?.online ? true : undefined), 'online again');
    const again = await app.openChannel();
    app.send(again, bytesOf(3, 64));
    await app.until(() => (app.received.get(again)?.length === 1 ? true : undefined), 'the echo on the new channel');
    app.close();
    endpoint.close();
  });

  it('answers either end’s close at once with a close carrying its code, an app with channels or without', async () => {
    const endpoint = endpointOf(mini);
    await endpoint.connect();
    const idle = await appOf('mini');
    const busy = await appOf('mini');
    const channel = await busy.openChannel();
    await waitFor(() => (endpoint.channels.has(channel) ? true : undefined));
    idle.close();
    busy.close();
    // Unanswered, Node's client gives up after its own timeout (10 to 15 s) and reports 1006.
    for (const app of [idle, busy]) await app.until(() => app.ended, 'the app’s close answered', 3000);
    expect(idle.ended).toEqual({ code: 1000, reason: 'done' });
    expect(busy.ended).toEqual({ code: 1000, reason: 'done' });
    await waitFor(() => (endpoint.channels.has(channel) ? undefined : true));
    endpoint.drop(4000, 'going away');
    await waitFor(() => (endpoint.ends.length > 0 ? true : undefined), 3000);
    expect(endpoint.ends[0]).toMatchObject({ code: 4000, reason: 'going away' });
  });

  it('after an eviction with both socket kinds open, delivers frames both ways on the right channels', async () => {
    const endpoint = endpointOf(mini);
    await endpoint.connect();
    const apps = [await appOf('mini'), await appOf('mini', MEMBER_B)];
    const channels = [await apps[0].openChannel(), await apps[0].openChannel(), await apps[1].openChannel(), await apps[1].openChannel()];
    const holder = (i: number) => apps[i < 2 ? 0 : 1];
    await waitFor(() => (channels.every((c) => endpoint.channels.has(c)) ? true : undefined));
    const before = (await hub.probe(relayName(mini))).life;
    await hub.evict('Machine', `${ORG}:${relayName(mini)}`, 'hibernate');
    // Up, echoed down: each payload comes back on its own channel only.
    channels.forEach((c, i) => holder(i).send(c, bytesOf(100 + i, 32 + i)));
    for (const [i, c] of channels.entries()) {
      await holder(i).until(() => (holder(i).received.get(c)?.length === 1 ? true : undefined), `the echo on channel ${c}`);
      expect(same(holder(i).received.get(c)![0], bytesOf(100 + i, 32 + i))).toBe(true);
    }
    expect((await hub.probe(relayName(mini))).life).not.toBe(before);
    // Down, unprompted: the endpoint's own data on each channel.
    await hub.evict('Machine', `${ORG}:${relayName(mini)}`, 'hibernate');
    channels.forEach((c, i) => endpoint.sendData(c, bytesOf(200 + i, 8)));
    for (const [i, c] of channels.entries()) {
      await holder(i).until(() => (holder(i).received.get(c)?.length === 2 ? true : undefined), `the endpoint's data on channel ${c}`);
      expect(same(holder(i).received.get(c)![1], bytesOf(200 + i, 8))).toBe(true);
    }
    for (const app of apps) app.close();
    endpoint.close();
  });
});

describe('the lease, the generation and the fence', () => {
  it('heartbeats after an eviction keep the lease past a full LEASE_MS', async () => {
    const machine = await listed('leased');
    const leaseMs = 1200;
    const project = '8d2e3f40-5a61-4b7c-9d8e-0f1a2b3c4d5e';
    await hub.timing(relayName(machine), { heartbeatMs: 200, leaseMs, graceMs: 200 });
    const endpoint = endpointOf(machine);
    const welcome = await endpoint.connect();
    expect(welcome.heartbeat_ms).toBe(200);
    await endpoint.project(project, 'leased-demo');
    const grid = await GridClient.open(hub, ADMIN);
    await waitFor(() => (onlineIn(grid, project) === 1 ? true : undefined));
    const from = grid.frames.length;
    await hub.evict('Machine', `${ORG}:${relayName(machine)}`, 'hibernate');
    await sleep(1.75 * leaseMs); // past the lease and its grace
    expect(summaries(grid, project, from).some((p) => p.machines_online === 0)).toBe(false);
    expect(onlineIn(grid, project)).toBe(1);
    // The lease was short: without heartbeats it lapses.
    endpoint.heartbeats = false;
    await waitFor(() => (onlineIn(grid, project) === 0 ? true : undefined), leaseMs + 5000);
    grid.close();
    endpoint.close();
  });

  it('closes the old sockets on a newer generation after an eviction, and the new connection carries channels', async () => {
    const machine = await listed('newer');
    const first = endpointOf(machine);
    await first.connect();
    const app = await appOf(machine.ref);
    const channel = await app.openChannel();
    await waitFor(() => (first.channels.has(channel) ? true : undefined));
    await hub.evict('Machine', `${ORG}:${relayName(machine)}`, 'hibernate');
    const second = endpointOf(machine);
    const { generation } = await second.connect();
    expect(generation).toBeGreaterThan(first.generation);
    await waitFor(() => (first.ends.length > 0 ? true : undefined));
    expect(first.ends[0]).toMatchObject({ code: 4409, reason: 'replaced' });
    await app.until(() => app.closes.find((c) => c.channel === channel), 'the channel closed');
    expect(app.closes.find((c) => c.channel === channel)?.reason).toBe('endpoint-gone');
    const fresh = await app.openChannel();
    app.send(fresh, bytesOf(9, 9));
    await app.until(() => (app.received.get(fresh)?.length === 1 ? true : undefined), 'the echo on the new connection');
    app.close();
    second.close();
  });
});

// Last: it removes member B from the org.
describe('a member removed from the org state', () => {
  it('loses the app sockets it holds to a machine, closed 4403 removed, with their channels', async () => {
    const endpoint = endpointOf(mini);
    await endpoint.connect();
    const appB = await appOf('mini', MEMBER_B);
    const appA = await appOf('mini');
    const channel = await appB.openChannel();
    await waitFor(() => (endpoint.channels.has(channel) ? true : undefined));
    const revoked = await revokedDevice(B, b1.device);
    await accept((s) => {
      s.members = s.members.filter((m) => m.id !== B);
      s.revoked.push(...revoked);
    });
    await appB.until(() => appB.ended, 'the removed member’s socket closed');
    expect(appB.ended).toMatchObject({ code: 4403, reason: 'removed' });
    await waitFor(() => (endpoint.closes.some((c) => c.channel === channel && c.reason === 'app-gone') ? true : undefined));
    // A member the state still holds keeps theirs.
    await sleep(200);
    expect(appA.ended).toBeUndefined();
    appA.close();
    endpoint.close();
  });
});
