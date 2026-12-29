// A remote session's checkout as main follows it (P5 O7 M4, "Changes cross as a feed, and a reconnect invalidates"): the
// session's `checkout` feed told as the machine's own events, the page's watches kept, and at each reopening (a new
// channel, or the feed ended `behind` or `unavailable`) the git watches released and made again with their status told,
// and the files watches released and invalidated; a page that ends gives its watches back to the machine.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { endableClientRef } from '@shared/ipc/client';
import type { CommandName, EventName } from '@shared/ipc/schema';
import { validateEventPayload } from '@shared/ipc/validate';
import { FakeLink, MINI, type FakeSub } from '../../../test/lane-b/fake-link';
import type { MainContext } from '../ipc/router';
import { record } from '../../../test/support/builders';
import { createRemoteCheckout } from './remote-checkout';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const APP = 'app-1';
const REPO = '/work/repo';
const status = (repoRoot = REPO) => ({ repoRoot, gitDir: `${repoRoot}/.git`, commonDir: `${repoRoot}/.git`, isWorktree: false, branch: 'main', head: 'abc', upstream: null, remoteUrl: null, ahead: 0, behind: 0, dirty: false, files: [], stashCount: 0, checkedAt: '2026-10-31T00:00:00.000Z' });

function lab() {
  const link = new FakeLink();
  link.peers = ['rl2.executor.machine', 'rl2.call-session', 'rl2.feeds'];
  link.answers.set('git.watch', () => ({ ok: true, output: status() }));
  for (const name of ['git.unwatch', 'files.watch', 'files.unwatch']) link.answers.set(name, () => ({ ok: true, output: undefined }));
  link.answers.set('session.get', () => ({ ok: true, output: null })); // a reopening's read of the record: none, unless a case says
  const emitted: Array<{ name: EventName; payload: Record<string, unknown> }> = [];
  const logs: string[] = [];
  const records: unknown[] = [];
  const followings: string[] = [];
  const unfollowed: string[] = [];
  const checkout = createRemoteCheckout({
    remote: (machine) => (machine === MINI ? link : null),
    emit: (machine, name, payload) => {
      expect(machine).toBe(MINI);
      const checked = validateEventPayload(name, payload);
      if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
      emitted.push({ name, payload: payload as Record<string, unknown> });
    },
    recordChanged: (machine, app, record) => void records.push([machine, app, record]),
    following: (machine, app) => void followings.push(`${machine}/${app}`),
    unfollowed: (machine, app) => void unfollowed.push(`${machine}/${app}`),
    log: (line) => void logs.push(line),
  });
  const page = endableClientRef('page-1');
  const ctx: MainContext = { client: page, target: MINI, session: APP as AppSessionId };
  const feed = () => link.open().find((s) => s.request.feed === 'checkout')!;
  const opened = (sub: FakeSub = feed()) => sub.sink.subbed('snapshot', { epoch: 'checkout:boot', seq: 0 });
  return {
    link,
    checkout,
    records,
    followings,
    unfollowed,
    emitted,
    logs,
    page,
    ctx,
    feed,
    opened,
    cmd: (name: string, input: Record<string, unknown>, c: MainContext = ctx) => checkout.dispatch(link, name as CommandName, input, c),
    of: (name: EventName) => emitted.filter((e) => e.name === name).map((e) => e.payload),
    /** The watch calls sent (a reopening's read of the record is its own cases'). */
    sent: () => link.calls.map((c) => c.name).filter((name) => name !== 'session.get'),
    reads: () => link.calls.filter((c) => c.name === 'session.get').map((c) => c.input),
  };
}

describe('the checkout feed', () => {
  it('opens once beside the stream and tells the machine’s files, scm and git changes as its own; anything else is left out', async () => {
    const l = lab();
    l.checkout.open(l.link, APP);
    l.checkout.open(l.link, APP);
    expect(l.link.subs.map((s) => s.request)).toEqual([{ session: { lane: 'B', id: APP }, feed: 'checkout' }]);
    l.opened();
    const files = { appSessionId: APP, path: `${REPO}/a.ts`, kind: 'created' };
    const git = { repoRoot: REPO, status: status(), reason: 'worktree' };
    l.feed().sink.event({ epoch: 'checkout:boot', seq: 1 }, { name: 'files.changed', payload: files });
    l.feed().sink.event({ epoch: 'checkout:boot', seq: 2 }, { name: 'git.changed', payload: git });
    l.feed().sink.event({ epoch: 'checkout:boot', seq: 3 }, { name: 'session.status', payload: {} });
    l.feed().sink.event({ epoch: 'checkout:boot', seq: 4 }, { name: 'files.changed', payload: { appSessionId: APP } });
    expect(l.emitted).toEqual([
      { name: 'files.changed', payload: files },
      { name: 'git.changed', payload: git },
    ]);
    expect(l.sent()).toEqual([]); // the first opening gives nothing back: nothing was let go
  });

  it('hands its session’s record to the session rather than telling it, says each opening, and follows while open', async () => {
    const l = lab();
    expect(l.checkout.follows(MINI, APP)).toBe(false);
    l.checkout.open(l.link, APP);
    expect(l.checkout.follows(MINI, APP)).toBe(false); // asked, not yet open: what changes meanwhile is not carried
    l.opened();
    expect(l.followings).toEqual([`${MINI}/${APP}`]);
    expect(l.checkout.follows(MINI, APP)).toBe(true);
    const live = { ...record(APP), holder: { kind: 'self' } };
    l.feed().sink.event({ epoch: 'checkout:boot', seq: 1 }, { name: 'session.changed', payload: { record: live, cause: 'live', revision: 7 } });
    l.feed().sink.event({ epoch: 'checkout:boot', seq: 2 }, { name: 'session.changed', payload: { record: { ...live, appId: 'app-2' }, cause: 'live', revision: 8 } });
    l.feed().sink.event({ epoch: 'checkout:boot', seq: 3 }, { name: 'session.changed', payload: { record: { appId: APP }, cause: 'live', revision: 9 } });
    expect(l.records).toEqual([[MINI, APP, live]]);
    expect(l.of('session.changed')).toEqual([]);
    l.feed().sink.ended('behind');
    expect(l.checkout.follows(MINI, APP)).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    l.opened();
    expect(l.followings).toHaveLength(2);
    expect(l.checkout.follows(MINI, APP)).toBe(true);
    l.checkout.close(MINI, APP);
    expect(l.checkout.follows(MINI, APP)).toBe(false);
  });

  // The desk track's round 3 on P5 O8 M6a's G1: a feed the endpoint ended `behind` dropped the change it held.
  it('reads the record again at each reopening and hands it to the session, unless the feed tells one first', async () => {
    const l = lab();
    const now = { ...record(APP), title: { text: 'now', source: 'user' as const } };
    let answer!: (output: unknown) => void;
    l.link.answers.set('session.get', () => ({ ok: true, output: now }));
    l.checkout.open(l.link, APP);
    l.opened();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.reads()).toEqual([]); // the first opening: the session reads its record itself
    l.feed().sink.ended('behind');
    await vi.advanceTimersByTimeAsync(0);
    l.opened();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.reads()).toEqual([{ appSessionId: APP }]);
    expect(l.records).toEqual([[MINI, APP, now]]);
    // Reopened again; a change told on the feed before the read is answered is the newer word: the answer yields.
    l.link.answers.set('session.get', () => new Promise((resolve) => (answer = (output) => resolve({ ok: true, output }))));
    l.feed().sink.ended('behind');
    await vi.advanceTimersByTimeAsync(0);
    l.opened();
    await vi.advanceTimersByTimeAsync(0);
    const told = { ...now, title: { text: 'told', source: 'user' as const } };
    l.feed().sink.event({ epoch: 'checkout:boot', seq: 1 }, { name: 'session.changed', payload: { record: told, cause: 'update', revision: 9 } });
    answer(now);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.records).toEqual([
      [MINI, APP, now],
      [MINI, APP, told],
    ]);
  });

  // The desk track's round 4: the feed survives its reopenings, so two reads out at once are told apart by which began last.
  it('keeps the record a later reopening read when an earlier reopening’s read answers after it', async () => {
    const l = lab();
    const answers: Array<(output: unknown) => void> = [];
    l.link.answers.set('session.get', () => new Promise((resolve) => void answers.push((output) => resolve({ ok: true, output }))));
    l.checkout.open(l.link, APP);
    l.opened();
    for (let n = 0; n < 2; n++) {
      l.feed().sink.ended('behind');
      await vi.advanceTimersByTimeAsync(0);
      l.opened();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(l.reads()).toHaveLength(2);
    const older = { ...record(APP), title: { text: 'older', source: 'user' as const } };
    const newer = { ...record(APP), title: { text: 'newer', source: 'user' as const } };
    answers[1](newer);
    await vi.advanceTimersByTimeAsync(0);
    answers[0](older);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.records).toEqual([[MINI, APP, newer]]);
  });

  it('reads the record again on the feed’s schedule when a reopening’s read fails, while nothing newer came', async () => {
    const l = lab();
    const now = { ...record(APP), title: { text: 'now', source: 'user' as const } };
    let failing = true;
    l.link.answers.set('session.get', () => (failing ? { ok: false, error: { code: 'unavailable', message: 'the spine is away' } } : { ok: true, output: now }));
    l.checkout.open(l.link, APP);
    l.opened();
    l.feed().sink.ended('behind');
    await vi.advanceTimersByTimeAsync(0);
    l.opened();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.reads()).toHaveLength(1);
    expect(l.records).toEqual([]);
    failing = false;
    await vi.advanceTimersByTimeAsync(999);
    expect(l.reads()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(l.reads()).toHaveLength(2);
    expect(l.records).toEqual([[MINI, APP, now]]);
  });

  it('opens a feed the endpoint ended `unavailable` again on the backoff', async () => {
    const l = lab();
    l.checkout.open(l.link, APP);
    l.opened();
    l.feed().sink.ended('unavailable');
    await vi.advanceTimersByTimeAsync(999);
    expect(l.link.open()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(l.link.open()).toHaveLength(1);
  });

  it('opens a feed ended while the machine went away once it is back, not before', async () => {
    const l = lab();
    l.checkout.open(l.link, APP);
    l.opened();
    l.link.set('down');
    l.feed().sink.ended('unavailable');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(l.link.open()).toEqual([]);
    l.link.set('up');
    expect(l.link.open()).toHaveLength(1);
  });
});

describe('the watches across a reopening', () => {
  // perf-under-load M19: whether the holder is shown is never sent over the link; the remote reads every watch as shown
  it('sends no shown flag over the link, so a watch and its unwatch are the plain ones the remote counts', async () => {
    const l = lab();
    l.checkout.open(l.link, APP);
    l.opened();
    await l.cmd('git.watch', { directory: REPO, shown: false });
    await l.cmd('git.unwatch', { directory: REPO, shown: false });
    expect(l.link.calls.filter((c) => c.name.startsWith('git.')).map((c) => c.input)).toEqual([{ directory: REPO }, { directory: REPO }]);
  });

  it('sends a page’s watch with the session it was made from, and at a new channel’s opening makes each git watch again and invalidates each files watch', async () => {
    const l = lab();
    l.checkout.open(l.link, APP);
    l.opened();
    expect(await l.cmd('git.watch', { directory: REPO })).toMatchObject({ ok: true, value: { repoRoot: REPO } });
    expect(l.link.calls.at(-1)).toEqual({ name: 'git.watch', input: { directory: REPO }, session: { lane: 'B', id: APP } });
    await l.cmd('git.watch', { directory: REPO }, { ...l.ctx, client: endableClientRef('page-2') });
    await l.cmd('files.watch', { appSessionId: APP, path: `${REPO}/src` });
    l.link.calls.length = 0;

    l.opened(); // the feed's next opening: a new channel, whose ref holds nothing
    await vi.advanceTimersByTimeAsync(0);
    // by directory, both pages' git holds together: all released first, then all made again; then the files watch
    expect(l.sent()).toEqual(['git.unwatch', 'git.unwatch', 'git.watch', 'git.watch', 'files.unwatch']);
    expect(l.link.calls.filter((c) => c.name.startsWith('git.')).every((c) => c.session?.id === APP)).toBe(true);
    expect(l.of('git.changed')).toEqual([{ repoRoot: REPO, status: status(), reason: 'initial' }]);
    expect(l.of('files.changed')).toEqual([{ appSessionId: APP, path: `${REPO}/src`, kind: 'invalidated' }]);

    // The renderer's files store watches again: that is the watch the next opening invalidates.
    await l.cmd('files.watch', { appSessionId: APP, path: `${REPO}/src` });
    l.link.calls.length = 0;
    l.opened();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.sent().filter((n) => n.startsWith('files.'))).toEqual(['files.unwatch']);
    expect(l.of('files.changed')).toHaveLength(2);
  });

  // Fix wave 1 (finding 2): the machine counts git holds per channel client and directory, not per page.
  it('keeps every page’s git hold on the machine across a new channel and a reopening on the same one, and one page’s end leaves the other’s', async () => {
    const l = lab();
    const holds = new Map<string, number>();
    const held = () => holds.get(REPO) ?? 0;
    l.link.answers.set('git.watch', (input) => (holds.set(String(input.directory), held() + 1), { ok: true, output: status() }));
    l.link.answers.set('git.unwatch', (input) => (holds.set(String(input.directory), Math.max(0, held() - 1)), { ok: true, output: null }));
    l.checkout.open(l.link, APP);
    l.opened();
    const two = endableClientRef('page-2');
    await l.cmd('git.watch', { directory: REPO });
    await l.cmd('git.watch', { directory: REPO }, { ...l.ctx, client: two });
    expect(held()).toBe(2);

    holds.clear(); // a new channel: the old one's ref ended, the new one holds nothing
    l.opened();
    await vi.advanceTimersByTimeAsync(0);
    expect(held()).toBe(2);
    l.feed().sink.ended('behind'); // the same channel: it still holds both
    await vi.advanceTimersByTimeAsync(0);
    l.opened();
    await vi.advanceTimersByTimeAsync(0);
    expect(held()).toBe(2);
    expect(l.of('git.changed')).toHaveLength(2); // one status per opening and repository

    two.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(held()).toBe(1); // page 1's watch still follows the repository
  });

  // Fix wave 2 (finding 2): the hold has no session in it either, so two sessions on one directory share it.
  it('keeps two sessions’ holds on one directory across a new channel whose feeds open one after the other, and one session’s page ending leaves the other’s', async () => {
    const l = lab();
    const holds = new Map<string, number>();
    const held = () => holds.get(REPO) ?? 0;
    l.link.answers.set('git.watch', (input) => (holds.set(String(input.directory), held() + 1), { ok: true, output: status() }));
    l.link.answers.set('git.unwatch', (input) => (holds.set(String(input.directory), Math.max(0, held() - 1)), { ok: true, output: null }));
    const other = endableClientRef('page-2');
    for (const [app, client] of [[APP, l.page], ['app-2', other]] as const) {
      l.checkout.open(l.link, app);
      l.link.open().at(-1)!.sink.subbed('snapshot', { epoch: 'checkout:boot', seq: 0 });
      await l.cmd('git.watch', { directory: REPO }, { ...l.ctx, client, session: app as AppSessionId });
    }
    expect(held()).toBe(2);
    holds.clear(); // a new channel: the old ref ended
    for (const feed of l.link.open()) {
      feed.sink.subbed('snapshot', { epoch: 'checkout:boot', seq: 0 }); // its feeds open one at a time
      await vi.advanceTimersByTimeAsync(0);
      expect(held()).toBe(2);
    }
    other.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(held()).toBe(1);
  });

  // RW8: a session opened as the machine's MAWS restarted named no folder and no branch until it was opened again
  describe('a git watch the machine could not take', () => {
    const refuse = (l: ReturnType<typeof lab>, code: string) => l.link.answers.set('git.watch', () => ({ ok: false, error: { code } }));
    const pending = async (promise: Promise<unknown>) => (await Promise.race([promise, vi.advanceTimersByTimeAsync(0).then(() => 'pending')])) === 'pending';

    it('is asked again on the backoff until the machine takes it, answered then and kept', async () => {
      const l = lab();
      refuse(l, 'unavailable');
      const answer = l.cmd('git.watch', { directory: REPO });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(l.sent()).toEqual(['git.watch', 'git.watch']);
      expect(await pending(answer)).toBe(true);
      l.link.answers.set('git.watch', () => ({ ok: true, output: status() }));
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await answer).toEqual({ ok: true, value: status() });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(l.sent()).toEqual(['git.watch', 'git.watch', 'git.watch']);
      l.page.end(); // kept as any other: given back with its page
      await vi.advanceTimersByTimeAsync(0);
      expect(l.sent().at(-1)).toBe('git.unwatch');
    });

    it('waits for the next channel while there is none, and keeps no other call of the machine waiting', async () => {
      const l = lab();
      refuse(l, 'offline');
      l.link.set('down');
      const answer = l.cmd('git.watch', { directory: REPO });
      await vi.advanceTimersByTimeAsync(600_000);
      expect(l.sent()).toEqual(['git.watch']);
      expect((await l.cmd('files.watch', { appSessionId: APP, path: REPO })).ok).toBe(true);
      l.link.answers.set('git.watch', () => ({ ok: true, output: status() }));
      l.link.set('up');
      await vi.advanceTimersByTimeAsync(0);
      expect((await answer).ok).toBe(true);
    });

    it('is answered as it stands once its page ended, its link ended or main stops, and at once for any other refusal', async () => {
      for (const over of [(l: ReturnType<typeof lab>) => l.page.end(), (l: ReturnType<typeof lab>) => l.link.end('removed'), (l: ReturnType<typeof lab>) => l.checkout.stop()]) {
        const l = lab();
        refuse(l, 'unavailable');
        const answer = l.cmd('git.watch', { directory: REPO });
        await vi.advanceTimersByTimeAsync(0);
        over(l);
        expect(await answer).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(l.sent()).toEqual(['git.watch']);
      }
      for (const code of ['timeout', 'internal']) {
        const l = lab();
        refuse(l, code);
        expect((await l.cmd('git.watch', { directory: REPO })).ok).toBe(false);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(l.sent()).toEqual(['git.watch']);
      }
    });
  });

  it('counts a watch made while a reopening gives the watches back after it', async () => {
    const l = lab();
    l.checkout.open(l.link, APP);
    l.opened();
    await l.cmd('git.watch', { directory: REPO });
    l.link.calls.length = 0;
    l.opened();
    const late = l.cmd('git.watch', { directory: REPO }, { ...l.ctx, client: endableClientRef('page-3') });
    await vi.advanceTimersByTimeAsync(0);
    await late;
    expect(l.sent()).toEqual(['git.unwatch', 'git.watch', 'git.watch']);
  });

  it('says the session is no longer followed when the feed ends for good but `removed`, `grade` or `closed`', async () => {
    for (const [reason, said] of [['not-offered', 1], ['too-many', 1], ['removed', 0], ['grade', 0], ['closed', 0], ['behind', 0]] as const) {
      const l = lab();
      l.checkout.open(l.link, APP);
      l.opened();
      l.feed().sink.ended(reason);
      expect([reason, l.unfollowed.length]).toEqual([reason, said]);
    }
  });

  it('forgets an unwatched watch, and gives a page’s watches back to the machine when the page ends', async () => {
    const l = lab();
    l.checkout.open(l.link, APP);
    l.opened();
    await l.cmd('git.watch', { directory: REPO });
    await l.cmd('git.watch', { directory: REPO });
    await l.cmd('git.unwatch', { directory: REPO });
    await l.cmd('files.watch', { appSessionId: APP, path: `${REPO}/src` });
    l.link.calls.length = 0;
    l.page.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.sent().sort()).toEqual(['files.unwatch', 'git.unwatch']);
    l.link.calls.length = 0;
    l.opened();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.sent()).toEqual([]); // nothing left to give back
  });
});
