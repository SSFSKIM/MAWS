// The link's phase (the UX wave, U9, M3; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, Interfaces §7):
// O-39's table from the roster's fields, and a reconnecting machine turned offline by one timer at the minute's end.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf } from '@shared/machine/address';
import { UNDER_WAY_MS } from '@shared/machine/condition';
import type { MachineRef } from '@shared/machine/ref';
import { REMOTE_ACT_PENDING_MS } from '@shared/machine/remote-pending';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { useMachines } from '../stores/machines';
import { useHubAccess, type HubAccess } from '../stores/hub-access';
import { lastSeen, phaseOf, silentWordsNow, useAwayReason, useLinkPhase, useLinkWords, useMachineMark, usePhaseClock, useSilentWords } from './machine-mark';

const THIRD_MACHINE = 'ThirdMachineRef0000000' as MachineRef;
const NOW = Date.parse('2026-11-13T09:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const studio = (over: Partial<MachineState>): MachineState => ({ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: ago(0), generation: 1, ...over });
const here: MachineState = { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: ago(3_600_000), generation: 0 };
const roster = (...machines: MachineState[]) => act(() => useMachines.getState().applyRoster([here, ...machines]));

beforeEach(() => useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() }));
afterEach(() => vi.useRealTimers());

it('names a machine that just dropped out in the past', () => {
  expect(lastSeen(ago(59_999), NOW)).toBe('last heard from just now');
  expect(lastSeen(ago(60_000), NOW)).toBe('last heard from 1m ago');
});

describe('phaseOf: O-39’s table in roster terms', () => {
  it('reads each row of the table from the roster’s state, generation, since and refusal', () => {
    const rows: [string, MachineState | undefined, ReturnType<typeof phaseOf>][] = [
      ['a machine the roster does not name', undefined, 'up'],
      ['up', studio({ state: 'up' }), 'up'],
      ['connecting, its first attempt not answered', studio({ state: 'connecting', generation: 0 }), 'connecting'],
      ['down, up earlier in this run, for under a minute', studio({ state: 'down', since: ago(REMOTE_ACT_PENDING_MS - 1) }), 'reconnecting'],
      ['down, up earlier in this run, for a minute', studio({ state: 'down', since: ago(REMOTE_ACT_PENDING_MS) }), 'offline'],
      ['down, never up in this run (its first attempt failed)', studio({ state: 'down', generation: 0, since: ago(1_000) }), 'offline'],
      ['down, the machine removed this Mac', studio({ state: 'down', refusal: 'removed', since: ago(1_000) }), 'removed'],
    ];
    for (const [what, entry, phase] of rows) expect(phaseOf(entry, NOW), what).toBe(phase);
  });
});

// RW4: each reason only where the side that knows said it, and with nothing known, what was tried
describe('the words of a link that is not up', () => {
  it('names this Mac’s own network, a protocol it can’t read, and the hub’s refusal, each only while it keeps the link down', () => {
    vi.useFakeTimers({ now: NOW });
    const offline = { state: 'down', owner: true, since: ago(REMOTE_ACT_PENDING_MS) } as const;
    const { result, unmount } = renderHook(() => useLinkWords(OTHER_MACHINE, 'Studio'));
    const words = (entry: Partial<MachineState>, hub: HubAccess | null = 'connected') => {
      act(() => useHubAccess.setState({ access: hub }));
      roster(studio(entry));
      return result.current;
    };
    expect(words(offline)).toBe('Studio doesn’t answer');
    expect(words(offline, 'unreachable')).toBe('Neither Studio nor the hub answers');
    expect(words(offline, 'expired')).toBe('Studio doesn’t answer directly, and this Mac’s hub sign-in has expired');
    expect(words(offline, 'denied')).toBe('Studio doesn’t answer directly, and the hub no longer admits this account');
    expect(words({ ...offline, owner: undefined }, 'expired'), 'a profile’s socket: no hub between').toBe('Studio doesn’t answer');
    expect(words({ ...offline, since: ago(0) }, 'expired'), 'a loss a moment ago').toBe('Reconnecting to Studio…');
    expect(words({ ...offline, since: ago(0), incompatible: true })).toBe('Connecting to Studio got an answer this MAWS can’t read. MAWS may need an update on one of the two Macs');
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(result.current).toBe('This Mac is offline');
    expect(words({ state: 'up' }, 'expired'), 'the machine’s own route works').toBeNull();
    onLine.mockRestore();
    act(() => useHubAccess.setState({ access: null }));
    unmount();
  });
});

describe('the phase as time passes', () => {
  beforeEach(() => vi.useFakeTimers({ now: NOW }));

  it('what failed for want of an answer gives its machine’s state as the reason, also while its link is only on its way', () => {
    vi.useFakeTimers({ now: NOW });
    const going = { act: 'update', at: ago(20_000), to: null, stands: 'going', build: null, quiet: ago(10_000), until: null } as const;
    const { result, unmount } = renderHook(() => useSilentWords(OTHER_MACHINE, 'Studio'));
    const said = (entry: Partial<MachineState>) => (roster(studio(entry)), expect(silentWordsNow(OTHER_MACHINE, 'Studio')).toBe(result.current), result.current);
    expect(said({})).toBe('Studio doesn’t answer');
    expect(said({ state: 'down', since: ago(5_000) })).toBe('Studio doesn’t answer');
    expect(said({ state: 'down', since: ago(5_000), upkeep: going })).toBe('Studio is being updated');
    expect(said({ state: 'down', since: ago(REMOTE_ACT_PENDING_MS), refusal: 'removed' })).toBe('this Mac isn’t allowed on Studio');
    unmount();
  });

  it('says of the silence an update makes that the machine is being updated, and once that has lasted, that it doesn’t answer', () => {
    roster(studio({ state: 'down', since: ago(REMOTE_ACT_PENDING_MS), upkeep: { act: 'update', at: ago(180_000), to: null, stands: 'in', build: null, quiet: ago(120_000), until: ago(-60_000) } }));
    const { result, unmount } = renderHook(() => ({ words: useLinkWords(OTHER_MACHINE, 'Studio'), why: useAwayReason(OTHER_MACHINE, 'Studio'), short: useMachineMark(addressOf(OTHER_MACHINE, 'b1')).short }));
    expect(result.current).toEqual({ words: 'Studio is being updated', why: 'Studio is being updated', short: 'being updated' });
    act(() => void vi.advanceTimersByTime(UNDER_WAY_MS - 120_000));
    expect(result.current).toEqual({ words: 'Studio doesn’t answer', why: 'Studio doesn’t answer', short: 'doesn’t answer' });
    unmount();
  });

  it('moves at the end of the time a restart is told as under way, and says of a silence in it what it says of any', () => {
    roster(studio({ state: 'down', since: ago(REMOTE_ACT_PENDING_MS), pressed: [{ press: 'restart-terminals', at: ago(120_000), stands: 'taken' }] }));
    const { result, unmount } = renderHook(() => ({ clock: usePhaseClock(), words: useLinkWords(OTHER_MACHINE, 'Studio'), why: useAwayReason(OTHER_MACHINE, 'Studio'), short: useMachineMark(addressOf(OTHER_MACHINE, 'b1')).short }));
    const silent = { words: 'Studio doesn’t answer', why: 'Studio doesn’t answer', short: 'doesn’t answer' };
    expect(result.current).toEqual({ clock: NOW, ...silent });
    act(() => void vi.advanceTimersByTime(UNDER_WAY_MS - 120_000));
    expect(result.current).toEqual({ clock: NOW + UNDER_WAY_MS - 120_000, ...silent });
    unmount();
  });

  it('turns a reconnecting machine offline at since plus the minute, by one timer', () => {
    roster(studio({ state: 'down', since: ago(10_000) }));
    const { result, unmount } = renderHook(() => useLinkPhase(OTHER_MACHINE));
    expect(result.current).toBe('reconnecting');
    expect(vi.getTimerCount(), 'one timer, armed for the minute’s end').toBe(1);
    act(() => vi.advanceTimersByTime(REMOTE_ACT_PENDING_MS - 10_001));
    expect(result.current).toBe('reconnecting');
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBe('offline');
    expect(vi.getTimerCount(), 'nothing left to wait for').toBe(0);
    unmount();
  });

  it('two machines whose links dropped at different moments each turn offline at their own minute', () => {
    const other = studio({ ref: THIRD_MACHINE, name: 'Mini', state: 'down', since: ago(10_000) });
    roster(studio({ state: 'down', since: ago(30_000) }), other);
    const { result, unmount } = renderHook(() => [useLinkPhase(OTHER_MACHINE), useLinkPhase(THIRD_MACHINE)]);
    act(() => vi.advanceTimersByTime(REMOTE_ACT_PENDING_MS - 30_000));
    expect(result.current).toEqual(['offline', 'reconnecting']);
    act(() => vi.advanceTimersByTime(20_000));
    expect(result.current).toEqual(['offline', 'offline']);
    unmount();
  });

  it('arms no timer while no machine reconnects, and one for a machine that goes down after a page has read the phase', () => {
    roster(studio({ state: 'up' }));
    const { result, unmount } = renderHook(() => useLinkPhase(OTHER_MACHINE));
    expect(result.current).toBe('up');
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(5 * 60_000)); // a while later, the link drops: `since` is the drop
    roster(studio({ state: 'down', since: new Date(Date.now()).toISOString() }));
    expect(result.current).toBe('reconnecting');
    act(() => vi.advanceTimersByTime(REMOTE_ACT_PENDING_MS));
    expect(result.current).toBe('offline');
    roster(studio({ state: 'up', generation: 2 }));
    expect(result.current).toBe('up');
    unmount();
  });
});
