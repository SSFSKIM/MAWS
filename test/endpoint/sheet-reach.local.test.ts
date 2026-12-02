// The cards registration at the hub (the question sheet's C6.4, docs/doperpowers/plans/2026-12-01-question-sheet-c6-4-reach.md
// R6, R8, §S4; K1, K2, K3, K12): real endpoints, enrolled and listed in a throwaway org on desk-hub's Worker in Miniflare
// (miniflare-hub.ts), sminos on their RL10 socket (fake-sminos.ts), each given a sink that records every judgment with
// whether the hub link was up then and how many lines the endpoint had logged. The beat is an hour in every case but the
// one that watches it, so a judgment a case sees was made at the moment it names, before any clock advanced; and where
// the moment logs a line of its own (the link's end), the judgment precedes it, so it was made in that step. One case
// hands the judgments to `mawsd`'s sink over a scratch home: the file is the pin's version 2, its url followed by
// `/s/<session>` is the address desk-web reads as that machine's session, its heartbeat moves at each beat, and a stop
// removes it.
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { base64urlEncode, generateSigningKey, keyId, type OrgState, type SignedOrgState, type SigningKey } from 'org-protocol';
import { encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey } from 'desk-hub/protocol';
import { afterAll, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest';
import { createEndpoint, type Endpoint, type EndpointOptions, type SheetReach, type SheetReachSink } from '../../src/endpoint';
import { sheetReachSink } from '../../src/mawsd/sheet-reach';
import { surfaceSchemaErrors } from '../support/surface-schema';
import { fakeServices, type FakeServices } from './fake-services';
import { ADMIN, ORG, startMiniflareHub, type LocalHub } from './miniflare-hub';
import { genesis, memberId, newDevice, successor, type TestDevice } from './org-fixtures';
import { FakeSminos } from './rl10/fake-sminos';

let hub: LocalHub;
let stopHub: () => Promise<void>;
let a1: TestDevice;
let recovery: SigningKey;
let head: SignedOrgState;
let A: string;
const started: Array<{ endpoint: Endpoint; services: FakeServices; stopped: boolean }> = [];
const sminoses: FakeSminos[] = [];
const scratch: string[] = [];
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const uuid = () => crypto.randomUUID();
const HOUR = 3_600_000;
const relayObject = (ref: string) => `${ORG}:ref:${ref}`;

async function until<T>(check: () => T | Promise<T>, what: string, ms = 15_000): Promise<NonNullable<T>> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await sleep(25);
  }
}

async function accept(edit: (s: OrgState) => void): Promise<void> {
  const next = await successor(head, [a1], edit);
  const response = await hub.fetchAs(ADMIN, '/api/org/state', { body: next });
  if (response.status !== 201) throw new Error(`state: ${response.status} ${await response.text()}`);
  head = next;
}

beforeAll(async () => {
  ({ hub, stop: stopHub } = await startMiniflareHub());
  A = ((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { member: { id: string } }).member.id;
  a1 = await newDevice('a1');
  recovery = await generateSigningKey();
  head = await genesis(ORG, A, a1, recovery);
  expect((await hub.fetchAs(ADMIN, '/api/org/state', { body: head })).status).toBe(201);
  const b1 = await newDevice('b1');
  await accept((s) => void s.members.push({ id: memberId(), email: 'b@example.com', role: 'member', devices: [b1.device] }));
}, 120_000);

afterAll(async () => {
  for (const sminos of sminoses) sminos.close();
  for (const run of started) if (!run.stopped) await run.endpoint.stop();
  for (const run of started) run.services.cleanup();
  for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true });
  await stopHub?.();
});

/** One judgment the endpoint handed its sink: the value, whether its hub link was welcomed then, and its log's length. */
type Judged = { reach: SheetReach | null; connected: boolean; line: number };

type Scene = { endpoint: Endpoint; services: FakeServices; ref: string; judged: Judged[]; origin: string };

/**
 * An endpoint enrolled through its command line as `name` and listed by the admin, its sink recording each judgment
 * (and handing it on to `forward`), its beat `beatMs` (an hour unless given). Returned once its hub link is welcomed.
 */
async function scene(name: string, options: { beatMs?: number; env?: Record<string, string>; forward?: SheetReachSink; noSink?: true } = {}): Promise<Scene> {
  const services = fakeServices();
  const judged: Judged[] = [];
  let endpoint: Endpoint | null = null;
  const sink: SheetReachSink = {
    set(reach) {
      judged.push({ reach, connected: endpoint?.hub.connected === true, line: services.lines.length });
      options.forward?.set(reach);
    },
  };
  const made = createEndpoint({ build: 'c6-4-m2-suite', sleep: (ms) => sleep(Math.min(ms, 50)), ...(options.noSink ? {} : { sheetReach: sink }), sheetReachBeatMs: options.beatMs ?? HOUR, ...(options.env === undefined ? {} : { env: options.env }) } satisfies EndpointOptions);
  endpoint = made;
  await made.start(services);
  started.push({ endpoint: made, services, stopped: false });
  onTestFailed(() => void process.stdout.write(`--- ${name}'s log\n${services.lines.join('\n')}\n--- its judgments\n${judged.map((j) => JSON.stringify(j)).join('\n')}\n`));
  const ref = services.machine.ref;
  await hub.timing(`ref:${ref}`, { heartbeatMs: 300, leaseMs: 3000 });
  const issued = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
  const code = encodeEnrollmentCodeV2({ hub: hub.url, token: issued.token, roots: [await keyId(a1.stepUp.pub)], recoveryPub: recovery.pub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
  const enrolling = made.cli('enroll', ['--name', name, '--wait', '30', '--json'], code);
  const key = await until(async () => {
    const response = await hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
    return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
  }, 'the posted key');
  await accept((s) => {
    s.machines.push({ name, ref, pub: key.pub, owners: [A] });
    s.machineNames.push({ name, ref });
  });
  expect((await enrolling).code).toBe(0);
  await until(() => made.hub.connected, 'the hub link’s welcome');
  return { endpoint: made, services, ref, judged, origin: new URL(hub.url).origin };
}

/** `s`'s endpoint stopped, and not again at the suite's end. */
async function stop(s: Scene): Promise<void> {
  started.find((run) => run.endpoint === s.endpoint)!.stopped = true;
  await s.endpoint.stop();
}

/** sminos on `s`'s RL10 socket, welcomed. */
async function sminosOf(s: Scene): Promise<FakeSminos> {
  const path = join(s.services.machine.stateDir, 'rl10.json');
  await until(() => fs.existsSync(path), 'rl10.json');
  const info = JSON.parse(fs.readFileSync(path, 'utf8')) as { socket: string; token: string };
  const sminos = await FakeSminos.open(info.socket);
  sminoses.push(sminos);
  sminos.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities: [], token: info.token, sminos: { version: 'reach' }, policy: { read_only: false, ceiling: 'settings' } });
  await sminos.next((frame) => frame.t === 'welcome', 'the RL10 welcome');
  return sminos;
}

const last = (s: Scene) => s.judged.at(-1)?.reach;
const alive = (s: Scene, projects: string[] = []): SheetReach => ({ url: `${s.origin}/cards/${s.ref}`, projects });

describe('the cards registration, judged by the endpoint', () => {
  it('is alive with the hub’s welcome, the file the pin’s version 2 at the address desk-web reads as this machine’s session; it beats, and a stop removes it', async () => {
    const home = fs.mkdtempSync(join(tmpdir(), 'maws-sheet-reach-home-'));
    scratch.push(home);
    const lines: string[] = [];
    const file = join(home, 'sheet', 'surfaces', 'mawsd-cards.json');
    const s = await scene('reach-file', { beatMs: 300, forward: sheetReachSink({ home: async () => home, name: 'mawsd-cards', pid: process.pid, now: () => Date.now(), log: (line) => void lines.push(line) }) });
    await until(() => fs.existsSync(file), 'the file');
    const written = JSON.parse(fs.readFileSync(file, 'utf8')) as { url: string; heartbeatAt: string; projects: string[] };
    expect(surfaceSchemaErrors(written, 'surface.v2.schema.json')).toEqual([]);
    expect(written).toMatchObject({ v: 2, name: 'mawsd-cards', pid: process.pid, reach: 'remote', url: `${s.origin}/cards/${s.ref}`, projects: [] });

    // desk-web's route for the address a terminal prints (V24): the module reads the page's location as it loads, and is
    // imported by its path, since this project's type-check does not hold the web app's DOM types
    vi.stubGlobal('location', { pathname: '/' });
    try {
      const layout = join(__dirname, '../../apps/desk-web/src/shell/layout.ts');
      const { parseRoute } = (await import(/* @vite-ignore */ layout)) as { parseRoute(pathname: string): unknown };
      const session = uuid();
      expect(parseRoute(new URL(`${written.url}/s/${session}`).pathname)).toEqual({ view: 'cards', machine: s.ref, session, address: true });
    } finally {
      vi.unstubAllGlobals();
    }

    await until(() => (JSON.parse(fs.readFileSync(file, 'utf8')) as { heartbeatAt: string }).heartbeatAt !== written.heartbeatAt, 'a later heartbeat', 5_000);
    await stop(s);
    expect(fs.existsSync(file)).toBe(false);
    expect(lines.at(-1)).toBe('the cards registration: removed (mawsd-cards)');
  });

  it('names each project sminos opens on the log plane as it opens it, sorted, and none once sminos’s connection ends, each in that step (K2, K12)', async () => {
    const s = await scene('reach-projects');
    expect(last(s)).toEqual(alive(s));
    const sminos = await sminosOf(s);
    const [P, Q] = [uuid(), uuid()].sort();
    sminos.send({ t: 'hello', project: Q, name: 'reach-log', have: {} });
    await until(() => last(s)?.projects.length === 1, 'Q named');
    expect(last(s)).toEqual(alive(s, [Q]));
    sminos.send({ t: 'hello', project: P, name: 'reach-log', have: {} });
    await until(() => last(s)?.projects.length === 2, 'P named');
    expect(last(s)).toEqual(alive(s, [P, Q]));
    // the list and the listing rule read one map
    expect([...s.endpoint.hub.relayedProjects()].sort()).toEqual([P, Q]);
    expect([P, Q].every((project) => s.endpoint.hub.relays(project))).toBe(true);
    sminos.close();
    await until(() => last(s)?.projects.length === 0, 'none named once sminos is gone');
    expect(s.judged.at(-1)).toEqual({ reach: alive(s), connected: true, line: expect.any(Number) as number });
    expect(s.endpoint.hub.relayedProjects()).toEqual([]);
  });

  it('is withdrawn in the step in which the link ends, and alive again at the next welcome (K3)', async () => {
    const s = await scene('reach-link');
    const first = s.endpoint.hub.generation as number;
    const from = s.judged.length;
    const logged = s.services.lines.length;
    await hub.evict('Machine', relayObject(s.ref), 'close');
    await until(() => s.judged.slice(from).some((j) => j.reach === null), 'the withdrawal');
    const withdrawn = s.judged.slice(from).find((j) => j.reach === null)!;
    // `HubLink` logs the end after the hook it calls in the same step: the withdrawal was judged before that line
    const ended = await until(() => {
      const at = s.services.lines.findIndex((line, i) => i >= logged && line.startsWith('endpoint: the hub connection '));
      return at >= 0 ? at + 1 : null;
    }, 'the link’s end logged');
    expect(withdrawn.line, 'judged before the link’s end was logged').toBeLessThan(ended);
    await until(() => (s.endpoint.hub.generation ?? 0) > first && last(s) !== null, 'the next welcome');
    expect(last(s)).toEqual(alive(s));
  });

  it('is withdrawn in the step a key change, a standing lost with the link still up, unenrolment or a stop is taken', async () => {
    // a key change: the old key's link and standing go with it
    const keyed = await scene('reach-key');
    let from = keyed.judged.length;
    keyed.endpoint.enrollContext().keyChanged(await generateSigningKey());
    expect(keyed.judged.slice(from).map((j) => j.reach)).toContain(null);
    expect(last(keyed)).toBeNull();

    // the standing: a head that lists the machine's ref under another key, its old key retired, as a re-enrolment's head
    // has it, delivered straight to it while its hub link stays up (the hub was told nothing)
    const standing = await scene('reach-standing');
    const other = (await generateSigningKey()).pub;
    const before = head.state.machines.find((machine) => machine.ref === standing.ref)!.pub;
    const retired = { keyId: await keyId(before), pub: before, notAfter: new Date().toISOString(), holder: { machine: standing.ref } };
    const dropped = await successor(head, [a1], (st) => {
      st.machines.find((machine) => machine.ref === standing.ref)!.pub = other;
      st.retired.push(retired);
    });
    from = standing.judged.length;
    await standing.endpoint.parts!.org.adopt([dropped], []);
    const lost = standing.judged.slice(from).find((j) => j.reach === null);
    expect(lost).toMatchObject({ connected: true });

    // unenrolment: withdrawn before the link is closed
    const unenrolled = await scene('reach-unenroll');
    from = unenrolled.judged.length;
    await unenrolled.endpoint.unenroll();
    expect(unenrolled.judged.slice(from).find((j) => j.reach === null)).toMatchObject({ connected: true });
    expect(last(unenrolled)).toBeNull();

    // a stop: withdrawn first, and judged no more
    const stopped = await scene('reach-stop');
    from = stopped.judged.length;
    await stop(stopped);
    expect(stopped.judged.slice(from)).toEqual([{ reach: null, connected: true, line: expect.any(Number) as number }]);
  });

  it('is written nowhere by an endpoint given no sink: welcomed, relaying, beating, it leaves a scratch home untouched (K3)', async () => {
    const home = fs.mkdtempSync(join(tmpdir(), 'maws-sheet-reach-nosink-'));
    scratch.push(home);
    const s = await scene('reach-nosink', { noSink: true, beatMs: 100, env: { SMINOS_HOME: home } });
    const sminos = await sminosOf(s);
    sminos.send({ t: 'hello', project: uuid(), name: 'reach-log', have: {} });
    await until(() => s.endpoint.hub.relayedProjects().length === 1, 'the project relayed');
    await sleep(500); // five beats, had there been a beat
    expect(s.judged).toEqual([]);
    expect(fs.readdirSync(home)).toEqual([]);
    expect(fs.existsSync(join(s.services.machine.profileDir, 'sheet'))).toBe(false);
  });

  it('is never alive without a web origin, and never judged with `rl2.sheet-cards` withheld', async () => {
    const s = await scene('reach-origin');
    const sminos = await sminosOf(s);
    const enrollment = s.endpoint.parts!.state.enrollment!;
    s.endpoint.parts!.state.setEnrollment({ ...enrollment, hub: 'not an address' });
    const from = s.judged.length;
    sminos.send({ t: 'hello', project: uuid(), name: 'reach-log', have: {} });
    await until(() => s.judged.length > from, 'the judgment at the hello');
    expect(new Set(s.judged.slice(from).map((j) => j.reach))).toEqual(new Set([null]));
    expect(s.endpoint.hub.connected).toBe(true);
    s.endpoint.parts!.state.setEnrollment(enrollment);

    const withheld = await scene('reach-withheld', { env: { MAWS_E2E: '1', MAWS_E2E_ENDPOINT_WITHOUT: 'rl2.sheet-cards' } });
    const quiet = await sminosOf(withheld);
    quiet.send({ t: 'hello', project: uuid(), name: 'reach-log', have: {} });
    await until(() => withheld.endpoint.hub.relayedProjects().length === 1, 'the project relayed');
    await sleep(300);
    expect(withheld.judged).toEqual([]);
  });
});
