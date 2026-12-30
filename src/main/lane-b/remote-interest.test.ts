// The tabs of RL2 machines (P5 O7 M2, "Subscriptions follow the tabs"): every session or agent tab in `main.tabs` whose
// address is another machine's that an RL2 link reaches is held open; one whose last tab closed is let go
// UNSUBSCRIBE_LINGER_MS later, unless a tab holds it again first.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { NO_PROJECT } from '@shared/ipc/schema/layout';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { createRemoteInterest, shownSessions } from './remote-interest';
import { createReplying } from './replying';

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const MINI = 'MiniMachineRef00000000' as MachineRef;
const SOCKET = 'SocketMachineRef000000' as MachineRef;
const at = (machine: MachineRef, id: string) => addressOf(machine, id as AppSessionId);
const session = (address: string) => ({ id: `session:${address}`, kind: 'session', appSessionId: address, pinned: false });
const tabs = (...open: Array<ReturnType<typeof session>>) => ({ version: 3, current: NO_PROJECT, sets: { [NO_PROJECT]: { panes: [{ tabs: open, activeTabId: open[0]?.id ?? '' }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [] });

function layout(value: unknown) {
  const listeners = new Set<(key: string) => void>();
  const store = {
    value,
    get: (key: string) => (key === 'main.tabs' ? store.value : null),
    onChange: (listener: (key: string) => void) => (listeners.add(listener), () => void listeners.delete(listener)),
    write(next: unknown) {
      store.value = next;
      for (const listener of listeners) listener('main.tabs');
    },
    listeners,
  };
  return store;
}

describe('shownSessions', () => {
  it('is the shown space’s session and each pane’s active tab, as the layout stands at the ask', () => {
    const two = (left: string[], right: string[]) => ({ ...tabs(), sets: { [NO_PROJECT]: { panes: [left, right].map((ids) => ({ tabs: ids.map((id) => session(at(MINI, id))), activeTabId: `session:${at(MINI, ids[0]!)}` })), focusedPane: 0, splitRatio: 0.5 } } });
    const store = layout(two(['a', 'b'], ['c', 'd']));
    let spaces: unknown = null;
    const shown = shownSessions({ get: (key: string) => (key === 'spaces' ? spaces : store.get(key)) } as never, LOCAL);
    const now = () => ['a', 'b', 'c', 'd'].filter((id) => shown(MINI, id));
    expect(now()).toEqual(['a', 'c']);
    spaces = { shown: at(MINI, 'd') }; // its pane stands behind a file, or in the floating card
    store.write(two(['b', 'a'], ['c', 'd']));
    expect(now()).toEqual(['b', 'c', 'd']);
    expect(shown(SOCKET, 'b')).toBe(false);
  });

  it('is a side thread drawn beside its chat too (RW10 G10)', () => {
    let drawn: string[] = [];
    const shown = shownSessions(layout(tabs()), LOCAL, () => drawn);
    expect(shown(MINI, 'thread')).toBe(false);
    drawn = [at(MINI, 'thread')];
    expect(shown(MINI, 'thread')).toBe(true);
  });
});

describe('createRemoteInterest', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function harness(value: unknown, laneA: Set<string> = new Set(), starting: string[] = [], replying: () => string[] = () => [], showing: () => readonly string[] = () => []) {
    const store = layout(value);
    const calls: string[] = [];
    const interest = createRemoteInterest({
      layout: store,
      local: LOCAL,
      isRemote: (machine) => machine === MINI,
      isLaneA: (machine, app) => laneA.has(`${machine}/${app}`),
      lingerMs: 10_000,
      starting: () => starting,
      replying,
      showing,
      open: (machine, app) => void calls.push(`open ${machine}/${app}`),
      close: (machine, app) => void calls.push(`close ${machine}/${app}`),
    });
    return { store, calls, interest };
  }

  it('holds a chat just started there with no tab of it, until its first message has gone (RW9 F6)', () => {
    const starting = [at(MINI, 'new'), at(LOCAL, 'here')];
    const { calls, interest } = harness(tabs(), new Set(), starting);
    expect(calls).toEqual([expect.stringContaining('new')]);
    starting.length = 0;
    interest.refresh();
    vi.advanceTimersByTime(10_000);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatch(/close.*new/);
  });

  it('holds no more than two for a reply, those just let go among them; one a tab holds is none of them (RW10 G3)', () => {
    let replying: string[] = [];
    const { store, calls, interest } = harness(tabs(session(at(MINI, 'tab'))), new Set(), [], () => replying);
    const reply = (...apps: string[]) => {
      calls.length = 0;
      replying = apps.map((app) => at(MINI, app));
      interest.refresh();
      return calls.filter((call) => !call.endsWith('/tab')).map((call) => call.replace(`${MINI}/`, ''));
    };
    expect(reply('a')).toEqual(['open a']);
    expect(reply('b')).toEqual(['open b']); // a lingers
    expect(reply('tab')).toEqual([]);
    expect(reply('c')).toEqual(['open c', 'close a']);
    expect(reply('b')).toEqual(['open b']); // back within its linger
    calls.length = 0;
    vi.advanceTimersByTime(10_000);
    expect(calls).toEqual([`close ${MINI}/c`]);
    // one whose tab closed while it was replied to is held for that alone
    expect(reply('tab')).toEqual([]);
    store.write(tabs());
    expect(reply('d')).toEqual(['open d', 'close b']);
    expect(calls).not.toContain(`close ${MINI}/tab`);
    expect(reply('e')).toEqual(['open e']);
    expect(calls).toContain(`close ${MINI}/tab`);
  });

  // RW10 G10, the bounds of #686: a side thread enters by the read a tab does, and leaves by it however it stops being drawn
  describe('a side thread drawn beside its chat', () => {
    const window = (id: string) => {
      const gone = new Set<() => void>();
      return { client: { id, onGone: (listener: () => void) => (gone.add(listener), () => void gone.delete(listener)) } as never, close: () => gone.forEach((listener) => listener()) };
    };
    function drawing(...held: string[]) {
      let interest: ReturnType<typeof createRemoteInterest> | null = null;
      const showing = createReplying(() => interest?.refresh(), Infinity);
      const made = harness(tabs(...held.map((app) => session(at(MINI, app)))), new Set(), [], () => [], () => showing.now());
      interest = made.interest;
      made.calls.length = 0;
      return { ...made, draw: (page: ReturnType<typeof window>, ...apps: string[]) => showing.set(page.client, apps.map((app) => at(MINI, app))), closes: () => made.calls.filter((call) => call.startsWith('close')) };
    }

    it('is let go when the pane closes, turns to another thread, or its window closes', () => {
      const { calls, closes, draw } = drawing();
      const page = window('one');
      draw(page, 'a');
      expect(calls).toEqual([`open ${MINI}/a`]);
      draw(page, 'b'); // another thread chosen
      vi.advanceTimersByTime(10_000);
      expect(closes()).toEqual([`close ${MINI}/a`]);
      draw(page); // the pane closed, or its chat left the screen
      vi.advanceTimersByTime(10_000);
      expect(closes()).toEqual([`close ${MINI}/a`, `close ${MINI}/b`]);
      draw(page, 'c');
      page.close(); // or its page loaded again
      vi.advanceTimersByTime(10_000);
      expect(closes()).toEqual([`close ${MINI}/a`, `close ${MINI}/b`, `close ${MINI}/c`]);
    });

    it('is held once with a tab of it, and stays held when either goes', () => {
      const { closes, draw, store } = drawing('a');
      const page = window('one');
      draw(page, 'a');
      store.write(tabs()); // the tab closed
      vi.advanceTimersByTime(20_000);
      expect(closes()).toEqual([]);
      store.write(tabs(session(at(MINI, 'a'))));
      draw(page); // the pane closed
      vi.advanceTimersByTime(20_000);
      expect(closes()).toEqual([]);
      store.write(tabs());
      vi.advanceTimersByTime(10_000);
      expect(closes()).toEqual([`close ${MINI}/a`]);
    });

    it('is held for every window that draws one, however many', () => {
      const { closes, draw } = drawing();
      const pages = ['one', 'two', 'three'].map(window);
      pages.forEach((page, at) => draw(page, `t${at}`));
      vi.advanceTimersByTime(20_000);
      expect(closes()).toEqual([]);
    });
  });

  it('leaves a tab of a session the org rows list as lane A to lane A’s adapter, and lets one go at once when the rows say so', () => {
    const laneA = new Set([`${MINI}/la-1`]);
    const { calls, interest } = harness(tabs(session(at(MINI, 'la-1')), session(at(MINI, 'b')), session(at(MINI, 'unlisted'))), laneA);
    expect(calls).toEqual([`open ${MINI}/b`, `open ${MINI}/unlisted`]);
    calls.length = 0;
    laneA.add(`${MINI}/unlisted`); // the rows now list it as lane A
    interest.refresh();
    expect(calls).toEqual([`open ${MINI}/b`, `close ${MINI}/unlisted`]);
  });

  it('closes a session its last tab let go of only after the linger, and not if a tab holds it again first', () => {
    const { store, calls } = harness(tabs(session(at(MINI, 'a')), session(at(MINI, 'b'))));
    calls.length = 0;
    store.write(tabs(session(at(MINI, 'b'))));
    vi.advanceTimersByTime(9_999);
    expect(calls).toEqual([`open ${MINI}/b`]);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual([`open ${MINI}/b`, `close ${MINI}/a`]);
    calls.length = 0;
    // Switched away and back within the linger: one stream throughout.
    store.write(tabs());
    vi.advanceTimersByTime(5_000);
    store.write(tabs(session(at(MINI, 'b'))));
    vi.advanceTimersByTime(20_000);
    expect(calls).toEqual([`open ${MINI}/b`]);
  });

  it('reads the tabs again at `refresh` (a link created or closed): a machine that became RL2 opens, one that stopped is let go at once', () => {
    let rl2 = new Set<MachineRef>();
    const store = layout(tabs(session(at(SOCKET, 'd'))));
    const calls: string[] = [];
    const interest = createRemoteInterest({ layout: store, local: LOCAL, isRemote: (m) => rl2.has(m), isLaneA: () => false, lingerMs: 10_000, open: (m, app) => void calls.push(`open ${m}/${app}`), close: (m, app) => void calls.push(`close ${m}/${app}`) });
    expect(calls).toEqual([]);
    rl2 = new Set([SOCKET]);
    interest.refresh();
    expect(calls).toEqual([`open ${SOCKET}/d`]);
    rl2 = new Set();
    interest.refresh();
    expect(calls).toEqual([`open ${SOCKET}/d`, `close ${SOCKET}/d`]);
  });
});
