import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ShownProvider } from '../../app/shown';
import { afterEach, expect, it, vi } from 'vitest';
import { fakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { useGitWatch } from './git-watch';

const APP = addressOf(TEST_MACHINE, 'app-1' as AppSessionId);

const status = (repoRoot: string) => ({ repoRoot, gitDir: `${repoRoot}/.git`, commonDir: `${repoRoot}/.git`, isWorktree: false, branch: 'main', head: 'abc', upstream: null, remoteUrl: null, ahead: 0, behind: 0, dirty: false, files: [], stashCount: 0, checkedAt: '2026-10-02T00:00:00.000Z' });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('releases a watch only after its pending registration settles on unmount', async () => {
  const fake = fakeClient({ 'git.unwatch': () => undefined });
  const { unmount } = renderHook(() => useGitWatch(APP, '/repo', fake.client));
  unmount();
  expect(fake.invoked('git.unwatch')).toEqual([]);
  await act(async () => fake.reply('git.watch', status('/repo')));
  expect(fake.invoked('git.unwatch')).toEqual([{ directory: '/repo', shown: true }]);
});

it('releases the old directory after registration without replacing the current directory answer', async () => {
  const fake = fakeClient({ 'git.unwatch': () => undefined });
  const { result, rerender } = renderHook(({ directory }) => useGitWatch(APP, directory, fake.client), { initialProps: { directory: '/old' } });
  rerender({ directory: '/new' });
  expect(fake.invoked('git.unwatch')).toEqual([]);
  await act(async () => fake.reply('git.watch', status('/old')));
  expect(result.current).toBeNull();
  expect(fake.invoked('git.unwatch')).toEqual([{ directory: '/old', shown: true }]);
  await act(async () => fake.reply('git.watch', status('/new')));
  expect(result.current?.status?.repoRoot).toBe('/new');
});

// P5 O7 M4: the composer's watch is its session's, which another machine bounds the checkout read by.
it('names its session on the watch and the unwatch, on the session’s machine', async () => {
  const fake = fakeClient({ 'git.unwatch': () => undefined });
  const { unmount } = renderHook(() => useGitWatch(APP, '/repo', fake.client));
  await act(async () => fake.reply('git.watch', status('/repo')));
  unmount();
  await act(async () => {});
  expect(fake.machines('git.watch')).toEqual([TEST_MACHINE]);
  expect(fake.sessions('git.watch')).toEqual([APP]);
  expect(fake.sessions('git.unwatch')).toEqual([APP]);
});

// perf-under-load M19 (Design §7a): the composer says whether it is shown, by its host. When that changes it watches again
// with the new flag, and gives back the old watch only once the new one has answered, so its root is never let go.
it('watches as listed under a hidden host, and when it becomes shown gives back the listed watch only after the shown one answered', async () => {
  const fake = fakeClient({ 'git.unwatch': () => undefined });
  let shown = false;
  const wrapper = ({ children }: { children: ReactNode }) => <ShownProvider shown={shown}>{children}</ShownProvider>;
  const { result, rerender } = renderHook(() => useGitWatch(APP, '/repo', fake.client), { wrapper });
  expect(fake.invoked('git.watch')).toEqual([{ directory: '/repo', shown: false }]);
  await act(async () => fake.reply('git.watch', status('/repo')));
  rerender();
  expect(fake.invoked('git.watch')).toHaveLength(1); // nothing changed, nothing sent

  shown = true;
  rerender();
  await act(async () => {});
  expect(fake.invoked('git.watch')).toEqual([{ directory: '/repo', shown: false }, { directory: '/repo', shown: true }]);
  expect(fake.invoked('git.unwatch')).toEqual([]); // the shown watch not yet answered: the listed one still held
  expect(result.current?.status?.repoRoot).toBe('/repo'); // and its status still drawn
  await act(async () => fake.reply('git.watch', status('/repo')));
  expect(fake.invoked('git.unwatch')).toEqual([{ directory: '/repo', shown: false }]);
});

// the high review's finding 6: a newer status told while the watch is taken again is kept, not undone by the new
// watch's older answer
it('keeps a newer status told during the re-watch over the re-watch’s older answer', async () => {
  const fake = fakeClient({ 'git.unwatch': () => undefined });
  let shown = false;
  const wrapper = ({ children }: { children: ReactNode }) => <ShownProvider shown={shown}>{children}</ShownProvider>;
  const { result, rerender } = renderHook(() => useGitWatch(APP, '/repo', fake.client), { wrapper });
  await act(async () => fake.reply('git.watch', { ...status('/repo'), checkedAt: '2026-10-02T00:00:01.000Z' }));
  shown = true;
  rerender(); // the shown watch sent, not yet answered
  const newer = { ...status('/repo'), dirty: true, checkedAt: '2026-10-02T00:00:03.000Z' };
  act(() => fake.event('git.changed', { repoRoot: '/repo', status: newer, reason: 'worktree' }));
  expect(result.current?.status?.dirty).toBe(true);
  await act(async () => fake.reply('git.watch', { ...status('/repo'), checkedAt: '2026-10-02T00:00:02.000Z' })); // read before it
  expect(result.current?.status?.dirty).toBe(true);
});

// finding 7: a watch that was refused is never given back, so its unwatch cannot end another holder's unit
it('gives back only a watch that succeeded', async () => {
  const fake = fakeClient({ 'git.unwatch': () => undefined });
  let shown = false;
  const wrapper = ({ children }: { children: ReactNode }) => <ShownProvider shown={shown}>{children}</ShownProvider>;
  const { rerender, unmount } = renderHook(() => useGitWatch(APP, '/repo', fake.client), { wrapper });
  await act(async () => fake.fail('git.watch', 'machine did not answer git.watch within 40 s', 'timeout'));
  shown = true;
  rerender();
  await act(async () => fake.reply('git.watch', status('/repo')));
  expect(fake.invoked('git.unwatch')).toEqual([]); // the refused listed watch holds nothing
  unmount();
  await act(async () => {});
  expect(fake.invoked('git.unwatch')).toEqual([{ directory: '/repo', shown: true }]);
});

// board 951, Landing 3's xhigh review (scalpel-4#1): the composer holds one installed watch. A re-watch for a change of
// `shown` that fails keeps the watch installed before it and its status, with no error drawn over that status; the
// unmount gives back the watch still installed.
it('keeps the installed watch and its status when the re-watch fails, and gives that watch back on unmount', async () => {
  const fake = fakeClient({ 'git.unwatch': () => undefined });
  let shown = false;
  const wrapper = ({ children }: { children: ReactNode }) => <ShownProvider shown={shown}>{children}</ShownProvider>;
  const { result, rerender, unmount } = renderHook(() => useGitWatch(APP, '/repo', fake.client), { wrapper });
  await act(async () => fake.reply('git.watch', status('/repo')));
  const held = result.current;
  shown = true;
  rerender();
  await act(async () => fake.fail('git.watch', 'machine did not answer git.watch within 40 s', 'timeout'));
  expect(result.current).toBe(held); // its status, no error over it
  expect(fake.invoked('git.unwatch')).toEqual([]); // the listed watch still installed
  unmount();
  await act(async () => {});
  expect(fake.invoked('git.unwatch')).toEqual([{ directory: '/repo', shown: false }]);
});

// scalpel-4#1: a re-watch overtaken by the next one before it answered is given back once it does, and the watch
// installed before both stays until the latest answered
it('gives back a re-watch the next one overtook, and the installed watch only once the latest answered', async () => {
  const fake = fakeClient({ 'git.unwatch': () => undefined });
  let shown = false;
  const wrapper = ({ children }: { children: ReactNode }) => <ShownProvider shown={shown}>{children}</ShownProvider>;
  const { rerender, unmount } = renderHook(() => useGitWatch(APP, '/repo', fake.client), { wrapper });
  await act(async () => fake.reply('git.watch', status('/repo'))); // listed, installed
  shown = true;
  rerender(); // shown, in flight
  shown = false;
  rerender(); // listed again, in flight
  await act(async () => fake.reply('git.watch', status('/repo'))); // the overtaken shown watch answers
  expect(fake.invoked('git.unwatch')).toEqual([{ directory: '/repo', shown: true }]);
  await act(async () => fake.reply('git.watch', status('/repo'))); // the latest answers: the first listed watch goes
  expect(fake.invoked('git.unwatch')).toEqual([{ directory: '/repo', shown: true }, { directory: '/repo', shown: false }]);
  unmount();
  await act(async () => {});
  expect(fake.invoked('git.unwatch')).toHaveLength(3);
});

// scalpel-3#4: `shown` never crosses a machine link (remote-checkout.ts), so a session on another machine is watched once,
// as shown, and a change of its host's `shown` sends nothing
it('watches a session on another machine once, as shown, whatever its host says', async () => {
  const fake = fakeClient({ 'git.unwatch': () => undefined });
  let shown = false;
  const wrapper = ({ children }: { children: ReactNode }) => <ShownProvider shown={shown}>{children}</ShownProvider>;
  const { rerender } = renderHook(() => useGitWatch(addressOf(OTHER_MACHINE, 'app-1' as AppSessionId), '/repo', fake.client), { wrapper });
  await act(async () => fake.reply('git.watch', status('/repo')));
  shown = true;
  rerender();
  await act(async () => {});
  expect(fake.invoked('git.watch')).toEqual([{ directory: '/repo', shown: true }]);
  expect(fake.invoked('git.unwatch')).toEqual([]);
});

// scalpel-3#5: an answer equal to the one drawn but read later is not drawn, yet its read time is kept, so a re-watch's
// answer read before it does not replace what is drawn
it('keeps the newest read time of an answer it did not draw, so an older read does not win', async () => {
  const fake = fakeClient({ 'git.unwatch': () => undefined });
  let shown = false;
  const wrapper = ({ children }: { children: ReactNode }) => <ShownProvider shown={shown}>{children}</ShownProvider>;
  const { result, rerender } = renderHook(() => useGitWatch(APP, '/repo', fake.client), { wrapper });
  const dirty = (checkedAt: string) => ({ ...status('/repo'), dirty: true, checkedAt });
  await act(async () => fake.reply('git.watch', dirty('2026-10-02T00:00:01.000Z')));
  const held = result.current;
  shown = true;
  rerender(); // the shown watch sent, not yet answered
  act(() => fake.event('git.changed', { repoRoot: '/repo', status: dirty('2026-10-02T00:00:03.000Z'), reason: 'worktree' }));
  expect(result.current).toBe(held); // the same answer: nothing drawn
  await act(async () => fake.reply('git.watch', { ...status('/repo'), checkedAt: '2026-10-02T00:00:02.000Z' })); // clean, read before it
  expect(result.current?.status?.dirty).toBe(true);
});

// RW8: opened as the other machine's MAWS restarted, its chip named no folder and no branch until the session was opened again
it('asks for a watch another machine could not take again, each time later, until it is taken or let go; no other refusal', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const fake = fakeClient({ 'git.unwatch': () => undefined });
  const THERE = addressOf(OTHER_MACHINE, 'app-2' as AppSessionId);
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const away = () => act(async () => fake.fail('git.watch', 'machine B is unavailable', 'host_unavailable'));
  const { result, unmount } = renderHook(() => useGitWatch(THERE, '/repo', fake.client));
  await away();
  expect(result.current?.error).toBe('machine B is unavailable'); // said meanwhile
  await pass(1_000);
  expect(fake.invoked('git.watch')).toHaveLength(2);
  await away();
  await pass(1_000);
  expect(fake.invoked('git.watch')).toHaveLength(2);
  await pass(1_000);
  await act(async () => fake.reply('git.watch', status('/repo')));
  expect(result.current?.status?.branch).toBe('main');
  await pass(60_000);
  expect(fake.invoked('git.watch')).toHaveLength(3);
  unmount();
  await pass(0);
  expect(fake.invoked('git.unwatch')).toHaveLength(1);

  const other = renderHook(() => useGitWatch(THERE, '/repo', fake.client));
  await away();
  other.unmount();
  await pass(60_000);
  expect(fake.invoked('git.watch')).toHaveLength(4);

  for (const [app, code] of [[THERE, 'timeout'], [APP, 'host_unavailable']] as const) {
    renderHook(() => useGitWatch(app, '/repo', fake.client));
    await act(async () => fake.fail('git.watch', 'no answer', code));
  }
  await pass(60_000);
  expect(fake.invoked('git.watch')).toHaveLength(6);
});
