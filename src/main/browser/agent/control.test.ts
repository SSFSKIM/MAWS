import type { WebContentsView } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { BROWSER_AGENT_IDLE_MS, BROWSER_HANDBACK_IDLE_MS, BROWSER_LOADED_TABS_MAX, DEFAULT_PARTITION } from '@shared/browser/tab';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { TabStore, type TabEntry } from '../tabs';
import { agentTabComesForward, personHolds, personUses, TabControls } from './control';

// Design §8's table over E4a's real TabStore and input seam with vitest's fake clock: who drives the page, the two
// timers, a held command's wait (`whenReleased`) and background throttling while the agent acts (A-31, A-33; Decision Log
// 4, 27). The agent is cua's through a lease (cua/presence.ts drives `markActing` and `actionEnded`).

const A = 'App-A' as AppSessionId;
const T0 = Date.parse('2026-10-07T09:00:00.000Z');

function harness() {
  vi.useFakeTimers({ now: T0 });
  const emitted: { name: EventName; payload: unknown }[] = [];
  const emit = <N extends EventName>(name: N, payload: EventPayload<N>) => void emitted.push({ name, payload });
  const throttling: boolean[][] = [];
  const store = new TabStore({
    emit,
    createView: () => {
      const calls: boolean[] = [];
      throttling.push(calls);
      return { webContents: { loadURL: () => Promise.resolve(), close: () => {}, isDestroyed: () => false, setBackgroundThrottling: (on: boolean) => void calls.push(on) } } as unknown as WebContentsView;
    },
    resolvePartition: () => DEFAULT_PARTITION,
    schedule: () => {},
    now: Date.now,
  });
  const controls = new TabControls({ store });
  const open = () => {
    const { tabId } = store.open({ appSessionId: A, url: 'https://a.test/', select: true }).tab;
    return store.entry(tabId)!;
  };
  const human = (entry: TabEntry) => entry.input.emit({ kind: 'mouse', source: 'human', at: Date.now() });
  const agent = (entry: TabEntry) => entry.input.emit({ kind: 'mouse', source: 'agent', at: Date.now() });
  const changed = () => emitted.filter((e) => e.name === 'browser.control.changed').map((e) => (e.payload as EventPayload<'browser.control.changed'>).control);
  return { store, controls, open, human, agent, changed, throttling };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('human input (Design §8, rows 1 and 2; Decision Log 4)', () => {
  it('cua #103: the count cap reclaims a previously taken-over tab after grace without clearing ownership', () => {
    const h = harness();
    const entries = Array.from({ length: BROWSER_LOADED_TABS_MAX }, () => {
      const entry = h.open();
      h.store.update(entry.tab.tabId, { loading: false });
      h.controls.markActing(entry);
      h.human(entry);
      vi.advanceTimersByTime(1);
      return entry;
    });
    const victim = entries[0]!;
    const controlSince = victim.tab.controlSince;
    vi.advanceTimersByTime(BROWSER_HANDBACK_IDLE_MS);
    const added = h.open();
    expect(added.view).not.toBeNull();
    expect(added.tab.suspended).toBe(false);
    expect(h.store.loadedCount()).toBe(BROWSER_LOADED_TABS_MAX);
    expect(victim.view).toBeNull();
    expect(victim.tab).toMatchObject({ suspended: true, control: 'human', controlSince, url: 'https://a.test/' });
    expect(entries.slice(1).every((entry) => entry.view !== null && entry.tab.control === 'human')).toBe(true);
    expect(h.changed()).not.toContain('idle');
    h.controls.dispose();
  });

  it("a click while the agent holds the tab enters human and stops the agent-idle lapse; the agent's own input changes nothing", () => {
    const h = harness();
    const entry = h.open();
    h.controls.markActing(entry);
    h.controls.actionEnded(entry);
    h.agent(entry); // CDP input, attributed to the agent by E4a's table: never takes the page
    expect(entry.tab.control).toBe('agent');
    vi.advanceTimersByTime(1000);
    h.human(entry); // the human's press during (or right after) the agent's
    expect(entry.tab.control).toBe('human');
    h.agent(entry);
    expect(entry.tab.control).toBe('human');
    vi.advanceTimersByTime(BROWSER_HANDBACK_IDLE_MS);
    expect(entry.tab.control).toBe('human');
    vi.advanceTimersByTime(BROWSER_AGENT_IDLE_MS); // the old lapse fires into nothing
    expect(h.changed()).toEqual(['agent', 'human']);
  });
});

describe('a held command waits for the person (Design §6 step 3, §8 row 3)', () => {
  it('whenReleased resolves at once off human and when control leaves human', async () => {
    const h = harness();
    const entry = h.open();
    await expect(h.controls.whenReleased(entry, new AbortController().signal)).resolves.toBeUndefined();
    h.controls.markActing(entry);
    h.human(entry);
    let released = false;
    void h.controls.whenReleased(entry, new AbortController().signal).then(() => (released = true));
    await vi.advanceTimersByTimeAsync(BROWSER_HANDBACK_IDLE_MS - 1);
    expect(released).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(released).toBe(true);
  });
});

describe('the agent (Design §8 rows 6 to 8; Design §9 throttling)', () => {
  it('a second action before the lapse keeps the agent without flicker, and re-asserts throttling off (lost on navigation)', () => {
    const h = harness();
    const entry = h.open();
    h.controls.markActing(entry);
    h.controls.actionEnded(entry);
    vi.advanceTimersByTime(BROWSER_AGENT_IDLE_MS - 1000);
    h.controls.markActing(entry);
    vi.advanceTimersByTime(5000);
    h.controls.actionEnded(entry);
    vi.advanceTimersByTime(BROWSER_AGENT_IDLE_MS - 1);
    expect(entry.tab.control).toBe('agent');
    vi.advanceTimersByTime(1);
    expect(h.changed()).toEqual(['agent', 'idle']);
    expect(h.throttling[0]).toEqual([false, false, true]);
  });
});

// U12a (M1; Interfaces §C, ruling R1): what `show_pane`'s reload and the agent's tab read; `personHolds` is unchanged
describe('personUses: the tab reads "You have the page", or personHolds', () => {
  it('is the grace while the tab is not the person’s, and lasts while it reads "You have the page"', () => {
    const h = harness();
    const entry = h.open();
    expect(personUses(entry, Date.now())).toBe(false);
    h.human(entry);
    expect(personUses(entry, Date.now() + BROWSER_HANDBACK_IDLE_MS - 1)).toBe(true);
    expect(personUses(entry, Date.now() + BROWSER_HANDBACK_IDLE_MS)).toBe(false); // a page typed in and left
    h.store.setControl(entry.tab.tabId, 'human');
    expect(personUses(entry, Date.now() + 10_000)).toBe(true); // the case that tells it from personHolds
    expect(personHolds(entry, Date.now() + 10_000)).toBe(false);
    h.store.setControl(entry.tab.tabId, 'agent');
    expect(personUses(entry, Date.now() + 10_000)).toBe(false);
    h.store.setControl(entry.tab.tabId, 'idle');
    expect(personUses(entry, Date.now() + 10_000)).toBe(false);
  });
});

// U12a (M2; Interfaces §C, ruling R2): whether the Browser's opening by itself selects the agent's tab in its session
describe("agentTabComesForward: the agent's tab, unless the person uses the selected one or a panel shows a tab of the session", () => {
  function tabs() {
    const h = harness();
    const theirs = h.open(); // the person's tab, selected
    const agents = h.store.entry(h.store.open({ appSessionId: A, url: 'https://b.test/', select: false }).tab.tabId)!;
    const session = () => h.store.all().filter((entry) => entry.tab.appSessionId === A);
    return { h, theirs, agents, session };
  }

  it('does not while the person’s input in the selected tab is under three seconds old, and does after', () => {
    const { h, theirs, agents, session } = tabs();
    h.human(theirs);
    expect(agentTabComesForward(theirs, agents, Date.now() + BROWSER_HANDBACK_IDLE_MS - 1, session())).toBe(false);
    expect(agentTabComesForward(theirs, agents, Date.now() + BROWSER_HANDBACK_IDLE_MS, session())).toBe(true);
  });

  it('does not while the selected tab reads "You have the page", its input older than the grace', () => {
    const { h, theirs, agents, session } = tabs();
    h.human(theirs);
    h.store.setControl(theirs.tab.tabId, 'human');
    expect(agentTabComesForward(theirs, agents, Date.now() + 60_000, session())).toBe(false);
  });

  it('does not while a panel still shows another tab of the session: the person has just selected an idle, unplaced tab', () => {
    const { h, theirs, agents, session } = tabs();
    h.store.update(theirs.tab.tabId, { placedIn: { paneId: 'pane-panel', surface: 'panel' } }); // another window's panel
    const next = h.store.entry(h.store.open({ appSessionId: A, url: 'https://c.test/', select: true }).tab.tabId)!; // its view not moved yet
    expect(next.tab.placedIn).toBeNull();
    expect(agentTabComesForward(next, agents, Date.now(), session())).toBe(false);
    h.store.update(theirs.tab.tabId, { placedIn: { paneId: 'pane-main', surface: 'main' } });
    expect(agentTabComesForward(next, agents, Date.now(), session())).toBe(true);
  });
});
