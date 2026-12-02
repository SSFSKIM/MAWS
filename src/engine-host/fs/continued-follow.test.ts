// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §4 and M3): the transcript across the seam.
// A follower counts its conversation as run while its successor is: by the registry's own pair, by its binding's
// `runsAs`, and by the `continued-in` row its own transcript ends with; and the host's readers find what the move left
// in the old session's folder.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { statSync } from 'node:fs';
import { appendFile, cp, rm, symlink, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, AppSessionId, EventId, SessionId } from '@shared/graph/ids';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { validateEventPayload } from '@shared/ipc/validate';
import type { JobState } from '@shared/wire/store';
import { BG_MOVES, conversationRows, recordedMove } from '../../../test/support/bg-move';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { StoreFixture } from '../../../test/support/store-fixture';
import { ChainFollower, type FollowerEvent, type LastWord } from './chain-follower';
import { FsFileReader } from './follow';
import { FsService } from './service';
import { DEBOUNCE_MS, SETTLE_MS, type WatchFn } from './watcher';

const X = '4bdcf0aa-38c7-44c1-b663-ae13640302dd' as SessionId;
const Y = '37b56526-de2c-47fe-8a32-250a2a2166a2' as SessionId;
const OTHER = '9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d' as SessionId;
const at = (n: number) => `2026-12-01T10:00:${String(n).padStart(2, '0')}.000Z`;
const line = (record: object) => JSON.stringify(record) + '\n';
const row = (fields: object) => line({ sessionId: X, cwd: '/work/demo', entrypoint: 'cli', isSidechain: false, ...fields });
// One turn whose prompt was taken and whose reply never came: the shape a move leaves when a streamed reply was cut off
const OPEN_TURN = [
  row({ type: 'user', uuid: 'u1', parentUuid: null, timestamp: at(0), message: { role: 'user', content: 'Count the files.' } }),
  row({ type: 'attachment', uuid: 'att1', parentUuid: 'u1', timestamp: at(1), attachment: { type: 'session_cron_carry', tasks: [] } }),
].join('');
const continuedIn = (sessionId: SessionId, successor: SessionId) => line({ type: 'continued-in', timestamp: at(2), sessionId, continuedInSessionId: successor });
const costState = line({ type: 'cost-state', sessionId: X, totalCostUSD: 0 });

function collect() {
  const received: FollowerEvent[] = [];
  const exits = () => received.flatMap((e) => (e.t === 'events' ? e.events : [])).filter((e: SessionEvent) => e.kind === 'process.exited');
  return { sink: (e: FollowerEvent) => void received.push(e), exits };
}

describe('a follower counts its conversation as run while its successor is', () => {
  it('asks about the successor its transcript ends with, and supplies no exit while it is run; once it is not, one', async () => {
    const asked: LastWord[] = [];
    const run = { successor: true };
    const out = collect();
    const follower = new ChainFollower(new MemoryFileReader(OPEN_TURN + continuedIn(X, Y) + costState), X, null, out.sink, {
      runs: (word) => {
        asked.push(word);
        return word.successor === Y && run.successor;
      },
    });
    await follower.start();
    expect(asked.at(-1)).toEqual({ successor: Y, diverged: new Set() }); // bookkeeping rows after the row do not take it back
    expect(follower.successor()).toBe(Y);
    expect(out.exits()).toEqual([]);
    run.successor = false;
    await follower.refold();
    expect(out.exits()).toHaveLength(1);
    await follower.refold();
    expect(out.exits()).toHaveLength(1);
  });

  it('a conversation row after the row: the row names nothing, and the exit is supplied', async () => {
    const asked: LastWord[] = [];
    const out = collect();
    const resumed = row({ type: 'user', uuid: 'u2', parentUuid: 'att1', timestamp: at(3), message: { role: 'user', content: 'Again.' } });
    const follower = new ChainFollower(new MemoryFileReader(OPEN_TURN + continuedIn(X, Y) + resumed), X, null, out.sink, {
      runs: (word) => {
        asked.push(word);
        return word.successor !== null;
      },
    });
    await follower.start();
    expect(asked).toEqual([{ successor: null, diverged: new Set([Y]) }]);
    expect(follower.successor()).toBeNull();
    expect(out.exits()).toHaveLength(1);
  });

  it('a row written under another session’s id, or naming its own, names nothing', async () => {
    for (const text of [continuedIn(OTHER, Y), continuedIn(X, X)]) {
      const out = collect();
      const follower = new ChainFollower(new MemoryFileReader(OPEN_TURN + text), X, null, out.sink, { runs: (word) => word.successor !== null });
      await follower.start();
      expect(follower.successor()).toBeNull();
      expect(out.exits()).toHaveLength(1);
    }
  });

  it('the row read on a later poke counts from then on', async () => {
    const reader = new MemoryFileReader(OPEN_TURN);
    const out = collect();
    const run = { own: true };
    const follower = new ChainFollower(reader, X, null, out.sink, { runs: (word) => run.own || word.successor === Y });
    await follower.start();
    expect(follower.successor()).toBeNull();
    reader.append(continuedIn(X, Y));
    await follower.poke();
    run.own = false; // the terminal's process goes after writing the row (`/background`)
    await follower.refold();
    expect(follower.successor()).toBe(Y);
    expect(out.exits()).toEqual([]);
  });

  it('with no `runs`, the live holders decide as before', async () => {
    const out = collect();
    const follower = new ChainFollower(new MemoryFileReader(OPEN_TURN + continuedIn(X, Y)), X, null, out.sink, { holders: () => 0 });
    await follower.start();
    expect(out.exits()).toHaveLength(1);
  });
});

// The move's fixtures (M0): the old session's transcript and its successor's, as the engine wrote them.
const SETS = ['plain', 'busy-stream', 'busy-tool', 'busy-wait', 'agent', 'sidecars', 'slash'] as const;
async function backfill(path: string, sessionId: SessionId, runs: boolean): Promise<SessionEvent[]> {
  const out: FollowerEvent[] = [];
  const follower = new ChainFollower(new MemoryFileReader(readFileSync(path)), sessionId, null, (e) => void out.push(e), { runs: () => runs });
  await follower.start();
  return out.flatMap((e) => (e.t === 'events' ? e.events : []));
}

describe('identity over the copy (M0’s fixtures)', () => {
  it.each(SETS)('%s: every event of the old transcript’s backfill with a record’s id is given again by the successor’s, equal but for the session id', async (set) => {
    const { x, y, transcript } = recordedMove(set);
    const old = await backfill(transcript(x), x, false);
    const next = await backfill(transcript(y), y, true);
    const uuids = new Set(conversationRows(transcript(x)).map((record) => record.uuid));
    const recordOf = (event: SessionEvent) => event.id.split('#')[0]!;
    const copied = old.filter((event) => uuids.has(recordOf(event)));
    expect(copied.length).toBeGreaterThan(0);
    const byId = new Map(next.map((event) => [event.id, event]));
    for (const event of copied) expect(byId.get(event.id), event.id).toEqual({ ...event, sessionId: y });
    // what Y's copied part gives that X's did not: its own start, keyed by its own id
    const copiedPart = next.filter((event) => uuids.has(recordOf(event)) || event.id.startsWith(`session:${y}:`));
    expect(copiedPart.filter((event) => !copied.some((o) => o.id === event.id)).map((event) => event.id)).toEqual([`session:${y}:started`]);
  });
});

// The engine host across a move: its follows, its registry and its binding together, under a scratch config home.
// Records are written for live children (`/bin/sleep`), so liveness is the real rule.
describe('the engine host across a move', { timeout: 30_000 }, () => {
  const J = Y.slice(0, 8);
  const A1 = 'app-1' as AppSessionId;
  let fixture: StoreFixture;
  let emitted: { name: EventName; payload: unknown }[];
  let services: FsService[];
  const children: ReturnType<typeof spawn>[] = [];

  beforeEach(async () => {
    fixture = await StoreFixture.create();
    emitted = [];
    services = [];
  });
  afterEach(async () => {
    for (const service of services) service.stop();
    for (const child of children.splice(0)) child.kill('SIGKILL');
    await fixture.dispose();
  });

  const live = (): number => {
    const child = spawn('/bin/sleep', ['60'], { stdio: 'ignore' });
    children.push(child);
    return child.pid!;
  };
  const end = async (pid: number) => {
    const child = children.find((c) => c.pid === pid)!;
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGKILL');
    await exited;
    await fixture.removeRegistryRecord(pid);
  };
  const deafWatch: WatchFn = () => Object.assign(new EventEmitter(), { close: () => {} });
  // Every payload is checked against its X2 schema, as the host runtime would before posting it.
  const start = async (options: Partial<ConstructorParameters<typeof FsService>[0]> = {}) => {
    const service = new FsService({
      paths: fixture.paths,
      emit: (name, payload) => {
        const checked = validateEventPayload(name, payload);
        if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
        emitted.push({ name, payload });
        return true;
      },
      watch: deafWatch,
      ...options,
    });
    services.push(service);
    await service.start();
    return service;
  };
  const sessionEvents = (appSessionId = A1) =>
    emitted.flatMap(({ name, payload }) => (name === 'session.eventBatch' && (payload as EventPayload<'session.eventBatch'>).appSessionId === appSessionId ? (payload as EventPayload<'session.eventBatch'>).events : []));
  const exits = () => sessionEvents().filter((event) => event.kind === 'process.exited' && event.agentId === null);
  const told = <N extends EventName>(name: N) => emitted.filter((e) => e.name === name).map((e) => e.payload as EventPayload<N>);
  const holderOfY = () => told('fs.holderChanged').filter((e) => e.sessionId === Y).at(-1)?.holder.kind === 'background_job';
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const read = (service: FsService) => service.holdersNow({ sessionIds: null, directories: null }); // a fresh registry read
  const terminal = { kind: 'interactive', entrypoint: 'cli', cwd: '/work/demo' } as const;
  const workerOf = (sessionId: SessionId) => ({ sessionId, kind: 'bg', entrypoint: 'cli', cwd: '/work/demo', jobId: sessionId.slice(0, 8) });
  const jobOf = (sessionId: SessionId) => ({ sessionId, state: 'working', template: 'bg' });
  // a turn open, a background agent it started still running
  const RUNNING = [
    row({ type: 'user', uuid: 'u1', parentUuid: null, timestamp: at(0), message: { role: 'user', content: 'Start a helper.' } }),
    row({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', timestamp: at(1), message: { id: 'm1', role: 'assistant', model: 'example-model', content: [{ type: 'tool_use', id: 'toolu-1', name: 'Agent', input: { description: 'Helper', prompt: 'Read the notes', subagent_type: 'general-purpose', run_in_background: true } }] } }),
    row({ type: 'user', uuid: 'r1', parentUuid: 'a1', timestamp: at(2), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu-1', content: 'Async agent launched successfully.' }] }, toolUseResult: { status: 'async_launched' } }),
  ].map((text) => text.trimEnd());
  const followed = async (service: FsService, binding: Parameters<FsService['bind']>[0][number] = { sessionId: X, appSessionId: A1 }) => {
    await service.scan([]);
    await service.bind([binding]);
    await service.eventsSnapshot(A1, null);
    await expect.poll(() => told('fs.followState').some((s) => s.appSessionId === A1 && s.state === 'following'), { timeout: 5_000 }).toBe(true);
  };

  describe('no false exit', () => {
    it('the registry’s X → none with the pair held delivers no exit; the successor’s going, with nothing else running it, one', async () => {
      await fixture.addTranscript('/work/demo', X, RUNNING);
      const terminalPid = live();
      await fixture.addRegistryRecord(terminalPid, { sessionId: X, ...terminal });
      const service = await start();
      await followed(service);
      await fixture.addJob(J, jobOf(Y));
      await fixture.addRegistryRecord(terminalPid, { sessionId: X, ...terminal, parkedJobId: J }); // ←
      await read(service);
      expect(told('fs.continued')).toEqual([{ sessionId: X, successor: Y, jobId: J }]);
      const workerPid = live();
      await fixture.addRegistryRecord(workerPid, workerOf(Y));
      await read(service);
      await pause(300);
      expect(exits()).toEqual([]);
      // the worker stops before anyone prompts it: nothing runs the conversation any more
      await end(workerPid);
      await read(service);
      await expect.poll(() => exits().length, { timeout: 5_000 }).toBe(1);
      await read(service);
      await pause(300);
      expect(exits()).toHaveLength(1);
    });

    it('a fresh follow bound with runsAs, the worker live and no parked record: no exit at its backfill’s end; the successor’s going, one, once', async () => {
      await fixture.addTranscript('/work/demo', X, RUNNING);
      const workerPid = live();
      await fixture.addRegistryRecord(workerPid, workerOf(Y));
      const service = await start();
      await followed(service, { sessionId: X, appSessionId: A1, runsAs: Y });
      await pause(300);
      expect(exits()).toEqual([]);
      await end(workerPid);
      await read(service);
      await expect.poll(() => exits().length, { timeout: 5_000 }).toBe(1);
      await service.bind([{ sessionId: X, appSessionId: A1 }]); // the continuation undone: the binding loses runsAs
      await read(service);
      await pause(300);
      expect(exits()).toHaveLength(1);
    });
  });

  // The review of M3: what the pair lends X is the successor's running, which a resume of X ends. X resumed elsewhere,
  // written to past its row and exited, while the parked terminal and Y's worker both live: its own pane gets the exit.
  it('an old session resumed elsewhere, written past its row and exited while its pair is held: one exit', async () => {
    const path = await fixture.addTranscript('/work/demo', X, RUNNING);
    const terminalPid = live();
    await fixture.addRegistryRecord(terminalPid, { sessionId: X, ...terminal });
    const service = await start();
    await followed(service);
    await fixture.appendLines(path, [continuedIn(X, Y).trimEnd(), costState.trimEnd()]);
    await fixture.addJob(J, jobOf(Y));
    await fixture.addRegistryRecord(terminalPid, { sessionId: X, ...terminal, parkedJobId: J }); // ←
    const workerPid = live();
    await fixture.addRegistryRecord(workerPid, workerOf(Y));
    await read(service);
    expect(told('fs.continued')).toEqual([{ sessionId: X, successor: Y, jobId: J }]);
    await pause(300);
    expect(exits()).toEqual([]); // the pair held: X's conversation runs on in Y
    // `claude --resume X` in another terminal: a turn written past the row, then that process exits
    await fixture.appendLines(path, [
      row({ type: 'user', uuid: 'u7', parentUuid: 'r1', timestamp: at(7), message: { role: 'user', content: 'Resumed here.' } }).trimEnd(),
      row({ type: 'assistant', uuid: 'a7', parentUuid: 'u7', timestamp: at(8), message: { id: 'm7', role: 'assistant', model: 'example-model', content: [{ type: 'text', text: 'On my own now.' }] } }).trimEnd(),
      row({ type: 'system', subtype: 'turn_duration', uuid: 'd7', parentUuid: 'a7', durationMs: 5, timestamp: at(9) }).trimEnd(),
    ]);
    const resumedPid = live();
    await fixture.addRegistryRecord(resumedPid, { sessionId: X, ...terminal });
    await read(service);
    await expect.poll(() => sessionEvents().some((e) => e.id === 'd7'), { timeout: 5_000 }).toBe(true);
    await end(resumedPid);
    await read(service);
    await expect.poll(() => exits().length, { timeout: 5_000 }).toBe(1);
    expect(holderOfY()).toBe(true); // Y's worker and the parked terminal still live
  });

  // The second review of M3: a divergence is a fact about one edge. X resumed past its row to Y, then moved again (←)
  // from that resumed process: the registry holds the pair X → Z before X writes its new row (M0's order), and Z's
  // running is X's conversation's, while Y's, still held, is not.
  it('an old session resumed past its row to Y, then moved again before its new row: no exit while Z runs; Z gone, one, though Y runs', async () => {
    const Z = '5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f' as SessionId;
    const path = await fixture.addTranscript('/work/demo', X, RUNNING);
    const terminalPid = live();
    await fixture.addRegistryRecord(terminalPid, { sessionId: X, ...terminal });
    const service = await start();
    await followed(service);
    await fixture.appendLines(path, [continuedIn(X, Y).trimEnd(), costState.trimEnd()]);
    await fixture.addJob(J, jobOf(Y));
    await fixture.addRegistryRecord(terminalPid, { sessionId: X, ...terminal, parkedJobId: J }); // ←
    await fixture.addRegistryRecord(live(), workerOf(Y));
    await read(service);
    // `claude --resume X` in another terminal: a turn written past the row
    await fixture.appendLines(path, [
      row({ type: 'user', uuid: 'u7', parentUuid: 'r1', timestamp: at(7), message: { role: 'user', content: 'Resumed here.' } }).trimEnd(),
      row({ type: 'assistant', uuid: 'a7', parentUuid: 'u7', timestamp: at(8), message: { id: 'm7', role: 'assistant', model: 'example-model', content: [{ type: 'text', text: 'On my own now.' }] } }).trimEnd(),
      row({ type: 'system', subtype: 'turn_duration', uuid: 'd7', parentUuid: 'a7', durationMs: 5, timestamp: at(9) }).trimEnd(),
    ]);
    const resumedPid = live();
    await fixture.addRegistryRecord(resumedPid, { sessionId: X, ...terminal });
    await read(service);
    await expect.poll(() => sessionEvents().some((e) => e.id === 'd7'), { timeout: 5_000 }).toBe(true);
    // ← again from the resumed process: parked on Z's job, Z's worker registered, X's row naming Z not yet written
    await fixture.addJob(Z.slice(0, 8), jobOf(Z));
    await fixture.addRegistryRecord(resumedPid, { sessionId: X, ...terminal, parkedJobId: Z.slice(0, 8) });
    const zPid = live();
    await fixture.addRegistryRecord(zPid, workerOf(Z));
    await read(service);
    await expect.poll(() => told('fs.continued').some((c) => c.sessionId === X && c.successor === Z), { timeout: 5_000 }).toBe(true);
    await pause(300);
    expect(exits()).toEqual([]);
    // Z's worker stops: what still runs is Y, the edge X left
    await end(zPid);
    await read(service);
    await expect.poll(() => exits().length, { timeout: 5_000 }).toBe(1);
    expect(holderOfY()).toBe(true);
  });

  describe('a handoff the transcript alone shows', () => {
    // no parked record is ever read, no job state names Y, and no bind with runsAs comes: X's terminal exits after
    // writing the row, and the registry's X → none reaches the follower first
    const handoff = async (after: string[], worker: boolean) => {
      const path = await fixture.addTranscript('/work/demo', X, RUNNING);
      const terminalPid = live();
      await fixture.addRegistryRecord(terminalPid, { sessionId: X, ...terminal });
      const workerPid = worker ? live() : null;
      if (workerPid !== null) await fixture.addRegistryRecord(workerPid, workerOf(Y));
      const service = await start();
      await followed(service);
      await fixture.appendLines(path, [continuedIn(X, Y).trimEnd(), costState.trimEnd(), ...after]);
      await end(terminalPid);
      await read(service);
      return { service, workerPid };
    };

    it('the worker live: no exit; its going then, one', async () => {
      const { service, workerPid } = await handoff([], true);
      await pause(300);
      expect(exits()).toEqual([]);
      await end(workerPid!);
      await read(service);
      await expect.poll(() => exits().length, { timeout: 5_000 }).toBe(1);
    });

    it('the successor not run: one exit', async () => {
      await handoff([], false);
      await expect.poll(() => exits().length, { timeout: 5_000 }).toBe(1);
    });

    it('a conversation row after the row: one exit', async () => {
      await handoff([row({ type: 'user', uuid: 'u9', parentUuid: 'r1', timestamp: at(9), message: { role: 'user', content: 'Resumed here.' } }).trimEnd()], true);
      await expect.poll(() => exits().length, { timeout: 5_000 }).toBe(1);
    });
  });

  it('`/background` (M0’s slash set, played as the registry reads it): no exit when the terminal goes, nor when the worker registers', async () => {
    const { x, y, config } = recordedMove('slash');
    await cp(join(config, 'projects'), fixture.paths.projects, { recursive: true });
    const terminalPid = live();
    await fixture.addRegistryRecord(terminalPid, { sessionId: x, ...terminal });
    const service = await start();
    await service.scan([]);
    await service.bind([{ sessionId: x, appSessionId: A1 }]);
    await service.eventsSnapshot(A1, null);
    await expect.poll(() => told('fs.followState').some((s) => s.state === 'following'), { timeout: 5_000 }).toBe(true);
    await fixture.addJob(y.slice(0, 8), JSON.parse(readFileSync(join(config, 'jobs', y.slice(0, 8), 'state.json'), 'utf8')) as Partial<JobState>);
    await end(terminalPid); // `/background` ends the terminal's process: its record goes, none is parked
    await read(service);
    expect(told('fs.holderChanged').filter((e) => e.sessionId === y).map((e) => e.holder)).toEqual([{ kind: 'background_job', pid: null, jobId: y.slice(0, 8) }]);
    expect(told('fs.continued')).toEqual([{ sessionId: x, successor: y, jobId: y.slice(0, 8) }]);
    const workerPid = live();
    await fixture.addRegistryRecord(workerPid, workerOf(y));
    await read(service);
    await pause(300);
    expect(exits()).toEqual([]);
    await end(workerPid); // positive control: nothing runs the conversation any more
    await read(service);
    await expect.poll(() => exits().length, { timeout: 5_000 }).toBe(1);
  });

  // The review of M3: the follow that is open when the bind moves the app id to Y is the one that carries Y's own turn
  // to its reader, with no read asked after the bind; and a tail-first read after it is answered from Y's end.
  it('the re-follow: the follow of X open when the bind names Y delivers Y’s prompt and reply; a tail-first read after it answers from Y’s end', async () => {
    const { x, y, transcript } = recordedMove('plain');
    await cp(join(BG_MOVES, 'plain/config/projects'), fixture.paths.projects, { recursive: true });
    const copied = new Set(conversationRows(transcript(x)).map((record) => record.uuid));
    const own = conversationRows(transcript(y)).filter((record) => !copied.has(record.uuid));
    const prompt = own.find((record) => record.type === 'user' && typeof record.message?.content === 'string')!.uuid;
    const reply = own.find((record) => record.type === 'assistant')!.uuid;
    // the read from the start waits while `gate` is out; a read from a tail's place goes on
    let gate: Promise<void> | null = null;
    const openReader = (locate: () => string | null) => {
      const inner = new FsFileReader(locate);
      return { get path() { return inner.path; }, stat: () => inner.stat(), read: async (offset: number, length: number) => {
        if (offset === 0 && gate !== null) await gate;
        return inner.read(offset, length);
      } };
    };
    // a tail from Y's first conversation row on (its head of bookkeeping left out), and a window of its last turn alone,
    // so the tail holds the turns before the window that a provisional answer needs
    const bytes = readFileSync(transcript(y));
    const firstRow = bytes.indexOf(Buffer.from(`"uuid":"${conversationRows(transcript(y))[0]!.uuid}"`));
    const service = await start({ openReader, tailRungs: [bytes.length - bytes.lastIndexOf(0x0a, firstRow)], window: { soft: 1, hard: 64 * 1024 } });
    await service.scan([]);
    await service.bind([{ sessionId: x, appSessionId: A1 }]);
    await service.eventsSnapshot(A1, null); // a pane follows X
    await expect.poll(() => told('fs.followState').some((e) => e.appSessionId === A1 && e.state === 'following'), { timeout: 5_000 }).toBe(true);
    const delivered = () => sessionEvents().filter((e) => e.sessionId === y).map((e) => e.id);
    expect(delivered()).toEqual([]);
    await service.bind([{ sessionId: y, appSessionId: A1, earlier: [x] }]);
    await expect.poll(() => delivered().includes(prompt as EventId) && delivered().some((id) => id.startsWith(reply)), { timeout: 5_000 }).toBe(true);
    await service.unfollow(A1, null);
    let release: () => void = () => {};
    gate = new Promise((resolve) => (release = resolve));
    const tail = await service.eventsSnapshot(A1, null, { provisional: true });
    expect(tail.provisional).toBe(true); // answered from Y's end, the read from its start still held
    expect(tail.events.every((e) => e.sessionId === y)).toBe(true);
    expect(tail.events.map((e) => e.id)).toContain(prompt);
    release();
    gate = null;
  });

  describe('`earlier`: what the move left in the old session’s folder', () => {
    // M0's sidecars set: X has a finished agent, a spilled tool result and its title's sidecar; Y has an agent of its own
    const staged = async (set: string) => {
      const move = recordedMove(set);
      await cp(join(move.config, 'projects'), fixture.paths.projects, { recursive: true });
      return { ...move, dir: (id: SessionId) => join(fixture.paths.projects, '-scratch-work', id) };
    };
    const agentIds = (folder: string) => readdirSync(join(folder, 'subagents')).flatMap((name) => /^agent-(.+)\.meta\.json$/.exec(name)?.[1] ?? []);
    // the known entry main's index would send for a transcript the host summarised
    const knownOf = (sessionId: SessionId) => {
      const summary = told('fs.sessionChanged').find((e) => e.summary.sessionId === sessionId)!.summary;
      return { sessionId, appSessionId: A1, size: summary.size, mtimeMs: summary.mtimeMs };
    };

    it('after the bind, the agent listing holds the old folder’s agents, an agent’s transcript from before the move reads, and so does a spill there', async () => {
      const { x, y, dir } = await staged('sidecars');
      const service = await start();
      await service.scan([]);
      await service.bind([{ sessionId: y, appSessionId: A1 }]);
      const own = agentIds(dir(y));
      const old = agentIds(dir(x));
      expect((await service.subagents(A1)).agents.map((a) => a.agentId)).toEqual(own); // the successor's folder alone
      await service.bind([{ sessionId: y, appSessionId: A1, earlier: [x] }]);
      expect((await service.subagents(A1)).agents.map((a) => a.agentId)).toEqual([...own, ...old]);
      await expect.poll(() => told('fs.subagentsChanged').at(-1)?.agents.map((a) => a.agentId), { timeout: 5_000 }).toEqual([...own, ...old]); // told when the chain alone changed
      const page = await service.agentEvents(A1, old[0] as AgentId);
      expect(page.events.some((e) => e.kind === 'user.message')).toBe(true);
      const spill = join(dir(x), 'tool-results', readdirSync(join(dir(x), 'tool-results'))[0]!);
      expect((await service.readSpill({ path: spill })).content.length).toBeGreaterThan(0);
    });

    it('a cold start bound through fs.scan’s known alone holds what the bind gives', async () => {
      const { x, y, dir } = await staged('sidecars');
      const first = await start();
      await first.scan([]);
      const known = { ...knownOf(y), earlier: [x] };
      first.stop();
      emitted.length = 0;
      const service = await start();
      await service.scan([known]);
      expect((await service.subagents(A1)).agents.map((a) => a.agentId)).toEqual([...agentIds(dir(y)), ...agentIds(dir(x))]);
      expect((await service.agentEvents(A1, agentIds(dir(x))[0] as AgentId)).events.length).toBeGreaterThan(0);
    });

    it('a cold start in phase 1 (known X with runsAs Y): no exit while the worker lives', async () => {
      const path = await fixture.addTranscript('/work/demo', X, RUNNING);
      const workerPid = live();
      await fixture.addRegistryRecord(workerPid, workerOf(Y));
      const stamp = statSync(path);
      const service = await start();
      await service.scan([{ sessionId: X, appSessionId: A1, size: stamp.size, mtimeMs: stamp.mtimeMs, runsAs: Y }]);
      await service.eventsSnapshot(A1, null);
      await expect.poll(() => told('fs.followState').some((s) => s.state === 'following'), { timeout: 5_000 }).toBe(true);
      await pause(300);
      expect(exits()).toEqual([]);
      await end(workerPid);
      await read(service);
      await expect.poll(() => exits().length, { timeout: 5_000 }).toBe(1);
    });

    // A run is read from the newest folder of the chain that holds it, by the listing and by a followed session's live
    // progress alike (the review of M3): a change to a copy a newer folder shadows delivers nothing.
    it('workflow runs: the old folder’s are listed after the successor’s own, its changes reach the follow’s progress, and a shadowed copy never does', async () => {
      await fixture.addTranscript('/work/demo', X, RUNNING);
      await fixture.addTranscript('/work/demo', Y, RUNNING);
      const run = (runId: string, progress: string) => ({ runId, status: 'running', workflowProgress: [progress] });
      const write = (sessionId: SessionId, runId: string, progress: string) => fixture.addSidecar(sessionId, `workflows/${runId}.json`, run(runId, progress));
      await write(X, 'wf-before', 'before 1');
      await write(X, 'wf-both', 'old copy 1');
      await write(Y, 'wf-both', 'new copy 1');
      await write(Y, 'wf-after', 'after 1');
      const listeners = new Map<string, (event: string, filename: string | null) => void>();
      const watch: WatchFn = (path, _options, listener) => {
        listeners.set(path, listener);
        return Object.assign(new EventEmitter(), { close: () => {} });
      };
      const service = await start({ watch, reconcileMs: 60_000 });
      await service.scan([]);
      await service.bind([{ sessionId: Y, appSessionId: A1, earlier: [X] }]);
      const listed = (await service.workflows(A1)).runs;
      expect(listed.map((r) => [r.runId, r.snapshot?.workflowProgress])).toEqual([['wf-after', ['after 1']], ['wf-before', ['before 1']], ['wf-both', ['new copy 1']]]);
      const progress = () => sessionEvents().flatMap((e) => (e.kind === 'workflow.progress' ? [(e.progress as string[])[0]!] : []));
      await service.eventsSnapshot(A1, null);
      await expect.poll(() => [...progress()].sort(), { timeout: 5_000 }).toEqual(['after 1', 'before 1', 'new copy 1']);
      await pause(SETTLE_MS + DEBOUNCE_MS + 50);
      const changed = (sessionId: SessionId, runId: string) =>
        listeners.get(fixture.paths.projects)!('change', join(relative(fixture.paths.projects, fixture.transcriptPath(sessionId)).replace(/\.jsonl$/, ''), 'workflows', `${runId}.json`));
      await write(X, 'wf-before', 'before 2');
      changed(X, 'wf-before');
      await expect.poll(progress, { timeout: 5_000 }).toContain('before 2');
      expect(told('fs.workflowChanged')).toContainEqual({ appSessionId: A1, runId: 'wf-before' });
      await write(X, 'wf-both', 'old copy 2');
      changed(X, 'wf-both');
      await write(Y, 'wf-both', 'new copy 2');
      changed(Y, 'wf-both');
      await expect.poll(progress, { timeout: 5_000 }).toContain('new copy 2');
      expect(progress().filter((p) => p.startsWith('old copy'))).toEqual([]);
      expect((await service.workflows(A1)).runs.find((r) => r.runId === 'wf-both')?.snapshot?.workflowProgress).toEqual(['new copy 2']);
    });

    it('an agent running at the move (M0’s agent set: Y’s folder links X’s file) is listed once, and its rows written after the move reach its follow', async () => {
      const { x, y, dir } = await staged('agent');
      const agentId = agentIds(dir(x))[0]!;
      const file = join(dir(x), 'subagents', `agent-${agentId}.jsonl`);
      // the link M0 recorded as a marker, made real; X's file as it stood at the move (its rows under X's own id)
      const marker = join(dir(y), 'subagents', `agent-${agentId}.jsonl.symlink.json`);
      await rm(marker);
      await symlink(file, join(dir(y), 'subagents', `agent-${agentId}.jsonl`));
      const rows = readFileSync(file, 'utf8').split('\n').filter((text) => text.length > 0);
      const later = rows.filter((text) => (JSON.parse(text) as { sessionId: string }).sessionId === y);
      await writeFile(file, rows.filter((text) => !later.includes(text)).map((text) => `${text}\n`).join(''));
      const listeners = new Map<string, (event: string, filename: string | null) => void>();
      const watch: WatchFn = (path, _options, listener) => {
        listeners.set(path, listener);
        return Object.assign(new EventEmitter(), { close: () => {} });
      };
      const service = await start({ watch, followStatMs: 60_000 }); // the old folder's change is the only word of the write
      await service.scan([]);
      await service.bind([{ sessionId: y, appSessionId: A1, earlier: [x] }]);
      const listed = (await service.subagents(A1)).agents.filter((a) => a.agentId === agentId);
      expect(listed.map((a) => a.transcriptPath)).toEqual([join(dir(y), 'subagents', `agent-${agentId}.jsonl`)]);
      await service.agentEvents(A1, agentId as AgentId);
      await expect.poll(() => told('fs.followState').some((e) => e.agentId === agentId && e.state === 'following'), { timeout: 5_000 }).toBe(true);
      await pause(SETTLE_MS + DEBOUNCE_MS + 50); // the watcher's settle rescan, which pokes every follow, has run
      const said = () => sessionEvents().filter((e) => e.agentId === agentId && e.kind === 'assistant.block.complete').length;
      const before = said();
      await appendFile(file, later.map((text) => `${text}\n`).join(''));
      listeners.get(fixture.paths.projects)!('change', join('-scratch-work', x, 'subagents', `agent-${agentId}.jsonl`));
      await expect.poll(said, { timeout: 5_000 }).toBeGreaterThan(before);
    });
  });
});
