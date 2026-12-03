import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { GitDiff, GitStatus } from '@shared/ipc/schema/git';
import { fakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { checkoutKey } from '../ipc/machine';
import { changeLine } from '../panel/summary/derive';
import { createGitStore } from './git';

const M = TEST_MACHINE;
const DIR = '/work/repo/sub';
const status = (over: Partial<GitStatus> = {}): GitStatus => ({
  repoRoot: '/work/repo', gitDir: '/work/repo/.git', commonDir: '/work/repo/.git', isWorktree: false, branch: 'main', head: 'abcdef1', upstream: null,
  remoteUrl: null, ahead: 0, behind: 0, dirty: true, files: [{ path: 'a.ts', oldPath: null, index: '.', worktree: 'M', untracked: false }], stashCount: 0,
  checkedAt: '2026-09-29T10:00:00.000Z', ...over,
});
const diff = (insertions: number): GitDiff => ({ patch: '', files: [{ path: 'a.ts', oldPath: null, insertions, deletions: 0, binary: false }] });
const DELAY = 5;
const wait = (ms = DELAY * 4) => new Promise((resolve) => setTimeout(resolve, ms));

// main answers an unwatch at once; `holdUnwatch` leaves each to the test (`fake.reply('git.unwatch', …)`)
function setup({ holdUnwatch = false } = {}) {
  const fake = fakeClient(holdUnwatch ? {} : { 'git.unwatch': undefined });
  const store = createGitStore(fake.client, { diffDelayMs: DELAY });
  return { fake, store, entry: () => store.getState().entries.get(checkoutKey(M, DIR)) };
}

describe('git store', () => {
  it('two watchers of one directory invoke git.watch once and git.unwatch once after both release', async () => {
    const { fake, store, entry } = setup();
    const first = store.getState().watch(M, DIR);
    const second = store.getState().watch(M, DIR);
    expect(fake.invoked('git.watch')).toEqual([{ directory: DIR }]);
    await fake.reply('git.watch', status());
    expect(fake.invoked('git.diff')).toEqual([{ directory: DIR, scope: 'all' }]);
    await fake.reply('git.diff', diff(3));
    expect(entry()).toMatchObject({ root: '/work/repo', status: status(), uncommitted: { files: diff(3).files }, error: null });
    first();
    await wait();
    expect(fake.invoked('git.unwatch')).toEqual([]);
    second();
    await wait();
    expect(fake.invoked('git.unwatch')).toEqual([{ directory: DIR }]);
  });

  it('a git.changed for the root takes the status and re-runs git.diff once, even when two events arrive during one diff', async () => {
    const { fake, store, entry } = setup();
    store.getState().watch(M, DIR);
    await fake.reply('git.watch', status());
    expect(fake.pending('git.diff')).toBe(1); // the watch's own diff, held
    const changed = status({ files: [...status().files, { path: 'b.ts', oldPath: null, index: '.', worktree: 'M', untracked: false }] });
    store.getState().applyChanged({ repoRoot: '/work/repo', status: changed, reason: 'worktree' }, M);
    await wait();
    store.getState().applyChanged({ repoRoot: '/work/repo', status: changed, reason: 'worktree' }, M);
    await wait();
    expect(entry()!.status).toBe(changed);
    expect(fake.invoked('git.diff')).toHaveLength(1); // one in flight per directory
    await fake.reply('git.diff', diff(1));
    expect(fake.invoked('git.diff')).toHaveLength(2); // the changes during it re-run it once
    await fake.reply('git.diff', diff(2));
    await wait();
    expect(fake.invoked('git.diff')).toHaveLength(2);
    expect(entry()!.uncommitted!.files).toEqual(diff(2).files);
  });

  it('ignores a git.changed for another root, and for a directory nobody watches any more', async () => {
    const { fake, store, entry } = setup();
    const release = store.getState().watch(M, DIR);
    await fake.reply('git.watch', status());
    await fake.reply('git.diff', diff(1));
    store.getState().applyChanged({ repoRoot: '/elsewhere', status: status({ repoRoot: '/elsewhere' }), reason: 'worktree' }, M);
    await wait();
    expect(entry()!.status!.repoRoot).toBe('/work/repo');
    release();
    store.getState().applyChanged({ repoRoot: '/work/repo', status: status({ branch: 'other' }), reason: 'head' }, M);
    await wait();
    expect(entry()).toBeUndefined();
    expect(fake.invoked('git.diff')).toHaveLength(1);
  });

  it('a clean status needs no diff and forgets the last one, so a tree that turns dirty again waits for a fresh sum', async () => {
    const { fake, store, entry } = setup();
    store.getState().watch(M, DIR);
    await fake.reply('git.watch', status());
    await fake.reply('git.diff', diff(1));
    store.getState().applyChanged({ repoRoot: '/work/repo', status: status({ dirty: false, files: [] }), reason: 'index' }, M);
    await wait();
    expect(entry()!.uncommitted).toBeNull();
    expect(fake.invoked('git.diff')).toHaveLength(1);
    store.getState().applyChanged({ repoRoot: '/work/repo', status: status(), reason: 'worktree' }, M);
    expect(entry()!.uncommitted).toBeNull();
    await wait();
    expect(fake.invoked('git.diff')).toHaveLength(2);
  });

  it('a git.watch failure sets error and leaves root null', async () => {
    const { fake, store, entry } = setup();
    store.getState().watch(M, DIR);
    await fake.fail('git.watch', 'not a git repository');
    expect(entry()).toEqual({ root: null, status: null, uncommitted: null, error: 'not a git repository' });
    expect(fake.invoked('git.diff')).toEqual([]);
  });

  it('a git.diff failure after a successful watch keeps the status and records why', async () => {
    const { fake, store, entry } = setup();
    store.getState().watch(M, DIR);
    await fake.reply('git.watch', status());
    await fake.fail('git.diff', 'git diff failed: bad object');
    expect(entry()).toMatchObject({ root: '/work/repo', status: status(), uncommitted: null, error: 'git diff failed: bad object' });
  });

  it('a second watcher after the first released re-runs git.watch and one git.diff, showing nothing of the first mount meanwhile', async () => {
    const { fake, store, entry } = setup();
    const release = store.getState().watch(M, DIR);
    await fake.reply('git.watch', status());
    await fake.reply('git.diff', diff(1));
    release();
    await wait();
    expect(entry()).toBeUndefined(); // forgotten: a stale root would take a git.changed before the new watch answers
    store.getState().applyChanged({ repoRoot: '/work/repo', status: status(), reason: 'worktree' }, M);
    store.getState().watch(M, DIR);
    expect(fake.invoked('git.watch')).toHaveLength(2);
    expect(entry()).toBeUndefined();
    const fresh = status({ files: [...status().files, { path: 'b.ts', oldPath: null, index: '.', worktree: 'M', untracked: false }] });
    await fake.reply('git.watch', fresh);
    expect(fake.invoked('git.diff')).toHaveLength(2);
    // Before the new diff answers the change line is unknown, never the first mount's sum beside a fresh file count.
    expect(changeLine(entry()!.status, entry()!.uncommitted?.files ?? null)).toEqual({ kind: 'unknown' });
    await fake.reply('git.diff', diff(4));
    expect(changeLine(entry()!.status, entry()!.uncommitted?.files ?? null)).toMatchObject({ kind: 'change', insertions: 4, files: 2 });
  });

  it('a bridge that throws is recorded as the entry’s error, and a later diff still runs', async () => {
    const fake = fakeClient();
    const invoke = fake.client.invoke;
    let throwing: string | null = 'git.watch';
    fake.client.invoke = ((name: string, input: never, ...opts: never[]) => (name === throwing ? Promise.reject(new Error(`bridge gone: ${name}`)) : (invoke as (...args: unknown[]) => Promise<unknown>)(name, input, ...opts))) as never;
    const store = createGitStore(fake.client, { diffDelayMs: DELAY });
    const entry = () => store.getState().entries.get(checkoutKey(M, DIR));
    const release = store.getState().watch(M, DIR);
    await wait();
    expect(entry()).toEqual({ root: null, status: null, uncommitted: null, error: 'bridge gone: git.watch' });
    release();
    await wait();

    throwing = 'git.diff';
    store.getState().watch(M, DIR);
    await fake.reply('git.watch', status());
    await wait();
    expect(entry()).toMatchObject({ status: status(), uncommitted: null, error: 'bridge gone: git.diff' });
    throwing = null;
    store.getState().applyChanged({ repoRoot: '/work/repo', status: status(), reason: 'worktree' }, M);
    await wait();
    expect(fake.pending('git.diff')).toBe(1); // not stuck in flight
    await fake.reply('git.diff', diff(2));
    expect(entry()).toMatchObject({ uncommitted: { files: diff(2).files }, error: null });
  });

  it('a release before git.watch answers unwatches only once the watch has landed', async () => {
    const { fake, store } = setup();
    const release = store.getState().watch(M, DIR);
    release();
    await wait();
    expect(fake.invoked('git.unwatch')).toEqual([]);
    await fake.reply('git.watch', status());
    await wait();
    expect(fake.invoked('git.unwatch')).toEqual([{ directory: DIR }]);
    expect(fake.invoked('git.diff')).toEqual([]); // nobody watches: no diff
  });

  // perf-under-load M7, group C fix (board 951; scalpel-4#1): on an unwatch main ends the newest unit of the page's
  // watches of the directory, and it has already removed the unit of a watch that failed. So a watch that replaces a
  // released one is sent only once that release has been answered, and a failed watch is given back with no unwatch.
  it('sends a watch that replaces a released one only after that release’s unwatch has been answered', async () => {
    const { fake, store, entry } = setup({ holdUnwatch: true });
    const hidden = store.getState().watch(M, DIR, undefined, 'files', { diff: false });
    hidden(true); // hidden before the watch answers: the unwatch waits for it
    const shown = store.getState().watch(M, DIR, undefined, 'files', { diff: false }); // shown again at once
    await wait();
    expect(fake.invoked('git.watch'), 'the replacement waits').toHaveLength(1);
    await fake.reply('git.watch', status());
    await wait();
    expect(fake.invoked('git.unwatch')).toEqual([{ directory: DIR }]);
    expect(fake.invoked('git.watch'), 'still waiting for the unwatch to be answered').toHaveLength(1);
    await fake.reply('git.unwatch', undefined);
    await wait();
    expect(fake.invoked('git.watch'), 'sent once the release has finished').toHaveLength(2);
    await fake.reply('git.watch', status({ branch: 'next' }));
    expect(entry()?.status?.branch).toBe('next');
    shown();
  });

  // Landing 2 confirming review (board 951): a watch queued behind a slow release, whose holder let it go before it was
  // sent, is never sent, so panel switches do not stack watch and unwatch round trips ahead of the last holder's watch
  it('sends no queued watch whose holder let it go before it was sent, and the last holder’s right after the release', async () => {
    const { fake, store, entry } = setup({ holdUnwatch: true });
    const first = store.getState().watch(M, DIR, undefined, 'review', { diff: false });
    await fake.reply('git.watch', status());
    first(true); // hidden: its unwatch is slow
    await wait();
    expect(fake.invoked('git.unwatch')).toHaveLength(1);
    const shown = store.getState().watch(M, DIR, undefined, 'review', { diff: false }); // shown: queued behind the release
    shown(true); // hidden again before it was sent
    const last = store.getState().watch(M, DIR, undefined, 'review', { diff: false }); // shown again
    await wait();
    expect(fake.invoked('git.watch'), 'nothing sent while the release is out').toHaveLength(1);
    await fake.reply('git.unwatch', undefined);
    await wait();
    expect(fake.invoked('git.watch'), 'the last holder’s alone').toHaveLength(2);
    expect(fake.invoked('git.unwatch'), 'nothing given back for the watch never sent').toHaveLength(1);
    await fake.reply('git.watch', status({ branch: 'next' }));
    expect(entry()?.status?.branch).toBe('next');
    last();
    await wait();
    expect(fake.invoked('git.unwatch')).toHaveLength(2);
  });

  // board 951: the store is one per page, so tests start it over with `reset`. A release still waiting on a watch that
  // never answered (a test's fake that holds it) is forgotten, so the next test's watch is not queued behind it.
  it('forgets on reset a release waiting on an unanswered watch: the next watch goes at once', async () => {
    const { fake, store, entry } = setup();
    const stuck = store.getState().watch(M, DIR, undefined, 'review', { diff: false }); // never answered
    stuck();
    store.getState().reset();
    expect(store.getState().holds()).toMatchObject({ review: 0 });
    const next = store.getState().watch(M, DIR, undefined, 'review', { diff: false });
    await wait();
    expect(fake.invoked('git.watch'), 'sent at once').toHaveLength(2);
    await fake.reply('git.watch', status({ branch: 'old' }), 0); // the forgotten watch's late answer lands nowhere
    expect(entry()).toBeUndefined();
    await fake.reply('git.watch', status({ branch: 'next' }));
    expect(entry()?.status?.branch).toBe('next');
    stuck(); // a release from before the reset touches nothing
    next();
    await wait();
    expect(fake.invoked('git.unwatch')).toEqual([{ directory: DIR }]);
  });

  it('gives a failed watch back with no unwatch, so none can end the watch that replaces it', async () => {
    const { fake, store, entry } = setup({ holdUnwatch: true });
    const hidden = store.getState().watch(M, DIR, undefined, 'files', { diff: false });
    hidden(true);
    const shown = store.getState().watch(M, DIR, undefined, 'files', { diff: false });
    await fake.fail('git.watch', 'machine did not answer git.watch within 40 s', 'timeout'); // main removed its unit
    await wait();
    expect(fake.invoked('git.unwatch'), 'nothing of it to give back').toEqual([]);
    expect(fake.invoked('git.watch'), 'the replacement goes at once').toHaveLength(2);
    await fake.reply('git.watch', status());
    await wait();
    expect(fake.invoked('git.unwatch')).toEqual([]);
    expect(entry()?.status).toEqual(status());
    shown();
    await wait();
    expect(fake.invoked('git.unwatch'), 'the replacement’s own').toEqual([{ directory: DIR }]);
  });

  it('a released watcher’s disposer is idempotent', async () => {
    const { fake, store } = setup();
    const a = store.getState().watch(M, DIR);
    const b = store.getState().watch(M, DIR);
    await fake.reply('git.watch', status());
    a();
    a();
    await wait();
    expect(fake.invoked('git.unwatch')).toEqual([]);
    b();
    await wait();
    expect(fake.invoked('git.unwatch')).toHaveLength(1);
  });

  // P5 O6 M4: one path on two machines is two checkouts.
  it('keeps two machines’ identical paths apart, each watched on its machine and changed only by its events', async () => {
    const { fake, store } = setup();
    const entryOn = (machine: typeof M) => store.getState().entries.get(checkoutKey(machine, DIR));
    const releaseA = store.getState().watch(M, DIR);
    store.getState().watch(OTHER_MACHINE, DIR);
    expect(fake.invoked('git.watch')).toEqual([{ directory: DIR }, { directory: DIR }]);
    expect(fake.machines('git.watch')).toEqual([M, OTHER_MACHINE]);
    await fake.reply('git.watch', status({ branch: 'on-a', dirty: false, files: [] }));
    await fake.reply('git.watch', status({ branch: 'on-b', dirty: false, files: [] }));
    expect(entryOn(M)!.status!.branch).toBe('on-a');
    expect(entryOn(OTHER_MACHINE)!.status!.branch).toBe('on-b');
    store.getState().applyChanged({ repoRoot: '/work/repo', status: status({ branch: 'moved-on-b', dirty: false, files: [] }), reason: 'head' }, OTHER_MACHINE);
    expect(entryOn(M)!.status!.branch).toBe('on-a');
    expect(entryOn(OTHER_MACHINE)!.status!.branch).toBe('moved-on-b');
    releaseA();
    await wait();
    expect(fake.machines('git.unwatch')).toEqual([M]);
    expect(entryOn(OTHER_MACHINE)).toBeDefined();
  });

  // P5 O7 M4: another machine's checkout is read by the session it is watched from (the endpoint's checkout rule), and
  // main gives a watch back by the session whose feed reopened (remote-checkout.ts), so each session holds its own
  // git.watch (M4 review fix): the shared entry's reads name a session still holding it.
  it('holds a watch per session it is made from, its reads named by a session still holding it', async () => {
    const { fake, store } = setup();
    const S1 = `${OTHER_MACHINE}/app-1` as AppSessionId;
    const S2 = `${OTHER_MACHINE}/app-2` as AppSessionId;
    const first = store.getState().watch(OTHER_MACHINE, DIR, S1);
    const second = store.getState().watch(OTHER_MACHINE, DIR, S2);
    const again = store.getState().watch(OTHER_MACHINE, DIR, S2); // the same session twice: one hold
    expect(fake.sessions('git.watch')).toEqual([S1, S2]);
    await fake.fail('git.watch', 'machine did not answer git.watch within 40 s', 'timeout'); // S1's
    await fake.reply('git.watch', status()); // S2's
    expect(fake.sessions('git.diff')).toEqual([S1]);
    await fake.reply('git.diff', diff(1));
    store.getState().retryUnanswered(OTHER_MACHINE);
    expect(fake.sessions('git.watch')).toEqual([S1, S2, S1]); // only the unanswered one asked again
    await fake.reply('git.watch', status());
    await fake.reply('git.diff', diff(1));
    first();
    await wait();
    expect(fake.sessions('git.unwatch')).toEqual([S1]);
    store.getState().applyChanged({ repoRoot: '/work/repo', status: status(), reason: 'changed' } as never, OTHER_MACHINE);
    await wait();
    expect(fake.sessions('git.diff').at(-1)).toBe(S2); // read by the session still holding it
    again();
    expect(fake.sessions('git.unwatch')).toEqual([S1]);
    second();
    await wait();
    expect(fake.sessions('git.unwatch')).toEqual([S1, S2]);
    store.getState().watch(M, DIR); // a local panel names none
    expect(fake.sessions('git.watch')).toEqual([S1, S2, S1, undefined]);
  });

  // P5 O3-E final review, fix 1's follow-up: main's watch replay answers a page's git.watch host_unavailable when the
  // machine host is crashed, and timeout at the command's budget, where before it held the request until the host came
  // back. So the store re-asks such a watch when that machine's host.status is heard again (main emits one after it
  // re-reads the daemon at each ready of the machine host), and the panel recovers with the restart.
  it('re-asks a watch the machine could not answer when its host is heard again, and takes the git.changed that follows', async () => {
    const { fake, store, entry } = setup();
    store.getState().watch(M, DIR);
    await fake.fail('git.watch', 'machine is crashed; cannot answer git.watch', 'host_unavailable');
    expect(entry()).toMatchObject({ root: null, status: null, error: 'machine is crashed; cannot answer git.watch' });
    store.getState().retryUnanswered(M); // host.status: the host restarted and is ready again
    expect(fake.invoked('git.watch')).toEqual([{ directory: DIR }, { directory: DIR }]);
    store.getState().retryUnanswered(M); // heard again while the re-ask is out: not doubled
    expect(fake.invoked('git.watch')).toHaveLength(2);
    await fake.reply('git.watch', status({ dirty: false, files: [] }));
    expect(entry()).toMatchObject({ root: '/work/repo', error: null });
    store.getState().applyChanged({ repoRoot: '/work/repo', status: status({ branch: 'next', dirty: false, files: [] }), reason: 'head' }, M);
    expect(entry()!.status!.branch).toBe('next');
    store.getState().retryUnanswered(M); // answered now: nothing more to ask
    expect(fake.invoked('git.watch')).toHaveLength(2);
  });

  it('re-asks after a timeout too, and never a watch refused otherwise, nor one of another machine', async () => {
    const { fake, store } = setup();
    store.getState().watch(M, DIR);
    store.getState().watch(M, '/work/other');
    await fake.fail('git.watch', 'machine did not answer git.watch within 40 s', 'timeout');
    await fake.fail('git.watch', 'not a git repository: /work/other');
    store.getState().retryUnanswered(OTHER_MACHINE);
    expect(fake.invoked('git.watch')).toHaveLength(2);
    store.getState().retryUnanswered(M);
    expect(fake.invoked('git.watch')).toEqual([{ directory: DIR }, { directory: '/work/other' }, { directory: DIR }]);
  });

  it('unwatches after the re-ask lands when released while it is out', async () => {
    const { fake, store } = setup();
    const release = store.getState().watch(M, DIR);
    await fake.fail('git.watch', 'machine is crashed; cannot answer git.watch', 'host_unavailable');
    store.getState().retryUnanswered(M);
    release();
    await wait();
    expect(fake.invoked('git.unwatch')).toEqual([]);
    await fake.reply('git.watch', status());
    await wait();
    expect(fake.invoked('git.unwatch')).toEqual([{ directory: DIR }]);
  });
});

// perf-under-load M7 (board 951; the spec's Design §6): what a surface that is not shown holds, and what it reads.
describe('git store: holds by owner, a hidden surface’s release, and the diff read while nobody draws it', () => {
  it('counts each owner’s holds, released or not', async () => {
    const { store } = setup();
    const files = store.getState().watch(M, DIR, undefined, 'files');
    const cards = store.getState().watch(M, DIR, undefined, 'cards');
    expect(store.getState().holds()).toEqual({ files: 1, cards: 1 });
    files();
    expect(store.getState().holds()).toEqual({ files: 0, cards: 1 });
    cards();
    expect(store.getState().holds()).toEqual({ files: 0, cards: 0 });
  });

  it('a release that keeps unwatches and leaves what was read, which the next watch replaces and a plain release drops', async () => {
    const { fake, store, entry } = setup();
    const release = store.getState().watch(M, DIR, undefined, 'files', { diff: false });
    await fake.reply('git.watch', status());
    release(true);
    await wait();
    expect(fake.invoked('git.unwatch')).toEqual([{ directory: DIR }]);
    expect(entry()?.status).toEqual(status());
    store.getState().applyChanged({ repoRoot: '/work/repo', status: status({ branch: 'other' }), reason: 'worktree' }, M);
    expect(entry()?.status?.branch, 'kept, not kept current').toBe('main');
    const again = store.getState().watch(M, DIR, undefined, 'files', { diff: false });
    expect(entry()?.status?.branch, 'shown until the watch answers').toBe('main');
    await fake.reply('git.watch', status({ branch: 'other' }));
    expect(entry()?.status?.branch).toBe('other');
    release(); // the kept hold given back plainly: the key is watched again, so nothing goes
    expect(entry()?.status?.branch).toBe('other');
    again(true);
    again();
    expect(entry()).toBeUndefined();
  });

  it('keeps the entry when a watch taken again answers the status it holds (its read time aside) and a diff the same files', async () => {
    const { fake, store, entry } = setup();
    const cards = store.getState().watch(M, DIR, undefined, 'cards');
    await fake.reply('git.watch', status({ dirty: true }));
    await fake.reply('git.diff', diff(3));
    const held = entry();
    cards(true); // hidden
    await wait();
    store.getState().watch(M, DIR, undefined, 'cards'); // shown again
    await fake.reply('git.watch', status({ dirty: true, checkedAt: '2026-09-29T10:00:05.000Z' }));
    expect(entry(), 'the same status, answered again').toBe(held);
    await fake.reply('git.diff', diff(3));
    expect(entry(), 'the same diff, read again').toBe(held);
    // a change heard says something changed whatever its status (a content change to a dirty file): taken
    store.getState().applyChanged({ repoRoot: '/work/repo', status: status({ dirty: true }), reason: 'worktree' }, M);
    expect(entry()?.status).not.toBe(held?.status);
  });

  it('runs the diff only while a hold that draws it is current, and once when one is taken after a change', async () => {
    const { fake, store, entry } = setup();
    store.getState().watch(M, DIR, undefined, 'files', { diff: false });
    await fake.reply('git.watch', status());
    expect(fake.pending('git.diff'), 'nobody draws the change line').toBe(0);
    const cards = store.getState().watch(M, DIR, undefined, 'cards');
    expect(fake.pending('git.diff'), 'read now: the dirty tree has none read').toBe(1);
    await fake.reply('git.diff', diff(3));
    expect(entry()?.uncommitted?.files).toEqual(diff(3).files);
    cards(true);
    store.getState().applyChanged({ repoRoot: '/work/repo', status: status(), reason: 'worktree' }, M);
    await wait();
    expect(fake.pending('git.diff'), 'the read waits').toBe(0);
    store.getState().watch(M, DIR, undefined, 'cards');
    expect(fake.pending('git.diff'), 'once, on return').toBe(1);
  });

  // review round 1 (finding 2): what a hidden surface kept is its own, whichever hold goes last
  it('keeps a hidden surface’s entry when another surface’s plain release is the last, in either order', async () => {
    for (const order of ['kept first', 'plain first'] as const) {
      const { fake, store, entry } = setup();
      const hidden = store.getState().watch(M, DIR, undefined, 'files', { diff: false });
      await fake.reply('git.watch', status());
      const other = store.getState().watch(M, DIR, undefined, 'review', { diff: false });
      if (order === 'kept first') {
        hidden(true);
        other();
      } else {
        other();
        hidden(true);
      }
      await wait();
      expect(entry()?.status, order).toEqual(status());
      hidden();
      expect(entry(), `${order}: given back plainly`).toBeUndefined();
    }
  });

  it('keeps the entry while another hidden surface still keeps it, when an older kept hold is given back', async () => {
    const { fake, store, entry } = setup();
    const first = store.getState().watch(M, DIR, undefined, 'files', { diff: false });
    await fake.reply('git.watch', status());
    const second = store.getState().watch(M, DIR, undefined, 'review', { diff: false });
    first(true);
    second(true);
    await wait();
    first();
    expect(entry()?.status, 'the second still keeps it').toEqual(status());
    second();
    expect(entry()).toBeUndefined();
  });
});
