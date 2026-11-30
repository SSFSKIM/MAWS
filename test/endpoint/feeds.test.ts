// Feeds (P5 O7 M4, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, §R, "Changes cross as a feed, and a
// reconnect invalidates"): a session's `checkout` feed carries the spine's `files.changed` and `scm.remote.output` naming
// the session and the `git.changed` of the repositories in its checkout bounds, each an `ev {name, payload}` at the next
// `seq` after a `subbed` snapshot with nothing to snap. It is authorized as a subscription of the session (`view`), lives
// with its channel, and a watch the channel's requests installed on the machine ends with the channel's ref, so the
// files service holds nothing for a device that is gone.
//
// P5 O7 M6 (§R, "The feed", "The each-session rule"): the machine's `attention` feed, admitted at `list` for any member,
// opens as a snapshot of `attention.list` cut to the sessions the member views and follows that set across every record
// change: a session that leaves it is emptied, one that joins shows its items at once, and nothing of a session the
// member can't view goes, however a change of rights and a change of items interleave. `attention.list` and
// `session.search` are answered the same cut.
//
// P5 O7 M5a (§R, M5 "Events that cross"): the machine's `artifacts` feed, admitted at `list`, opens with nothing to snap
// and carries every `library.changed` and each `artifacts.changed` whose artifact the member views by the `artifact` rule,
// in order, one queued at a time and taken back when the member's rights go before the device takes it. A session's
// `checkout` feed carries its `session.capabilitiesChanged`, as its `session.changed`.
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { gradeOf } from '@shared/ipc/grades';
import { OFFERS } from '../../src/endpoint/offers';
import { PlaneFeeds } from '../../src/endpoint/plane-feeds';
import type { Subscription } from '../../src/endpoint/subscriptions';
import { CheckoutBounds } from '../../src/endpoint/targets';
import type { AllowlistRecord } from '../../src/services/files/allowlist';
import { registerFilesHandlers } from '../../src/services/files/register';
import { Index } from '../../src/services/index/index';
import { registerIndexHandlers } from '../../src/services/index/register';
import { summary } from '../support/index-fixture';
import { iso, newDevice } from './org-fixtures';
import { evs, laneAMember, makeOrg, of, openRemote, sminos, snapshot, snapshots, startEndpoint, stopAll, until, waitFor, type Fixture, type Msg, type Org, type Remote } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
const dirs: string[] = [];

beforeAll(async () => {
  org = await makeOrg();
});
afterEach(async () => {
  await stopAll(started);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
afterAll(() => stopAll(started));

function scratch(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'feeds-')));
  dirs.push(dir);
  return dir;
}

/** A lane B session the machine's owners own, rooted at `directory`. */
function session(f: Fixture, appSessionId: string, directory: string, additionalDirectories: string[] = []): Record<string, unknown> {
  const record = f.spine.set(appSessionId, `eng-${appSessionId}`, { appId: appSessionId, directory, additionalDirectories, worktree: null });
  f.records.set({ lane: 'B', session: `eng-${appSessionId}`, owners: ['@machine'] }, appSessionId);
  return record;
}

async function feed(r: Remote, sub: string, session: { lane: 'A' | 'B'; id: string } | null, kind: 'checkout' | 'attention' | 'artifacts' = 'checkout', credit = 4 * 1024 * 1024): Promise<Msg> {
  const from = r.inbox.length;
  await r.channel.send({ t: 'sub', sub, feed: kind, ...(session === null ? {} : { session }), cursor: null, credit });
  return waitFor(r, (m) => m.sub === sub && (m.t === 'subbed' || m.t === 'ended'), `the answer to feed ${sub}`, from);
}

async function call(r: Remote, name: string, input: unknown): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name, input });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, `the result of ${name}`);
}

const status = (repoRoot: string) => ({ repoRoot, branch: 'main', files: [] });
/** `git.worktree.list`'s answer for a repository whose main worktree is `repoRoot`: the bounds' probe of a root in it. */
const listed = (repoRoot: string) => ({ repoRoot, commonDir: join(repoRoot, '.git'), worktrees: [{ repoRoot, path: repoRoot, branch: 'main', head: 'h', isMain: true, locked: false, prunable: false, managed: false }], toplevel: repoRoot });
/** The probe's answer for a root in no repository (the worktree service's NotARepositoryError). */
const notARepository = (): never => {
  throw new Error('not a git repository');
};
const names = (r: Remote, sub: string): Array<[string, Record<string, unknown>]> => evs(r, sub).map((e) => [(e.body as { name: string }).name, (e.body as { payload: Record<string, unknown> }).payload]);
/** The feed's `git.changed`s alone (a change of roots is a `session.changed`, which the feed carries too). */
const gits = (r: Remote, sub: string) => names(r, sub).filter(([name]) => name === 'git.changed');

describe('a session’s checkout feed', () => {
  it('opens as a snapshot with nothing to snap, then carries its session’s files and scm changes and its repositories’ git changes, each at the next seq', async () => {
    const repo = scratch();
    const other = scratch();
    mkdirSync(join(repo, 'pkg'));
    const f = await startEndpoint(org, started);
    session(f, 'app-1', join(repo, 'pkg'));
    f.spine.handle('git.worktree.list', () => listed(repo)); // the root's repository: the directory above it
    const a = await openRemote(f, org.a1, org.A);

    const subbed = await feed(a, 'f1', { lane: 'B', id: 'app-1' });
    expect(subbed).toMatchObject({ t: 'subbed', mode: 'snapshot', seq: 0 });
    expect(subbed.epoch).toMatch(/^checkout:/);
    await until(() => f.host.calls.some((c) => c.name === 'git.worktree.list'), 'the bounds read');

    const files = { appSessionId: 'app-1', path: join(repo, 'pkg', 'a.ts'), kind: 'created' };
    const scm = { appSessionId: 'app-1', token: randomUUID(), seq: 1, kind: 'stdout', text: 'pushed' };
    f.host.emitMachine('files.changed', { ...files, appSessionId: 'app-2' });
    f.host.emitMachine('files.changed', files);
    f.host.emitMachine('scm.remote.output', scm);
    f.host.emitMachine('scm.remote.output', { ...scm, appSessionId: 'app-2' });
    f.host.emitMachine('git.changed', { repoRoot: other, status: status(other), reason: 'fs' });
    f.host.emitMachine('git.changed', { repoRoot: repo, status: status(repo), reason: 'fs' });
    f.host.emitMachine('git.changed', { repoRoot: join(repo, '.claude', 'worktrees', 'wt'), status: status(join(repo, '.claude', 'worktrees', 'wt')), reason: 'fs' });
    f.host.emitMachine('git.changed', { repoRoot: `${repo}-sibling`, status: status(`${repo}-sibling`), reason: 'fs' });
    // An engine host event is lane B's stream's, never a feed's.
    f.host.attach(true);
    f.host.emit('session.eventBatch', { appSessionId: 'app-1', events: [] });

    await until(() => evs(a, 'f1').length >= 4, 'the feed’s events');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(evs(a, 'f1').map((e) => [e.epoch, e.seq])).toEqual([1, 2, 3, 4].map((seq) => [subbed.epoch, seq]));
    expect(names(a, 'f1')).toEqual([
      ['files.changed', files],
      ['scm.remote.output', scm],
      ['git.changed', { repoRoot: repo, status: status(repo), reason: 'fs' }],
      ['git.changed', { repoRoot: join(repo, '.claude', 'worktrees', 'wt'), status: status(join(repo, '.claude', 'worktrees', 'wt')), reason: 'fs' }],
    ]);
    expect(of(a, 'f1').filter((m) => m.t === 'snap')).toEqual([]);
    // A feed is no interest in the session's stream.
    expect(f.interest.filter(([kind, , sessions]) => kind === 'report' && (sessions ?? []).includes('app-1'))).toEqual([]);
  });

  // 2026-11-06 (the home-root rule): a file's change under a root at the machine's home, or above it, within no bound, is
  // not carried, as the files service refuses that path to a remote reader; a project root's, and one elsewhere, are.
  it('carries no file change the home alone reaches: a chat in the home’s, and the home added beside a project’s', async () => {
    const home = scratch();
    const elsewhere = scratch();
    mkdirSync(join(home, 'proj'));
    const f = await startEndpoint(org, started, { home });
    session(f, 'app-home', home);
    session(f, 'app-proj', join(home, 'proj'), [home]);
    f.spine.handle('git.worktree.list', notARepository);
    const a = await openRemote(f, org.a1, org.A);
    await feed(a, 'fh', { lane: 'B', id: 'app-home' });
    await feed(a, 'fp', { lane: 'B', id: 'app-proj' });
    const change = (appSessionId: string, path: string) => ({ appSessionId, path, kind: 'changed' });
    f.host.emitMachine('files.changed', change('app-home', join(home, 'notes.txt'))); // held until its first bounds, then dropped
    f.host.emitMachine('files.changed', change('app-home', join(elsewhere, 'delivered.pdf')));
    f.host.emitMachine('files.changed', change('app-proj', join(home, 'proj', 'a.ts')));
    f.host.emitMachine('files.changed', change('app-proj', join(home, 'notes.txt')));
    await until(() => evs(a, 'fh').length >= 1 && evs(a, 'fp').length >= 1, 'the carried changes');
    await new Promise((resolve) => setTimeout(resolve, 50));
    f.host.emitMachine('files.changed', change('app-home', join(home, 'later.txt'))); // with the bounds known
    f.host.emitMachine('files.changed', change('app-proj', join(home, 'proj', 'b.ts')));
    await until(() => evs(a, 'fp').length >= 2, 'the project’s second change');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(names(a, 'fh')).toEqual([['files.changed', change('app-home', join(elsewhere, 'delivered.pdf'))]]);
    expect(names(a, 'fp')).toEqual([
      ['files.changed', change('app-proj', join(home, 'proj', 'a.ts'))],
      ['files.changed', change('app-proj', join(home, 'proj', 'b.ts'))],
    ]);
  });

  // The desk track's review (P2): a refresh of the bounds (the session's roots changed) holds the files' changes as it
  // holds git's, so a root that is the home, just added, never lets a change under it through on the old bounds.
  it('holds a file change while its bounds are read again, and reads it against the new ones: the home just added beside the project', async () => {
    const home = scratch();
    const proj = join(home, 'proj');
    mkdirSync(proj);
    const f = await startEndpoint(org, started, { home });
    const record = session(f, 'app-1', proj);
    let gate: Promise<void> = Promise.resolve();
    let open: () => void = () => {};
    f.spine.handle('git.worktree.list', async () => {
      await gate;
      return notARepository();
    });
    const a = await openRemote(f, org.a1, org.A);
    await feed(a, 'f1', { lane: 'B', id: 'app-1' });
    f.host.emitMachine('files.changed', { appSessionId: 'app-1', path: join(proj, 'a.ts'), kind: 'changed' });
    await until(() => evs(a, 'f1').length === 1, 'the project’s change, on its first bounds');
    gate = new Promise<void>((resolve) => (open = resolve));
    const reads = f.host.calls.filter((c) => c.name === 'git.worktree.list').length;
    f.host.emitMachine('session.changed', { record: { ...record, additionalDirectories: [home] }, cause: 'updated', revision: 2 });
    await until(() => f.host.calls.filter((c) => c.name === 'git.worktree.list').length > reads, 'the bounds read again');
    f.host.emitMachine('files.changed', { appSessionId: 'app-1', path: join(home, 'notes.txt'), kind: 'changed' }); // during the read
    f.host.emitMachine('files.changed', { appSessionId: 'app-1', path: join(proj, 'b.ts'), kind: 'changed' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(names(a, 'f1').filter(([name]) => name === 'files.changed')).toHaveLength(1); // held while read
    open();
    await until(() => names(a, 'f1').filter(([name]) => name === 'files.changed').length === 2, 'the held project change');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(names(a, 'f1').filter(([name]) => name === 'files.changed').map(([, payload]) => payload.path)).toEqual([join(proj, 'a.ts'), join(proj, 'b.ts')]);
  });

  // P3 (b): an scm run's output is a home's when the session's checkout is (scm's own rule), and is not carried then.
  it('carries no scm output of a session whose checkout is the home, and a project’s', async () => {
    const home = scratch();
    const proj = join(home, 'proj');
    mkdirSync(proj);
    const f = await startEndpoint(org, started, { home });
    session(f, 'app-home', home);
    session(f, 'app-proj', proj);
    f.spine.handle('git.worktree.list', notARepository);
    const a = await openRemote(f, org.a1, org.A);
    await feed(a, 'fh', { lane: 'B', id: 'app-home' });
    await feed(a, 'fp', { lane: 'B', id: 'app-proj' });
    const output = (appSessionId: string) => ({ appSessionId, token: randomUUID(), seq: 1, kind: 'stdout', text: 'pushed' });
    f.host.emitMachine('scm.remote.output', output('app-home'));
    f.host.emitMachine('scm.remote.output', output('app-proj'));
    await until(() => evs(a, 'fp').length >= 1, 'the project’s output');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(evs(a, 'fh')).toEqual([]);
    expect(names(a, 'fp').map(([name]) => name)).toEqual(['scm.remote.output']);
  });

  // P1's feed half: a git change of a home's repository is no session's to hear, its project root inside it included.
  it('carries no git change of a home kept in git, for a project root inside it', async () => {
    const home = scratch();
    const proj = join(home, 'proj');
    mkdirSync(proj);
    const f = await startEndpoint(org, started, { home });
    session(f, 'app-1', proj);
    f.spine.handle('git.worktree.list', () => listed(home)); // the project's repository is the home's
    const a = await openRemote(f, org.a1, org.A);
    await feed(a, 'f1', { lane: 'B', id: 'app-1' });
    await until(() => f.host.calls.some((c) => c.name === 'git.worktree.list'), 'the bounds read');
    f.host.emitMachine('git.changed', { repoRoot: home, status: status(home), reason: 'fs' });
    f.host.emitMachine('files.changed', { appSessionId: 'app-1', path: join(proj, 'a.ts'), kind: 'changed' }); // its files stay the session's
    await until(() => evs(a, 'f1').length >= 1, 'the project’s file change');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(names(a, 'f1').map(([name]) => name)).toEqual(['files.changed']);
  });

  it('holds a git change that comes before its bounds are read, and follows the session’s roots as its record changes', async () => {
    const repo = scratch();
    const added = scratch();
    const f = await startEndpoint(org, started);
    const record = session(f, 'app-1', repo);
    let answer: () => void = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    f.spine.handle('git.worktree.list', async (input) => {
      await answered;
      return listed((input as { repoRoot: string }).repoRoot);
    });
    const a = await openRemote(f, org.a1, org.A);
    await feed(a, 'f1', { lane: 'B', id: 'app-1' });
    await until(() => f.host.calls.some((c) => c.name === 'git.worktree.list'), 'the bounds read begun');
    f.host.emitMachine('git.changed', { repoRoot: repo, status: status(repo), reason: 'first' });
    f.host.emitMachine('git.changed', { repoRoot: repo, status: status(repo), reason: 'fs' });
    f.host.emitMachine('git.changed', { repoRoot: added, status: status(added), reason: 'fs' });
    expect(evs(a, 'f1')).toEqual([]);
    answer();
    // The latest per repository, once its bounds are known; the other repository isn't the session's.
    await until(() => evs(a, 'f1').length === 1, 'the held change');
    expect(names(a, 'f1')).toEqual([['git.changed', { repoRoot: repo, status: status(repo), reason: 'fs' }]]);

    f.host.emitMachine('session.changed', { record: { ...record, additionalDirectories: [added] }, cause: 'updated', revision: 2 });
    await until(() => f.host.calls.some((c) => c.name === 'git.worktree.list' && (c.input as { repoRoot: string }).repoRoot === added), 'the new root’s repository read');
    await new Promise((resolve) => setTimeout(resolve, 20));
    f.host.emitMachine('git.changed', { repoRoot: added, status: status(added), reason: 'fs' });
    await until(() => gits(a, 'f1').length === 2, 'the added repository’s change');
    expect(gits(a, 'f1')[1]).toEqual(['git.changed', { repoRoot: added, status: status(added), reason: 'fs' }]);
  });

  // Fix wave 1: while a change of roots is read, the old bounds no longer stand and the new ones don't yet.
  it('across a change of roots, delivers neither the old repository’s changes nor drops the new one’s, and takes only the latest read', async () => {
    const [repoA, repoB, repoC, repoD] = [scratch(), scratch(), scratch(), scratch()];
    const f = await startEndpoint(org, started);
    const record = session(f, 'app-1', repoA);
    const gates = new Map<string, Promise<void>>();
    const open = new Map<string, () => void>();
    const gate = (dir: string) => gates.set(dir, new Promise<void>((resolve) => open.set(dir, resolve)));
    f.spine.handle('git.worktree.list', async (input) => {
      const { repoRoot: directory } = input as { repoRoot: string };
      await gates.get(directory);
      return listed(directory);
    });
    const a = await openRemote(f, org.a1, org.A);
    await feed(a, 'f1', { lane: 'B', id: 'app-1' });
    const changed = (repoRoot: string, reason: string) => f.host.emitMachine('git.changed', { repoRoot, status: status(repoRoot), reason });
    changed(repoA, 'before');
    await until(() => evs(a, 'f1').length === 1, 'A’s change under the first bounds');

    // A is removed and B added; B's repository read is held.
    gate(repoB);
    f.host.emitMachine('session.changed', { record: { ...record, directory: repoB }, cause: 'updated', revision: 2 });
    changed(repoA, 'during');
    changed(repoB, 'during');
    await until(() => f.host.calls.some((c) => c.name === 'git.worktree.list' && (c.input as { repoRoot: string }).repoRoot === repoB), 'B’s read begun');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(gits(a, 'f1')).toHaveLength(1);
    open.get(repoB)!();
    await until(() => gits(a, 'f1').length === 2, 'B’s held change');
    expect(gits(a, 'f1')[1]).toEqual(['git.changed', { repoRoot: repoB, status: status(repoB), reason: 'during' }]);

    // Two changes in a row: the older read (to D, held) lands after the newer (to C): the bounds are C's.
    gate(repoD);
    f.host.emitMachine('session.changed', { record: { ...record, directory: repoD }, cause: 'updated', revision: 3 });
    f.host.emitMachine('session.changed', { record: { ...record, directory: repoC }, cause: 'updated', revision: 4 });
    await until(() => f.host.calls.some((c) => c.name === 'git.worktree.list' && (c.input as { repoRoot: string }).repoRoot === repoC), 'C’s read');
    await new Promise((resolve) => setTimeout(resolve, 20));
    open.get(repoD)!();
    await until(() => f.host.calls.filter((c) => c.name === 'git.worktree.list' && (c.input as { repoRoot: string }).repoRoot === repoD).length === 1, 'D’s read');
    await new Promise((resolve) => setTimeout(resolve, 20));
    changed(repoD, 'after');
    changed(repoA, 'after');
    changed(repoB, 'after');
    changed(repoC, 'after');
    await until(() => gits(a, 'f1').length === 3, 'C’s change');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(gits(a, 'f1').slice(2)).toEqual([['git.changed', { repoRoot: repoC, status: status(repoC), reason: 'after' }]]);
  });

  // P5 O7 M4 (O5's landing audit): the record is how a device learns that a session it holds no live stream of runs again
  // (its holder `self`, a new engine session), without placing it on the engine host or reporting interest.
  it('carries its session’s record changes, and no other session’s, without reading the engine host or reporting interest', async () => {
    const repo = scratch();
    const f = await startEndpoint(org, started);
    const record = session(f, 'app-1', repo);
    session(f, 'app-2', repo);
    f.spine.handle('git.worktree.list', () => listed(repo));
    const a = await openRemote(f, org.a1, org.A);
    await feed(a, 'f1', { lane: 'B', id: 'app-1' });
    await until(() => f.host.calls.some((c) => c.name === 'git.worktree.list'), 'the bounds read');
    const engineReads = f.host.calls.filter((c) => c.name === 'session.status').length;
    const live = { record: { ...record, holder: { kind: 'self' } }, cause: 'live', revision: 2 };
    f.host.emitMachine('session.changed', { record: { ...record, appId: 'app-2', holder: { kind: 'self' } }, cause: 'live', revision: 2 });
    f.host.emitMachine('session.changed', live);
    await until(() => evs(a, 'f1').length >= 1, 'the record’s change');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(names(a, 'f1')).toEqual([['session.changed', live]]);
    expect(f.host.calls.filter((c) => c.name === 'session.status')).toHaveLength(engineReads);
    expect(f.interest.filter(([kind, , sessions]) => kind === 'report' && (sessions ?? []).includes('app-1'))).toEqual([]);
  });

  it('carries its session’s capabilities as they change (O5’s tools), and no other session’s (P5 O7 M5a)', async () => {
    const repo = scratch();
    const f = await startEndpoint(org, started);
    session(f, 'app-1', repo);
    session(f, 'app-2', repo);
    f.spine.handle('git.worktree.list', () => listed(repo));
    const a = await openRemote(f, org.a1, org.A);
    await feed(a, 'f1', { lane: 'B', id: 'app-1' });
    const changed = (appSessionId: string, available: boolean) => ({ appSessionId, capabilities: { browser: { available, ...(available ? {} : { reason: 'no display' }) } } });
    f.host.emitMachine('session.capabilitiesChanged', changed('app-2', true));
    f.host.emitMachine('session.capabilitiesChanged', changed('app-1', false));
    await until(() => evs(a, 'f1').length >= 1, 'the capabilities’ change');
    await settle();
    expect(names(a, 'f1')).toEqual([['session.capabilitiesChanged', changed('app-1', false)]]);
  });

  it('is refused to a caller who can’t view the session, and for a lane A session', async () => {
    const repo = scratch();
    const f = await startEndpoint(org, started);
    session(f, 'app-1', repo);
    const [a, b] = [await openRemote(f, org.a1, org.A), await openRemote(f, org.b1, org.B)];
    expect(await feed(b, 'f1', { lane: 'B', id: 'app-1' })).toMatchObject({ t: 'ended', reason: 'grade' });
    expect(await feed(a, 'f2', { lane: 'A', id: 'la-1' })).toMatchObject({ t: 'ended', reason: 'no-target' });
    // B's events reach no one who was refused.
    f.host.emitMachine('files.changed', { appSessionId: 'app-1', path: join(repo, 'x'), kind: 'created' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(evs(b, 'f1')).toEqual([]);
  });

  it('ends `behind` when the device leaves more than its backlog unread, as a lane B stream does', async () => {
    const repo = scratch();
    const f = await startEndpoint(org, started, { subscriptions: { backlogBytes: 2048 } });
    session(f, 'app-1', repo);
    const a = await openRemote(f, org.a1, org.A);
    const from = a.inbox.length;
    await a.channel.send({ t: 'sub', sub: 'f1', feed: 'checkout', session: { lane: 'B', id: 'app-1' }, cursor: null, credit: 1 });
    await waitFor(a, (m) => m.sub === 'f1' && m.t === 'subbed', 'the feed opened', from);
    for (let i = 0; i < 40; i++) f.host.emitMachine('files.changed', { appSessionId: 'app-1', path: join(repo, `f${i}.ts`), kind: 'created' });
    expect(await waitFor(a, (m) => m.sub === 'f1' && m.t === 'ended', 'the feed’s end', from)).toMatchObject({ reason: 'behind' });
  });

  it('ends `removed` when the caller no longer views the session', async () => {
    const repo = scratch();
    const f = await startEndpoint(org, started);
    session(f, 'app-1', repo);
    const a = await openRemote(f, org.a1, org.A);
    await feed(a, 'f1', { lane: 'B', id: 'app-1' });
    f.records.set({ lane: 'B', session: 'eng-app-1', owners: [org.B], access: 'private' }, 'app-1');
    await waitFor(a, (m) => m.sub === 'f1' && m.t === 'ended', 'the feed’s end');
    expect(of(a, 'f1').at(-1)).toMatchObject({ t: 'ended', reason: 'removed' });
  });
});

// ---- P5 O7 M6: attention and search ----------------------------------------------------------------------------------

type Item = Record<string, unknown>;

const AT = iso(Date.UTC(2026, 10, 1));

/** An attention item of `appSessionId`, a request waiting. */
function att(appSessionId: string, requestId: string): Item {
  const at = AT;
  return { id: `att-${requestId}`, appSessionId, sessionId: `eng-${appSessionId}`, kind: 'permission', request: { requestId, toolUseId: `tu-${requestId}`, taskId: null, agentId: null }, summary: 'permission', createdAt: at, state: 'pending', stateChangedAt: at, expiresAt: null };
}

/**
 * The machine's attention service, as the spine answers `attention.list` and emits `attention.changed` (owner `machine`).
 * `hold` keeps the next `attention.list` answer (computed when asked) until its release, as a read in flight.
 */
function machineAttention(f: Fixture) {
  const items = new Map<string, Item[]>();
  let held: Promise<void> | null = null;
  f.spine.handle('attention.list', async () => {
    const answer = [...items.values()].flat();
    if (held !== null) await held;
    return answer;
  });
  return {
    /** The session's items now, with no event (as before the endpoint heard of them). */
    seed(appSessionId: string, list: Item[]): void {
      items.set(appSessionId, list);
    },
    /** The session's items change: `attention.changed`. */
    set(appSessionId: string, list: Item[]): void {
      if (list.length === 0) items.delete(appSessionId);
      else items.set(appSessionId, list);
      f.host.emitMachine('attention.changed', { appSessionId, items: list, silent: [] });
    },
    hold(): () => void {
      let release: () => void = () => {};
      held = new Promise<void>((resolve) => (release = resolve));
      return () => {
        held = null;
        release();
      };
    },
  };
}

/** A lane B session in the machine's index and its record: the machine's owners own it, and `B` holds `share` (none: `listed`, so `list`). */
function shared(f: Fixture, appSessionId: string, share: 'view' | 'converse' | null, member: string = org.B): void {
  if (!f.spine.records.has(appSessionId)) f.spine.set(appSessionId, `eng-${appSessionId}`, { appId: appSessionId });
  f.records.set({ lane: 'B', session: `eng-${appSessionId}`, owners: ['@machine'], ...(share === null ? {} : { shares: [{ member, grade: share }] }) }, appSessionId);
}

/** The feed opened, and the snapshot this opening sent (its pages may follow its `subbed`). */
async function attentionFeed(r: Remote, sub: string): Promise<{ subbed: Msg; snap: Item[] }> {
  const from = r.inbox.length;
  const subbed = await feed(r, sub, null, 'attention');
  if (subbed.t !== 'subbed') return { subbed, snap: [] };
  const snap = await snapshot(r, sub, from);
  return { subbed, snap: snap.body as unknown as Item[] };
}

const bodies = (r: Remote, sub: string, from = 0) => evs(r, sub, from).map((e) => e.body as { appSessionId: string; items: Item[] });
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const engineReads = (f: Fixture) => f.host.calls.filter((c) => c.owner === 'engine-host').length;

describe('the machine’s attention feed', () => {
  it('opens as a snapshot of the items of the sessions the member views, then carries each change of such a session at the next seq, and nothing of another', async () => {
    const f = await startEndpoint(org, started);
    const machine = machineAttention(f);
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null); // listed: B holds `list`, below `view`
    machine.seed('app-1', [att('app-1', 'r1')]);
    machine.seed('app-2', [att('app-2', 'r2')]);
    const engine = engineReads(f);
    const [a, b] = [await openRemote(f, org.a1, org.A), await openRemote(f, org.b1, org.B)];

    const opened = await attentionFeed(b, 'att');
    expect(opened.subbed).toMatchObject({ t: 'subbed', mode: 'snapshot', seq: 0 });
    expect(opened.subbed.epoch).toMatch(/^attention:/);
    expect(opened.snap).toEqual([att('app-1', 'r1')]);
    expect(of(b, 'att').filter((m) => m.t === 'snap').every((m) => m.epoch === opened.subbed.epoch && m.seq === 0)).toBe(true);
    // The owner views both.
    expect((await attentionFeed(a, 'att')).snap).toEqual([att('app-1', 'r1'), att('app-2', 'r2')]);

    machine.set('app-2', [att('app-2', 'r2'), att('app-2', 'r3')]);
    machine.set('app-1', []);
    machine.set('app-1', [att('app-1', 'r4')]);
    await until(() => evs(b, 'att').length >= 2 && evs(a, 'att').length >= 3, 'the changes');
    await settle();
    expect(evs(b, 'att').map((e) => [e.epoch, e.seq])).toEqual([1, 2].map((seq) => [opened.subbed.epoch, seq]));
    expect(bodies(b, 'att')).toEqual([
      { appSessionId: 'app-1', items: [] },
      { appSessionId: 'app-1', items: [att('app-1', 'r4')] },
    ]);
    expect(bodies(a, 'att').map((body) => body.appSessionId)).toEqual(['app-2', 'app-1', 'app-1']);
    // Neither the feed nor its rule reads the engine host (which would wake a parked one), nor reports interest.
    expect(engineReads(f)).toBe(engine);
    expect(f.interest.filter(([kind, , sessions]) => kind === 'report' && (sessions ?? []).length > 0)).toEqual([]);
  });

  it('answers a resubscribe, and a new channel, with the snapshot again, as things stand then', async () => {
    const f = await startEndpoint(org, started);
    const machine = machineAttention(f);
    shared(f, 'app-1', 'view');
    machine.seed('app-1', [att('app-1', 'r1')]);
    const b = await openRemote(f, org.b1, org.B);
    const first = await attentionFeed(b, 'att');
    machine.set('app-1', [att('app-1', 'r1'), att('app-1', 'r2')]);
    await until(() => evs(b, 'att').length === 1, 'the change');

    const from = b.inbox.length;
    const again = await attentionFeed(b, 'att');
    expect(again.subbed).toMatchObject({ t: 'subbed', mode: 'snapshot', seq: 0, epoch: first.subbed.epoch });
    expect(snapshots(b, 'att')).toHaveLength(2);
    expect(again.snap).toEqual([att('app-1', 'r1'), att('app-1', 'r2')]);
    expect(of(b, 'att', from).filter((m) => m.t === 'ended')).toEqual([]);

    b.channel.close('closed');
    const b2 = await openRemote(f, org.b1, org.B);
    expect((await attentionFeed(b2, 'att')).snap).toEqual([att('app-1', 'r1'), att('app-1', 'r2')]);
  });

  it('empties a session whose share is withdrawn, and keeps the feed and the other session', async () => {
    const f = await startEndpoint(org, started);
    const machine = machineAttention(f);
    shared(f, 'app-1', 'view');
    shared(f, 'app-3', 'converse');
    machine.seed('app-1', [att('app-1', 'r1')]);
    machine.seed('app-3', [att('app-3', 'r3')]);
    const b = await openRemote(f, org.b1, org.B);
    expect((await attentionFeed(b, 'att')).snap).toEqual([att('app-1', 'r1'), att('app-3', 'r3')]);

    shared(f, 'app-1', null);
    await until(() => evs(b, 'att').length === 1, 'the withdrawn session emptied');
    expect(bodies(b, 'att')).toEqual([{ appSessionId: 'app-1', items: [] }]);
    machine.set('app-1', [att('app-1', 'r1'), att('app-1', 'r5')]);
    machine.set('app-3', [att('app-3', 'r3'), att('app-3', 'r6')]);
    await until(() => evs(b, 'att').length === 2, 'the other session’s change');
    await settle();
    expect(bodies(b, 'att')[1]).toEqual({ appSessionId: 'app-3', items: [att('app-3', 'r3'), att('app-3', 'r6')] });
    expect(evs(b, 'att')).toHaveLength(2);
    expect(of(b, 'att').filter((m) => m.t === 'ended')).toEqual([]);
  });

  it('shows a session’s waiting permission at once when it is shared, with no reconnect', async () => {
    const f = await startEndpoint(org, started);
    const machine = machineAttention(f);
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null);
    machine.seed('app-1', [att('app-1', 'r1')]);
    const b = await openRemote(f, org.b1, org.B);
    expect((await attentionFeed(b, 'att')).snap).toEqual([att('app-1', 'r1')]);
    // A permission raised on a session B can't view yet: not delivered.
    machine.set('app-2', [att('app-2', 'r2')]);
    await settle();
    expect(evs(b, 'att')).toEqual([]);

    shared(f, 'app-2', 'view');
    await until(() => evs(b, 'att').length === 1, 'the shared session’s items');
    expect(bodies(b, 'att')).toEqual([{ appSessionId: 'app-2', items: [att('app-2', 'r2')] }]);
    expect(snapshots(b, 'att')).toHaveLength(1);
  });

  it('is an open, empty feed for a member who views nothing, which fills at the first share', async () => {
    const f = await startEndpoint(org, started);
    const machine = machineAttention(f);
    shared(f, 'app-1', null);
    machine.seed('app-1', [att('app-1', 'r1')]);
    const b = await openRemote(f, org.b1, org.B);
    const opened = await attentionFeed(b, 'att');
    expect(opened.subbed).toMatchObject({ t: 'subbed', mode: 'snapshot' });
    expect(opened.snap).toEqual([]);
    machine.set('app-1', [att('app-1', 'r1'), att('app-1', 'r2')]);
    await settle();
    expect(of(b, 'att').filter((m) => m.t === 'ev' || m.t === 'ended')).toEqual([]);

    shared(f, 'app-1', 'view');
    await until(() => evs(b, 'att').length === 1, 'the first share’s items');
    expect(bodies(b, 'att')).toEqual([{ appSessionId: 'app-1', items: [att('app-1', 'r1'), att('app-1', 'r2')] }]);
  });

  it('loses no item and leaks none when record changes and attention changes interleave', async () => {
    const f = await startEndpoint(org, started);
    const machine = machineAttention(f);
    shared(f, 'app-1', 'view');
    machine.seed('app-1', [att('app-1', 'r1')]);
    const b = await openRemote(f, org.b1, org.B);
    await attentionFeed(b, 'att');

    machine.set('app-1', [att('app-1', 'r1'), att('app-1', 'r2')]);
    shared(f, 'app-1', null);
    machine.set('app-1', [att('app-1', 'r1'), att('app-1', 'r2'), att('app-1', 'r3')]); // B can't view it now
    shared(f, 'app-1', 'view');
    machine.set('app-1', [att('app-1', 'r3')]);
    await until(() => evs(b, 'att').length >= 4, 'the interleaved changes');
    await settle();
    expect(bodies(b, 'att')).toEqual([
      { appSessionId: 'app-1', items: [att('app-1', 'r1'), att('app-1', 'r2')] },
      { appSessionId: 'app-1', items: [] },
      { appSessionId: 'app-1', items: [att('app-1', 'r1'), att('app-1', 'r2'), att('app-1', 'r3')] },
      { appSessionId: 'app-1', items: [att('app-1', 'r3')] },
    ]);
  });

  it('delivers nothing of a session first heard while its placement is read, once the share is withdrawn before the read lands', async () => {
    const f = await startEndpoint(org, started);
    const machine = machineAttention(f);
    shared(f, 'app-1', 'view');
    shared(f, 'app-4', 'view');
    const b = await openRemote(f, org.b1, org.B);
    await attentionFeed(b, 'att');
    // The spine's `session.get` of app-4 held.
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const dispatch = f.spine.dispatch.bind(f.spine);
    f.spine.dispatch = async (name, input, client) => {
      if (name === 'session.get' && (input as { appSessionId?: string }).appSessionId === 'app-4') await held;
      return dispatch(name, input, client);
    };
    machine.set('app-4', [att('app-4', 'r4')]);
    await until(() => f.host.calls.some((c) => c.name === 'session.get' && (c.input as { appSessionId: string }).appSessionId === 'app-4'), 'app-4 placed');
    shared(f, 'app-4', null);
    release();
    await settle();
    expect(evs(b, 'att')).toEqual([]);
    shared(f, 'app-4', 'view');
    await until(() => evs(b, 'att').length === 1, 'app-4 shared again');
    expect(bodies(b, 'att')).toEqual([{ appSessionId: 'app-4', items: [att('app-4', 'r4')] }]);
  });

  it('cuts its snapshot to the rights that stand when it goes, not those when its read began', async () => {
    const f = await startEndpoint(org, started);
    const machine = machineAttention(f);
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null);
    machine.seed('app-1', [att('app-1', 'r1')]);
    machine.seed('app-2', [att('app-2', 'r2')]);
    const b = await openRemote(f, org.b1, org.B);
    const release = machine.hold();
    const from = b.inbox.length;
    await b.channel.send({ t: 'sub', sub: 'att', feed: 'attention', cursor: null, credit: 4 * 1024 * 1024 });
    await until(() => f.host.calls.some((c) => c.name === 'attention.list'), 'the snapshot’s read');
    shared(f, 'app-1', null); // withdrawn while the read is out
    shared(f, 'app-2', 'view'); // granted while the read is out
    release();
    const snap = await until(() => snapshots(b, 'att').at(-1), 'the snapshot');
    expect(snap).toEqual([att('app-2', 'r2')]);
    await settle();
    expect(of(b, 'att', from).filter((m) => m.t === 'ev')).toEqual([]);
  });

  it('is refused to a web-cards device, and holds one output for a device that reads nothing, which then gets the latest', async () => {
    const f = await startEndpoint(org, started, { subscriptions: { backlogBytes: 2048 } });
    const machine = machineAttention(f);
    shared(f, 'app-1', 'view');
    machine.seed('app-1', [att('app-1', 'r0')]);
    const c = await openRemote(f, org.c1, org.C, { passkey: org.passkey });
    expect(await feed(c, 'att', null, 'attention')).toMatchObject({ t: 'ended', reason: 'class' });
    const b = await openRemote(f, org.b1, org.B);
    const from = b.inbox.length;
    await b.channel.send({ t: 'sub', sub: 'att', feed: 'attention', cursor: null, credit: 1 });
    await waitFor(b, (m) => m.sub === 'att' && m.t === 'snap', 'the snapshot', from);
    // The snapshot spent the credit: 40 changes leave one output queued, never a backlog past the bound.
    for (let i = 1; i <= 40; i++) machine.set('app-1', [att('app-1', `r${i}`)]);
    await settle();
    expect(of(b, 'att', from).filter((m) => m.t === 'ev' || m.t === 'ended')).toEqual([]);
    await b.channel.send({ t: 'credit', sub: 'att', bytes: 1024 * 1024 });
    await until(() => bodies(b, 'att', from).at(-1)?.items[0]?.id === 'att-r40', 'the latest items');
    await settle();
    // The output queued before the credit came, then the latest: not each change on the way.
    expect(bodies(b, 'att', from)).toEqual([
      { appSessionId: 'app-1', items: [att('app-1', 'r1')] },
      { appSessionId: 'app-1', items: [att('app-1', 'r40')] },
    ]);
    expect(of(b, 'att', from).filter((m) => m.t === 'ended')).toEqual([]);
  });
});

describe('the each-session calls', () => {
  it('are offered as machine calls under the `each-session` rule, admitted at `list`', () => {
    for (const name of ['attention.list', 'session.search']) expect([name, OFFERS.commands[name]]).toEqual([name, { kind: 'call', executor: 'machine', target: 'each-session', grade: 'list' }]);
    expect(gradeOf('attention.list')).toBe('view');
    expect(gradeOf('session.search')).toBe('view');
  });

  it('answer `attention.list` and `session.search` cut to the sessions the caller views, and hold their input to the registry’s schema', async () => {
    const f = await startEndpoint(org, started);
    const machine = machineAttention(f);
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null);
    f.spine.set('app-5', null, { appId: 'app-5' }); // no engine session recorded: nobody's to rank
    machine.seed('app-1', [att('app-1', 'r1')]);
    machine.seed('app-2', [att('app-2', 'r2')]);
    machine.seed('app-5', [att('app-5', 'r5')]);
    machine.seed('app-9', [att('app-9', 'r9')]); // no record at all
    const hits = [
      { appSessionId: 'app-1', snippet: 'one' },
      { appSessionId: 'app-2', snippet: 'two' },
      { appSessionId: 'app-9', snippet: 'nine' },
    ];
    const searched: unknown[] = [];
    f.spine.handle('session.search', (input) => (searched.push(input), { hits, indexing: false, incomplete: true }));
    const engine = engineReads(f);
    const [a, b, c] = [await openRemote(f, org.a1, org.A), await openRemote(f, org.b1, org.B), await openRemote(f, org.c1, org.C, { passkey: org.passkey })];

    expect(await call(b, 'attention.list', null)).toMatchObject({ ok: true, output: [att('app-1', 'r1')] });
    expect(await call(a, 'attention.list', null)).toMatchObject({ ok: true, output: [att('app-1', 'r1'), att('app-2', 'r2')] });
    expect(await call(b, 'session.search', { query: 'word' })).toMatchObject({ ok: true, output: { hits: [hits[0]], indexing: false, incomplete: true } });
    expect(await call(a, 'session.search', { query: 'word' })).toMatchObject({ ok: true, output: { hits: [hits[0], hits[1]], indexing: false, incomplete: true } });
    // Each search names the sessions its caller views (milestone fix), never one the caller can't.
    expect(searched).toEqual([
      { query: 'word', sessions: ['app-1'] },
      { query: 'word', sessions: ['app-1', 'app-2'] },
    ]);

    // A share withdrawn: the next answer leaves the session out.
    shared(f, 'app-1', null);
    expect(await call(b, 'attention.list', null)).toMatchObject({ ok: true, output: [] });
    expect(await call(b, 'session.search', { query: 'word' })).toMatchObject({ ok: true, output: { hits: [] } });

    // The registry's schema, though the row carries its own grade; a web-cards device is refused by its class.
    expect(await call(b, 'session.search', { query: 5 })).toMatchObject({ ok: false, error: { code: 'malformed' } });
    expect(await call(b, 'session.search', { query: 'word', extra: 1 })).toMatchObject({ ok: false, error: { code: 'malformed' } });
    expect(await call(b, 'attention.list', { appSessionId: 'app-1' })).toMatchObject({ ok: false, error: { code: 'malformed' } });
    expect(searched).toHaveLength(3);
    expect(await call(c, 'attention.list', null)).toMatchObject({ ok: false, error: { code: 'class' } });
    expect(engineReads(f)).toBe(engine);
  });

  // Milestone fix: the store answers at most 50 hits, title matches first; a caller's search names the sessions it views,
  // so 50 title matches of sessions it can't see don't spend the limit before its own transcript's match.
  it('session.search: finds the caller’s transcript match behind 50 title matches of sessions it can’t view', async () => {
    const f = await startEndpoint(org, started);
    const dir = scratch();
    const index = new Index(join(dir, 'index.sqlite'));
    try {
      registerIndexHandlers(index, f.spine.bus as never);
      const record = (over: Parameters<typeof summary>[0], access: 'view' | 'private') => {
        const r = index.sessions.upsertFromSummary(summary(over)).record;
        f.spine.set(r.appId, r.engineSessionId, { appId: r.appId });
        f.records.set({ lane: 'B', session: r.engineSessionId!, owners: ['@machine'], ...(access === 'view' ? { shares: [{ member: org.B, grade: 'view' as const }] } : { access: 'private' as const }) }, r.appId);
        return r;
      };
      const mine = record({ customTitle: 'Shared notes' }, 'view');
      index.sessionSearch.replace(mine.appId, mine.engineSessionId!, 100, 1000, 'a needle inside the shared conversation');
      for (let n = 0; n < 50; n++) record({ customTitle: `needle private ${n}` }, 'private');
      const [a, b] = [await openRemote(f, org.a1, org.A), await openRemote(f, org.b1, org.B)];
      const answer = await call(b, 'session.search', { query: 'needle' });
      expect(answer).toMatchObject({ ok: true, output: { hits: [{ appSessionId: mine.appId }], incomplete: false } });
      expect((answer.output as { hits: Array<{ snippet: string }> }).hits[0].snippet).toContain('needle inside the shared conversation');
      // The owner views all 51: the store's limit stands, title matches first.
      const owner = await call(a, 'session.search', { query: 'needle' });
      expect((owner.output as { hits: unknown[] }).hits).toHaveLength(50);
    } finally {
      index.close();
    }
  });

  it('session.search: says `incomplete` when the cut took hits from a full page', async () => {
    const f = await startEndpoint(org, started);
    const ids = Array.from({ length: 50 }, (_, n) => `app-s${n}`);
    for (const id of ids) shared(f, id, 'view');
    const asked: unknown[] = [];
    f.spine.handle('session.search', (input) => (asked.push(input), { hits: ids.map((appSessionId) => ({ appSessionId, snippet: null })), indexing: false, incomplete: false }));
    const b = await openRemote(f, org.b1, org.B);
    expect(await call(b, 'session.search', { query: 'word' })).toMatchObject({ ok: true, output: { incomplete: false } });
    expect(asked[0]).toEqual({ query: 'word', sessions: ids });
    // One session moves to an engine session B can't view while the call is out: the cut takes its hit from a full page.
    f.records.set({ lane: 'B', session: 'eng-gone', owners: ['@machine'], access: 'private' }, 'app-s7');
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const dispatch = f.spine.dispatch.bind(f.spine);
    f.spine.dispatch = async (name, input, client) => {
      if (name === 'session.get') await held;
      return dispatch(name, input, client);
    };
    const reads = f.host.calls.filter((c) => c.name === 'session.get').length;
    const answer = call(b, 'session.search', { query: 'word' });
    await until(() => f.host.calls.filter((c) => c.name === 'session.get').length > reads, 'the placement reads');
    f.host.emitMachine('session.changed', { record: { ...f.spine.records.get('app-s7')!, engineSessionId: 'eng-gone' }, cause: 'update', revision: 2 });
    release();
    const output = (await answer).output as { hits: Array<{ appSessionId: string }>; incomplete: boolean };
    expect(output.hits).toHaveLength(49);
    expect(output.incomplete).toBe(true);
  });

  // Fix wave 2: the index's live read can be ahead of the record changes it published (they wait for its coalescing
  // tick), so no placement the call saw may widen the caller's rights: each must allow the session.
  for (const [command, input, kept, cut] of [
    ['attention.list', null, [att('app-1', 'r1')], []],
    ['session.search', { query: 'word' }, { hits: [{ appSessionId: 'app-1', snippet: 'one' }], indexing: false, incomplete: false }, { hits: [], indexing: false, incomplete: false }],
  ] as const) {
    for (const [moved, last] of [
      ['to a viewed engine session, heard, then to a private one whose notification waits', 'private'],
      ['twice, between engine sessions the caller views', 'view'],
    ] as const) {
      it(`${command}: a session that moved ${moved} while the call was out ${last === 'private' ? 'is left out' : 'stays in'}`, async () => {
        const f = await startEndpoint(org, started);
        const machine = machineAttention(f);
        shared(f, 'app-1', 'view');
        machine.seed('app-1', [att('app-1', 'r1')]);
        f.spine.handle('session.search', () => ({ hits: [{ appSessionId: 'app-1', snippet: 'one' }], indexing: false, incomplete: false }));
        f.records.set({ lane: 'B', session: 'eng-2', owners: ['@machine'], shares: [{ member: org.B, grade: 'view' }] }, 'app-1');
        f.records.set({ lane: 'B', session: 'eng-3', owners: ['@machine'], ...(last === 'private' ? { access: 'private' as const } : { shares: [{ member: org.B, grade: 'view' as const }] }) }, 'app-1');
        const b = await openRemote(f, org.b1, org.B);
        // `session.get` of app-1 held; answered from the index as it stands at the release.
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => (release = resolve));
        const dispatch = f.spine.dispatch.bind(f.spine);
        f.spine.dispatch = async (name, inputOf, client) => {
          if (name === 'session.get') await held;
          return dispatch(name, inputOf, client);
        };
        const reads = f.host.calls.filter((c) => c.name === 'session.get').length;
        const asked = call(b, command, input);
        await until(() => f.host.calls.filter((c) => c.name === 'session.get').length > reads, 'the held placement read');
        f.host.emitMachine('session.changed', { record: { ...f.spine.records.get('app-1')!, engineSessionId: 'eng-2' }, cause: 'update', revision: 2 });
        f.spine.set('app-1', 'eng-3', { appId: 'app-1' }); // the second move: in the index, its notification not yet out
        release();
        expect(await asked).toMatchObject({ ok: true, output: last === 'private' ? cut : kept });
      });
    }
  }

  // Fix wave 1: the placement a call read is not the one its answer is cut by once the session's record moved meanwhile.
  it('cut by the session’s record as it stands when the answer goes, though `session.get` answered an older one', async () => {
    const f = await startEndpoint(org, started);
    shared(f, 'app-1', 'view');
    f.records.set({ lane: 'B', session: 'eng-moved', owners: ['@machine'], access: 'private' }, 'app-1'); // B holds nothing on it
    f.spine.handle('session.search', () => ({ hits: [{ appSessionId: 'app-1', snippet: 'one' }], indexing: false, incomplete: false }));
    const b = await openRemote(f, org.b1, org.B);
    expect(await call(b, 'session.search', { query: 'word' })).toMatchObject({ ok: true, output: { hits: [{ appSessionId: 'app-1', snippet: 'one' }] } });
    // `session.get` of app-1 held; its answer, when it comes, is the record from before the move.
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const dispatch = f.spine.dispatch.bind(f.spine);
    f.spine.dispatch = async (name, input, client) => {
      const answer = await dispatch(name, input, client);
      if (name === 'session.get') await held;
      return answer;
    };
    const asked = call(b, 'session.search', { query: 'word' });
    await until(() => f.host.calls.filter((c) => c.name === 'session.get').length >= 2, 'the held placement read');
    f.host.emitMachine('session.changed', { record: { ...f.spine.records.get('app-1')!, engineSessionId: 'eng-moved' }, cause: 'update', revision: 2 });
    release();
    expect(await asked).toMatchObject({ ok: true, output: { hits: [] } });
  });
});

describe('a watch the channel installed', () => {
  it('reports its changes on the feed, and is released when the channel closes (its ref ended), leaving nothing in the files service', async () => {
    const repo = scratch();
    mkdirSync(join(repo, 'src'));
    const f = await startEndpoint(org, started);
    session(f, 'app-1', repo);
    f.spine.handle('git.worktree.list', () => listed(repo));
    const roots = new Map<string, AllowlistRecord>([['app-1', { directory: repo, additionalDirectories: [], worktree: null }]]);
    const files = registerFilesHandlers((id) => roots.get(id) ?? null, {
      bus: f.spine.bus as never,
      emit: (payload) => f.host.emitMachine('files.changed', payload),
      port: { openExternal: async () => ({ opened: false, message: null }), reveal: async () => ({ revealed: false }) } as never,
      env: {},
    });
    try {
      const a = await openRemote(f, org.a1, org.A);
      await feed(a, 'f1', { lane: 'B', id: 'app-1' });
      expect(await call(a, 'files.watch', { appSessionId: 'app-1', path: join(repo, 'src') })).toMatchObject({ ok: true });
      expect(files.watching()).toEqual([join(repo, 'src')]);
      expect(files.followed.size).toBe(1);

      writeFileSync(join(repo, 'src', 'new.ts'), 'export {};\n');
      await until(() => names(a, 'f1').some(([name, payload]) => name === 'files.changed' && payload.path === join(repo, 'src', 'new.ts')), 'the watched directory’s change on the feed', 5000);

      a.channel.close('closed');
      await until(() => files.followed.size === 0 && files.watching().length === 0, 'the closed channel’s watch released');
    } finally {
      files.dispose();
    }
  });
});

describe('the machine’s artifacts feed (P5 O7 M5a)', () => {
  const changed = (artifactId: string, change = 'updated') => ({ artifactId, kind: 'document', revision: 2, change });
  const feedNames = (r: Remote, sub: string, from = 0) => evs(r, sub, from).map((e) => e.body as { name: string; payload: Record<string, unknown> });

  it('opens with nothing to snap, then carries every library change and each change of an artifact the member views, in order, at the next seq', async () => {
    const f = await startEndpoint(org, started);
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null); // listed: B holds `list`, below `view`
    const [mine, theirs, orphan] = [randomUUID(), randomUUID(), randomUUID()];
    f.host.artifact(mine, ['app-1']);
    f.host.artifact(theirs, ['app-2']);
    f.host.artifact(orphan);
    const [a, b] = [await openRemote(f, org.a1, org.A), await openRemote(f, org.b1, org.B)];
    const opened = await feed(b, 'art', null, 'artifacts');
    expect(opened).toMatchObject({ t: 'subbed', mode: 'snapshot', seq: 0 });
    expect(opened.epoch).toMatch(/^artifacts:/);
    expect(await feed(a, 'art', null, 'artifacts')).toMatchObject({ t: 'subbed' });

    f.host.emitHost('artifacts.changed', changed(theirs));
    f.host.emitHost('artifacts.changed', changed(mine));
    f.host.emitMachine('library.changed', { revision: 7 });
    f.host.emitHost('artifacts.changed', changed(orphan, 'created'));
    await until(() => evs(b, 'art').length >= 2 && evs(a, 'art').length >= 4, 'the changes');
    await settle();
    expect(evs(b, 'art').map((e) => [e.epoch, e.seq])).toEqual([1, 2].map((seq) => [opened.epoch, seq]));
    expect(feedNames(b, 'art')).toEqual([
      { name: 'artifacts.changed', payload: changed(mine) },
      { name: 'library.changed', payload: { revision: 7 } },
    ]);
    // The machine's owner hears of every artifact, none of them placed.
    expect(feedNames(a, 'art').map((e) => e.payload.artifactId ?? e.name)).toEqual([theirs, mine, 'library.changed', orphan]);
    expect(of(b, 'art').filter((m) => m.t === 'snap')).toEqual([]);
  });

  it('carries the change of an artifact newly linked into a session the member views (the relink places it again)', async () => {
    const f = await startEndpoint(org, started);
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null);
    const doc = randomUUID();
    f.host.artifact(doc, ['app-2']);
    const b = await openRemote(f, org.b1, org.B);
    await feed(b, 'art', null, 'artifacts');
    f.host.emitHost('artifacts.changed', changed(doc)); // decided while B views none of its sessions: not B's
    await settle();
    f.host.link(doc, 'app-1');
    await until(() => evs(b, 'art').length >= 1, 'the relink');
    await settle();
    expect(feedNames(b, 'art')).toEqual([{ name: 'artifacts.changed', payload: { ...changed(doc, 'linked'), revision: 1 } }]);
  });

  it('takes back a change queued while the device read nothing once the member’s share goes, and goes on', async () => {
    const f = await startEndpoint(org, started);
    shared(f, 'app-1', 'view');
    const doc = randomUUID();
    f.host.artifact(doc, ['app-1']);
    const b = await openRemote(f, org.b1, org.B);
    await feed(b, 'art', null, 'artifacts', 1);
    f.host.emitMachine('library.changed', { revision: 1 }); // spends the credit
    await until(() => evs(b, 'art').length >= 1, 'the first change');
    f.host.emitHost('artifacts.changed', changed(doc)); // decided and queued: the device can't take it yet
    await settle();
    expect(evs(b, 'art')).toHaveLength(1);
    shared(f, 'app-1', null); // the share goes
    await settle();
    f.host.emitMachine('library.changed', { revision: 2 });
    await b.channel.send({ t: 'credit', sub: 'art', bytes: 1024 * 1024 });
    await until(() => evs(b, 'art').length >= 2, 'the next change');
    await settle();
    expect(feedNames(b, 'art')).toEqual([
      { name: 'library.changed', payload: { revision: 1 } },
      { name: 'library.changed', payload: { revision: 2 } },
    ]);
  });

  it('holds a change queued on its placement when a `caps` refresh drops the placement, and takes it back once it no longer stands', async () => {
    const f = await startEndpoint(org, started);
    shared(f, 'app-1', 'view');
    const doc = randomUUID();
    f.host.artifact(doc, ['app-1']);
    const b = await openRemote(f, org.b1, org.B);
    await feed(b, 'art', null, 'artifacts', 1);
    f.host.emitMachine('library.changed', { revision: 1 }); // spends the credit
    await until(() => evs(b, 'art').length >= 1, 'the first change');
    f.host.emitHost('artifacts.changed', changed(doc)); // placed, decided and queued: the device can't take it yet
    await settle();
    f.host.artifacts.get(doc)!.links = []; // silently an orphan: only the refresh says the placement is old
    f.endpoint.channels.refreshCaps();
    await b.channel.send({ t: 'credit', sub: 'art', bytes: 1024 * 1024 }); // nothing else happens to the feed meanwhile
    await settle();
    f.host.emitMachine('library.changed', { revision: 2 });
    await until(() => evs(b, 'art').length >= 2, 'the next change');
    await settle();
    expect(feedNames(b, 'art')).toEqual([
      { name: 'library.changed', payload: { revision: 1 } },
      { name: 'library.changed', payload: { revision: 2 } },
    ]);
  });

  it('widens as a session of an artifact becomes the member’s, and narrows as it stops being so', async () => {
    const f = await startEndpoint(org, started);
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null);
    const doc = randomUUID();
    f.host.artifact(doc, ['app-2']);
    const b = await openRemote(f, org.b1, org.B);
    await feed(b, 'art', null, 'artifacts');
    f.host.emitHost('artifacts.changed', { ...changed(doc), revision: 2 }); // B views none of its sessions
    await settle();
    shared(f, 'app-2', 'view'); // widens
    await settle();
    f.host.emitHost('artifacts.changed', { ...changed(doc), revision: 3 });
    await until(() => evs(b, 'art').length >= 1, 'the widened change');
    shared(f, 'app-2', null); // narrows
    await settle();
    f.host.emitHost('artifacts.changed', { ...changed(doc), revision: 4 });
    f.host.emitMachine('library.changed', { revision: 9 });
    await until(() => evs(b, 'art').length >= 2, 'the library change');
    await settle();
    expect(feedNames(b, 'art')).toEqual([
      { name: 'artifacts.changed', payload: { ...changed(doc), revision: 3 } },
      { name: 'library.changed', payload: { revision: 9 } },
    ]);
  });

  it('is refused to a web-cards device', async () => {
    const f = await startEndpoint(org, started);
    const c = await openRemote(f, org.c1, org.C, { passkey: org.passkey });
    expect(await feed(c, 'art', null, 'artifacts')).toMatchObject({ t: 'ended', reason: 'class' });
  });
});

// The desk track's review (P2): bounds the feed couldn't read (the session's record unread: the spine away) are none it
// delivers against, a file's change or an scm run's output held, never taken as a session with no root.
describe('a checkout feed whose bounds couldn’t be read', () => {
  it('delivers no file change and no scm output until bounds are read', async () => {
    const home = scratch();
    const sent: unknown[] = [];
    const away = async () => ({ t: 'res', id: 'x', ok: false, error: { code: 'host_unavailable', message: 'the spine is away' } }) as never;
    const feeds = new PlaneFeeds({ dispatch: away, bounds: new CheckoutBounds(() => [home]), ranks: (() => new Map()) as never, artifacts: { onDropped: () => () => {} } as never, leases: {} as never, browser: () => null, cursors: { seal: (entry) => entry.id }, log: () => {} });
    const sub = {
      message: { feed: 'checkout' },
      session: { lane: 'B', id: 'app-1' },
      channel: { client: undefined },
      ended: false,
      backlog: 0,
      subbed: () => {},
      ev: (_cursor: unknown, body: unknown) => void sent.push(body),
      end: () => {},
    } as unknown as Subscription;
    feeds.open(sub);
    await new Promise((resolve) => setTimeout(resolve, 20));
    feeds.event('machine', { name: 'files.changed', payload: { appSessionId: 'app-1', path: join(home, 'notes.txt'), kind: 'changed' } });
    feeds.event('machine', { name: 'files.changed', payload: { appSessionId: 'app-1', path: '/elsewhere/a.ts', kind: 'changed' } });
    feeds.event('machine', { name: 'scm.remote.output', payload: { appSessionId: 'app-1', token: randomUUID(), seq: 1, kind: 'stdout', text: 'pushed' } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent).toEqual([]);
    feeds.stop();
  });
});

// ---- The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P6, §P7) ------------
// Over a real sealed channel, for a terminal session and a MAWS-run session: the machine's `sheet` feed tells a sheet to
// a subscriber who views its session and to no other, and takes back what waits once the rights go; the `attention`
// feed and `attention.list` admit each sheet item by the sheet's resolver, a terminal session's only where both sides
// listed `rl2.sheet`. The index's bindings are one table, which the endpoint reads and the spine's `sheet.session` answers.

const TERMINAL = '5eed0000-0000-4000-8000-0000000000a1';
const RUN = '5eed0000-0000-4000-8000-0000000000b1';
const MOVED = '5eed0000-0000-4000-8000-0000000000b2';
const SHEET = ['rl2.sheet'];

function sheetSummary(session: string, open = 1): Record<string, unknown> {
  return { session, appSessionId: null, title: null, live: null, seq: 1, open, queued: 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: false };
}

/** The sheet's "Question waiting" item of `session`'s `q`, listed under `appSessionId`. */
function sheetAtt(appSessionId: string, session: string, q = 'q1'): Item {
  return { id: `sheet:${session}:${q}`, appSessionId, sessionId: session, kind: 'async_input', request: { requestId: q, toolUseId: `call-${q}`, taskId: null, agentId: null }, summary: 'Which one?', createdAt: AT, state: 'pending', stateChangedAt: AT, expiresAt: null };
}

/**
 * A machine with sheets: its index's bindings (engine session → app session), its `sheet.list` and `sheet.changed`, its
 * attention items (`attention.list`, `attention.snapshot`, `attention.changed`); C holds a native device here too (c2).
 */
async function sheetMachine() {
  const c2 = await newDevice('c2');
  const index = { rows: new Map<string, { appSessionId: string }>(), ready: true };
  const f = await startEndpoint(org, started, {
    sheetBindings: { ready: () => index.ready, of: (session) => index.rows.get(session) ?? null },
    amend: (s) => void s.members.find((m) => m.id === org.C)!.devices.push(c2.device),
    limits: { perSource: { burst: 100, perMinute: 6_000 }, overall: { burst: 100, perMinute: 6_000 } },
  });
  const sheets = new Map<string, Record<string, unknown>>();
  const items = new Map<string, Item[]>();
  const silent = new Set<string>();
  f.spine.handle('sheet.session', (input) => {
    if (!index.ready) throw new Error('the index is unavailable');
    const session = (input as { session?: string }).session;
    return { placement: (session === undefined ? undefined : index.rows.get(session)) ?? null };
  });
  f.spine.handle('sheet.list', () => ({ sessions: [...sheets.values()], door: { known: false } }));
  let held: Promise<void> | null = null;
  // the answer is made when the read arrives, and reaches the endpoint once a hold (`holdList`) is let go
  f.spine.handle('attention.list', async () => {
    const answer = [...items.values()].flat();
    await held;
    return answer;
  });
  f.spine.handle('attention.snapshot', () => {
    const all = [...items.values()].flat();
    return { items: all, silent: all.map((item) => item.id as string).filter((id) => silent.has(id)) };
  });
  const s = await sminos(f, []);
  const asked = (name: string) => f.host.calls.filter((c) => c.name === name).length;
  return {
    f,
    c2,
    index,
    sheets,
    items,
    silent,
    asked,
    /** A terminal session: sminos's lane A record (the machine's owners', B holding `share`), and the index's discovered record. */
    async terminal(session: string, appSessionId: string, share: 'view' | null) {
      s.send({ t: 'member', ...laneAMember({ session, alias: session.slice(-4), ...(share === null ? {} : { shares: [{ member: org.B, grade: share }] }) }) });
      await until(() => {
        const record = f.endpoint.rl10.members.record({ lane: 'A', session });
        return record !== null && (record.shares ?? []).length === (share === null ? 0 : 1);
      }, 'sminos’s record of the terminal session');
      f.spine.set(appSessionId, session, { appId: appSessionId });
      index.rows.set(session, { appSessionId });
    },
    /** A MAWS-run session: its app session's record, sminos's lane B record (the machine's owners', B holding `share`), its binding. */
    run(session: string, appSessionId: string, share: 'view' | null) {
      f.spine.set(appSessionId, session, { appId: appSessionId });
      f.records.set({ lane: 'B', session, owners: ['@machine'], ...(share === null ? {} : { shares: [{ member: org.B, grade: share }] }) }, appSessionId);
      index.rows.set(session, { appSessionId });
    },
    announce(session: string, next: Record<string, unknown> | null) {
      if (next === null) sheets.delete(session);
      else sheets.set(session, next);
      f.host.emitMachine('sheet.changed', { session, summary: next });
    },
    holdList(): () => void {
      let release: () => void = () => {};
      held = new Promise<void>((resolve) => (release = resolve));
      return () => {
        held = null;
        release();
      };
    },
    attention(appSessionId: string, list: Item[], quiet: string[] = []) {
      if (list.length === 0) items.delete(appSessionId);
      else items.set(appSessionId, list);
      f.host.emitMachine('attention.changed', { appSessionId, items: list, silent: quiet });
    },
  };
}

async function sheetFeed(r: Remote, sub: string, credit = 4 * 1024 * 1024): Promise<Msg> {
  const from = r.inbox.length;
  await r.channel.send({ t: 'sub', sub, feed: 'sheet', cursor: null, credit } as never);
  return waitFor(r, (m) => m.sub === sub && (m.t === 'subbed' || m.t === 'ended'), `the answer to sheet feed ${sub}`, from);
}

describe.each(['terminal', 'MAWS-run'] as const)('the machine’s sheet feed, for a %s session (the question sheet’s C6.1)', (kind) => {
  const place = async (m: Awaited<ReturnType<typeof sheetMachine>>, share: 'view' | null) => {
    const session = kind === 'terminal' ? TERMINAL : RUN;
    if (kind === 'terminal') await m.terminal(session, 'app-s', share);
    else m.run(session, 'app-s', share);
    return session;
  };

  it('shows a subscriber who views the session its sheet and each change, and one who does not nothing (A3)', async () => {
    const m = await sheetMachine();
    const session = await place(m, 'view');
    m.sheets.set(session, sheetSummary(session));
    const [b, c] = [await openRemote(m.f, org.b1, org.B, { capabilities: SHEET }), await openRemote(m.f, m.c2, org.C, { capabilities: SHEET })];
    for (const r of [b, c]) expect(await sheetFeed(r, 'sh')).toMatchObject({ t: 'subbed', mode: 'snapshot', seq: 0 });
    expect((await snapshot(b, 'sh')).body).toEqual({ sessions: [sheetSummary(session)] });
    expect((await snapshot(c, 'sh')).body).toEqual({ sessions: [] });
    m.announce(session, sheetSummary(session, 2));
    await until(() => evs(b, 'sh').length === 1, 'the change told to the viewer');
    await settle();
    expect(evs(b, 'sh').map((e) => e.body)).toEqual([{ session, summary: sheetSummary(session, 2) }]);
    expect(evs(c, 'sh')).toEqual([]);
    expect(JSON.stringify(c.inbox)).not.toContain(session);
  });

  it('takes back a change waiting for the device’s credit once the share goes, and tells the session gone (A6)', async () => {
    const m = await sheetMachine();
    const session = await place(m, 'view');
    m.sheets.set(session, sheetSummary(session));
    const b = await openRemote(m.f, org.b1, org.B, { capabilities: SHEET });
    await sheetFeed(b, 'sh', 1); // the snapshot spends the credit
    await snapshot(b, 'sh');
    m.announce(session, sheetSummary(session, 7));
    await settle();
    expect(evs(b, 'sh')).toEqual([]);
    await place(m, null); // the share removed: the endpoint hears the record's change
    await settle();
    await b.channel.send({ t: 'credit', sub: 'sh', bytes: 1 << 20 } as never);
    await until(() => evs(b, 'sh').length === 1, 'the session told gone');
    await settle();
    expect(evs(b, 'sh').map((e) => e.body)).toEqual([{ session, summary: null }]);
    expect(JSON.stringify(b.inbox)).not.toContain('"open":7');
  });
});

describe('the machine’s sheet feed, admitted (the question sheet’s C6.1)', () => {
  it('is refused to a web-cards device (`class`), and ended `not-offered` for a native device that did not list `rl2.sheet`, the machine asked nothing', async () => {
    const m = await sheetMachine();
    const phone = await openRemote(m.f, org.c1, org.C, { passkey: org.passkey, capabilities: SHEET });
    expect(await sheetFeed(phone, 'sh')).toMatchObject({ t: 'ended', reason: 'class' });
    const before = [m.asked('sheet.list'), m.asked('sheet.session')];
    const older = await openRemote(m.f, org.b1, org.B);
    expect(await sheetFeed(older, 'sh')).toMatchObject({ t: 'ended', reason: 'not-offered' });
    await settle();
    expect([m.asked('sheet.list'), m.asked('sheet.session')]).toEqual(before);
  });
});

describe('the attention feed’s sheet items over a sealed channel (the question sheet’s C6.1)', () => {
  it('sends a terminal session’s sheet item to a viewer where both sides listed `rl2.sheet`, and nothing else of its app session; a MAWS-run session’s on its own standing (A13)', async () => {
    const m = await sheetMachine();
    await m.terminal(TERMINAL, 'app-t', 'view');
    m.run(RUN, 'app-r', 'view');
    m.items.set('app-t', [sheetAtt('app-t', TERMINAL), att('app-t', 'perm')]);
    m.items.set('app-r', [sheetAtt('app-r', RUN)]);
    m.silent.add(`sheet:${RUN}:q1`);
    const b = await openRemote(m.f, org.b1, org.B, { capabilities: SHEET });
    const c = await openRemote(m.f, m.c2, org.C, { capabilities: SHEET });
    await feed(b, 'att', null, 'attention');
    await feed(c, 'att', null, 'attention');
    // the sessions by the earliest item of each sent, here all asked at once, so by their ids (the branch review: never
    // the order the machine first heard of them)
    expect((await snapshot(b, 'att')).body).toEqual({ items: [sheetAtt('app-r', RUN), sheetAtt('app-t', TERMINAL)], silent: [`sheet:${RUN}:q1`] });
    expect((await snapshot(c, 'att')).body).toEqual({ items: [], silent: [] });
    m.attention('app-t', [sheetAtt('app-t', TERMINAL), sheetAtt('app-t', TERMINAL, 'q2'), att('app-t', 'perm')], [`sheet:${TERMINAL}:q2`]);
    await until(() => evs(b, 'att').length === 1, 'the terminal session’s change');
    await settle();
    expect(evs(b, 'att').map((e) => e.body)).toEqual([{ appSessionId: 'app-t', items: [sheetAtt('app-t', TERMINAL), sheetAtt('app-t', TERMINAL, 'q2')], silent: [`sheet:${TERMINAL}:q2`] }]);
    expect(evs(c, 'att')).toEqual([]);
    expect(m.asked('attention.list')).toBe(0);
  });

  it('sends a device that did not list `rl2.sheet` today’s shapes and no terminal session’s item, reading `attention.list` alone', async () => {
    const m = await sheetMachine();
    await m.terminal(TERMINAL, 'app-t', 'view');
    m.run(RUN, 'app-r', 'view');
    shared(m.f, 'app-1', 'view');
    m.items.set('app-t', [sheetAtt('app-t', TERMINAL)]);
    m.items.set('app-r', [sheetAtt('app-r', RUN)]);
    m.items.set('app-1', [att('app-1', 'r1')]);
    const b = await openRemote(m.f, org.b1, org.B);
    const opened = await attentionFeed(b, 'att');
    // what master sends this device in a scene where nothing rebinds: the array, then `{appSessionId, items}`, but for
    // the snapshot's sessions, by the earliest item of each sent, here all asked at once, so by their ids (the branch
    // review: master's is the order the machine first heard of each, which an item the device cannot view can set)
    expect(opened.snap).toEqual([att('app-1', 'r1'), sheetAtt('app-r', RUN)]);
    m.attention('app-r', [sheetAtt('app-r', RUN), sheetAtt('app-r', RUN, 'q2')], [`sheet:${RUN}:q2`]);
    m.attention('app-t', [sheetAtt('app-t', TERMINAL), sheetAtt('app-t', TERMINAL, 'q2')]);
    m.attention('app-1', [att('app-1', 'r1'), att('app-1', 'r2')]);
    await until(() => evs(b, 'att').length === 2, 'the changes');
    await settle();
    expect(evs(b, 'att').map((e) => e.body)).toEqual([
      { appSessionId: 'app-r', items: [sheetAtt('app-r', RUN), sheetAtt('app-r', RUN, 'q2')] },
      { appSessionId: 'app-1', items: [att('app-1', 'r1'), att('app-1', 'r2')] },
    ]);
    expect(m.asked('attention.snapshot')).toBe(0);
    expect(JSON.stringify(b.inbox)).not.toContain(TERMINAL);
  });

  it('sends no MAWS-run sheet item whose app session was since bound to an engine session another member views, to that member (who master sends it to)', async () => {
    const m = await sheetMachine();
    m.run(RUN, 'app-r', null);
    // app-r runs MOVED now, which B views; the index's record of the old transcript holds RUN
    m.f.spine.set('app-r', MOVED, { appId: 'app-r' });
    m.f.records.set({ lane: 'B', session: MOVED, owners: ['@machine'], shares: [{ member: org.B, grade: 'view' }] }, 'app-r');
    m.index.rows.set(RUN, { appSessionId: 'app-old' });
    m.items.set('app-r', [sheetAtt('app-r', RUN)]);
    const b = await openRemote(m.f, org.b1, org.B);
    expect((await attentionFeed(b, 'att')).snap).toEqual([]);
    expect(await call(b, 'attention.list', null)).toMatchObject({ ok: true, output: [] });
  });
});

describe('attention.list’s sheet items (the question sheet’s C6.1)', () => {
  it('keeps a terminal session’s sheet item for a viewer where both sides listed `rl2.sheet`, and for nobody else', async () => {
    const m = await sheetMachine();
    await m.terminal(TERMINAL, 'app-t', 'view');
    m.items.set('app-t', [sheetAtt('app-t', TERMINAL), att('app-t', 'perm')]);
    // A owns the machine, so views the terminal session, from a device that did not list the name
    const [b, c, older] = [await openRemote(m.f, org.b1, org.B, { capabilities: SHEET }), await openRemote(m.f, m.c2, org.C, { capabilities: SHEET }), await openRemote(m.f, org.a1, org.A)];
    expect(await call(b, 'attention.list', null)).toMatchObject({ ok: true, output: [sheetAtt('app-t', TERMINAL)] });
    expect(await call(c, 'attention.list', null)).toMatchObject({ ok: true, output: [] });
    expect(await call(older, 'attention.list', null)).toMatchObject({ ok: true, output: [] });
  });

  it('keeps no sheet item whose app session rebinds between the machine’s answer and the placements on the new session’s standing', async () => {
    const m = await sheetMachine();
    m.run(RUN, 'app-r', 'view');
    m.items.set('app-r', [sheetAtt('app-r', RUN)]);
    const b = await openRemote(m.f, org.b1, org.B, { capabilities: SHEET });
    expect(await call(b, 'attention.list', null)).toMatchObject({ ok: true, output: [sheetAtt('app-r', RUN)] });
    // the machine's answer, made, is held; meanwhile app-r is bound to MOVED, which B views, and RUN to the old
    // transcript's record, which B does not: the placements, read after, say MOVED
    const release = m.holdList();
    const answer = call(b, 'attention.list', null);
    await until(() => m.f.host.calls.filter((c) => c.name === 'attention.list').length >= 2, 'the machine’s answer');
    m.f.spine.set('app-r', MOVED, { appId: 'app-r' });
    m.f.records.set({ lane: 'B', session: MOVED, owners: ['@machine'], shares: [{ member: org.B, grade: 'view' }] }, 'app-r');
    m.f.records.set({ lane: 'B', session: RUN, owners: ['@machine'] }, 'app-old');
    m.index.rows.set(RUN, { appSessionId: 'app-old' });
    release();
    expect(await answer).toMatchObject({ ok: true, output: [] });
  });
  it('answers its sessions by the earliest item of each it is sent, alike whether an item the caller cannot view is earlier still or made a session known to the machine first (N23)', async () => {
    const [T0, T2, T3] = [iso(Date.UTC(2026, 10, 1, 9, 0)), iso(Date.UTC(2026, 10, 1, 9, 2)), iso(Date.UTC(2026, 10, 1, 9, 3))];
    const answers: unknown[] = [];
    for (const hidden of [true, false]) {
      const m = await sheetMachine();
      m.run(MOVED, 'app-p', 'view');
      m.run('5eed0000-0000-4000-8000-0000000000b3', 'app-q', 'view'); // a second MAWS-run session B views
      m.run(RUN, 'app-r', null); // one B does not view, whose sheet item app-p's list carries, earlier than anything B is sent
      const secret = { ...sheetAtt('app-p', RUN), createdAt: T0 };
      // the machine lists its sessions in the order it first heard of each: with the hidden item, app-p first
      if (hidden) m.items.set('app-p', [secret]);
      m.items.set('app-q', [{ ...att('app-q', 'perm'), createdAt: T2 }]);
      m.items.set('app-p', hidden ? [{ ...att('app-p', 'perm'), createdAt: T3 }, secret] : [{ ...att('app-p', 'perm'), createdAt: T3 }]);
      const b = await openRemote(m.f, org.b1, org.B, { capabilities: SHEET });
      const { ok, output } = (await call(b, 'attention.list', null)) as { ok?: unknown; output?: unknown };
      answers.push({ ok, output });
    }
    expect(answers[1]).toEqual({ ok: true, output: [{ ...att('app-q', 'perm'), createdAt: T2 }, { ...att('app-p', 'perm'), createdAt: T3 }] });
    expect(answers[0]).toEqual(answers[1]);
  });

  it('answers its sessions as the machine lists them where no item is hidden and its sessions were first heard of in the order of their items (master’s order)', async () => {
    const m = await sheetMachine();
    const sessions = [['app-z', MOVED, 1], ['app-m', '5eed0000-0000-4000-8000-0000000000b3', 2], ['app-a', '5eed0000-0000-4000-8000-0000000000b4', 3]] as const; // not the ids' order
    for (const [id, engine, minute] of sessions) {
      m.run(engine, id, 'view');
      m.items.set(id, [{ ...att(id, 'perm'), createdAt: iso(Date.UTC(2026, 10, 1, 9, minute)) }]);
    }
    const b = await openRemote(m.f, org.b1, org.B, { capabilities: SHEET });
    const { ok, output } = (await call(b, 'attention.list', null)) as { ok?: unknown; output?: unknown };
    expect({ ok, output }).toEqual({ ok: true, output: [...m.items.values()].flat() });
    expect((output as Item[]).map((item) => item.appSessionId)).toEqual(['app-z', 'app-m', 'app-a']);
  });

  it('reads no placement for an app session that lists only sheet items, so a read of it that would fail fails nothing, alike with a sheet the caller cannot view and without (N23)', async () => {
    const answers: unknown[] = [];
    for (const withSheet of [true, false]) {
      const m = await sheetMachine();
      m.run(MOVED, 'app-p', 'view');
      m.items.set('app-p', [att('app-p', 'perm')]);
      if (withSheet) {
        m.run(RUN, 'app-h', null); // a MAWS-run session B does not view, its sheet listed under app-h
        m.items.set('app-h', [sheetAtt('app-h', RUN)]);
      }
      // the spine cannot answer for app-h
      m.f.spine.handle('session.get', (input) => {
        const id = (input as { appSessionId: string }).appSessionId;
        if (id === 'app-h') throw new Error('away');
        return m.f.spine.records.get(id) ?? null;
      });
      const b = await openRemote(m.f, org.b1, org.B, { capabilities: SHEET });
      const { ok, code, output } = (await call(b, 'attention.list', null)) as { ok?: unknown; code?: unknown; output?: unknown };
      answers.push({ ok, code, output });
    }
    expect(answers[1]).toMatchObject({ ok: true, output: [att('app-p', 'perm')] });
    expect(answers[0]).toEqual(answers[1]);
  });
});
