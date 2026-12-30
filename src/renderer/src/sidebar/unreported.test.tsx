// The Attention view says which machines it can't speak for: "nothing needs you" is not "a machine hasn't reported"
// (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { fakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useSessions, type ListedSession } from '../stores/sessions';
import { fillStores, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { Sidebar } from './Sidebar';
import { FIRST_WORD_MS } from './unreported';

const NOW = Date.parse('2026-09-28T10:10:00Z');
const NOTHING = 'Nothing needs you right now.';
const THIRD = 'Zq8dW1mN5cVbT7hKpR3xYe' as MachineRef;
const local: MachineState = { ref: TEST_MACHINE, name: 'MacBook', local: true, state: 'up', since: new Date(NOW).toISOString(), generation: 0 };
const machine = (name: string, over: Partial<MachineState> = {}): MachineState => ({ ref: OTHER_MACHINE, name, local: false, state: 'connecting', since: new Date(NOW).toISOString(), generation: 0, owner: true, ...over });
const roster = (...machines: MachineState[]) => act(() => useMachines.getState().applyRoster([local, ...machines]));
const says = (ref: MachineRef, word = true, greyed = false) => act(() => useAttention.getState().applyRemote({ machine: ref, items: [], greyed, ...(word && { reported: true as const }) }));
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const view = (scenario: 'empty' | 'nine-sessions' = 'empty') => {
  fillStores(scenarioFile(scenario));
  return render(<Sidebar />);
};
const line = () => {
  const said = document.querySelector('[data-unreported]');
  return said === null ? null : (said.querySelector('[tabindex]') ?? said).textContent;
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  resetShellStores();
  useMachines.setState({ roster: 'unread', machines: new Map(), named: new Map(), loaded: new Set() });
  window.maws = fakeClient().client as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useMachines.setState({ roster: 'unread', machines: new Map(), named: new Map(), loaded: new Set() });
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('a machine that has not reported', () => {
  it('is named in place of “nothing”, once a start had its seconds, until its attention comes', () => {
    view();
    roster(machine('mini'));
    pass(FIRST_WORD_MS - 1_000);
    expect(line()).toBeNull();
    expect(screen.getByText(NOTHING)).toBeTruthy();
    pass(1_000);
    expect(line()).toBe('mini hasn’t reported');
    expect(screen.queryByText(NOTHING)).toBeNull();
    roster(machine('mini', { state: 'up', generation: 1 })); // a link alone is no report
    expect(line()).toBe('mini hasn’t reported');
    says(OTHER_MACHINE, false); // what this Mac holds of it, said without its word
    expect(line()).toBe('mini hasn’t reported');
    says(OTHER_MACHINE);
    expect(line()).toBeNull();
    expect(screen.getByText(NOTHING)).toBeTruthy();
  });

  it('is said of one that reported and then went silent, and not for a short loss', () => {
    view();
    roster(machine('mini', { state: 'up', generation: 1 }));
    says(OTHER_MACHINE);
    pass(FIRST_WORD_MS);
    roster(machine('mini', { state: 'down', generation: 1, since: new Date(Date.now()).toISOString() }));
    expect(line()).toBeNull();
    says(OTHER_MACHINE, false, true);
    expect(line()).toBe('mini hasn’t reported');
    roster(machine('mini', { state: 'up', generation: 2 }));
    expect(line()).toBe('mini hasn’t reported'); // what it says is still from before
    says(OTHER_MACHINE);
    expect(line()).toBeNull();
  });

  it('is counted beside others, their names on the words', () => {
    view();
    roster(machine('mini'), machine('studio', { ref: THIRD }));
    pass(FIRST_WORD_MS);
    expect(line()).toBe('2 machines haven’t reported');
    expect(document.getElementById(screen.getByText('2 machines haven’t reported').getAttribute('aria-describedby')!)?.textContent).toBe('mini, studio');
  });

  it('stands under what is listed', () => {
    view('nine-sessions');
    roster(machine('mini'));
    pass(FIRST_WORD_MS);
    const list = document.querySelector('[data-list="attention"]')!;
    expect(list.querySelectorAll('[data-tree-id^="s:"]').length).toBeGreaterThan(0);
    expect(list.querySelector('[role="group"]')!.lastElementChild!.textContent).toBe('mini hasn’t reported');
  });

  it('is not said of one that took this Mac’s access away, nor of another person’s with no session of this person’s', () => {
    view();
    roster(machine('mini', { state: 'down', refusal: 'removed' }), machine('theirs', { ref: THIRD, owner: false }));
    pass(FIRST_WORD_MS);
    expect(line()).toBeNull();
    act(() => useSessions.setState({ listed: new Map([[addressOf(THIRD, 'one') as AppSessionId, { mine: true } as ListedSession]]) }));
    expect(line()).toBe('theirs hasn’t reported');
  });

  it('starts over for a machine that left the roster and came back', () => {
    view();
    roster(machine('mini', { state: 'up', generation: 1 }));
    says(OTHER_MACHINE);
    pass(FIRST_WORD_MS);
    roster();
    says(OTHER_MACHINE, false); // main clears what it held
    roster(machine('mini'));
    expect(line()).toBeNull();
    pass(FIRST_WORD_MS);
    expect(line()).toBe('mini hasn’t reported');
  });

  it('keeps an empty list’s line live under the pointer', () => {
    view();
    roster(machine('mini'));
    fireEvent.pointerOver(screen.getByText(NOTHING), { pointerType: 'mouse' });
    pass(FIRST_WORD_MS);
    expect(line()).toBe('mini hasn’t reported');
    fireEvent.click(screen.getByRole('button', { name: 'mini' })); // its name leads to its page
    expect(useLayout.getState().destination).toEqual({ kind: 'machine', ref: OTHER_MACHINE });
  });

  it('moves no row under the pointer', () => {
    view('nine-sessions');
    roster(machine('mini'));
    fireEvent.pointerOver(document.querySelector('[data-list="attention"] [data-tree-id^="s:"]')!, { pointerType: 'mouse' });
    pass(FIRST_WORD_MS);
    expect(line()).toBeNull();
    fireEvent.pointerOut(screen.getByTestId('sidebar-tree'), { pointerType: 'mouse', relatedTarget: document.body });
    expect(line()).toBe('mini hasn’t reported');
  });
});
