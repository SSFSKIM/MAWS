import { act, cleanup, renderHook } from '@testing-library/react';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { afterEach, describe, expect, it } from 'vitest';
import { record } from '../../../../test/support/builders';
import { useSessions } from '../stores/sessions';
import { applyRemoteTerminal, resetTerminalRecords } from '../lane-a/terminal-records';
import { useWorkingFolder } from './working-folder';

const id = 'app-w' as AppSessionId;
const hold = (...records: SessionRecord[]) => useSessions.setState({ records: new Map(records.map((r) => [r.appId, r])) });

afterEach(() => {
  cleanup();
  hold();
  resetTerminalRecords();
});

// UX wave U8a (UC-4, first landing; decision 3 of its execution document)
describe('useWorkingFolder', () => {
  it('answers null while the window holds no record of the session', () => {
    hold(record('app-other', { directory: '/repo' }));
    expect(renderHook(() => useWorkingFolder(id)).result.current).toBeNull();
  });

  it("answers the record's working folder", () => {
    hold(record(id, { directory: '/repo/.claude/worktrees/w1/pkg', worktree: { path: '/repo/.claude/worktrees/w1', branch: 'worktree-w1' } }));
    const { result } = renderHook(() => useWorkingFolder(id));
    // U8c-2 (decision 9): the agent's folder is the record's directory, inside the worktree
    expect(result.current).toEqual({ path: '/repo/.claude/worktrees/w1', cwd: '/repo/.claude/worktrees/w1/pkg', launch: '/repo/.claude/worktrees/w1', moved: false });
  });

  it('keeps the same object while the folder is the same, and gives a new one when it changes', () => {
    const before = record(id, { directory: '/repo', worktree: null });
    hold(before);
    const { result } = renderHook(() => useWorkingFolder(id));
    const first = result.current;
    act(() => hold({ ...before, unread: true }));
    expect(result.current).toBe(first);
    act(() => hold({ ...before, worktree: { path: '/repo/.claude/worktrees/w1', branch: null } }));
    expect(result.current).not.toBe(first);
    expect(result.current?.path).toBe('/repo/.claude/worktrees/w1');
  });

  // 2026-12-23: a session a terminal holds on another machine has its folder from the record its machine gives
  it('is the machine’s record’s for a terminal session elsewhere, and follows it', () => {
    const { result } = renderHook(() => useWorkingFolder(id));
    act(() => applyRemoteTerminal({ appSessionId: id, standing: 'held', record: record(id, { directory: '/repo', worktree: null }) }));
    expect(result.current?.path).toBe('/repo');
    act(() => applyRemoteTerminal({ appSessionId: id, standing: 'not-known', record: null }));
    expect(result.current).toBeNull();
  });

  // U8c-2 (§D): a record that gains the agent's folder moves the answer, and one that loses it brings it back
  it("follows the agent's folder as the record gains and loses it", () => {
    const before = record(id, { directory: '/repo', worktree: null });
    hold(before);
    const { result } = renderHook(() => useWorkingFolder(id));
    expect(result.current).toEqual({ path: '/repo', cwd: '/repo', launch: '/repo', moved: false });
    act(() => hold({ ...before, agentFolder: { checkout: '/repo/.claude/worktrees/w1', cwd: '/repo/.claude/worktrees/w1', branch: 'w1', linked: true } }));
    expect(result.current).toEqual({ path: '/repo/.claude/worktrees/w1', cwd: '/repo/.claude/worktrees/w1', launch: '/repo', moved: true });
    act(() => hold(before));
    expect(result.current).toEqual({ path: '/repo', cwd: '/repo', launch: '/repo', moved: false });
  });
});
