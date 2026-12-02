// The phone, the org and the enrolment the question sheet's live rigs share (C6.3's sheet-phone.live.test.ts, where they
// were first written; C6.4's sheet-reach.live.test.ts): desk-hub's Worker in Miniflare in the rig's process with an org
// whose admin holds a stand-in push subscription, a scratch daemon enrolled to it and listed, and Playwright's Chromium
// at a phone's viewport with a CDP virtual authenticator, paired as a `web-cards` device through the Device panel, the
// Mac's approval made here as `deployment admin pair` makes it. Nothing here names a machine, an account or a home.
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { userInfo } from 'node:os';
import { sep } from 'node:path';
import type { BrowserContext, CDPSession, Locator, Page } from '@playwright/test';
import { base64urlEncode, encodePairingCode, endorseDevice, generateSigningKey, judgeEntry, keyId, type Device, type SignedOrgState } from 'org-protocol';
import { encodeEnrollmentCodeV2, PENDING_DEVICES_PATH, type EnrollmentIssued, type EnrollmentKey, type PendingDevice } from 'desk-hub/protocol';
import { MAWSD, until, type Daemon } from '../../../apps/sheet-page/e2e/live';
import { decrypt, userAgent, type UserAgent } from '../../../apps/desk-hub/test/support/push';
import { ADMIN, ORG, startMiniflareHub, type LocalHub } from '../../endpoint/miniflare-hub';
import { genesis, newDevice, successor, type TestDevice } from '../../endpoint/org-fixtures';

export const ACK_MS = 10_000; // desk-web's answers.ts
export const SHEET_DONE_MS = 40_000; // §Q6's SHEET_DONE_MS
export const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, colorScheme: 'light' } as const;

// What the page itself saw, kept in the page by an init script: each call of the passkey (the gesture's moment) and
// every message the page parsed that the rig times or counts (the channel's `ack`, `done`, a call's `result`, a query's
// `queried`, the endpoint's `h2`), each with performance.now(). The channel's frames are sealed end to end, so the
// page's own parse of them is where they are seen as they arrive; nothing of the app is changed. And `receipts`: the
// moment each text beginning "Accepted." (an outcome card's receipt) entered the document, seen by a MutationObserver,
// so a receipt that stands only until the delivery replaces it is caught however briefly it is drawn (C6.4's step 4).
export const INSTRUMENT = `(() => {
  const marks = (window.__c63 = { gestures: [], messages: [], receipts: [] });
  const accepted = (text) => typeof text === 'string' && text.trimStart().startsWith('Accepted.');
  const holds = (node) => {
    if (node.nodeType === 3) return accepted(node.data);
    if (node.nodeType !== 1) return false;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) if (accepted(text.data)) return true;
    return false;
  };
  new MutationObserver((records) => {
    const at = performance.now();
    if (records.some((r) => (r.type === 'characterData' ? accepted(r.target.data) : Array.from(r.addedNodes).some(holds)))) marks.receipts.push(at);
  }).observe(document, { subtree: true, childList: true, characterData: true });
  const parse = JSON.parse;
  JSON.parse = function (text, reviver) {
    const value = parse.call(this, text, reviver);
    try {
      if (value && typeof value === 'object' && !Array.isArray(value) && typeof value.t === 'string' && ['ack', 'done', 'result', 'queried', 'h2'].includes(value.t)) {
        const results = value.t === 'done' && value.outcome && value.outcome.result && Array.isArray(value.outcome.result.results) ? value.outcome.result.results.map((r) => ({ key: r.key, state: r.state })) : undefined;
        marks.messages.push({ t: value.t, at: performance.now(), opId: value.opId ?? null, id: value.id ?? null, state: value.state ?? null, reason: value.reason ?? null,
          outcome: value.t === 'done' && value.outcome ? { state: value.outcome.state ?? null, ok: value.outcome.result ? value.outcome.result.ok ?? null : null, results } : undefined,
          kind: value.t === 'result' && value.output && typeof value.output === 'object' ? value.output.kind ?? null : undefined,
          capabilities: value.t === 'h2' && Array.isArray(value.capabilities) ? value.capabilities : undefined });
      }
    } catch {}
    return value;
  };
  if (navigator.credentials && navigator.credentials.get) {
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = (options) => { marks.gestures.push(performance.now()); return get(options); };
  }
})();`;
export type Mark = { t: string; at: number; opId: string | null; id: string | null; state: string | null; reason: string | null; outcome?: { state: string | null; ok: boolean | null; results?: { key: string; state: string }[] }; kind?: string | null; capabilities?: string[] };
export type Marks = { gestures: number[]; messages: Mark[]; receipts: number[] };

export const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
export const round = (ms: number) => Number(ms.toFixed(1));
export const sleep = (ms: number) => new Promise((wake) => setTimeout(wake, ms));

export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });
}

// The daemon's preload: its interface table is one tailnet-shaped address, which it listens on through loopback (C6.1's)
const TAILNET = '100.101.102.110';
export const FAKE_TAILNET = `const os = require('node:os');
const net = require('node:net');
const FAKE = ${JSON.stringify(TAILNET)};
os.networkInterfaces = () => ({ utun99: [{ address: FAKE, netmask: '255.255.255.255', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: FAKE + '/32' }] });
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  if (args[0] && typeof args[0] === 'object' && args[0].host === FAKE) args[0] = { ...args[0], host: '127.0.0.1' };
  return listen.apply(this, args);
};
`;

/** Every directory the run touches lies under /tmp and outside the account's home, or the run does not start. */
export function assertScratch(paths: Record<string, string>): void {
  const home = realpathSync(userInfo().homedir);
  for (const [name, path] of Object.entries(paths)) {
    const real = existsSync(path) ? realpathSync(path) : path;
    if (!/^\/(private\/)?tmp\//.test(real) || real === home || real.startsWith(home + sep)) throw new Error(`the run refuses ${name} at ${real}: every home it touches is under /tmp, outside the account's home`);
  }
}

/** The scratch profile's `mawsd` command under the daemon's own environment, `input` on its standard input (C6.1's). */
export function cliWithInput(daemon: Daemon, args: string[], input: string): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [MAWSD, ...args], { env: daemon.env(), stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => void (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => void (stderr += chunk.toString()));
    const timer = setTimeout(() => child.kill('SIGKILL'), 90_000);
    child.once('exit', (status) => {
      clearTimeout(timer);
      done({ status, stdout, stderr });
    });
    child.stdin.end(input);
  });
}

// ---- the org ------------------------------------------------------------------------------------------------------------
/** A push the hub sent to the admin's phone, as the phone decrypts it. */
export type Notice = { kind: string; machine: string; project: string; session: string };

/** The hub in process, its org (the admin's Mac `a1` signing), and the admin's phone as the hub's pushes reach it. */
export interface Org {
  hub: LocalHub;
  url: string; // the phone's origin and the one the machine enrols at
  admin: string;
  a1: TestDevice;
  chain: SignedOrgState[];
  publish(state: SignedOrgState): Promise<void>;
  pushesFor(session: string): Promise<Notice[]>;
  stop(): Promise<void>;
}

export async function startOrg(label: string): Promise<Org> {
  const { hub, stop } = await startMiniflareHub();
  try {
    // the phone's origin: WebAuthn takes `localhost` as a relying party, never an IP address, and the endpoint checks an
    // assertion's origin against the hub its enrollment named, so the machine enrolls at the same origin
    const url = hub.url.replace('127.0.0.1', 'localhost');
    const admin = ((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { member: { id: string } }).member.id;
    const a1: TestDevice = await newDevice('a1');
    const chain: SignedOrgState[] = [];
    const publish = async (state: SignedOrgState) => {
      const response = await hub.fetchAs(ADMIN, '/api/org/state', { body: state });
      if (response.status !== 201) throw new Error(`state: ${response.status} ${await response.text()}`);
      chain.push(state);
    };
    await publish(await genesis(ORG, admin, a1, await generateSigningKey()));
    // the admin's phone as the hub's pushes reach it: a stand-in push subscription, decrypted as the phone would
    const pushUa: UserAgent = await userAgent(`https://push.test/${label}-${randomUUID()}`);
    const subscribed = await hub.fetchAs(ADMIN, '/api/push/subscriptions', { method: 'PUT', body: { endpoint: pushUa.endpoint, keys: pushUa.keys } });
    if (subscribed.status !== 200) throw new Error(`push subscription: ${subscribed.status}`);
    const pushesFor = async (session: string): Promise<Notice[]> => {
      const out: Notice[] = [];
      for (const push of hub.pushes) if (push.endpoint === pushUa.endpoint) out.push(JSON.parse(new TextDecoder().decode(await decrypt(pushUa, push.body))) as Notice);
      return out.filter((notice) => notice.session === session);
    };
    return { hub, url, admin, a1, chain, publish, pushesFor, stop };
  } catch (error) {
    await stop().catch(() => undefined);
    throw error;
  }
}

/** The started daemon enrolled to the org as `machine`, listed in a successor, and its hub link connected: its ref. */
export async function enrolMachine(org: Org, daemon: Daemon, machine: string): Promise<{ ref: string; enrollment: string; connected: boolean }> {
  const { hub, url, a1, chain, admin } = org;
  const issued = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
  const code = encodeEnrollmentCodeV2({ hub: url, token: issued.token, roots: [await keyId(a1.stepUp.pub)], recoveryPub: chain[0]!.state.root.recoveryPub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
  const enrolling = cliWithInput(daemon, ['enroll', '--name', machine, '--wait', '60', '--json'], `${code}\n`);
  const key = await until('the posted key', 60_000, async () => {
    const response = await hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
    return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
  });
  await org.publish(
    await successor(chain.at(-1)!, [a1], (state) => {
      state.machines.push({ name: machine, ref: key.ref, pub: key.pub, owners: [admin] });
      state.machineNames.push({ name: machine, ref: key.ref });
    }),
  );
  const enrolled = await enrolling;
  if (enrolled.status !== 0) throw new Error(`mawsd enroll exited ${enrolled.status}: ${enrolled.stdout}${enrolled.stderr}`);
  const endpoint = await until('the hub link connected', 60_000, async () => {
    const ran = await daemon.cli('endpoint', 'status', '--json');
    const status = ran.code === 0 ? (JSON.parse(ran.out) as { enrollment: string; hub: { connected: boolean } }) : null;
    return status !== null && status.hub.connected ? status : null;
  }, () => daemon.log().slice(-4_000));
  return { ref: key.ref, enrollment: endpoint.enrollment, connected: endpoint.hub.connected };
}

// ---- the phone ---------------------------------------------------------------------------------------------------------
/** A credential as the virtual authenticator exports it (CDP's WebAuthn.Credential), carried whole to the next page. */
export type Credential = { signCount: number };

/** One page of the phone's browser, its virtual authenticator holding the phone's passkey (carried across pages). */
export class Phone {
  private constructor(
    readonly page: Page,
    private readonly cdp: CDPSession,
    private readonly authenticator: string,
  ) {}

  static async open(context: BrowserContext, credentials: readonly Credential[] = []): Promise<Phone> {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    for (const credential of credentials) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential: credential as never });
    return new Phone(page, cdp, authenticatorId);
  }

  async credentials(): Promise<Credential[]> {
    return (await this.cdp.send('WebAuthn.getCredentials', { authenticatorId: this.authenticator })).credentials;
  }

  /** The passkey's gestures so far: the authenticator's signature counters, summed. */
  async gestures(): Promise<number> {
    return (await this.credentials()).reduce((n, c) => n + c.signCount, 0);
  }

  marks(): Promise<Marks> {
    return this.page.evaluate(() => (globalThis as unknown as { __c63: Marks }).__c63);
  }

  /** The page closed (its channel with it), its passkey kept for the next page. */
  async close(): Promise<Credential[]> {
    const kept = await this.credentials();
    await this.page.close();
    return kept;
  }
}

export const sheetOf = (page: Page) => page.getByTestId('channel-sheet');
export const cardOf = (page: Page, id: string) => sheetOf(page).locator(`[data-sheet-question="${id}"]`);
export const footOf = (page: Page) => sheetOf(page).locator('[data-sheet-foot]');

export async function visible(locator: Locator, ms = 30_000): Promise<void> {
  await locator.first().waitFor({ state: 'visible', timeout: ms });
}

/** The ids of the open cards the sheet draws, in its order. */
export const cardIds = (page: Page) => sheetOf(page).locator('[data-sheet-question]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-sheet-question')));

/**
 * The phone's page, signed in through the stand-in for Access as the org's admin, paired as a `web-cards` device
 * through the Device panel and approved as `deployment admin pair` approves it: the one pending entry answering the
 * code's secret, judged, endorsed by the admin's Mac and signed into a successor. The class of the device it listed.
 */
export async function pairPhone(org: Org, p: Page): Promise<string> {
  const { hub, url, admin, a1, chain } = org;
  await p.goto(`${url}/standin/login?email=${encodeURIComponent(ADMIN)}&redirect=${encodeURIComponent('/cards')}`);
  const k = crypto.getRandomValues(new Uint8Array(16));
  const headState = chain.at(-1)!.state;
  const pairingCode = encodePairingCode({ hub: url, org: ORG, member: admin, roots: headState.root.keys, recoveryPub: headState.root.recoveryPub, k: base64urlEncode(k) });
  const menu = p.getByTestId('menu');
  await visible(p.getByTestId('cards-list'), 30_000);
  if ((await menu.count()) > 0 && (await menu.isVisible())) {
    await menu.click();
    await p.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Device', exact: true }).click();
  } else await p.getByRole('button', { name: 'Device', exact: true }).click();
  const panel = p.getByRole('dialog', { name: 'Device' });
  await panel.getByLabel('Pairing code').fill(pairingCode);
  await panel.getByRole('button', { name: 'Pair this device' }).click();
  await until('the pairing waiting for approval', 30_000, async () => /waiting for approval/i.test((await panel.getByTestId('device-state').textContent()) ?? ''));
  const { pending } = (await (await hub.fetchAs(ADMIN, PENDING_DEVICES_PATH)).json()) as { pending: PendingDevice[] };
  const listed = new Set(chain.at(-1)!.state.members.flatMap((m) => m.devices.map((d) => d.id)));
  const answering: Device[] = [];
  for (const entry of pending) {
    const judged = await judgeEntry(entry, { org: ORG, member: admin, k, class: 'web-cards', listed });
    if (judged.ok) answering.push(judged.device);
  }
  if (answering.length !== 1) throw new Error(`one entry answers the pairing code, not ${answering.length}`);
  const endorsement = await endorseDevice(ORG, admin, answering[0]!, a1.stepUp.privateKey, a1.stepUp.pub);
  await org.publish(await successor(chain.at(-1)!, [a1], (state) => void state.members.find((m) => m.id === admin)!.devices.push({ ...answering[0]!, endorsement })));
  await until('the device listed', 30_000, async () => /Listed, version \d+/.test((await panel.getByTestId('device-state').textContent()) ?? ''));
  await p.keyboard.press('Escape');
  return answering[0]!.class;
}

/** The act a press made on `phone`: the gesture, its `ack` and its `done`, from the page's marks after `since`. */
export async function actAfter(phone: Phone, since: number): Promise<{ ackMs: number; doneMs: number; ack: Mark; done: Mark }> {
  const got = await until('the act’s gesture, ack and done', 90_000, async () => {
    const marks = await phone.marks();
    const gesture = marks.gestures.find((at) => at >= since);
    if (gesture === undefined) return null;
    const ack = marks.messages.find((m) => m.t === 'ack' && m.at >= gesture);
    const done = ack && marks.messages.find((m) => m.t === 'done' && m.opId === ack.opId && m.at >= gesture);
    return ack && done ? { gesture, ack, done } : null;
  });
  if (got.ack.state !== 'accepted') throw new Error(`the act was not accepted: ack ${JSON.stringify(got.ack)}`);
  return { ackMs: got.ack.at - got.gesture, doneMs: got.done.at - got.gesture, ack: got.ack, done: got.done };
}
