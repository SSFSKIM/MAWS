// A terminal session's record at its machine's endpoint
// (docs/doperpowers/specs/2026-12-23-remote-terminal-records-design.md): `session.terminalRecord` answers the record the
// index keeps of it, and the requests that name that record (TERMINAL_ROWS, the `checkout` feed) are ranked on the
// terminal session's own record in sminos. Who may ask what, and every refusal: a caller below `view` is answered as for
// an id that names nothing, by the same reads; a row outside the list is refused as before; a path outside the session's
// checkout and another session's task list are nobody's; the feed ends when the rank goes or the record moves on.
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ENDPOINT_CAPABILITIES } from '../../src/endpoint/capabilities';
import { OFFERS, TERMINAL_ROWS } from '../../src/endpoint/offers';
import { registerGitHandlers } from '../../src/services/git/register';
import { GitService } from '../../src/services/git/service';
import { registerIndexHandlers } from '../../src/services/index/register';
import { Index } from '../../src/services/index/index';
import { createGitRunner } from '../../src/services/git/runner';
import { WorktreeService } from '../../src/services/git/worktrees';
import { registerWorktreeHandlers } from '../../src/services/git/worktrees-register';
import { gradeOf } from '@shared/ipc/grades';
import { TERMINAL_RECORDS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { SessionId } from '@shared/graph/ids';
import { summary, tempDir } from '../support/index-fixture';
import { GitFixture } from '../support/git-fixture';
import type { FakeSminos } from './rl10/fake-sminos';
import { act, done, evs, laneAMember, makeOrg, openRemote, sminos, sleep, startEndpoint, stopAll, until, waitFor, type Fixture, type Msg, type Org, type Remote } from './sub-harness';

/** The engine session the terminal holds, and the app session the machine's index keeps its record under. */
const E = 'la-1';
const P = 'app-term';
const ART = '5eed0000-0000-4000-8000-0000000000a1';
const OTHER_ART = '5eed0000-0000-4000-8000-0000000000a2';

let org: Org;
const started: Fixture[] = [];
const repos: GitFixture[] = [];

beforeAll(async () => {
  org = await makeOrg();
});
afterEach(async () => {
  await stopAll(started);
  for (const repo of repos.splice(0)) repo.dispose();
});
afterAll(() => stopAll(started));

async function repo(): Promise<GitFixture> {
  const r = await GitFixture.create();
  repos.push(r);
  return r;
}

const code = (m: Msg) => (m.ok === true ? 'ok' : (m.error as { code: string }).code);
async function call(r: Remote, name: string, input: unknown, session?: { lane: 'A' | 'B'; id: string }): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name, input, ...(session === undefined ? {} : { session }) });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, `the result of ${name}`);
}
async function machineAct(f: Fixture, r: Remote, name: string, args: Record<string, unknown>): Promise<string> {
  const action = r.device.action({ machine: f.ref, action: name, args });
  const from = r.inbox.length;
  const ack = await act(r, action);
  return ack === 'ok' ? ((await done(r, action, from)) as { state: string }).state : ack;
}
async function feed(r: Remote, sub: string, id = P): Promise<Msg> {
  const from = r.inbox.length;
  await r.channel.send({ t: 'sub', sub, feed: 'checkout', session: { lane: 'B', id }, cursor: null, credit: 4 * 1024 * 1024 });
  return waitFor(r, (m) => m.sub === sub && (m.t === 'subbed' || m.t === 'ended'), `the answer to feed ${sub}`, from);
}
const named = (r: Remote, sub: string, name: string) => evs(r, sub).map((e) => e.body as { name: string; payload: Record<string, unknown> }).filter((body) => body.name === name);

type World = { f: Fixture; s: FakeSminos; git: GitFixture; a: Remote; b: Remote };
/**
 * The machine: one terminal session in a repository, its record in the index, sminos's record of it as `member` gives it.
 * A owns the machine and so the session; B is a member with what `member` grants.
 */
async function world(member: Record<string, unknown> = {}): Promise<World> {
  const git = await repo();
  const env = git.serviceEnv();
  const f = await startEndpoint(org, started);
  registerGitHandlers(new GitService({ env }), f.spine.bus as never);
  registerWorktreeHandlers(new WorktreeService({ git: createGitRunner({ env }), holders: { dispatch: () => Promise.reject(new Error('no holders here')), sessions: { list: () => [] } } as never }), f.spine.bus as never);
  f.spine.set(P, E, { appId: P, directory: git.root, additionalDirectories: [], worktree: null });
  for (const name of ['files.list', 'files.read', 'files.watch', 'files.unwatch', 'scm.status', 'scm.remote.last', 'scm.pr.state', 'scm.push.plan', 'scm.pr.plan', 'session.capabilities', 'session.observedFacts']) f.spine.handle(name, () => null);
  f.host.reads.set('fs.tasks', () => ({ tasks: [] }));
  f.host.reads.set('artifacts.list', () => []);
  const s = await sminos(f, [laneAMember({ session: E, cwd: git.root, ...member })]);
  return { f, s, git, a: await openRemote(f, org.a1, org.A), b: await openRemote(f, org.b1, org.B) };
}
const shared = (grade: 'list' | 'view' | 'converse' | 'approve') => ({ access: 'private' as const, shares: [{ member: org.B, grade }], policyRev: 1 });

/** Every call of the list, with an input its schema takes, naming the terminal session's record. */
const CALLS: Readonly<Record<string, (root: string) => { input: unknown; checkout?: true }>> = {
  'session.get': () => ({ input: { appSessionId: P } }),
  'session.observedFacts': () => ({ input: { appSessionId: P } }),
  'session.capabilities': () => ({ input: { appSessionId: P } }),
  'files.list': () => ({ input: { appSessionId: P } }),
  'files.read': (root) => ({ input: { appSessionId: P, path: join(root, 'a.txt') } }),
  'scm.status': () => ({ input: { appSessionId: P } }),
  'git.status': (root) => ({ input: { directory: root }, checkout: true }),
  'git.log': (root) => ({ input: { directory: root, limit: 5 }, checkout: true }),
  'git.worktree.list': (root) => ({ input: { repoRoot: root }, checkout: true }),
  'fs.tasks': () => ({ input: { appSessionId: P, listId: E } }),
  'artifacts.list': () => ({ input: { filter: { appSessionId: P } } }),
};
const ask = (r: Remote, name: string, root: string) => {
  const { input, checkout } = CALLS[name](root);
  return call(r, name, input, checkout === true ? { lane: 'B', id: P } : undefined);
};

describe('the record of a terminal session', () => {
  it('is answered to a member who views the session, by the engine session id sminos lists it under', async () => {
    const dir = tempDir('terminal-records-');
    const index = new Index(join(dir.path, 'index.db'));
    const f = await startEndpoint(org, started);
    index.sessions.upsertFromSummary(summary({ sessionId: E as SessionId, transcriptPath: join(dir.path, `${E}.jsonl`) }));
    registerIndexHandlers(index, f.spine.bus as never);
    await sminos(f, [laneAMember({ session: E, ...shared('view') })]);
    const [a, b] = [await openRemote(f, org.a1, org.A), await openRemote(f, org.b1, org.B)];
    const own = index.sessions.getByEngineId(E as SessionId)!;
    index.sessions.setPinned(own.appId, true);
    // each as the member reads it: the pin is the owners'
    for (const [r, pinned] of [[a, true], [b, false]] as const) expect(await call(r, 'session.terminalRecord', { session: E })).toMatchObject({ ok: true, output: { appId: own.appId, engineSessionId: E, pinned } });
    // and with it exactly what `session.get` says of the session to the same member, which asks the same rank of a session MAWS runs
    for (const r of [a, b]) expect((await call(r, 'session.terminalRecord', { session: E })).output).toEqual((await call(r, 'session.get', { appSessionId: own.appId })).output);
    // A session MAWS runs is no terminal session's: the row ranks on sminos's lane A record of the id alone.
    f.records.set({ lane: 'B', session: 'eng-maws', owners: ['@machine'] }, 'app-maws');
    expect(code(await call(a, 'session.terminalRecord', { session: 'eng-maws' }))).toBe('grade');
    index.close();
    dir.dispose();
  });

  it('is refused `grade` to a member who does not view the session, as an id that names nothing is', async () => {
    const { f, b } = await world(shared('list'));
    const from = f.host.calls.length;
    expect(code(await call(b, 'session.terminalRecord', { session: E }))).toBe('grade');
    expect(code(await call(b, 'session.terminalRecord', { session: 'nobody' }))).toBe('grade');
    expect(f.host.calls.slice(from)).toEqual([]);
  });

  it('is behind a capability this endpoint lists', () => {
    expect(ENDPOINT_CAPABILITIES as readonly string[]).toContain(TERMINAL_RECORDS_CAPABILITY);
  });
});

describe('the requests that name a terminal session’s record', () => {
  it('serves every listed read to the owner and to a member who views it, with no status asked of the engine host', async () => {
    const { f, git, a, b } = await world(shared('view'));
    for (const r of [a, b]) {
      for (const name of Object.keys(CALLS)) {
        const from = f.host.calls.length;
        expect([name, code(await ask(r, name, git.root))]).toEqual([name, 'ok']);
        expect([name, f.host.calls.slice(from).some((c) => c.name === 'session.status')]).toEqual([name, false]);
      }
    }
  });

  it('refuses every listed read `grade` to a member below `view`, by the reads an id that names nothing takes', async () => {
    const { f, git, b } = await world(shared('list'));
    const reads = async (run: () => Promise<Msg>) => {
      const from = f.host.calls.length;
      const answer = code(await run());
      return { answer, asked: f.host.calls.slice(from).map((c) => `${c.owner} ${c.name}`) };
    };
    for (const name of Object.keys(CALLS)) {
      const { input, checkout } = CALLS[name](git.root);
      const elsewhere = JSON.parse(JSON.stringify(input).replaceAll(P, 'app-nowhere')) as unknown;
      const hidden = await reads(() => ask(b, name, git.root));
      expect([name, hidden.answer]).toEqual([name, 'grade']);
      expect([name, hidden]).toEqual([name, await reads(() => call(b, name, elsewhere, checkout === true ? { lane: 'B', id: 'app-nowhere' } : undefined))]);
    }
  });

  it('runs a write for who may manage the session, and refuses it to a viewer', async () => {
    const { f, git, a, b } = await world(shared('approve'));
    for (const name of ['files.write', 'scm.stage', 'scm.commit']) f.spine.handle(name, () => null);
    const acts: Array<[string, Record<string, unknown>]> = [
      ['files.write', { appSessionId: P, path: join(git.root, 'a.txt'), content: 'x', expectedHash: 'a'.repeat(64) }],
      ['scm.stage', { appSessionId: P, paths: ['a.txt'] }],
    ];
    for (const [name, args] of acts) {
      expect([name, await machineAct(f, b, name, args)]).toEqual([name, 'grade']);
      expect([name, f.spine.claimed.map((c) => c.name)]).toEqual([name, f.spine.claimed.map((c) => c.name).filter((n) => n !== name)]);
      expect([name, await machineAct(f, a, name, args)]).toEqual([name, 'done']);
    }
    // the act's outcome is asked again by its operation, on the same record
    const action = a.device.action({ machine: f.ref, action: 'scm.stage', args: { appSessionId: P, paths: ['a.txt'] } });
    const from = a.inbox.length;
    expect(await act(a, action)).toBe('ok');
    await done(a, action, from);
    await a.channel.send({ t: 'query', executor: 'machine', opId: action.opId, opCreated: action.opCreated });
    expect(await waitFor(a, (m) => m.t === 'queried' && m.opId === action.opId, 'the query’s answer')).toMatchObject({ state: 'done' });
  });

  it('refuses a path outside the session’s checkout, and another session’s task list, to its owner too', async () => {
    const { f, git, a } = await world();
    const other = await repo();
    mkdirSync(`${git.root}-sibling`);
    for (const directory of [other.root, `${git.root}-sibling`, realpathSync('/')]) expect([directory, code(await call(a, 'git.status', { directory }, { lane: 'B', id: P }))]).toEqual([directory, 'no-target']);
    const from = f.host.calls.length;
    for (const listId of ['la-2', 'eng-other', '..']) expect([listId, code(await call(a, 'fs.tasks', { appSessionId: P, listId }))]).toEqual([listId, 'no-target']);
    expect(f.host.calls.slice(from).some((c) => c.name === 'fs.tasks')).toBe(false);
  });

  it('refuses every other row that names the record, to its owner too, as before', async () => {
    const { a, f } = await world();
    const others: Array<[string, unknown]> = [
      ['session.status', { appSessionId: P }],
      ['session.events', { appSessionId: P, afterSeq: null, limit: null }],
      ['session.drafts.get', { appSessionId: P }],
      ['session.appEvents', { appSessionId: P }],
      ['fs.subagents', { appSessionId: P }],
      ['session.getHooksListing', { appSessionId: P }],
      ['session.promptHistory', { appSessionId: P, since: '2026-12-22T00:00:00.000Z' }],
    ];
    for (const [name, input] of others) {
      expect([name, OFFERS.commands[name] !== undefined, TERMINAL_ROWS.has(name)]).toEqual([name, true, false]);
      expect([name, code(await call(a, name, input))]).toEqual([name, 'grade']);
    }
    for (const [name, args] of [
      ['session.archive', { appSessionId: P }],
      ['session.rename', { appSessionId: P, title: 'x' }],
      ['files.upload', { appSessionId: P, name: 'a.txt', mediaType: 'text/plain', bytes: '', part: null }],
    ] as const) expect([name, ['grade', 'malformed'].includes(await machineAct(f, a, name, args))]).toEqual([name, true]);
    expect(f.spine.claimed).toEqual([]);
    // nor its conversation, on MAWS's lane
    const from = a.inbox.length;
    await a.channel.send({ t: 'sub', sub: 's1', session: { lane: 'B', id: P }, view: 'full', cursor: null, credit: 1024 });
    expect(await waitFor(a, (m) => m.sub === 's1', 'the answer to the stream', from)).toMatchObject({ t: 'ended', reason: 'grade' });
  });

  it('lists only rows answered by the machine’s services or its stores, each graded `view` or `manage`', () => {
    for (const name of TERMINAL_ROWS) {
      const row = OFFERS.commands[name];
      expect([name, row?.executor]).toEqual([name, name === 'fs.tasks' || name === 'artifacts.list' ? 'engine-host' : 'machine']);
      expect([name, ['view', 'manage'].includes(gradeOf(name) as string)]).toEqual([name, true]);
      expect([name, row.kind === 'act' ? gradeOf(name) === 'manage' : gradeOf(name) === 'view']).toEqual([name, true]);
    }
  });

  it('places nothing by a record whose engine session no terminal holds: a session MAWS runs is ranked as ever', async () => {
    const { f, a, b } = await world(shared('view'));
    f.host.add('app-maws', 'eng-maws');
    f.spine.set('app-maws', 'eng-maws');
    f.records.set({ lane: 'B', session: 'eng-maws', owners: ['@machine'], access: 'private' }, 'app-maws');
    const from = f.host.calls.length;
    expect(code(await call(a, 'session.get', { appSessionId: 'app-maws' }))).toBe('ok');
    expect(f.host.calls.slice(from).map((c) => c.name)).toEqual(['session.get', 'session.status', 'session.get']);
    expect(code(await call(b, 'session.get', { appSessionId: 'app-maws' }))).toBe('grade');
  });
});

describe('the artifacts linked to a terminal session', () => {
  it('are ranked on its own record: a viewer reads one and is told the session’s name, anyone below it neither', async () => {
    const { f, b } = await world(shared('view'));
    f.host.artifact(ART, [P], { createdBy: { kind: 'session', appSessionId: P } });
    f.host.artifact(OTHER_ART, ['app-nowhere']);
    expect(await call(b, 'artifacts.get', { artifactId: ART })).toMatchObject({ ok: true, output: { artifact: { createdBy: { appSessionId: P } } } });
    expect(code(await call(b, 'artifacts.get', { artifactId: OTHER_ART }))).toBe('grade');
  });

  it('are refused to a member who may only message the session', async () => {
    const { f, b } = await world(shared('list'));
    f.host.artifact(ART, [P]);
    expect(code(await call(b, 'artifacts.get', { artifactId: ART }))).toBe('grade');
  });
});

describe('the checkout feed of a terminal session', () => {
  it('opens to a viewer and carries its files, its repository, its record and its own task list, and nothing of another', async () => {
    const { f, git, b } = await world(shared('view'));
    expect(await feed(b, 'f1')).toMatchObject({ t: 'subbed' });
    f.host.emitMachine('files.changed', { appSessionId: P, path: join(git.root, 'a.txt'), kind: 'changed' });
    f.host.emitMachine('files.changed', { appSessionId: 'app-other', path: join(git.root, 'b.txt'), kind: 'changed' });
    f.host.emitMachine('git.changed', { repoRoot: git.root });
    f.host.emitHost('fs.tasksChanged', { listId: 'la-2' });
    f.host.emitHost('fs.tasksChanged', { listId: E });
    f.host.emitMachine('session.changed', { record: { ...f.spine.records.get(P)!, title: null }, cause: 'update', revision: 2 });
    await until(() => named(b, 'f1', 'session.changed').length === 1, 'the record’s change');
    await until(() => named(b, 'f1', 'git.changed').length === 1 && named(b, 'f1', 'files.changed').length === 1, 'the changes');
    expect(named(b, 'f1', 'fs.tasksChanged').map((e) => e.payload.listId)).toEqual([E]);
    expect(named(b, 'f1', 'files.changed').map((e) => e.payload.appSessionId)).toEqual([P]);
  });

  it('is refused `grade` to a member below `view`, as the feed of an id that names nothing is', async () => {
    const { b } = await world(shared('list'));
    expect(await feed(b, 'f1')).toMatchObject({ t: 'ended', reason: 'grade' });
    expect(await feed(b, 'f2', 'app-nowhere')).toMatchObject({ t: 'ended', reason: 'grade' });
  });

  it('ends when the share is taken back, and the next read is refused', async () => {
    const { f, s, git, b } = await world(shared('view'));
    await feed(b, 'f1');
    s.send({ t: 'member', ...laneAMember({ session: E, cwd: git.root, access: 'private', shares: [], policyRev: 2 }) });
    expect(await waitFor(b, (m) => m.t === 'ended' && m.sub === 'f1', 'the feed’s end')).toMatchObject({ reason: 'removed' });
    expect(code(await call(b, 'files.list', { appSessionId: P }))).toBe('grade');
    f.host.emitMachine('files.changed', { appSessionId: P, path: join(git.root, 'a.txt'), kind: 'changed' });
    await sleep(20);
    expect(named(b, 'f1', 'files.changed')).toEqual([]);
  });

  it('follows a session a terminal takes over from MAWS: what is taken back on the terminal’s record ends it', async () => {
    const { f, s, git, b } = await world(shared('view'));
    f.host.add('app-run', 'eng-run');
    f.spine.set('app-run', 'eng-run', { appId: 'app-run', directory: git.root, additionalDirectories: [], worktree: null });
    f.records.set({ lane: 'B', session: 'eng-run', owners: ['@machine'], ...shared('view') }, 'app-run');
    expect(await feed(b, 'f1', 'app-run')).toMatchObject({ t: 'subbed' });
    const member = (fields: Record<string, unknown>) => s.send({ t: 'member', ...laneAMember({ session: 'eng-run', cwd: git.root, ...fields }) });
    member(shared('view'));
    await until(() => f.records.record({ lane: 'A', session: 'eng-run' }) !== null, 'the terminal’s record');
    f.host.emitHost('fs.tasksChanged', { listId: 'eng-run' }); // told once the feed is the terminal session's
    await until(() => named(b, 'f1', 'fs.tasksChanged').length > 0 || (f.host.emitHost('fs.tasksChanged', { listId: 'eng-run' }), false), 'its own task list’s change');
    f.records.map.delete('eng-run'); // sminos holds one record of a session: the terminal's took the place of MAWS's
    member({ access: 'private', shares: [], policyRev: 2 });
    expect(await waitFor(b, (m) => m.t === 'ended' && m.sub === 'f1', 'the feed’s end')).toMatchObject({ reason: 'removed' });
  });

  it('ends at a read that finds its record moved on, before any word of it, and a call placed before the move answers none of it', async () => {
    const { f, b } = await world(shared('view'));
    await feed(b, 'f1');
    const here = f.spine.records.get(P)!;
    // placement reads the record as nobody, the answer and the feed as the member
    f.spine.handle('session.get', (_input: unknown, { reader }: { reader?: unknown }) => (reader === undefined ? here : { ...here, engineSessionId: 'eng-next' }));
    expect(code(await call(b, 'session.get', { appSessionId: P }))).toBe('unavailable');
    f.host.emitMachine('session.changed', { record: here, cause: 'update', revision: 2 });
    expect(await waitFor(b, (m) => m.t === 'ended' && m.sub === 'f1', 'the feed’s end')).toMatchObject({ reason: 'unavailable' });
    expect(JSON.stringify(b.inbox)).not.toContain('eng-next');
  });

  it('ends without telling a record that has moved to another engine session', async () => {
    const { f, b } = await world(shared('view'));
    await feed(b, 'f1');
    const moved = f.spine.set(P, 'eng-next', { ...f.spine.records.get(P)!, engineSessionId: 'eng-next' });
    f.host.emitMachine('session.changed', { record: moved, cause: 'update', revision: 2 });
    expect(await waitFor(b, (m) => m.t === 'ended' && m.sub === 'f1', 'the feed’s end')).toMatchObject({ reason: 'unavailable' });
    expect(JSON.stringify(b.inbox)).not.toContain('eng-next');
    expect(await feed(b, 'f2')).toMatchObject({ t: 'ended', reason: 'grade' });
  });
});
