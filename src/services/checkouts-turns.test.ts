// perf-under-load M19 (board 951; Design §7a, DL-53): a session's turn ending reads the held roots of its folders once.
import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { SessionDigest } from '@shared/ipc/schema';
import { followTurnEnds } from './checkouts-root';

const A = 'app-a' as AppSessionId;

function fakeView(record: Partial<SessionRecord> | null) {
  let listener: ((digest: SessionDigest) => void) | null = null;
  const view = {
    on: (_event: 'digest', l: (digest: SessionDigest) => void) => ((listener = l), () => void (listener = null)),
    record: () => record as SessionRecord | null,
  };
  const digest = (lastTurnEndedAt: string | null) => listener?.({ appSessionId: A, lastTurnEndedAt } as SessionDigest);
  return { view: view as never, digest, listening: () => listener !== null };
}

describe('a turn’s end reads its roots', () => {
  it('reads the working folder and the agent’s folder once when lastTurnEndedAt moves, not on the first digest heard', () => {
    const f = fakeView({ directory: '/work/app', agentFolder: { checkout: '/work/app/.claude/worktrees/w', cwd: '/work/app/.claude/worktrees/w/src', branch: 'w', linked: true } } as Partial<SessionRecord>);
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
    const empty = fakeView({ directory: '' } as Partial<SessionRecord>);
    followTurnEnds(empty.view, git);
    empty.digest(null);
    empty.digest('2026-12-04T00:01:00.000Z');
    expect(git.turnEnded).not.toHaveBeenCalled();
  });
});
