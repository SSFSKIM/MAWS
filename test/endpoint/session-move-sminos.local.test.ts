// A session moved between machines with nothing between sminos and the hub stood in for
// (docs/doperpowers/plans/2026-12-27-session-transfer.md; doperpowers' session move, X1 and X2): three endpoints
// enrolled on desk-hub's Worker in Miniflare, each with a real sminos on its socket (its daemon, its uplink, the steps
// of a move), and the owner reading and answering through the hosted store. Only the sessions have no engine
// (sminos-machine.py). Everything is in a scratch folder and on 127.0.0.1.
//
//   MAWS_SMINOS_TREE=<doperpowers checkout>/sminos pnpm vitest run test/endpoint/session-move-sminos.local.test.ts
//
// With no tree named it is skipped: no gate has one. It runs by hand before a release of either side, about three
// minutes; MAWS_RIG_KEEP=1 keeps the scratch folder.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { base64urlEncode, keyId, storeIndexPath, storeStreamPath, type PressFate, type StoreIndex, type StoreRead } from 'org-protocol';
import { encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey, type Listings } from 'desk-hub/protocol';
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember } from '../../apps/desk-hub/test/support/store-member';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import { createPeersListingService } from '../../src/services/peers/service';
import { createWordsService } from '../../src/services/words/service';
import { fakeServices, type FakeServices } from './fake-services';
import { ADMIN, ORG, startMiniflareHub, type LocalHub } from './miniflare-hub';
import { knownShell } from '../support/known-shell';

const TREE = process.env.MAWS_SMINOS_TREE;
const HERE = resolve(__dirname, 'sminos-machine.py');
const PROJECT = '7a11ce00-0000-4000-8000-0000000000aa';
const run = promisify(execFile);
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const uuid = () => crypto.randomUUID();
const said = (line: string) => void process.stdout.write(`${new Date().toISOString().slice(11, 23)} ${line}\n`);

/** Waits for `check`; a wait that runs out says what `seen` shows instead. */
async function until<T>(check: () => T | Promise<T>, what: string, ms = 60_000, seen?: () => unknown): Promise<NonNullable<T>> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms${seen === undefined ? '' : `: ${JSON.stringify(await seen())}`}`);
    await sleep(150);
  }
}

/** The line from one machine to the hub. `deaf`: what the machine says arrives, and it hears nothing back. */
class Line {
  readonly #sockets = new Set<Socket>();
  readonly #server: Server;
  state: 'up' | 'deaf' | 'cut' = 'up';
  url = '';

  constructor(port: () => number) {
    this.#server = createServer((near) => {
      if (this.state === 'cut') return void near.destroy();
      const far = connect(port(), '127.0.0.1');
      near.pipe(far);
      far.on('data', (bytes) => void (this.state === 'deaf' || near.write(bytes)));
      for (const s of [near, far]) {
        this.#sockets.add(s);
        s.on('error', () => {});
        s.on('close', () => (this.#sockets.delete(s), near.destroy(), far.destroy()));
      }
    });
  }

  async open(): Promise<void> {
    await new Promise<void>((done) => this.#server.listen(0, '127.0.0.1', done));
    this.url = `http://127.0.0.1:${(this.#server.address() as { port: number }).port}`;
  }

  set(state: 'up' | 'deaf' | 'cut'): void {
    this.state = state;
    if (state !== 'deaf') for (const s of this.#sockets) s.destroy();
  }

  close(): void {
    this.set('cut');
    this.#server.close();
  }
}

let root: string;
let hub: LocalHub;
let stopHub: () => Promise<void>;
let org: TestOrg;
let owner: StoreMember;
const machines: Machine[] = [];

/** One machine: its endpoint, its line to the hub, and its sminos. */
class Machine {
  readonly dir: string;
  readonly services: FakeServices;
  readonly env: Record<string, string>;
  readonly line = new Line(() => Number(new URL(hub.url).port));
  endpoint!: Endpoint;
  #daemon: ChildProcess | null = null;
  readonly #stops: Array<() => void> = [];

  constructor(readonly name: string) {
    this.dir = join(root, name);
    for (const d of ['h/.claude/sessions', 'h/.claude/projects/p-work', 's', 'm']) fs.mkdirSync(join(this.dir, d), { recursive: true, mode: 0o700 });
    this.services = fakeServices({ profileDir: join(this.dir, 'm') });
    const tests = join(TREE!, 'tests');
    this.env = {
      PATH: [join(tests, 'no-engine'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
      HOME: join(this.dir, 'h'), SMINOS_HOME: join(this.dir, 's'), MAWS_USER_DATA: join(this.dir, 'm'),
      ROOT: this.dir, WORK: join(root, 'app'), SMINOS_TREE: TREE!, LANG: 'en_US.UTF-8', TMPDIR: process.env.TMPDIR ?? '/tmp', USER: process.env.USER ?? 'rig',
      SMINOS_DEVCLOUD: join(tests, 'devcloud_standin.py'), SMINOS_TASK: join(tests, 'task_standin.py'), SMINOS_DERIVE_EVERY: '0', PYTHONDONTWRITEBYTECODE: '1',
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
    };
  }

  get ref(): string {
    return this.services.machine.ref;
  }

  async py<T = Record<string, unknown>>(verb: string, ...args: unknown[]): Promise<T> {
    const { stdout } = await run('python3', [HERE, verb, JSON.stringify(args)], { env: this.env, cwd: join(root, 'app'), maxBuffer: 1 << 25 });
    return JSON.parse(stdout.trim().split('\n').at(-1)!) as T;
  }

  /** A step of the move, as sminos answers it. */
  step(name: string, ...args: unknown[]): Promise<Record<string, unknown>> {
    return this.py('step', name, ...args);
  }

  async endpointUp(): Promise<void> {
    const deps = { home: Promise.resolve(this.env.SMINOS_HOME!), shell: knownShell(this.env), env: { MAWS_SMINOS_CLI: join(TREE!, 'bin/sminos') }, configHome: Promise.resolve(join(this.dir, 'h/.claude')) };
    const words = createWordsService(deps);
    const peers = createPeersListingService(deps);
    this.#stops.push(() => (words.stop(), peers.stop()));
    this.endpoint = createEndpoint({
      build: 'session-move',
      message: { on: true, door: words },
      projectsSource: { snapshot: () => ({ indexId: this.name, rows: [], statements: [] }), restore: () => {}, onChange: () => () => {} }, // no folder declared: its record names what sminos holds
      fleet: { on: true, source: { fresh: () => peers.fresh(), channel: async () => ({ ok: false }), act: async () => ({ started: false }), doorSet: async () => ({ is: 'unknown' }) } },
    });
    await this.endpoint.start(this.services);
  }

  async endpointRestarted(): Promise<void> {
    await this.endpoint.stop();
    await this.endpointUp();
    await until(() => this.endpoint.hub.connected, `${this.name} on the hub again`);
  }

  async enrolled(): Promise<void> {
    await this.line.open();
    await this.endpointUp();
    const issued = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
    const code = encodeEnrollmentCodeV2({ hub: this.line.url, token: issued.token, roots: [await keyId(org.device.stepUp!.pub)], recoveryPub: org.recovery.pub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
    const enrolling = this.endpoint.cli('enroll', ['--name', this.name, '--wait', '30', '--json'], code);
    const key = await until(async () => {
      const response = await hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
      return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
    }, 'the posted key');
    await org.accept((s) => {
      s.machines.push({ name: this.name, ref: this.ref, pub: key.pub, owners: [org.admin] });
      s.machineNames.push({ name: this.name, ref: this.ref });
    });
    expect((await enrolling).code).toBe(0);
    await until(() => this.endpoint.hub.connected, 'the hub link’s welcome');
  }

  daemonUp(): void {
    const out = fs.openSync(join(this.dir, 'daemon.out'), 'a');
    this.#daemon = spawn('python3', [join(TREE!, 'skills/sminos/scripts/sminos_cli.py'), 'daemon', 'run', '--interval', '1'], { env: this.env, cwd: this.dir, stdio: ['ignore', out, out] });
  }

  async daemonDown(): Promise<void> {
    const child = this.#daemon;
    if (child === null || child.exitCode !== null) return;
    const gone = new Promise((done) => child.once('exit', done));
    child.kill('SIGTERM');
    await gone;
  }

  async stop(): Promise<void> {
    for (const file of fs.readdirSync(join(this.env.HOME!, '.claude/sessions'))) process.kill(Number(file.slice(0, -5)), 'SIGTERM');
    await this.daemonDown();
    await this.endpoint?.stop();
    for (const stop of this.#stops) stop();
    this.line.close();
  }

  logs(): string {
    const read = (path: string) => (fs.existsSync(path) ? fs.readFileSync(path, 'utf8').split('\n').slice(-40).join('\n') : '');
    return `--- ${this.name}: sminos\n${read(join(this.env.SMINOS_HOME!, 'daemon.log'))}\n${read(join(this.dir, 'daemon.out'))}\n--- ${this.name}: endpoint\n${this.services.lines.slice(-40).join('\n')}\n`;
  }

  // what is seen of a session

  heard(session: string): Promise<string[]> {
    return this.py('heard', session);
  }
  own(session: string): Promise<Array<[string, number, string]>> {
    return this.py('own', session);
  }
  knows(session: string): string | null {
    const ref = this.endpoint.rl10.cache.get(session)?.machine ?? null;
    return machines.find((m) => m.ref === ref)?.name ?? ref;
  }
  async lists(session: string): Promise<{ machine: string; local: boolean; state: string } | null> {
    const { out } = await this.py<{ out: string }>('cli', 'list', '--org', '--json');
    const rows = (JSON.parse(out) as Array<{ session: string; machine: string; local: boolean; state: string }>).filter((r) => r.session === session);
    expect(rows.length).toBeLessThan(2);
    return rows[0] ?? null;
  }
}

/** The machines whose endpoints list the session at the hub, and those whose Fleet View copies hold a record of it. */
async function shownAt(session: string): Promise<{ hub: string[]; fleet: string[] }> {
  const { listings } = (await (await hub.fetchAs(ADMIN, '/api/listings')).json()) as Listings;
  const at = listings.filter((l) => l.body.session === session).map((l) => machines.find((m) => m.ref === l.body.machine)!.name);
  const fleet: string[] = [];
  for (const m of machines) {
    const answer = await owner.appFetch(storeIndexPath(m.ref));
    if (answer.status !== 200) continue;
    for (const kind of (answer.body as StoreIndex).kinds) if (kind.form === 'whole' && kind.records.some((r) => r.id === session)) fleet.push(m.name);
  }
  return { hub: at, fleet };
}

/** A command of sminos on machine `m`, that must do. */
const cli = async (m: Machine, ...args: unknown[]) => expect(await m.py('cli', ...args)).toMatchObject({ code: 0 });

/** The messages sent so far, by the name of the session they went to. */
const sent: Array<{ to: string; text: string }> = [];
/** A message to a session, by its name or a channel's, from a session of machine `m`. */
async function say(m: Machine, note: string, to = '@mover'): Promise<void> {
  const text = `m-${sent.length + 1} from ${m.name}, ${note}.`;
  const { code, err } = await m.py<{ code: number; err: string }>('cli', 'say', '--to', to, text, { kw: true, sid: SENDERS[m.name] });
  if (code !== 0) throw new Error(`say (${note}): ${code} ${err}`);
  sent.push({ to: to.split(/[@/]/).at(-1)!, text });
}
const SENDERS: Record<string, string> = {};

/** Every message sent to the session so far is in its conversation at `m`, once each. */
async function hasAll(m: Machine, session: string, name = 'mover'): Promise<void> {
  const mine = sent.filter(({ to }) => to === name).map(({ text }) => text);
  const missing = async () => ((got) => mine.filter((t) => !got.some((g) => g.includes(t))))(await m.heard(session));
  await until(async () => (await missing()).length === 0, `every message at ${m.name}`, 90_000, missing);
  const got = await m.heard(session);
  expect(mine.filter((t) => got.filter((g) => g.includes(t)).length !== 1)).toEqual([]);
  said(`${name} has read each of its ${mine.length} messages once`);
}

/** The endpoint of the machine a session leaves holds its row until it knows the hub took the move: X1's order. */
function rowKeptUntilTaken(m: Machine, session: string): () => void {
  let early = false;
  const timer = setInterval(() => (early ||= m.endpoint.rl10.members.get(session) === null && !m.endpoint.rl10.cache.away(session)), 10);
  return () => (clearInterval(timer), expect(early).toBe(false), expect(m.endpoint.rl10.members.get(session)).toBeNull());
}

/** The messages of the session the owner reads on machine `m`'s copy. */
async function ownerReads(m: Machine): Promise<string[]> {
  const index = (await owner.appFetch(storeIndexPath(m.ref))).body as StoreIndex;
  const words: string[] = [];
  for (const kind of index.kinds) {
    for (const stream of kind.form === 'streams' ? kind.streams : []) {
      const read = await owner.appFetch(storeStreamPath(m.ref, { kind: 'message', project: stream.project, writer: stream.writer, after: 0 }));
      if (read.status === 200) for (const { body } of (read.body as { records: StoreRead[] }).records) words.push(String(body.text ?? (body.reply as { text: string }).text));
    }
  }
  return words;
}

/** The owner answers a message on machine `m`'s copy, as the hosted page does; what became of it. */
async function ownerReplies(m: Machine, session: string, text: string): Promise<PressFate> {
  const line = { v: 1 as const, key: uuid(), act: 'reply' as const, session, text };
  const press = await owner.press('browser', m.ref, { kind: 'message', record: null, bound: null, bytes: [], lines: [line] as never });
  expect((await owner.send('browser', press)).status).toBe(201);
  return until(async () => {
    const { fate } = (await owner.fate('browser', m.ref, press.key)).body as { fate: PressFate };
    return 'receipt' in fate || 'refusal' in fate || 'end' in fate ? fate : null;
  }, 'the reply answered');
}

/** The steps of a move in the mover's order; `during` runs at each point it names. */
async function move(session: string, op: string, a: Machine, b: Machine, during: (point: 'held' | 'stopped' | 'committed' | 'given') => Promise<void> = async () => {}, { name = 'mover', ref = b.ref } = {}): Promise<() => void> {
  const talk = (m: Machine) => join(m.env.HOME!, '.claude/projects/p-work', `${session}.jsonl`);
  const ok = (answer: Record<string, unknown>) => (expect(answer).not.toHaveProperty('refused'), answer);
  ok(await a.step('hold', session, op, { machine: b.name, ref }));
  await during('held');
  await a.py('closed', session);
  ok(await a.step('export', session, op));
  await during('stopped');
  fs.cpSync(join(a.env.SMINOS_HOME!, 'moves', op, 'home'), join(b.env.SMINOS_HOME!, 'moves', op, 'home'), { recursive: true });
  fs.copyFileSync(talk(a), talk(b));
  ok(await b.step('install', session, op));
  await b.py('opened', session, name);
  await during('committed');
  const kept = join(a.env.SMINOS_HOME!, 'moved', session, op);
  fs.mkdirSync(kept, { recursive: true });
  fs.renameSync(talk(a), join(kept, `${session}.jsonl`));
  const rowKept = rowKeptUntilTaken(a, session);
  said(`transfer: ${JSON.stringify(ok(await a.step('transfer', session, op)))}`);
  await during('given');
  ok(await b.step('arrived', session, op, false));
  said(`arrived: ${JSON.stringify(ok(await b.step('arrived', session, op)))}`);
  return rowKept;
}

/** The move is whole everywhere: the hub took it, `b` speaks for the session and is the one machine that shows it. */
async function settled(session: string, op: string, a: Machine, b: Machine, home: number, rowKept: () => void): Promise<void> {
  const at = Date.now();
  await until(async () => (await a.step('transferred', session, op)).state === 'taken', 'the hub taking the move', 90_000);
  said(`the move taken after ${Date.now() - at} ms`);
  await until(() => a.endpoint.rl10.members.get(session) === null, `the session's row gone at ${a.name}`);
  rowKept();
  await until(async () => (await b.own(session)).some(([kind, h, state]) => kind === 'joined' && h === home && state === 'taken'), `${b.name}'s joined taken`, 60_000, () => b.own(session));
  await until(() => machines.every((m) => m.knows(session) === (m === b ? null : b.name)), `every endpoint having it at ${b.name}`, 60_000, () => machines.map((m) => [m.name, m.knows(session)]));
  for (const m of machines) await until(async () => ((row) => row?.machine === b.name && row.local === (m === b))(await m.lists(session)), `${m.name}'s sminos listing it at ${b.name}`);
  await until(async () => JSON.stringify(await shownAt(session)) === JSON.stringify({ hub: [b.name], fleet: [b.name] }), 'one machine showing it', 60_000, () => shownAt(session));
  said(`its events there: ${JSON.stringify(await b.own(session))}`);
  expect((await b.own(session)).findLast(([kind]) => kind === 'state')).toEqual(['state', home, 'taken']);
  said(`all of it settled after ${Date.now() - at} ms`);
}

describe.skipIf(TREE === undefined)('a session moved, with the real sminos', () => {
  let a: Machine;
  let b: Machine;
  let c: Machine;
  const S = uuid();

  beforeAll(async () => {
    root = fs.realpathSync(fs.mkdtempSync('/tmp/mv-')); // short: a socket's path is at most 104 bytes
    const app = join(root, 'app');
    fs.mkdirSync(app);
    fs.writeFileSync(join(app, '.smns'), JSON.stringify({ project: PROJECT, name: 'app', remote: '', hub: { org: ORG } }));
    await run('git', ['init', '-q', app]);
    ({ hub, stop: stopHub } = await startMiniflareHub({ store: { sites: ['site.test'] } }));
    org = await TestOrg.root(hub);
    owner = await StoreMember.owner(org);
    expect((await owner.signIn()).status).toBe(200);
    for (const name of ['mv-a', 'mv-b', 'mv-c']) {
      const m = new Machine(name);
      machines.push(m);
      await m.enrolled();
    }
    [a, b, c] = machines as [Machine, Machine, Machine];
    for (const m of machines) {
      m.daemonUp();
      await until(() => fs.existsSync(join(m.env.SMINOS_HOME!, 'daemon/identity.json')), `${m.name}'s sminos cut over`);
      SENDERS[m.name] = uuid();
      await m.py('opened', SENDERS[m.name], `sender-${m.name.at(-1)}`);
    }
    await a.py('opened', S, 'mover');
    for (const m of machines) for (const s of [S, ...Object.values(SENDERS)]) await until(async () => (await m.lists(s)) !== null, `${m.name} listing ${s}`);
    await cli(a, 'channel', 'create', 'desk', S);
    await until(async () => (await c.py<{ out: string }>('cli', 'list', '--channel', 'desk', '--json')).out.includes(S), `the channel at ${c.name}`);
  }, 180_000);
  afterAll(async () => {
    for (const m of machines) await m.stop();
    await stopHub?.();
    if (process.env.MAWS_RIG_KEEP === undefined) fs.rmSync(root, { recursive: true, force: true });
    else said(`kept: ${root}`);
  }, 60_000);

  const shown = () => onTestFailed(() => void process.stdout.write(machines.map((m) => m.logs()).join('')));

  it('is known everywhere at the machine it was opened on, and may move', async () => {
    shown();
    for (const m of machines) await until(async () => (await m.lists(S))?.machine === a.name, `${m.name} listing it`, 90_000);
    for (const m of machines) await say(m, 'before the move');
    await say(c, 'before the move, by the channel', '@desk/mover');
    await hasAll(a, S);
    expect(await a.py('told', S, 'Written at the first home.')).toMatchObject({ code: 0 });
    await until(async () => (await ownerReads(a)).includes('Written at the first home.'), 'its message to the owner on the hosted copy');
    const check = await a.step('check', S, { machine: b.name, ref: b.ref });
    said(`check: ${JSON.stringify(check)}`);
    expect(check.refuse).toEqual([]);
    const there = await b.step('check_there', check.facts);
    expect(there.refuse).toEqual([]);
    for (const m of machines) expect(await m.py('org')).toMatchObject({ hub_connected: true, hub_takes_moved: true });
  }, 240_000);

  it('goes there with every message from three machines read once, and speaks from there', async () => {
    shown();
    const rowKept = await move(S, 'op-1', a, b, async (point) => {
      for (const m of machines) await say(m, point);
      await say(c, `${point}, by the channel`, '@desk/mover');
    });
    for (const m of machines) await say(m, 'right after');
    await settled(S, 'op-1', a, b, 1, rowKept);
    for (const m of machines) await say(m, 'at its new home');
    await say(c, 'at its new home, by the channel', '@desk/mover');
    await hasAll(b, S);
    const own = await b.own(S);
    expect(own.map(([kind]) => kind)).toContain('channels');
    expect(own.filter(([, , state]) => state !== 'taken')).toEqual([]);
  }, 300_000);

  it('hears its owner answer there what it wrote before it moved', async () => {
    shown();
    expect(await ownerReplies(a, S, 'About what you wrote at your first home.')).toMatchObject({ receipt: { verdict: 'applied' } });
    await until(async () => (await b.heard(S)).some((t) => t.includes('About what you wrote at your first home.')), 'the owner’s words at the new home');
    expect((await b.heard(S)).filter((t) => t.includes('About what you wrote')).length).toBe(1);
  }, 180_000);

  it('writes to its owner from there, on that machine’s copy alone', async () => {
    shown();
    expect(await b.py('told', S, 'Written at the second home.')).toMatchObject({ code: 0 });
    await until(async () => (await ownerReads(b)).includes('Written at the second home.'), 'what it writes there on that machine’s copy');
    expect(await ownerReads(b)).not.toContain('Written at the first home.');
  }, 180_000);

  it('is known at its home by endpoints started again, and by one that lost its cache', async () => {
    shown();

    for (const m of machines) {
      await m.endpoint.stop();
      if (m === c) for (const f of fs.readdirSync(c.services.machine.stateDir, { recursive: true, encoding: 'utf8' })) if (f.endsWith('cache.json')) fs.rmSync(join(c.services.machine.stateDir, f));
      await m.endpointUp();
    }
    for (const m of machines) await until(() => m.endpoint.hub.connected && m.knows(S) === (m === b ? null : b.name), `${m.name} having it at ${b.name}`, 60_000, () => m.knows(S));
    for (const m of machines) await say(m, 'after the endpoints began again');
    await hasAll(b, S);
  }, 180_000);

  it('goes back while the machine it leaves hears nothing of the hub, then loses it', async () => {
    shown();
    const rowKept = await move(S, 'op-2', b, a, async (point) => {
      if (point === 'committed') b.line.set('deaf'); // its `moved` arrives, and no word of that comes back
      if (point === 'given') for (const m of [a, c]) await say(m, 'to a machine cut off');
    });
    await sleep(4_000);
    b.line.set('cut');
    for (const m of machines) await say(m, 'the hub away from one');
    await sleep(8_000);
    expect(await b.step('transferred', S, 'op-2')).toMatchObject({ state: 'waiting' });
    said(`while cut, the giver lists it: ${JSON.stringify(await b.lists(S))}`);
    b.line.set('up');
    await settled(S, 'op-2', b, a, 2, rowKept);
    for (const m of machines) await say(m, 'home again');
    await hasAll(a, S);
  }, 300_000);

  it('writes to its owner at the first home again, and nothing it wrote elsewhere a second time', async () => {
    shown();
    expect(await a.py('told', S, 'Written at home again.')).toMatchObject({ code: 0 });
    await until(async () => (await ownerReads(a)).includes('Written at home again.'), 'what it writes there on that machine’s copy');
    expect(await ownerReads(a)).not.toContain('Written at the second home.');
  }, 180_000);

  it('goes on to a third machine across a hub that restarts and lines cut on both sides', async () => {
    shown();
    const rowKept = await move(S, 'op-3', a, c, async (point) => {
      if (point === 'stopped') for (const m of [a, c]) m.line.set('cut');
      if (point === 'given') for (const m of machines) await say(m, 'both ends cut off');
    });
    await hub.restart();
    await sleep(5_000);
    expect(await a.step('transferred', S, 'op-3')).toMatchObject({ state: 'waiting' });
    c.line.set('up');
    await sleep(5_000);
    expect((await c.own(S)).filter(([, home]) => home === 3).map(([, , state]) => state)).not.toContain('refused'); // it waits for the word that made it its home
    a.line.set('up');
    await settled(S, 'op-3', a, c, 3, rowKept);
    for (const m of machines) await say(m, 'at the third machine');
    await hasAll(c, S);
  }, 300_000);

  it('that the hub refuses to hand over works on, shown where it was, until its `moved` is taken after all', async () => {
    shown();
    const X = uuid();
    await a.py('opened', X, 'other');
    await cli(a, 'channel', 'add', 'desk', X);
    await until(async () => (await a.step('check', X, { machine: b.name, ref: b.ref })).refuse?.toString() === '', 'the second session ready to move', 60_000, () => a.own(X));
    // The hub knows no active machine by this ref, as where the machine left the org between the check and the commit.
    const rowKept = await move(X, 'op-x', a, b, async (point) => (point === 'given' ? say(c, 'as it is handed over', '@other') : undefined), { name: 'other', ref: 'AAAAAAAAAAAAAAAAAAAAAA' });
    const answer = await until(async () => ((got) => (got.state === 'refused' ? got : null))(await a.step('transferred', X, 'op-x')), 'the refusal', 60_000, () => a.own(X));
    said(`refused: ${JSON.stringify(answer)}`);
    // What the mover does then (sminos_move_worker's `hub`): the new home speaks anyway, and is not heard.
    expect(await b.step('let_up', X, 'op-x')).toEqual({ up: true });
    await until(async () => (await b.own(X)).some(([kind, home, state]) => kind === 'joined' && home === 1 && state === 'refused'), 'the new home’s joined withheld', 60_000, () => b.own(X));
    for (const m of [a, b, c]) await say(m, 'while the hub has it where it was', '@other');
    await hasAll(b, X, 'other');
    expect([b.knows(X), c.knows(X)]).toEqual([a.name, a.name]);
    // Each machine tells of what runs or stands there, so its owner has it on both until the giver is let go.
    await until(async () => JSON.stringify(await shownAt(X).then(({ hub: at, fleet }) => [at.toSorted(), fleet.toSorted()])) === JSON.stringify([[a.name, b.name], [a.name, b.name]]), 'both machines telling of it', 60_000, () => shownAt(X));
    said(`meanwhile listed: ${JSON.stringify(await Promise.all(machines.map(async (m) => [m.name, (await m.lists(X))?.machine])))}`);
    await a.py('aim', X, b.ref);
    await a.step('transfer', X, 'op-x');
    await settled(X, 'op-x', a, b, 1, rowKept);
    await until(async () => (await b.own(X)).some(([kind, home, state]) => kind === 'channels' && home === 1 && state === 'taken'), 'its channels said again', 60_000, () => b.own(X));
    await say(c, 'handed over after all', '@other');
    await say(a, 'handed over after all, by the channel', '@desk/other');
    await hasAll(b, X, 'other');
  }, 300_000);
});
