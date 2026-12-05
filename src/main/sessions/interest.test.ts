// P5 O2 M2: main's interest report to the engine host (interest.ts): the set, its coalescing, the resend at streaming.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { NO_PROJECT } from '@shared/ipc/schema/layout';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { fakeSpineView } from '../../../test/support/fake-spine-view';
import { appInterest, attendedKnownBy, INTEREST_COALESCE_MS, interestSet, shownKnownBy, startInterest, type InterestDeps } from './interest';
import { INTEREST_ATTENDED_MINOR, INTEREST_SHOWN_MINOR } from '@shared/ipc/schema/host'; // perf-under-load M12, M14

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}` as AppSessionId;
const tab = (kind: 'session' | 'agent' | 'diff', appSessionId: AppSessionId) => ({ id: `${kind}:${appSessionId}`, kind, appSessionId, pinned: false, ...(kind === 'agent' && { agentId: 'a1' }), ...(kind === 'diff' && { ref: 'HEAD' }) });
const tabs = (...list: ReturnType<typeof tab>[]) => ({ version: 2, current: NO_PROJECT, sets: { [NO_PROJECT]: { panes: [{ tabs: list, activeTabId: '' }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [] });
// P5 O6: version 3 holds addresses; the engine host is this machine's, so the set is the local machine's bare ids
const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const OTHER = 'OtherMachineRef0000000' as MachineRef;
const tabsV3 = (...list: ReturnType<typeof tab>[]) => ({ ...tabs(...list), version: 3 });

describe('the interest set', () => {
  it('is the open session and agent tabs of every project with the sessions on screen, each once, sorted', () => {
    expect(interestSet(tabs(tab('session', id(3)), tab('agent', id(1)), tab('diff', id(4))), [id(2), id(3)], LOCAL)).toEqual([id(1), id(2), id(3)]);
    expect(interestSet('not a layout', [id(5)], LOCAL)).toEqual([id(5)]);
  });

  it('keeps the local machine’s tabs, by their bare ids, and leaves another machine’s out', () => {
    const value = tabsV3(tab('session', addressOf(LOCAL, id(1))), tab('agent', addressOf(OTHER, id(2))));
    expect(interestSet(value, [], LOCAL)).toEqual([id(1)]);
  });
});

// P5 O3-C (D11): one set for the report and the sweep, from `main.tabs` and the view's visible set, read again only
// after either changes. A session on screen counts before the renderer's layout hydrates (l1-sessions-13 review).
describe('the app’s interest', () => {
  const layoutOf = (value: unknown) => {
    const listeners = new Set<(key: string) => void>();
    const layout = { value, reads: 0, get: () => (layout.reads++, layout.value), onChange: (l: (key: string) => void) => (listeners.add(l), () => void listeners.delete(l)) };
    return { layout, write: (key: string, next: unknown) => { if (key === 'main.tabs') layout.value = next; listeners.forEach((l) => l(key)); }, listeners };
  };

  it('is the interest set of `main.tabs` and the sessions on screen, memoized until either changes', () => {
    const { layout, write } = layoutOf(tabs(tab('session', id(1))));
    const view = fakeSpineView({ visible: [id(5)] });
    const interest = appInterest(layout, view, LOCAL);
    expect([...interest.set()]).toEqual([id(1), id(5)]);
    expect(interest.set()).toBe(interest.set());
    const reads = layout.reads;
    write('panel.pinned', true); // another key: the same set
    expect(interest.set()).toBe(interest.set());
    expect(layout.reads).toBe(reads);
    write('main.tabs', tabs(tab('agent', id(2))));
    expect([...interest.set()]).toEqual([id(2), id(5)]);
    view.setVisible(id(5), false);
    view.setVisible(id(3), true);
    expect([...interest.set()]).toEqual([id(2), id(3)]);
  });

  it('tells its listeners of a `main.tabs` write or a visibility change, and stops', () => {
    const { layout, write, listeners } = layoutOf(null);
    const view = fakeSpineView();
    const interest = appInterest(layout, view, LOCAL);
    const heard = vi.fn();
    const off = interest.onChange(heard);
    write('panel.pinned', true);
    write('main.tabs', tabs());
    view.setVisible(id(1), true);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(interest.set().has(id(1))).toBe(true);
    off();
    interest.stop();
    expect([listeners.size, view.listeners()]).toEqual([0, 0]);
  });
});

describe('startInterest', () => {
  let current: AppSessionId[];
  let streaming: boolean;
  let change: () => void;
  let streamed: () => void;
  let sent: AppSessionId[][];
  let answer: () => Promise<{ ok: true; value: undefined } | { ok: false; error: unknown }>;
  const deps = (): InterestDeps => ({
    sessions: () => current,
    onChange: (l) => ((change = l), () => {}),
    streaming: () => streaming,
    onStreaming: (l) => ((streamed = l), () => {}),
    dispatch: (input) => (sent.push(input.sessions as AppSessionId[]), answer() as never),
  });

  beforeEach(() => {
    vi.useFakeTimers();
    current = [id(1)];
    streaming = true;
    sent = [];
    answer = async () => ({ ok: true, value: undefined });
  });
  afterEach(() => vi.useRealTimers());

  it('sends the set at its start while the host streams, then each change, coalesced to one send per 250 ms', async () => {
    startInterest(deps());
    expect(sent).toEqual([[id(1)]]);
    current = [id(1), id(2)];
    change();
    current = [id(2)];
    change();
    await vi.advanceTimersByTimeAsync(INTEREST_COALESCE_MS - 1);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([[id(1)], [id(2)]]);
  });

  it('sends nothing for a change that leaves the set as it was, or while the host is not streaming', async () => {
    startInterest(deps());
    change();
    await vi.advanceTimersByTimeAsync(INTEREST_COALESCE_MS);
    expect(sent).toHaveLength(1);
    streaming = false;
    current = [id(3)];
    change();
    await vi.advanceTimersByTimeAsync(INTEREST_COALESCE_MS);
    expect(sent).toHaveLength(1);
  });

  it('resends the whole set at every streaming, the same set included: a new host (or a restarted one) holds none', async () => {
    streaming = false;
    startInterest(deps());
    expect(sent).toEqual([]);
    streaming = true;
    streamed();
    streamed(); // a reconnect to a host that may be another
    expect(sent).toEqual([[id(1)], [id(1)]]);
  });

  it('a send the host refused is sent again at the next change, though the set is the same', async () => {
    answer = async () => ({ ok: false, error: { code: 'internal' } });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    startInterest(deps());
    await vi.advanceTimersByTimeAsync(0);
    answer = async () => ({ ok: true, value: undefined });
    change();
    await vi.advanceTimersByTimeAsync(INTEREST_COALESCE_MS);
    expect(sent).toEqual([[id(1)], [id(1)]]);
  });

  // perf-under-load M12 (Interfaces §G, DL-52): what the pages show, beside the set, to a mawsd that knows it
  describe('with what is on screen (perf-under-load M12)', () => {
    let shown: AppSessionId[];
    let known: boolean;
    let inputs: unknown[];
    const withScreen = (): InterestDeps => ({ ...deps(), shown: () => shown, shownKnown: () => known, dispatch: (input) => (inputs.push(input), answer() as never) });
    beforeEach(() => {
      shown = [id(1)];
      known = true;
      inputs = [];
    });

    it('sends the shown set beside the set, which holds every shown session', async () => {
      current = [id(1), id(2)];
      shown = [id(3), id(1)]; // a side thread drawn beside the tab is shown
      startInterest(withScreen());
      expect(inputs).toEqual([{ sessions: [id(1), id(2), id(3)], shown: [id(1), id(3)] }]);
      shown = [id(3)]; // a tab switch alone
      change();
      await vi.advanceTimersByTimeAsync(INTEREST_COALESCE_MS);
      expect(inputs.at(-1)).toEqual({ sessions: [id(1), id(2), id(3)], shown: [id(3)] });
    });

    // M14's review: a session coming on screen is told at once, never left to the coalescer while its follow's release
    // may be due; a loss, and a change of tabs alone, are coalesced
    it('sends a gain of what is shown at once, and coalesces a loss and a change of tabs alone', async () => {
      startInterest(withScreen());
      expect(inputs).toHaveLength(1);
      shown = [id(1), id(2)]; // shown gained
      change();
      expect(inputs.at(-1)).toEqual({ sessions: [id(1), id(2)], shown: [id(1), id(2)] });
      shown = [id(2)]; // shown lost
      change();
      current = [id(1), id(4)]; // a tab opened
      change();
      expect(inputs).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(INTEREST_COALESCE_MS);
      expect(inputs).toHaveLength(3);
      expect(inputs.at(-1)).toEqual({ sessions: [id(1), id(2), id(4)], shown: [id(2)] });
    });

    it('sends the set alone to a mawsd that does not know it', async () => {
      known = false;
      shown = [id(3)];
      startInterest(withScreen());
      expect(inputs).toEqual([{ sessions: [id(1), id(3)] }]);
    });
  });

  // perf-under-load M14 (Design §3, Interfaces §G): what the pages attend, beside what they show, to a mawsd that knows it
  describe('with what is attended (perf-under-load M14)', () => {
    let screen: { shown: AppSessionId[]; attended: AppSessionId[] };
    let known: { shown: boolean; attended: boolean };
    let inputs: unknown[];
    const withScreen = (): InterestDeps => ({ ...deps(), shown: () => screen.shown, shownKnown: () => known.shown, attended: () => screen.attended, attendedKnown: () => known.attended, dispatch: (input) => (inputs.push(input), answer() as never) });
    beforeEach(() => {
      screen = { shown: [id(1)], attended: [id(1)] };
      known = { shown: true, attended: true };
      inputs = [];
    });

    it('sends the shown and attended sets beside the set, which holds every shown session, and sends a change of attention alone', async () => {
      current = [id(1), id(2)];
      screen = { shown: [id(3), id(1)], attended: [id(1)] }; // a side thread drawn in a window without focus is shown
      startInterest(withScreen());
      expect(inputs).toEqual([{ sessions: [id(1), id(2), id(3)], shown: [id(1), id(3)], attended: [id(1)] }]);
      screen = { shown: [id(3), id(1)], attended: [] }; // the window lost focus
      change();
      await vi.advanceTimersByTimeAsync(INTEREST_COALESCE_MS);
      expect(inputs.at(-1)).toEqual({ sessions: [id(1), id(2), id(3)], shown: [id(1), id(3)], attended: [] });
    });

    // the review's second item: a gain of attention or of what is shown goes at once, a session coming on screen must
    // never wait for the coalescer while its release is due; a loss, and a change of tabs alone, are coalesced
    it('sends a gain of attention or of what is shown at once, and coalesces a loss and a change of tabs alone', async () => {
      startInterest(withScreen());
      expect(inputs).toHaveLength(1);
      screen = { shown: [id(1), id(2)], attended: [id(1)] }; // shown gained
      change();
      expect(inputs.at(-1)).toEqual({ sessions: [id(1), id(2)], shown: [id(1), id(2)], attended: [id(1)] });
      screen = { shown: [id(1), id(2)], attended: [id(1), id(2)] }; // attended gained
      change();
      expect(inputs).toHaveLength(3);
      screen = { shown: [id(1), id(2)], attended: [id(2)] }; // attended lost
      change();
      current = [id(1), id(4)]; // a tab opened
      change();
      expect(inputs).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(INTEREST_COALESCE_MS);
      expect(inputs).toHaveLength(4);
      expect(inputs.at(-1)).toEqual({ sessions: [id(1), id(2), id(4)], shown: [id(1), id(2)], attended: [id(2)] });
    });

    // a mawsd of `shown`'s minor and not `attended`'s is sent `shown` alone, so the engine host holds the whole set
    it('sends `shown` alone to a mawsd that knows it and not `attended`, and the set alone to one that knows neither', async () => {
      known = { shown: true, attended: false };
      screen = { shown: [id(3)], attended: [id(3)] };
      const stop = startInterest(withScreen());
      expect(inputs).toEqual([{ sessions: [id(1), id(3)], shown: [id(3)] }]);
      stop();
      known = { shown: false, attended: false };
      inputs = [];
      startInterest(withScreen());
      expect(inputs).toEqual([{ sessions: [id(1), id(3)] }]);
    });
  });

  it('stops: no send after its stop', async () => {
    const stop = startInterest(deps());
    current = [id(2)];
    change();
    stop();
    await vi.advanceTimersByTimeAsync(INTEREST_COALESCE_MS);
    expect(sent).toHaveLength(1);
  });
});

// perf-under-load M12 (M14's review): the writer's gate is the receiving mawsd's own minor, read from its machine
// welcome. The engine-host link's welcome is the relay's reflection of the engine host's, so an older mawsd relaying a
// newer engine host would otherwise be sent a list it does not know (its intercept reads `sessions` alone and forwards
// that, so the set is not lost, but the list would be).
describe('shownKnownBy', () => {
  it('is the mawsd’s own minor: of the list’s minor or later; nothing before its welcome', () => {
    expect(shownKnownBy({ minor: INTEREST_SHOWN_MINOR })).toBe(true);
    expect(shownKnownBy({ minor: INTEREST_SHOWN_MINOR + 3 })).toBe(true);
    expect(shownKnownBy({ minor: INTEREST_SHOWN_MINOR - 1 })).toBe(false); // a new app, an old mawsd (whatever engine it relays)
    expect(shownKnownBy(null)).toBe(false);
  });
});

// perf-under-load M14: `attended`'s gate is the same rule at its own minor
describe('attendedKnownBy', () => {
  it('is the mawsd’s own minor: of `attended`’s minor or later; nothing before its welcome', () => {
    expect(attendedKnownBy({ minor: INTEREST_ATTENDED_MINOR })).toBe(true);
    expect(attendedKnownBy({ minor: INTEREST_ATTENDED_MINOR + 3 })).toBe(true);
    expect(attendedKnownBy({ minor: INTEREST_ATTENDED_MINOR - 1 })).toBe(false); // a mawsd of `shown`'s minor alone
    expect(attendedKnownBy(null)).toBe(false);
  });
});
