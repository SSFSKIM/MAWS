// A session moved between machines, whole (docs/doperpowers/plans/2026-12-27-session-transfer.md): three enrolled
// endpoints on desk-hub's Worker in Miniflare, a sminos on each one's RL10 socket. The machine a session is bound to
// gives it away with `moved`; the hub and every endpoint then take it from the new machine alone, its audience holding,
// back again and on to a third; a cache read back from the log comes to what the live ones came to.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { streamWriter } from 'org-protocol';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Endpoint } from '../../src/endpoint';
import { fakeServices, type FakeServices } from './fake-services';
import { startHubScene, until, uuid, type HubScene } from './hub-scene';
import { FakeSminos, type Frame } from './rl10/fake-sminos';

const PROJECT = '7d2e0b9f-4c3a-4d6f-8a83-000000000001';
type Event = Record<string, unknown> & { writer: string; seq: number };

/** One machine: its endpoint and the sminos on it, whose log holds what it wrote and what came down. */
class Machine {
  sminos!: FakeSminos;
  readonly log = new Map<string, Event>();
  readonly #seqs = new Map<string, number>();
  #read = 0;

  constructor(
    readonly name: string,
    readonly services: FakeServices,
    readonly endpoint: Endpoint,
  ) {}

  get ref(): string {
    return this.services.machine.ref;
  }

  async connect(capabilities = ['audience', 'moved']): Promise<Frame> {
    this.sminos?.close();
    const path = join(this.services.machine.stateDir, 'rl10.json');
    await until(() => fs.existsSync(path), 'rl10.json');
    const info = JSON.parse(fs.readFileSync(path, 'utf8')) as { socket: string; token: string };
    const sminos = await FakeSminos.open(info.socket);
    [this.sminos, this.#read] = [sminos, 0];
    this.sminos.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities, token: info.token, sminos: { version: 'move' }, policy: { read_only: false, ceiling: 'settings' } });
    const welcome = await this.sminos.next((f) => f.t === 'welcome', 'the welcome');
    this.sminos.send({ t: 'hello', project: PROJECT, name: 'maws', have: Object.fromEntries(this.#seqs) });
    return welcome;
  }

  /** Takes in what came down, and answers each `snapshots?` from the log: what sminos does between two frames. */
  turn(): void {
    for (; this.#read < this.sminos.received.length; this.#read++) {
      const frame = this.sminos.received[this.#read];
      if (frame.t === 'events') for (const { event } of frame.events as Array<{ event: Event }>) this.log.set(`${event.writer}:${event.seq}`, event);
      // The hub link can drop between a write and its upload. Replay our log from the position the endpoint asks for.
      if (frame.t === 'resend' && frame.project === PROJECT && this.#seqs.has(frame.writer as string)) {
        const events = [...this.log.values()].filter((e) => e.writer === frame.writer && e.seq >= (frame.from as number));
        this.sminos.send({ t: 'events', project: PROJECT, events });
      }
      if (frame.t === 'snapshots?') {
        const events = [...this.log.values()].filter((e) => (e.writer.startsWith(`${this.name}/`) ? e.kind === 'moved' : ['joined', 'state', 'moved'].includes(e.kind as string)));
        this.sminos.send({ t: 'snapshots', id: frame.id, project: PROJECT, events, next: null, done: true });
      }
    }
  }

  member(session: string, record: Record<string, unknown> = {}): void {
    this.sminos.send({ t: 'member', session, alias: 'mover', project: PROJECT, lane: 'A', state: 'idle', cwd: '/w', owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' }, ...record });
  }

  gone(session: string): void {
    this.sminos.send({ t: 'member', session, gone: true });
  }

  /** Writes and uploads events of `session`, in the stream of `audience` when it has one; the last one's position. */
  async write(session: string, audience: string[] | null, ...events: Array<Record<string, unknown>>): Promise<string> {
    const base = `${this.name}/${session}`;
    const writer = audience === null ? base : streamWriter(base, audience);
    const written = events.map((fields) => {
      const seq = (this.#seqs.get(writer) ?? 0) + 1;
      this.#seqs.set(writer, seq);
      const event = { ts: new Date().toISOString(), writer, seq, session, alias: 'mover', ...fields } as unknown as Event;
      this.log.set(`${writer}:${seq}`, event);
      return event;
    });
    this.sminos.send({ t: 'events', project: PROJECT, events: written });
    const last = written.at(-1)!;
    return `${last.writer}:${last.seq}`;
  }

  /** Resolves once the hub's `have` says it took this position: what sminos asks with a `hello` before it stops the session. */
  taken(at: string): Promise<unknown> {
    const [writer, seq] = [at.slice(0, at.lastIndexOf(':')), Number(at.slice(at.lastIndexOf(':') + 1))];
    return until(() => {
      const have = this.sminos.received.filter((f) => f.t === 'have').at(-1) as { have: Record<string, number>; withheld?: Record<string, Array<number | [number, number]>> } | undefined;
      if ((have?.have[writer] ?? 0) >= seq) return !(have!.withheld?.[writer] ?? []).some((r) => (typeof r === 'number' ? r === seq : r[0] <= seq && seq <= r[1]));
      this.sminos.send({ t: 'hello', project: PROJECT, name: 'maws', have: Object.fromEntries(this.#seqs) });
      return false;
    }, `the hub taking ${at}`);
  }

  /** The hub's refusal of a position, once it came. */
  refused(at: string): Promise<unknown> {
    return until(() => {
      const found = this.sminos.received.find((f) => f.t === 'refused' && `${(f.refusal as Event).writer}:${(f.refusal as Event).seq}` === at);
      return found === undefined ? null : (found.refusal as { reason: string }).reason;
    }, `the refusal of ${at}`);
  }

  knows(session: string) {
    return this.endpoint.rl10.cache.get(session);
  }
}

let scene: HubScene;
let a: Machine;
let b: Machine;
let c: Machine;
let turning: ReturnType<typeof setInterval>;

beforeAll(async () => {
  scene = await startHubScene();
  const machine = async (name: string) => {
    const services = fakeServices();
    const made = new Machine(name, services, await scene.enrolled(services, name, {}));
    return made;
  };
  [a, b, c] = [await machine('mac-a'), await machine('mac-b'), await machine('mac-c')];
  for (const m of [a, b, c]) await until(() => m.endpoint.status().stateVersion === scene.chain.at(-1)!.state.version, `${m.name} on the newest head`);
}, 90_000);
afterAll(async () => {
  clearInterval(turning);
  for (const m of [a, b, c]) m?.sminos?.close();
  await scene?.stop();
});

const moved = (to: Machine, home: number) => ({ kind: 'moved', thread: 't-1', home, to: { machine: to.name, ref: to.ref }, op: `op-${home}` });

it('tells a sminos that moves sessions whether this endpoint and its hub take `moved`, and any other nothing', async () => {
  expect((await a.connect(['audience'])).capabilities).not.toContain('moved');
  expect((await a.sminos.next((f) => f.t === 'org', 'the org')).hub_takes_moved).toBeUndefined();
  for (const m of [a, b, c]) {
    expect(((await m.connect()).capabilities as string[]).at(-1)).toBe('moved');
    expect((await m.sminos.next((f) => f.t === 'org', 'the org')).hub_takes_moved).toBe(true);
  }
  turning = setInterval(() => [a, b, c].forEach((m) => m.turn()), 10);
  await until(() => [a, b, c].every((m) => m.endpoint.rl10.cache.doneWithMoves(PROJECT)), 'every cache read back with its moves');
});

it('moves a private session there, back and on; each endpoint follows, and nobody else can take it', async () => {
  const S = uuid();
  const mine = [scene.A];
  const record = { access: 'private', policyRev: 3 };
  a.member(S, record);
  await a.sminos.next((f) => f.t === 'audience' && f.session === S, 'the session’s audience at A');
  const rows = { kind: 'joined' };
  await a.write(S, mine, rows, { kind: 'state', state: 'idle' });
  await until(() => c.knows(S)?.machine === a.ref && b.knows(S)?.machine === a.ref, 'the session at A, seen from B and C');

  // Before the move B may write nothing of it: neither a snapshot nor the move itself.
  b.member(S, record);
  await b.sminos.next((f) => f.t === 'audience' && f.session === S, 'the session’s audience at B');
  expect(await b.refused(await b.write(S, mine, rows))).toBe('not-reachable');
  expect(await b.refused(await b.write(S, mine, moved(b, 1)))).toBe('not-reachable');
  expect(c.knows(S)?.machine).toBe(a.ref);

  // A gives it away: signed at the record's policyRev, and local no more once the record is gone.
  const given = await a.write(S, mine, moved(b, 1));
  await until(() => c.knows(S)?.machine === b.ref, 'C following the move');
  expect(await until(() => c.log.get(given), 'the move in C’s log')).toMatchObject({ kind: 'moved', policyRev: 3, audience: mine, to: { machine: 'mac-b', ref: b.ref } });
  expect(c.knows(S)).toMatchObject({ audience: mine, policyRev: 3 });
  await a.taken(given);
  expect(a.knows(S)?.machine).toBe(b.ref);
  a.gone(S);
  expect(a.knows(S)).toMatchObject({ audience: mine, policyRev: 3, owners: mine });
  expect(a.endpoint.rl10.cache.before(S, Number.MAX_SAFE_INTEGER)).toBeUndefined();
  expect(b.knows(S)).toBeNull();

  // B speaks for it from here on: listed at the next revision, for A and C alike.
  b.member(S, { access: 'listed', policyRev: 4 });
  await b.sminos.next((f) => f.t === 'audience' && f.session === S && f.policyRev === 4, 'the new revision at B');
  const at4 = await b.write(S, null, { ...rows, home: 1 });
  for (const m of [a, c]) {
    await until(() => m.knows(S)?.policyRev === 4, `${m.name} taking B's snapshot`);
    expect(m.knows(S)).toMatchObject({ machine: b.ref, audience: null });
    expect(await m.sminos.next((f) => f.t === 'audience' && f.session === S && f.policyRev === 4, `B's audience told to ${m.name}`)).toMatchObject({ members: null });
  }
  expect(await until(() => c.log.get(at4), 'B’s snapshot in C’s log')).toMatchObject({ kind: 'joined', home: 1 });
  // A's own snapshots of it are a foreign machine's now.
  expect(await a.refused(await a.write(S, null, { kind: 'state', state: 'idle' }))).toBe('not-reachable');

  // Back to A, whose writer goes on, and on to C.
  await b.taken(await b.write(S, null, moved(a, 2)));
  await until(() => a.knows(S) === null && c.knows(S)?.machine === a.ref, 'the session back at A');
  b.gone(S);
  a.member(S, { access: 'listed', policyRev: 4 });
  await a.taken(await a.write(S, null, { ...rows, home: 2 }, moved(c, 3)));
  // Its row left out of a restatement, as one of a sminos that was away while the row went.
  await a.connect();
  a.sminos.send({ t: 'restated' });
  expect(await a.sminos.next((f) => f.t === 'audience' && f.session === S, 'what A is told of it once its row is gone')).toMatchObject({ members: null, policyRev: 4 });
  await until(() => [a, b].every((m) => m.knows(S)?.machine === c.ref) && c.knows(S) === null, 'the session at C');
  c.member(S, { access: 'listed', policyRev: 5 });
  await c.write(S, null, { ...rows, home: 3 });
  await until(() => [a, b].every((m) => m.knows(S)?.policyRev === 5), 'C speaking for it');

  // Every cache lost: read back from what each sminos stored, each comes to the same.
  const live = [a, b, c].map((m) => m.knows(S));
  for (const m of [a, b, c]) {
    fs.rmSync(join(m.services.machine.stateDir, 'policy', 'cache.json'));
    m.endpoint.rl10.cache.forget();
    expect(m.knows(S)).toBeNull();
    await m.connect();
  }
  await until(() => [a, b, c].every((m) => m.endpoint.rl10.cache.doneWithMoves(PROJECT)), 'every cache read back');
  expect([a, b, c].map((m) => m.knows(S))).toEqual(live);
}, 60_000);

it('reads its projects back once more when a sminos that sends `moved` follows one that did not', async () => {
  const lost = join(c.services.machine.stateDir, 'policy', 'cache.json');
  fs.rmSync(lost);
  c.endpoint.rl10.cache.forget();
  await c.connect(['audience']);
  const { cache } = c.endpoint.rl10;
  await until(() => cache.done(PROJECT), 'the first reading');
  expect(cache.doneWithMoves(PROJECT)).toBe(false);
  await c.connect();
  await until(() => cache.doneWithMoves(PROJECT), 'the second');
});
