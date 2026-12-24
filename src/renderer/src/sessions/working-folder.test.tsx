import { act, cleanup, renderHook } from '@testing-library/react';
import type { AppSessionId } from '@shared/graph/ids';
import { afterEach, describe, expect, it } from 'vitest';
import { record } from '../../../../test/support/builders';
import { applyRemoteTerminal, resetTerminalRecords } from '../lane-a/terminal-records';
import { useWorkingFolder } from './working-folder';

const id = 'app-w' as AppSessionId;

afterEach(() => {
  cleanup();
  resetTerminalRecords();
});

describe('useWorkingFolder', () => {
  // 2026-12-23: a session a terminal holds on another machine has its folder from the record its machine gives
  it('is the machine’s record’s for a terminal session elsewhere, and follows it', () => {
    const { result } = renderHook(() => useWorkingFolder(id));
    act(() => applyRemoteTerminal({ appSessionId: id, standing: 'held', record: record(id, { directory: '/repo', worktree: null }) }));
    expect(result.current?.path).toBe('/repo');
    act(() => applyRemoteTerminal({ appSessionId: id, standing: 'not-known', record: null }));
    expect(result.current).toBeNull();
  });
});
