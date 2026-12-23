// P5 O2 M2: main's interest report to the engine host (interest.ts): the set, its coalescing, the resend at streaming.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { NO_PROJECT } from '@shared/ipc/schema/layout';
import type { MachineRef } from '@shared/machine/ref';
import { fakeSpineView } from '../../../test/support/fake-spine-view';
import { appInterest, INTEREST_COALESCE_MS, startInterest, type InterestDeps } from './interest';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}` as AppSessionId;
const tab = (kind: 'session' | 'agent' | 'diff', appSessionId: AppSessionId) => ({ id: `${kind}:${appSessionId}`, kind, appSessionId, pinned: false, ...(kind === 'agent' && { agentId: 'a1' }), ...(kind === 'diff' && { ref: 'HEAD' }) });
const tabs = (...list: ReturnType<typeof tab>[]) => ({ version: 2, current: NO_PROJECT, sets: { [NO_PROJECT]: { panes: [{ tabs: list, activeTabId: '' }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [] });
const LOCAL = 'LocalMachineRef0000000' as MachineRef;

// P5 O3-C (D11): one set for the report and the sweep, from `main.tabs` and the view's visible set, read again only
// after either changes. A session on screen counts before the renderer's layout hydrates (l1-sessions-13 review).
describe('the app’s interest', () => {
  const layoutOf = (value: unknown) => {
    const listeners = new Set<(key: string) => void>();
    const layout = { value, reads: 0, get: () => (layout.reads++, layout.value), onChange: (l: (key: string) => void) => (listeners.add(l), () => void listeners.delete(l)) };
    return { layout, write: (key: string, next: unknown) => { if (key === 'main.tabs') layout.value = next; listeners.forEach((l) => l(key)); } };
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
});
