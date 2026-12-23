import { EventEmitter } from 'node:events';
import type { WebContentsView } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { DEFAULT_PARTITION } from '@shared/browser/tab';
import { TabControls } from '../agent/control';
import { TabStore } from '../tabs';
import { AgentPresence, BROWSER_TAKEOVER_HOLD_MS, CURSOR_HIDE_GRACE_MS, PERSON_USING_TAB } from './presence';

// Control by lease and the takeover gate (the in-app browser spec of 2026-10-08, "Who drives the tab", "Takeover",
// "Cursor"), over MAWS's real TabStore and TabControls with fake timers.

const A = 'A' as AppSessionId;

afterEach(() => vi.useRealTimers());

function stand() {
  vi.useFakeTimers({ now: Date.parse('2026-10-08T10:00:00.000Z') });
  const store = new TabStore({
    emit: () => undefined,
    createView: () => ({ webContents: Object.assign(new EventEmitter(), { loadURL: () => Promise.resolve(), close() {}, isDestroyed: () => false, setBackgroundThrottling() {} }) }) as unknown as WebContentsView,
    resolvePartition: () => DEFAULT_PARTITION,
    schedule: () => {},
    now: Date.now,
  });
  const controls = new TabControls({ store });
  const cursor = { move: vi.fn(), hide: vi.fn() };
  const presence = new AgentPresence({ controls, cursor, store });
  const entry = store.entry(store.open({ appSessionId: A, url: 'https://a.test/', select: true }).tab.tabId)!;
  const touch = () => entry.input.emit({ kind: 'mouse', source: 'human', at: Date.now() });
  const gate = (deadline = 10_000, signal = new AbortController().signal) => {
    const outcome = presence.beforeActing(entry, deadline, signal).then(() => 'sent', (error: Error) => error.message);
    return outcome;
  };
  return { store, controls, cursor, presence, entry, touch, gate };
}

describe('the takeover gate', () => {
  it(`while the person holds the tab an acting command waits at most ${BROWSER_TAKEOVER_HOLD_MS} ms, then is refused`, async () => {
    const s = stand();
    s.touch();
    s.store.setControl(s.entry.tab.tabId, 'human');
    let outcome: string | null = null;
    void s.gate().then((o) => (outcome = o));
    await vi.advanceTimersByTimeAsync(BROWSER_TAKEOVER_HOLD_MS - 1);
    expect(outcome).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBe(PERSON_USING_TAB);
    expect(s.entry.tab.control).toBe('human'); // refused: control untouched
  });

  it('a touch within 3 s on an idle tab promotes it to human and holds the command; the hand-back lets it through', async () => {
    const s = stand();
    s.touch();
    expect(s.entry.tab.control).toBe('idle'); // no agent held it: the touch alone moves nothing
    let outcome: string | null = null;
    void s.gate().then((o) => (outcome = o));
    await vi.advanceTimersByTimeAsync(0);
    expect(s.entry.tab.control).toBe('human');
    s.store.setControl(s.entry.tab.tabId, 'idle'); // Hand back
    await vi.advanceTimersByTimeAsync(0);
    expect(outcome).toBe('sent');
    expect(s.entry.tab.control).toBe('agent');
  });

  it('a held command cancelled meanwhile rejects with its reason and never makes the tab the agent\'s', async () => {
    const s = stand();
    s.store.setControl(s.entry.tab.tabId, 'human');
    const cancel = new AbortController();
    const outcome = s.gate(10_000, cancel.signal);
    cancel.abort(new Error('disconnected'));
    expect(await outcome).toBe('disconnected');
    s.store.setControl(s.entry.tab.tabId, 'idle');
    await vi.advanceTimersByTimeAsync(0);
    expect(s.entry.tab.control).toBe('idle');
  });
});

describe("an agent's screenshot never carries the cursor (Design §9; the spec's \"Cursor\", M4 fix wave)", () => {
  it(`hides the cursor, then waits the overlay's ${CURSOR_HIDE_GRACE_MS} ms grace before the capture may go`, async () => {
    const { presence, entry, cursor } = stand();
    let ready = false;
    const before = presence.beforeCapture(entry).then(() => (ready = true));
    expect(cursor.hide).toHaveBeenCalledWith(entry);
    await vi.advanceTimersByTimeAsync(CURSOR_HIDE_GRACE_MS - 1);
    expect(ready).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await before;
    expect(ready).toBe(true);
  });
});
