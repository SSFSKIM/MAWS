// perf-under-load M19 (board 951; Design §7a, DL-53): a session's turn ending reads the held roots of its folders once.
import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { SessionDigest } from '@shared/ipc/schema';
import { followTurnEnds } from './checkouts-root';

const A = 'app-a' as AppSessionId;
const SELF = { holder: { kind: 'self' } } as Partial<SessionRecord>;

function fakeView(record: Partial<SessionRecord> | null, loaded: SessionDigest[] = []) {
  let listener: ((digest: SessionDigest) => void) | null = null;
  const view = {
    on: (_event: 'digest', l: (digest: SessionDigest) => void) => ((listener = l), () => void (listener = null)),
    record: () => record as SessionRecord | null,
    digests: () => loaded,
  };
  const digest = (lastTurnEndedAt: string | null, phase: SessionDigest['phase'] = 'idle') => listener?.({ appSessionId: A, phase, lastTurnEndedAt } as SessionDigest);
  return { view: view as never, digest, listening: () => listener !== null };
}

describe('a turn’s end reads its roots', () => {
  it('reads the working folder and the agent’s folder once when lastTurnEndedAt moves, not on the first digest heard', () => {
    const f = fakeView({ ...SELF, directory: '/work/app', agentFolder: { checkout: '/work/app/.claude/worktrees/w', cwd: '/work/app/.claude/worktrees/w/src', branch: 'w', linked: true } } as Partial<SessionRecord>);
    const git = { turnEnded: vi.fn() };
    const off = followTurnEnds(f.view, git);
    f.digest('2026-12-04T00:00:00.000Z'); // the first heard: no turn's end
    expect(git.turnEnded).not.toHaveBeenCalled();
    f.digest('2026-12-04T00:00:00.000Z'); // republished, unchanged
    expect(git.turnEnded).not.toHaveBeenCalled();
    f.digest('2026-12-04T00:01:00.000Z');
    expect(git.turnEnded).toHaveBeenCalledTimes(1);
    expect(git.turnEnded).toHaveBeenCalledWith(['/work/app/.claude/worktrees/w', '/work/app/.claude/worktrees/w/src']);
    off();
    expect(f.listening()).toBe(false);
  });

  it('reads nothing for a session with no record or no folder', () => {
    const git = { turnEnded: vi.fn() };
    const none = fakeView(null);
    followTurnEnds(none.view, git);
    none.digest('2026-12-04T00:00:00.000Z');
    none.digest('2026-12-04T00:01:00.000Z');
    const empty = fakeView({ ...SELF, directory: '' } as Partial<SessionRecord>);
    followTurnEnds(empty.view, git);
    empty.digest(null);
    empty.digest('2026-12-04T00:01:00.000Z');
    expect(git.turnEnded).not.toHaveBeenCalled();
  });

  // the high review's finding 4: the digests loaded before it subscribed are its baseline, so the first end after a
  // mawsd restart is read
  it('takes the digests the view already holds as its baseline', () => {
    const f = fakeView({ ...SELF, directory: '/work/app' } as Partial<SessionRecord>, [{ appSessionId: A, phase: 'idle', lastTurnEndedAt: '2026-12-04T00:00:00.000Z' } as SessionDigest]);
    const git = { turnEnded: vi.fn() };
    followTurnEnds(f.view, git);
    f.digest('2026-12-04T00:01:00.000Z');
    expect(git.turnEnded).toHaveBeenCalledWith(['/work/app']);
  });

  // finding 3: a session another process runs carries its transcript's last record as lastTurnEndedAt, which any record
  // moves; only its phase coming to rest from running (a bridged session's) is a turn's end
  it('reads a session another process runs only when its phase comes to rest, not when its transcript moves', () => {
    const f = fakeView({ holder: { kind: 'terminal' }, directory: '/work/app' } as Partial<SessionRecord>);
    const git = { turnEnded: vi.fn() };
    followTurnEnds(f.view, git);
    f.digest('2026-12-04T00:00:00.000Z', 'foreign');
    for (let i = 1; i < 6; i += 1) f.digest(`2026-12-04T00:0${i}:00.000Z`, 'foreign'); // a terminal agent writing
    f.digest('2026-12-04T00:07:00.000Z', 'idle'); // bridged, at rest, nothing ran meanwhile
    expect(git.turnEnded).not.toHaveBeenCalled();
    f.digest('2026-12-04T00:08:00.000Z', 'working');
    f.digest('2026-12-04T00:09:00.000Z', 'idle'); // its turn ended
    expect(git.turnEnded).toHaveBeenCalledTimes(1);
  });
});
