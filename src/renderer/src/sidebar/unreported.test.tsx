// The Attention view says which machines it can't speak for: "nothing needs you" is not "a machine hasn't reported"
// (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md).
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { item, record } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at as here, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useSessions, type ListedSession } from '../stores/sessions';
import { fillStores, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { Sidebar } from './Sidebar';
import { SIDEBAR } from './copy';
import { FIRST_WORD_MS, LOST_MS, NAMED_AFTER_MS, unreportedNow, unreportedWords, useUnreported } from './unreported';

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
  useMachines.setState({ roster: 'unread', whole: false, machines: new Map(), named: new Map(), loaded: new Set() });
  window.maws = fakeClient().client as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useMachines.setState({ roster: 'unread', whole: false, machines: new Map(), named: new Map(), loaded: new Set() });
  delete (window as { maws?: PreloadBridge }).maws;
});

const seen = (machines: Record<string, string>) => act(() => useSessions.setState((s) => ({ registry: { ...s.registry, seen: machines } })));
const attentionRows = () => document.querySelectorAll('[data-list="attention"] [data-tree-id^="s:"]').length;
const saysNothing = () => screen.queryByText(NOTHING) !== null;

describe('an empty list', () => {
  it('says that nothing is needed only once every machine has reported, and names the silent one after a moment', () => {
    view();
    expect([saysNothing(), line()], 'which machines there are is not known yet').toEqual([false, null]);
    roster(machine('mini'));
    expect([saysNothing(), line()]).toEqual([false, null]);
    pass(NAMED_AFTER_MS - 1);
    expect([saysNothing(), line()]).toEqual([false, null]);
    pass(1);
    expect(line()).toBe('mini hasn’t reported');
    roster(machine('mini', { state: 'up', generation: 1 })); // a link alone is no report
    says(OTHER_MACHINE, false); // what this Mac holds of it, said without its word
    expect([saysNothing(), line()]).toEqual([false, 'mini hasn’t reported']);
    says(OTHER_MACHINE);
    expect([saysNothing(), line()]).toEqual([true, null]);
  });

  it('says nothing either while what waits on this Mac itself could not be read', () => {
    view();
    roster();
    expect(saysNothing()).toBe(true);
    act(() => useAttention.getState().beginSnapshot(TEST_MACHINE));
    act(() => useAttention.getState().cancelSnapshot(TEST_MACHINE));
    expect([saysNothing(), line()]).toEqual([false, null]);
    act(() => useAttention.getState().applySnapshot([], TEST_MACHINE));
    expect(saysNothing()).toBe(true);
  });

  it('says of an older machine with a terminal session of the person’s what it can’t tell, once nobody is silent', () => {
    view();
    const row = (over: object) => act(() => useSessions.setState({ listed: new Map([[addressOf(OTHER_MACHINE, 'e1' as AppSessionId), { mine: true, lane: 'A', state: 'busy', ...over } as unknown as ListedSession]]) }));
    const older = machine('mini', { state: 'up', generation: 1, capabilities: ['rl2.feeds'] });
    row({ lane: 'B' });
    roster(older);
    says(OTHER_MACHINE);
    expect(saysNothing(), 'it said all there is').toBe(true);
    row({ state: 'stopped' });
    expect(saysNothing()).toBe(true);
    row({});
    expect([saysNothing(), line()]).toEqual([false, 'Update MAWS on mini to see what its terminals ask']);
    expect(unreportedWords(unreportedNow())).toBe('Update MAWS on mini to see what its terminals ask');
    expect(unreportedWords([{ ref: OTHER_MACHINE, name: 'mini', older: true, since: null }, { ref: TEST_MACHINE, name: 'studio', older: true, since: null }])).toBe('Update MAWS on mini and studio to see what their terminals ask');
    says(OTHER_MACHINE, false);
    pass(NAMED_AFTER_MS);
    expect(line()).toBe('mini hasn’t reported');
    says(OTHER_MACHINE); // as old as it was
    expect(line()).toBe('Update MAWS on mini to see what its terminals ask');
    roster(machine('mini', { state: 'up', generation: 2, capabilities: ['rl2.feeds', 'rl2.whose-session', 'rl2.terminal-requests'] }));
    expect(saysNothing()).toBe(true);
  });

  it.each<[string, () => void]>([
    ['its link is lost', () => roster(machine('mini', { state: 'down', generation: 1, since: new Date().toISOString() }))],
    ['its attention alone stalls', () => says(OTHER_MACHINE, false)],
  ])('stops saying so when %s, and shows no name for a loss that ends within the moment', (_, lose) => {
    view();
    roster(machine('mini', { state: 'up', generation: 1 }));
    says(OTHER_MACHINE);
    pass(60_000);
    for (let flap = 0; flap < 3; flap += 1) {
      lose();
      expect(saysNothing()).toBe(false);
      pass(NAMED_AFTER_MS - 100);
      expect(line()).toBeNull();
      roster(machine('mini', { state: 'up', generation: 1 }));
      says(OTHER_MACHINE);
      expect(saysNothing()).toBe(true);
    }
    lose();
    pass(NAMED_AFTER_MS);
    expect(line()).toBe('mini hasn’t reported');
  });

  it('counts from the loss, not from when it is drawn', () => {
    const first = view();
    roster(machine('mini', { state: 'up', generation: 1 }));
    says(OTHER_MACHINE);
    says(OTHER_MACHINE, false);
    pass(NAMED_AFTER_MS - 500);
    first.unmount();
    render(<Sidebar />);
    expect(line()).toBeNull();
    pass(500);
    expect(line()).toBe('mini hasn’t reported');
    cleanup();
    render(<Sidebar />);
    expect(line()).toBe('mini hasn’t reported');
  });

  it('counts the silent machines, their names on the words, each with since when', () => {
    view();
    roster(machine('mini', { state: 'up', generation: 1 }), machine('studio', { ref: THIRD }));
    says(OTHER_MACHINE);
    pass(NAMED_AFTER_MS);
    expect(line()).toBe('studio hasn’t reported');
    says(OTHER_MACHINE, false);
    expect(line()).toBe('studio hasn’t reported');
    pass(NAMED_AFTER_MS);
    expect(line()).toBe('2 machines haven’t reported');
    const names = () => document.getElementById(screen.getByText('2 machines haven’t reported').getAttribute('aria-describedby')!)?.textContent;
    expect(names()).toBe('mini, studio');
    seen({ [THIRD]: new Date(2026, 8, 21, 16).toISOString() });
    expect(names()).toBe('mini, studio (since Sep 21, 2026)');
  });

  it('leaves out one that took this Mac’s access away, and another person’s with no session of this person’s', () => {
    view();
    roster(machine('mini', { state: 'down', refusal: 'removed' }), machine('theirs', { ref: THIRD, owner: false }));
    pass(FIRST_WORD_MS);
    expect([saysNothing(), line()]).toEqual([true, null]);
    act(() => useSessions.setState({ listed: new Map([[addressOf(THIRD, 'one') as AppSessionId, { mine: true } as ListedSession]]) }));
    pass(0); // it has been silent long enough already
    expect([saysNothing(), line()]).toEqual([false, 'theirs hasn’t reported']);
  });

  it('says nothing while the roster names this Mac alone because the org’s machines are still being read', () => {
    fillStores(scenarioFile('empty'));
    act(() => useMachines.getState().applyRoster([local], true));
    expect(unreportedNow()).toEqual([]);
    expect(renderHook(() => useUnreported(false)).result.current).toEqual({ all: false, silent: [] });
    roster();
    expect(renderHook(() => useUnreported(false)).result.current).toEqual({ all: true, silent: [] });
  });

  it('starts over for a machine that left the roster and came back', () => {
    view();
    roster(machine('mini', { state: 'up', generation: 1 }));
    says(OTHER_MACHINE);
    pass(FIRST_WORD_MS);
    roster();
    says(OTHER_MACHINE, false); // main clears what it held
    expect(saysNothing()).toBe(true);
    roster(machine('mini'));
    expect([saysNothing(), line()]).toEqual([false, null]);
    pass(NAMED_AFTER_MS);
    expect(line()).toBe('mini hasn’t reported');
  });
});

describe('since when', () => {
  const at = (day: number, hour = 14, minute = 2) => new Date(2026, 8, day, hour, minute).toISOString();
  const TODAY = new Date(2026, 8, 28, 15, 0); // a Monday
  it.each<[string, string | undefined, RegExp]>([
    ['today, its time', at(28, 9, 5), /^ since 9:05\sAM$/],
    ['yesterday', at(27), /^ since yesterday$/],
    ['this week, its day', at(24), /^ since Thursday$/],
    ['longer ago, its date', at(3), /^ since Sep 3, 2026$/],
    ['a moment ago, which is only a link that comes back', new Date(TODAY.getTime() - 20_000).toISOString(), /^$/],
    ['at no time anything here knows', undefined, /^$/],
  ])('of one not heard in this run: %s', (_, last, words) => {
    vi.setSystemTime(TODAY);
    view();
    if (last !== undefined) seen({ [OTHER_MACHINE]: last });
    roster(machine('mini', { state: 'down' })); // its first attempt failed: that is no word of it
    pass(NAMED_AFTER_MS);
    expect(line()!.replace(/^mini hasn’t reported/, '')).toMatch(words);
  });

  it('comes to one heard in this run once it is longer ago than a link takes to come back', () => {
    view();
    roster(machine('mini', { state: 'up', generation: 1 }));
    says(OTHER_MACHINE);
    const lost = SIDEBAR.since(new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(Date.now()));
    says(OTHER_MACHINE, false);
    pass(LOST_MS - 1);
    expect(line()).toBe('mini hasn’t reported');
    pass(1);
    expect(line()).toBe(`mini hasn’t reported${lost}`);
  });

  it('is when its link went down, for a page that was loaded after; and unsaid of one whose link is up', () => {
    vi.setSystemTime(TODAY);
    view();
    seen({ [OTHER_MACHINE]: new Date(2026, 8, 3).toISOString() });
    roster(machine('mini', { state: 'down', generation: 2, since: new Date(2026, 8, 26, 12).toISOString() }));
    pass(NAMED_AFTER_MS);
    expect(line()).toBe('mini hasn’t reported since Saturday');
    fireEvent.click(screen.getByRole('button', { name: 'mini' })); // its name leads to its page, which says why
    expect(useLayout.getState().destination).toEqual({ kind: 'machine', ref: OTHER_MACHINE });
    roster(machine('mini', { state: 'up', generation: 3 }));
    expect(line()).toBe('mini hasn’t reported');
  });
});

describe('under what is listed', () => {
  it('names the silent machine while the pointer holds back the first request', () => {
    view();
    roster(machine('mini'));
    const id = here('active' as AppSessionId);
    act(() => useSessions.setState(s => ({ records: new Map(s.records).set(id, record(id)), recordsVersion: s.recordsVersion + 1 })));
    pass(NAMED_AFTER_MS);
    expect(line()).toBe('mini hasn’t reported');
    const heading = screen.getByRole('treeitem', { name: 'Needs attention, 0' });
    fireEvent.pointerOver(heading, { pointerType: 'mouse' });
    act(() => useAttention.getState().applyChanged({ appSessionId: id, items: [item(id, 'question', new Date().toISOString())] }, TEST_MACHINE));
    expect(heading.getAttribute('aria-label')).toBe('Needs attention, 1, 1 new');
    expect(attentionRows()).toBe(0);
    expect(line()).toBe('mini hasn’t reported');
    fireEvent.pointerLeave(document.querySelector('.group\\/sidebar')!);
    expect(attentionRows()).toBe(1);
    expect(line()).toBe('mini hasn’t reported');
  });

  it('does not shorten a populated list’s grace because it was collapsed', () => {
    view('nine-sessions');
    const heading = screen.getByRole('treeitem', { name: /^Needs attention,/ });
    fireEvent.click(heading);
    expect(heading.getAttribute('aria-expanded')).toBe('false');
    roster(machine('mini'));
    pass(NAMED_AFTER_MS);
    fireEvent.click(heading);
    expect(attentionRows()).toBeGreaterThan(0);
    expect(line()).toBeNull();
    pass(FIRST_WORD_MS - NAMED_AFTER_MS);
    expect(line()).toBe('mini hasn’t reported');
  });

  it('a new request does not take back a silence already named to the person', () => {
    fillStores(scenarioFile('empty'));
    roster(machine('mini'), machine('studio', { ref: THIRD, state: 'up', generation: 1 }));
    says(THIRD);
    const { result, rerender } = renderHook((listed: boolean) => useUnreported(listed), { initialProps: false });
    const names = () => result.current.silent.map(entry => entry.name);
    pass(NAMED_AFTER_MS);
    expect(names()).toEqual(['mini']);
    rerender(true); // a request on studio joins the previously empty list
    expect(names()).toEqual(['mini']);
    pass(2_000);
    expect(names()).toEqual(['mini']);
    roster(machine('mini', { state: 'up', generation: 1 }), machine('studio', { ref: THIRD, state: 'up', generation: 1 }));
    says(OTHER_MACHINE);
    expect(names()).toEqual([]);
    says(OTHER_MACHINE, false); // a new loss still gets the populated list's grace
    pass(NAMED_AFTER_MS);
    expect(names()).toEqual([]);
  });

  it('the line waits as long as a start or a lost link may take', () => {
    view('nine-sessions');
    roster(machine('mini', { state: 'up', generation: 1 }));
    pass(FIRST_WORD_MS - 1);
    expect(line()).toBeNull();
    pass(1);
    const list = document.querySelector('[data-list="attention"]')!;
    expect(attentionRows()).toBeGreaterThan(0);
    expect(list.querySelector('[role="group"]')!.lastElementChild!.textContent).toBe('mini hasn’t reported');
    says(OTHER_MACHINE);
    expect(line()).toBeNull();
    says(OTHER_MACHINE, false);
    pass(LOST_MS - 1);
    expect(line()).toBeNull();
    pass(1);
    expect(line()).toMatch(/^mini hasn’t reported since /);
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

it('answers an act at once, in the same words, for every machine or for one', () => {
  roster(machine('mini'), machine('studio', { ref: THIRD }));
  expect(unreportedWords(unreportedNow())).toBe('2 machines haven’t reported');
  expect(unreportedWords(unreportedNow(THIRD))).toBe('studio hasn’t reported');
  roster(machine('mini'), machine('studio', { ref: THIRD, state: 'up', generation: 1 }));
  says(THIRD);
  expect(unreportedNow(THIRD)).toEqual([]);
});
