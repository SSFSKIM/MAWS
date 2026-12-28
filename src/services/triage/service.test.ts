import { existsSync, mkdirSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import type { PersonFacts } from '@shared/triage/facts';
import { commands } from '@shared/ipc/schema/triage';
import { COVERS_NOTHING } from '@shared/triage/state';
import type { CommandInput, CommandOutput, EventPayload } from '@shared/ipc/schema';
import { item, record } from '../../../test/support/builders';
import { sessionIdFor, summary, tempDir } from '../../../test/support/index-fixture';
import { Index } from '../index/index';
import { startTriage, type TriageService } from './service';

const HOUR = 3_600_000;
const START = Date.parse('2026-12-22T10:00:00.000Z');
const t = (hours: number) => new Date(START + hours * HOUR).toISOString();
const facts = (over: Partial<PersonFacts> = {}): PersonFacts => ({ v: 1, promptAt: t(-5), presentAt: null, addressed: null, error: null, unsure: null, script: false, ...over });

let dir: ReturnType<typeof tempDir>;
let index: Index;
let service: TriageService | null;
let handlers: Map<string, (input: never) => unknown>;
let changes: EventPayload<'triage.changed'>['entry'][];
let items: Map<AppSessionId, AttentionItem[]>;
let ready: boolean;
let capable: boolean;
let generation: number;
let tellReady: () => void;
let now: number;
let logged: string[];
let folder: string;

const start = () => {
  handlers = new Map();
  service = startTriage({
    index, attention: (id) => items.get(id) ?? [], directory: Promise.resolve(folder), ready: () => ready, now: () => now, log: (line) => void logged.push(line),
    register: ((name: string, handler: (input: never) => unknown) => void handlers.set(name, handler)) as never,
    emit: ((_: string, { entry }: EventPayload<'triage.changed'>) => (changes.push(entry), true)) as never,
    generation: () => generation, capable: () => capable,
    terminalMod: { status: async () => ({ state: 'off', folder: '/skills' }), set: async (on) => ({ state: on ? 'on' : 'off', folder: '/skills' }) },
    onReady: (listener) => { tellReady = listener; return () => {}; },
  });
};
const stop = async () => {
  await service?.stop();
  service = null;
};
const call = <N extends 'triage.list' | 'triage.act' | 'triage.undo' | 'triage.completeAll' | 'triage.undoAll' | 'triage.takeHidden'>(name: N, input?: CommandInput<N>) => handlers.get(name)!(input as never) as N extends 'triage.takeHidden' ? Promise<CommandOutput<N>> : CommandOutput<N>;
const act = (session: string, state: 'snoozed' | 'completed' | 'open', over: Partial<CommandInput<'triage.act'>> = {}) => call('triage.act', { session, state, until: null, covers: COVERS_NOTHING, standing: null, ...over });
const session = (person: PersonFacts = facts(), n = 1) => index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(n), person })).record.appId;
const stored = (id: string) => call('triage.list').entries.find((entry) => entry.session === id) ?? null;

beforeEach(() => {
  dir = tempDir('maws-triage-');
  folder = join(dir.path, 'home', 'maws', 'triage');
  index = new Index(join(dir.path, 'index.sqlite'));
  items = new Map();
  changes = [];
  logged = [];
  ready = true;
  capable = true;
  generation = 1;
  now = START;
  start();
});
afterEach(async () => {
  await stop();
  index.close();
  dir.dispose();
});

it('starts with an unavailable index and answers with its reason', async () => {
  await stop();
  index.close();
  index = new Index(join(dir.path, 'index.sqlite'), { refused: 'another instance is running' });
  expect(start).not.toThrow();
  expect(() => call('triage.list')).toThrow(/another instance/);
  expect(() => act(randomUUID(), 'completed')).toThrow(/another instance/);
});

describe('acts of a window', () => {
  it('are kept with their revision, told to every window, and read back after a restart', async () => {
    const id = session();
    const { entry, changed } = act(id, 'snoozed', { until: t(2), covers: { waits: ['q1'], addressedAt: t(-1), errorAt: null } });
    expect(entry).toEqual({ session: id, state: 'snoozed', until: t(2), at: t(0), covers: { waits: ['q1'], addressedAt: t(-1), errorAt: null }, revision: 1, undoable: true });
    expect(changed).toBe(true);
    expect(changes).toEqual([entry]);
    await stop();
    index.close();
    index = new Index(join(dir.path, 'index.sqlite'));
    start();
    expect(call('triage.list').entries).toEqual([entry]);
  });

  it('say nothing twice: an act that still holds is not made again', () => {
    const id = session();
    act(id, 'completed');
    now += HOUR;
    expect(act(id, 'completed')).toMatchObject({ changed: false, entry: { revision: 1, at: t(0) } });
    expect(changes).toHaveLength(1);
    expect(act(id, 'snoozed')).toMatchObject({ changed: true, entry: { revision: 2 } });
  });

  it('complete a whole team as one, and take it back only while each of them stands as that left it', () => {
    const [lead, member, done] = [session(facts(), 1), session(facts(), 2), session(facts(), 3)];
    act(done, 'completed');
    changes = [];
    const team = [lead, member, done].map((id) => ({ session: id, covers: COVERS_NOTHING, standing: null }));
    const { entries } = call('triage.completeAll', { sessions: team });
    expect(entries.map((entry) => entry.session)).toEqual([lead, member]); // the one completed already is no part of its Undo
    expect(changes).toEqual(entries);
    const acts = entries.map(({ session, revision }) => ({ session, revision }));
    now += HOUR;
    const newer = act(member, 'snoozed').entry;
    expect(call('triage.undoAll', { acts })).toEqual({ entries: [entries[0], newer], undone: false });
    expect(stored(lead)!.state).toBe('completed');
    // nothing newer: both go back
    const others = [session(facts(), 4), session(facts(), 5)].map((id) => ({ session: id, covers: COVERS_NOTHING, standing: null }));
    const made = call('triage.completeAll', { sessions: others }).entries.map(({ session, revision }) => ({ session, revision }));
    expect(call('triage.undoAll', { acts: made })).toMatchObject({ entries: [{ state: 'none' }, { state: 'none' }], undone: true });
    // one that cannot be written leaves all as they were
    changes = [];
    expect(() => call('triage.completeAll', { sessions: [others[0]!, { ...others[1]!, covers: { ...COVERS_NOTHING, waits: [1n] as never } }] })).toThrow();
    expect([stored(others[0]!.session)!.state, changes]).toEqual(['none', []]);
  });

  it('are made again once the session came back', () => {
    const id = session();
    act(id, 'completed');
    now += HOUR;
    index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(1), person: facts({ promptAt: t(0.5) }), size: 2 }));
    expect(act(id, 'completed')).toMatchObject({ changed: true, entry: { revision: 2, at: t(1) } });
    items.set(id, [item(id, 'question', t(2))]);
    now += 2 * HOUR;
    expect(act(id, 'completed')).toMatchObject({ changed: true, entry: { revision: 3 } });
  });

  it('on another machine’s session are kept here by its address, with no record of it', () => {
    const remote = `${'r'.repeat(20)}/${randomUUID()}`;
    act(remote, 'completed', { covers: { waits: ['q1'], addressedAt: null, errorAt: null } });
    expect(act(remote, 'completed', { standing: 1, covers: { waits: ['q1'], addressedAt: null, errorAt: null } }).changed).toBe(false);
    expect(act(remote, 'completed', { covers: { waits: ['q2'], addressedAt: null, errorAt: null } }).changed).toBe(true);
    expect(stored(remote)).toMatchObject({ state: 'completed', revision: 2 });
  });

  it('can complete a remote session again after a prompt even when the covers have not changed', () => {
    const remote = `${'r'.repeat(20)}/${randomUUID()}`;
    act(remote, 'completed');
    expect(act(remote, 'completed', { standing: 1 }).changed).toBe(false);
    now += HOUR;
    expect(act(remote, 'completed', { standing: null })).toMatchObject({ changed: true, entry: { revision: 2, at: t(1) } });
    expect(act(remote, 'completed', { standing: 1 }).changed).toBe(true);
  });

  it('takes only the standing revision or null on the wire, never a private storage key', () => {
    const input = commands['triage.act'].input;
    const request = { session: randomUUID(), state: 'completed', until: null, covers: COVERS_NOTHING };
    expect(input.safeParse({ ...request, standing: null }).success).toBe(true);
    expect(input.safeParse({ ...request, standing: 1 }).success).toBe(true);
    expect(input.safeParse(request).success).toBe(true); // a previous window does not say
    for (const standing of [0, -1, 1.5]) expect(input.safeParse({ ...request, standing }).success).toBe(false);
    expect(input.safeParse({ ...request, standing: null, session: `unbound:${randomUUID()}` }).success).toBe(false);
  });

  it('are undone whole, and only while nothing was done since', () => {
    const id = session();
    act(id, 'snoozed', { until: t(3) });
    now += HOUR;
    const { entry } = act(id, 'completed');
    const undone = call('triage.undo', { session: id, revision: entry.revision });
    expect(undone).toMatchObject({ undone: true, entry: { state: 'snoozed', until: t(3), at: t(0), revision: 3, undoable: false } });
    expect(call('triage.undo', { session: id, revision: 3 })).toMatchObject({ undone: false }); // an undo is not undone

    const other = act(id, 'open').entry;
    act(id, 'completed'); // another window's
    expect(call('triage.undo', { session: id, revision: other.revision })).toMatchObject({ undone: false, entry: { state: 'completed' } });
    expect(call('triage.undo', { session: 'nobody', revision: 1 })).toEqual({ undone: false, entry: null });
  });

  it('go back to nothing where nothing stood before', () => {
    const id = session();
    const { entry } = act(id, 'completed');
    expect(call('triage.undo', { session: id, revision: entry.revision }).entry).toMatchObject({ state: 'none', revision: 2 });
  });
});

describe('an act belongs to its conversation', () => {
  const first = sessionIdFor(1);
  const next = sessionIdFor(2);
  const launch = () => index.sessions.createForLaunch(record('launch')).record.appId;
  const covers = { waits: ['q1'], addressedAt: t(-1), errorAt: null };

  it('goes with the history after /clear, including what an undo restores', () => {
    const id = session();
    act(id, 'snoozed', { until: t(2), covers });
    act(id, 'completed');
    changes = [];
    index.sessions.bindEngineId(id, next);
    const history = index.sessions.getByEngineId(first)!.appId;
    expect(stored(id)).toMatchObject({ state: 'none', undoable: false, revision: 3 });
    expect(stored(history)).toMatchObject({ state: 'completed', undoable: true, revision: 3 });
    expect(changes).toEqual(expect.arrayContaining([stored(id), stored(history)]));
    expect(call('triage.undo', { session: id, revision: 2 }).undone).toBe(false);
    expect(call('triage.undo', { session: history, revision: 3 }).entry).toMatchObject({ state: 'snoozed', until: t(2), covers });
  });

  it('follows a confirmed continuation but not a provisional one that splits', () => {
    const id = index.sessions.upsertFromSummary(summary({ sessionId: first, rootUuid: 'one' as never })).record.appId;
    act(id, 'completed', { covers });
    index.sessions.continueSession(first, next, 'registry');
    index.sessions.applySummary(summary({ sessionId: next, rootUuid: 'one' as never }));
    expect(stored(id)).toMatchObject({ state: 'completed', covers, revision: 1 });
    index.sessions.continueSession(next, sessionIdFor(3), 'registry');
    index.sessions.applySummary(summary({ sessionId: sessionIdFor(3), rootUuid: 'other' as never }));
    expect(stored(id)?.state).toBe('none');
    const history = index.sessions.getByEngineId(next)!.appId;
    expect(stored(history)).toMatchObject({ state: 'completed', covers });
    expect(index.sessions.getByEngineId(first)?.appId).toBe(history); // a file from before the confirmed move
  });

  it('keeps both acts when a discovered row yields to a live row doing /clear', () => {
    const live = session();
    const discovered = session(facts(), 2);
    act(live, 'completed');
    act(live, 'open');
    act(discovered, 'snoozed', { covers });
    index.sessions.bindEngineId(live, next);
    expect(stored(live)).toMatchObject({ state: 'snoozed', revision: 3, covers });
    expect(stored(discovered)).toMatchObject({ state: 'none', revision: 2 });
    expect(stored(index.sessions.getByEngineId(first)!.appId)).toMatchObject({ state: 'open', revision: 3 });
  });

  it('keeps an act made before the first binding, even when the old file is discovered after /clear', () => {
    const id = launch();
    act(id, 'snoozed');
    index.sessions.bindEngineId(id, first);
    expect(stored(id)?.state).toBe('snoozed');
    index.sessions.bindEngineId(id, next);
    expect(stored(id)?.state).toBe('none');
    expect(call('triage.list').entries).toHaveLength(1);
    act(id, 'completed');
    expect(stored(session())?.state).toBe('snoozed');
    expect(stored(id)?.state).toBe('completed');
  });

  it('repairs a rebind from a build that only writes sessions when the index opens', async () => {
    const id = session();
    act(id, 'snoozed', { covers });
    const other = session(facts(), 2);
    await stop();
    index.close();
    const path = join(dir.path, 'index.sqlite');
    const previous = new DatabaseSync(path);
    try {
      previous.prepare('UPDATE sessions SET engine_session_id = NULL WHERE app_id = ?').run(id);
      previous.prepare('UPDATE sessions SET engine_session_id = ? WHERE app_id = ?').run(first, other);
      previous.prepare('UPDATE sessions SET engine_session_id = ? WHERE app_id = ?').run(next, id);
    } finally { previous.close(); }
    index = new Index(path);
    expect(index.triage.get(id)?.state).toBe('none');
    expect(index.triage.get(other)).toMatchObject({ state: 'snoozed', covers });
  });
});

describe('the sessions an earlier build hid', () => {
  it('are snoozed until woken, once, and never over an act', async () => {
    const [failed, completed] = [session(facts({ error: { uuid: randomUUID() as never, at: t(-1) } })), session(facts(), 2)];
    const remote = `${'r'.repeat(20)}/${randomUUID()}`;
    items.set(failed, [item(failed, 'question', t(-2))]);
    act(completed, 'completed');
    expect(await call('triage.takeHidden', { sessions: [failed, completed, remote] })).toEqual({ taken: true });
    expect(stored(failed)).toMatchObject({ state: 'snoozed', until: null, undoable: false, covers: { waits: [items.get(failed)![0]!.id], errorAt: t(0) } });
    expect(stored(completed)).toMatchObject({ state: 'completed', revision: 1 });
    expect(stored(remote)).toMatchObject({ state: 'snoozed' });
    call('triage.undo', { session: completed, revision: 1 });
    expect(await call('triage.takeHidden', { sessions: [completed] })).toEqual({ taken: false });
  });
});

describe('a session both hidden by an earlier build and dealt with in a terminal', () => {
  const typed = (over: Record<string, unknown> = {}) => {
    mkdirSync(folder, { recursive: true });
    const path = join(folder, `${randomUUID()}.json`);
    writeFileSync(path, JSON.stringify({ v: 1, sessionId: sessionIdFor(1), act: 'complete', until: null, at: t(-1), ...over }));
    utimesSync(path, (START - HOUR) / 1000, (START - HOUR) / 1000);
    return path;
  };
  const taken = (path: string) => vi.waitFor(() => expect(existsSync(path)).toBe(false), { timeout: 5_000 });

  it('is where the terminal’s act put it, the hidden ones taken first', async () => {
    const id = session();
    expect(await call('triage.takeHidden', { sessions: [id] })).toEqual({ taken: true });
    expect(stored(id)).toMatchObject({ state: 'snoozed', at: t(0) });
    await taken(typed());
    expect(stored(id)).toMatchObject({ state: 'completed', at: t(-1) });
  });

  it('is where the terminal’s act put it, the terminal’s read first', async () => {
    const id = session();
    await taken(typed());
    await call('triage.takeHidden', { sessions: [id] });
    expect(stored(id)).toMatchObject({ state: 'completed', at: t(-1), revision: 1 });
  });

  it('is raised by a question asked after a snooze with no end, which hiding would have covered', async () => {
    const id = session();
    items.set(id, [item(id, 'question', t(-0.5))]);
    await call('triage.takeHidden', { sessions: [id] });
    await taken(typed({ act: 'snooze' }));
    expect(stored(id)).toMatchObject({ state: 'snoozed', at: t(-1), covers: { waits: [] } });
  });

  it('stays where a window’s later act put it', async () => {
    const id = session();
    await call('triage.takeHidden', { sessions: [id] });
    act(id, 'open');
    await taken(typed());
    expect(stored(id)).toMatchObject({ state: 'open', revision: 2 });
  });
});

describe('a snoozed session', () => {
  it('is kept from the archive until the person has seen it come back', () => {
    const id = session();
    expect(service!.keeps(id)).toBe(false);
    act(id, 'snoozed', { until: t(24) });
    expect(service!.keeps(id)).toBe(true);
    now = START + 100 * HOUR;
    expect(service!.keeps(id)).toBe(true);
    index.sessions.markSeen(id, { messageUuid: null, at: t(99) });
    expect(service!.keeps(id)).toBe(false);
    expect(service!.keeps('nobody' as AppSessionId)).toBe(false);
  });
});

describe('acts a terminal hands over', () => {
  // Made as the mod makes them, and dated: the file's time is the clock's unless given
  const hand = (over: Record<string, unknown> = {}, mtime = now) => {
    mkdirSync(folder, { recursive: true });
    const id = randomUUID();
    const path = join(folder, `${id}.json`);
    writeFileSync(path, JSON.stringify({ v: 1, sessionId: sessionIdFor(1), act: 'complete', until: null, at: new Date(now).toISOString(), ...over }));
    utimesSync(path, mtime / 1000, mtime / 1000);
    return { id, path };
  };
  // the poll and the folder's watch may have a pass out already, which a stop waits for
  const settle = async () => {
    await stop();
    start();
    await vi.waitFor(() => expect(call('triage.list')).toBeDefined());
    await stop();
    start();
  };
  const emptied = () => vi.waitFor(() => expect(readdirSync(folder)).toEqual([]), { timeout: 5_000 });

  it('are applied at the next start, oldest first, and their files removed', async () => {
    const [one, two] = [session(), session(facts(), 2)];
    await stop();
    hand({ act: 'snooze', until: t(2) });
    hand({ act: 'complete', at: t(-0.5) }, START - HOUR / 2);
    hand({ sessionId: sessionIdFor(2) });
    start();
    await emptied();
    expect(stored(one)).toMatchObject({ state: 'snoozed', until: t(2), at: t(0), revision: 2 });
    expect(stored(two)).toMatchObject({ state: 'completed' });
  });

  it('leave files and migration pending and refuse acts until a capable host has supplied the facts', async () => {
    const id = session();
    await stop();
    capable = false;
    const { path } = hand();
    start();
    expect(() => act(id, 'snoozed')).toThrow(/older|update/i);
    expect(() => call('triage.undo', { session: id, revision: 1 })).toThrow(/older|update/i);
    await expect(call('triage.takeHidden', { sessions: [id] })).rejects.toThrow(/older|update/i);
    await stop();
    expect(existsSync(path)).toBe(true);
    ready = false;
    capable = true;
    generation++;
    start();
    // Asked once at a launch, with nothing to say when to ask again: it waits for the sessions to be read
    const taken = call('triage.takeHidden', { sessions: [id] });
    tellReady();
    expect(stored(id)).toBeNull();
    ready = true;
    tellReady();
    await emptied();
    expect(stored(id)?.state).toBe('completed');
    expect(await taken).toEqual({ taken: true });
  });

  it('lets the archive run only after each generation’s first hand-over pass', async () => {
    const id = session();
    await stop();
    ready = false;
    hand({ act: 'snooze' });
    start();
    const first = vi.fn(() => service!.keeps(id));
    service!.onArchiveReady(first);
    expect(service!.archiveReady()).toBe(false);
    ready = true;
    tellReady();
    expect(service!.archiveReady()).toBe(false);
    await vi.waitFor(() => expect(first).toHaveReturnedWith(true));
    expect(service!.archiveReady()).toBe(true);
    generation++;
    expect(service!.archiveReady()).toBe(false);
    tellReady();
    await vi.waitFor(() => expect(first).toHaveBeenCalledTimes(2));
  });

  it('wait until this run has read the store and the holders', async () => {
    const id = session();
    await stop();
    ready = false;
    const { path } = hand();
    start();
    await settle();
    expect(existsSync(path)).toBe(true);
    ready = true;
    await settle();
    await emptied();
    expect(stored(id)).toMatchObject({ state: 'completed' });
  });

  it('stay pending while a successor may still split off', async () => {
    const id = session();
    await stop();
    const next = sessionIdFor(2);
    index.sessions.continueSession(sessionIdFor(1), next, 'registry');
    const { path } = hand({ sessionId: next, at: t(-1) });
    session(facts(), 3);
    const other = hand({ sessionId: sessionIdFor(3) });
    start();
    await vi.waitFor(() => expect(existsSync(other.path)).toBe(false));
    expect(existsSync(path)).toBe(true);
    expect(stored(id)).toBeNull();
    index.sessions.applySummary(summary({ sessionId: next }));
    await emptied();
    expect(stored(id)?.state).toBe('completed');
  });

  it('cover what had happened by then, and no later question or message', async () => {
    const id = session(facts({ addressed: { uuid: randomUUID() as never, at: t(-2) }, error: { uuid: randomUUID() as never, at: t(-0.5) } }));
    const before = item(id, 'question', t(-3));
    items.set(id, [before, item(id, 'permission', t(-0.2))]);
    await stop();
    hand({ at: t(-1) }, START - HOUR);
    start();
    await emptied();
    expect(stored(id)).toMatchObject({ at: t(-1), covers: { waits: [before.id], addressedAt: t(-2), errorAt: null } });
  });

  it('do not cover a task that only began waiting again after the command', async () => {
    const id = session();
    items.set(id, [item(id, 'async_input', t(-24), { id: 'board:t1' as never, stateChangedAt: t(-0.5) })]);
    await stop();
    hand({ at: t(-1) });
    start();
    await emptied();
    expect(stored(id)?.covers.waits).toEqual([]);
  });

  it('take no time from the future, and lose to a later act', async () => {
    const id = session();
    await stop();
    hand({ at: t(500) });
    start();
    await emptied();
    expect(stored(id)).toMatchObject({ at: t(0) });
    now += HOUR;
    act(id, 'open');
    await stop();
    hand({ at: t(0.5) }, START + HOUR / 2); // written while MAWS was shut, before the window's act
    start();
    await emptied();
    expect(stored(id)).toMatchObject({ state: 'open', revision: 2 });
  });

  it('are applied once whatever becomes of the file', async () => {
    const id = session();
    await stop();
    const { id: file } = hand();
    index.triage.hand(file, { session: id, state: 'completed', until: null, covers: COVERS_NOTHING, at: t(0) }, () => false); // the crash: committed, not removed
    index.triage.undo(id, 1, t(0));
    start();
    await emptied();
    expect(stored(id)).toMatchObject({ state: 'none', revision: 2 });
  });

  it('wait for a session nobody knows yet, for 7 days', async () => {
    await stop();
    const { path } = hand();
    start();
    await settle();
    expect(existsSync(path)).toBe(true);
    const id = session();
    await emptied();
    expect(stored(id)).toMatchObject({ state: 'completed' });

    hand({ sessionId: sessionIdFor(9) });
    now += 8 * 24 * HOUR;
    await emptied();
    expect(logged.join('\n')).toContain('no session');
  });

  it('are nothing but small regular files of their one shape', async () => {
    const id = session();
    await stop();
    hand({ act: 'archive' });
    hand({ v: 2 });
    hand({ extra: 1 });
    hand({ until: t(2) }); // a completion with an end
    hand({ act: 'snooze', until: 'later' });
    hand({ act: 'snooze', note: 'x'.repeat(5_000) });
    const elsewhere = join(dir.path, 'elsewhere.json');
    writeFileSync(elsewhere, JSON.stringify({ v: 1, sessionId: sessionIdFor(1), act: 'complete', until: null, at: t(0) }));
    symlinkSync(elsewhere, join(folder, `${randomUUID()}.json`));
    writeFileSync(join(folder, `${randomUUID()}.json`), '{');
    writeFileSync(join(folder, '.half-written.tmp'), '{');
    start();
    await vi.waitFor(() => expect(readdirSync(folder)).toEqual(['.half-written.tmp']), { timeout: 5_000 });
    expect(stored(id)).toBeNull();
    expect(existsSync(elsewhere)).toBe(true);
    expect(logged).toHaveLength(8);
  });
});
