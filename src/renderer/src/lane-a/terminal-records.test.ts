// The record of a session a terminal holds on another machine, as the window holds it
// (docs/doperpowers/specs/2026-12-23-remote-terminal-records-design.md, Binding 7 and 8).
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { record } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { useSessions } from '../stores/sessions';
import { applyRemoteTerminal, heldRecord, resetTerminalRecords, useHeldRecord, useTerminalRecordOpening, useTerminalStanding } from './terminal-records';

const E = addressOf(OTHER_MACHINE, 'eng-e' as AppSessionId);
afterEach(() => {
  cleanup();
  resetTerminalRecords();
  useSessions.setState({ records: new Map() });
});

describe('the record of a terminal session on another machine', () => {
  it('is read where the sessions store holds none, and leaves that store alone', () => {
    const seen = renderHook(() => ({ record: useHeldRecord(E), standing: useTerminalStanding(E) }));
    expect(seen.result.current).toEqual({ record: null, standing: null });
    const theirs = record(E, { directory: '/work/e' });
    act(() => applyRemoteTerminal({ appSessionId: E, standing: 'held', record: theirs }));
    expect(seen.result.current).toEqual({ record: theirs, standing: 'held' });
    expect(heldRecord(E)).toBe(theirs);
    expect(useSessions.getState().records.has(E)).toBe(false);
    const own = record(E, { directory: '/work/own' });
    act(() => useSessions.setState({ records: new Map([[E, own]]) }));
    expect(heldRecord(E), 'a record of the sessions store comes first').toBe(own);
  });

  it('keeps the last record while the machine is away', () => {
    const theirs = record(E);
    applyRemoteTerminal({ appSessionId: E, standing: 'held', record: theirs });
    applyRemoteTerminal({ appSessionId: E, standing: 'away', record: theirs });
    expect(heldRecord(E)).toBe(theirs);
    applyRemoteTerminal({ appSessionId: E, standing: 'too-old', record: null });
    expect(heldRecord(E)).toBeNull();
  });

  it('a pane asks main for its word only where none was heard yet', () => {
    const fake = fakeClient({ 'session.get': null });
    renderHook(() => useTerminalRecordOpening(E, false, fake.client));
    expect(fake.invoked('session.get')).toEqual([]);
    renderHook(() => useTerminalRecordOpening(E, true, fake.client));
    expect(fake.invoked('session.get')).toEqual([{ appSessionId: E }]);
    act(() => applyRemoteTerminal({ appSessionId: E, standing: 'reading', record: null }));
    renderHook(() => useTerminalRecordOpening(E, true, fake.client));
    expect(fake.invoked('session.get')).toHaveLength(1);
  });
});
