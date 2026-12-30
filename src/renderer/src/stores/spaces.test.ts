// The spaces' transitions (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Bindings 1 to 6): pure, so each test
// goes from one whole state to the next, and `sound` says what must hold of every state whatever led to it.
import { describe, expect, it } from 'vitest';
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import type { PanelTabRef, TabRef } from '@shared/ipc/schema/layout';
import { addressOf } from '@shared/machine/address';
import { RECENT_MAX, toMain, toSide } from '@shared/layout/spaces';
import { at, OTHER_MACHINE, TEST_MACHINE as M } from '../../../../test/support/machine';
import { sideGroups, surfaceTabs } from '../panel/surface-model';
import * as model from './layout-model';
import {
  before, chatId, closed, frontIn, handedOver, heldTabs, heldToolIds, HOME, moved, moveRefusal, openGuest, openSide, placed, placeOfTab, reopened, replacedTool, retargetedAll, reveal, sessionsOn, settled, shownEverywhere, shownKey, sideInView, sideOf,
  spaceKeys, stripOfSpace, toolRefs, visit, withoutMachine, withoutSession, withoutTools, withSpace, writeMain, writeSpace, type Held, type Place, type SpaceKey,
} from './spaces';
import { BLANK } from './spaces-stored';

const A = at('app-a' as AppSessionId);
const B = at('app-b' as AppSessionId);
const C = at('app-c' as AppSessionId);
const MAIN: Place = { place: 'main' };
const SIDE: Place = { place: 'side' };
const tool = (id: string, toolId = 'terminal'): TabRef => ({ id, kind: 'tool', toolId, pinned: false });
const file = (path: string, session: AppSessionId | null = null, line: number | null = null): TabRef => ({ id: `file:${M}:${path}`, kind: 'file', path, line, appSessionId: session, machine: M, pinned: false });
const chat = (session: AppSessionId): TabRef => ({ id: chatId(session), kind: 'session', appSessionId: session, pinned: false });

const mainIds = (state: Held, key: SpaceKey = shownKey(state)) => (stripOfSpace(state, key)?.panes ?? []).map((pane) => pane.tabs.map((tab) => tab.id));
const inMain = (state: Held, key: SpaceKey = shownKey(state)) => mainIds(state, key).flat();
const inSide = (state: Held, key: SpaceKey = shownKey(state)) => sideOf(state, key).map((ref) => ref.id);
const closedIn = (state: Held, key: SpaceKey = shownKey(state)) => (stripOfSpace(state, key)?.closedTabs ?? []).map((entry) => entry.tab.id);

/** What holds of every state (Bindings 1 and 3): a tab once in its space, a session's own chat always among them, main never empty while the space has a tab, each front a tab that is there. */
function sound(state: Held): Held {
  for (const key of spaceKeys(state)) {
    const strip = stripOfSpace(state, key);
    if (strip === undefined) continue;
    const ids = [...inMain(state, key), ...inSide(state, key), ...state.panelPinned.map((ref) => ref.id)];
    expect(new Set(ids).size, `${key}: no tab twice in ${ids.join(' ')}`).toBe(ids.length);
    if (key !== HOME) {
      expect(ids.filter((id) => id === chatId(key as AppSessionId)), `${key}: its chat once`).toHaveLength(1);
      expect(inMain(state, key).length, `${key}: main is never empty`).toBeGreaterThan(0);
    } else if (inSide(state, key).length > 0) expect(inMain(state, key).length, 'home: main is never empty while it holds a tab').toBeGreaterThan(0);
    for (const pin of state.mainPins) expect(inMain(state, key), `${key}: the tool shown in every session`).toContain(pin.id);
    for (const pane of strip.panes) if (pane.tabs.length > 0) expect(pane.tabs.map((tab) => tab.id), `${key}: the tab in front is there`).toContain(pane.activeTabId);
    if (strip.panes.length === 2) for (const pane of strip.panes) expect(pane.tabs.length, `${key}: no empty pane beside another`).toBeGreaterThan(0);
  }
  expect(state.spaces.has(shownKey(state)), 'the shown space is not kept twice').toBe(false);
  return state;
}

// A state showing the space of `session`, with tabs put into its two places, the first of the main ones after the chat.
function space(session: AppSessionId | null, main: TabRef[] = [], side: TabRef[] = [], from: Held = BLANK): Held {
  let state = visit(from, session ?? HOME);
  for (const tab of main) state = placed(state, shownKey(state), tab, { place: 'main', index: Number.MAX_SAFE_INTEGER });
  for (const tab of side) state = placed(state, shownKey(state), tab, SIDE);
  return sound(state);
}

describe('a move changes the place and nothing else (Binding 1)', () => {
  it('from the main area to the right and back: the same tab, in front where it lands, nothing for Reopen closed tab', () => {
    for (const tab of [tool('t1'), file('/r/a.ts', A, 12), chat(B)]) {
      const from = space(A, [tab]);
      const right = sound(moved(from, tab.id, SIDE));
      expect([inMain(right), inSide(right)]).toEqual([[chatId(A)], [tab.id]]);
      expect(toMain(sideOf(right, A)[0])).toEqual(tab);
      expect([sideInView(right).map((t) => t.id), right.regions.panel.collapsed]).toEqual([[tab.id], false]);
      const back = sound(moved(right, tab.id, MAIN));
      expect([inMain(back), inSide(back)]).toEqual([[chatId(A), tab.id], []]);
      expect(model.allTabs(back.main).at(-1)).toEqual(tab);
      expect(model.activeTab(back.main)?.id).toBe(tab.id);
      expect([closedIn(right), closedIn(back)]).toEqual([[], []]);
    }
  });

  it('opens a closed right sidebar for what is moved into it', () => {
    const from = space(A, [tool('t1')]);
    const shut = writeSpace(from, A, (now) => ({ ...now, panel: { ...now.panel, collapsed: true } }));
    expect(moved(shut, 't1', SIDE).regions.panel.collapsed).toBe(false);
  });

  it('lands at the index of the row it was dropped in, counted without itself', () => {
    const state = space(A, [tool('m1'), tool('m2')], [tool('s1'), tool('s2')]);
    expect(inMain(sound(moved(state, 's1', { place: 'main', index: 1 })))).toEqual([chatId(A), 's1', 'm1', 'm2']);
    expect(inSide(sound(moved(state, 'm1', { place: 'side', index: 1 })))).toEqual(['s1', 'm1', 's2']);
    expect(inSide(sound(moved(state, 's1', { place: 'side', index: 1 })))).toEqual(['s2', 's1']);
    expect(inMain(sound(moved(state, 'm2', { place: 'main', index: 0 })))).toEqual(['m2', chatId(A), 'm1']);
  });

  it('lands in the pane and in the sidebar’s group it was dropped in', () => {
    const state = space(A, [tool('m1')], [tool('s1'), tool('s2')]);
    const split = sound(moved(state, 's1', { place: 'main', pane: 'other' }));
    expect(mainIds(split)).toEqual([[chatId(A), 'm1'], ['s1']]);
    const other = sound(moved(split, 'm1', { place: 'main', pane: 'other' }));
    expect(mainIds(other)).toEqual([[chatId(A)], ['s1', 'm1']]);
    const below = sound(moved(state, 'm1', { place: 'side', group: 'lower' }));
    const groups = sideGroups(below, A);
    expect([groups.upper.tabs.map((ref) => ref.id), groups.lower?.tabs.map((ref) => ref.id), groups.lower?.shown?.id]).toEqual([['s1', 's2'], ['m1'], 'm1']);
    const across = sound(moved(state, 's1', { place: 'side', group: 'lower' }));
    expect([sideGroups(across, A).upper.tabs.map((ref) => ref.id), sideGroups(across, A).lower?.tabs.map((ref) => ref.id)]).toEqual([['s2'], ['s1']]);
  });

  it('the last tab of a pane leaving takes the pane with it', () => {
    const state = space(A, [tool('m1')], []);
    const split = moved(state, 'm1', { place: 'main', pane: 'other' });
    expect(mainIds(split)).toHaveLength(2);
    expect(mainIds(sound(moved(split, 'm1', SIDE)))).toEqual([[chatId(A)]]);
  });

  it('is refused for a tab the space does not have, leaving the state itself', () => {
    const state = space(A, [tool('t1')]);
    expect(moved(state, 'nowhere', SIDE)).toBe(state);
  });

  // The same file open in two spaces: two tabs, each its own space's (Binding 1, "A tab's identity names its space").
  it('moves, closes and reopens a file in one space without touching the same file in another', () => {
    const state = space(A, [file('/r/a.ts', A, 3)], [], space(B, [file('/r/a.ts', A, 9)]));
    const id = file('/r/a.ts').id;
    const parked = state.spaces.get(B);
    const right = sound(moved(state, id, SIDE));
    const shut = sound(closed(right, A, id));
    const back = sound(reopened(shut, A)!.state);
    for (const next of [right, shut, back]) expect(next.spaces.get(B)).toBe(parked);
    expect(back.panelBySession.get(A)?.tabs.map((ref) => ref.tab)).toEqual([file('/r/a.ts', A, 3)]);
  });
});

describe('the own chat, once and never closed (Binding 3)', () => {
  it('cannot be closed in either place', () => {
    const state = space(A, [tool('t1')]);
    expect(closed(state, A, chatId(A))).toBe(state);
    const right = moved(state, chatId(A), SIDE);
    expect(closed(right, A, chatId(A))).toBe(right);
  });

  it('with nothing else open cannot leave the main area, and the menu can say so', () => {
    const state = space(A);
    expect(moveRefusal(state, chatId(A), 'side')).toBe('alone');
    expect(moved(state, chatId(A), SIDE)).toBe(state);
    expect(moveRefusal(state, chatId(A), 'main')).toBeNull();
    expect(moveRefusal(space(A, [tool('t1')]), chatId(A), 'side')).toBeNull();
    expect(moveRefusal(space(A, [], [tool('t1')]), chatId(A), 'side')).toBeNull();
    // a guest is no chat of this space's: it leaves like any tab
    expect(moveRefusal(space(A, [chat(B)]), chatId(B), 'side')).toBeNull();
  });

  it('leaving the main area empty, it is replaced by the tab in front on the right', () => {
    const state = reveal(space(A, [], [tool('s1'), tool('s2')]), A, 's1');
    const next = sound(moved(state, chatId(A), SIDE));
    expect([inMain(next), inSide(next).sort()]).toEqual([['s1'], [chatId(A), 's2'].sort()]);
    expect(sideInView(next).map((tab) => tab.id)).toEqual([chatId(A)]);
  });

  it('comes back when the last tab of the main area leaves or closes', () => {
    const state = moved(space(A, [tool('t1')], []), chatId(A), SIDE);
    expect([inMain(state), inSide(state)]).toEqual([['t1'], [chatId(A)]]);
    for (const next of [moved(state, 't1', SIDE), closed(state, A, 't1'), withoutTools(state, new Set(['t1']))]) {
      sound(next);
      expect(inMain(next)).toEqual([chatId(A)]);
      expect(inSide(next)).not.toContain(chatId(A));
    }
  });

  it('is put right by `settled` when a state holds it twice or not at all', () => {
    const state = space(A, [tool('t1')]);
    const twice: Held = { ...state, panelBySession: new Map([[A, { tabs: [toSide(chat(A))], activeTabId: null }]]) };
    expect(inSide(sound(settled(twice, A)))).toEqual([]);
    const none = writeMain(state, A, (main) => model.closeTab(main, chatId(A), { remember: false }));
    expect(inMain(sound(settled(none, A)))).toEqual([chatId(A), 't1']);
    expect(settled(state, A)).toBe(state);
  });

  it('the home space has no chat and may be empty, but its main area not while it holds a tab', () => {
    const state = space(null, [tool('t1')]);
    expect(inMain(closed(state, HOME, 't1'))).toEqual([]);
    expect(moveRefusal(state, 't1', 'side'), 'nothing would be left beside it').toBe('alone');
    expect(moved(state, 't1', SIDE)).toBe(state);
    const two = moved(space(null, [tool('t1'), tool('t2')]), 't2', SIDE);
    expect([inMain(two), inSide(two)]).toEqual([['t1'], ['t2']]);
    const changed = moved(two, 't1', SIDE);
    expect([inMain(sound(changed)), inSide(changed)], 'the one in front on the right comes').toEqual([['t2'], ['t1']]);
    const first = placed(space(null), HOME, tool('t3'), SIDE); // a tool opened with nothing else there
    expect([inMain(sound(first)), model.activeTab(first.main)?.id, inSide(first)]).toEqual([['t3'], 't3', []]);
    const last = closed(two, HOME, 't1');
    expect([inMain(sound(last)), inSide(last)]).toEqual([['t2'], []]);
  });
});

describe('another session as a tab (Binding 4)', () => {
  it('opens beside the tab in front, once; again brings it forward, or moves it when a place is named', () => {
    const state = openGuest(space(A, [tool('t1')]), B);
    expect([inMain(sound(state)), model.activeTab(state.main)?.id]).toEqual([[chatId(A), 't1', chatId(B)], chatId(B)]);
    const front = reveal(state, A, 't1');
    const again = openGuest(front, B);
    expect([inMain(again), model.activeTab(again.main)?.id]).toEqual([inMain(state), chatId(B)]);
    const right = sound(openGuest(front, B, SIDE));
    expect([inMain(right), inSide(right)]).toEqual([[chatId(A), 't1'], [chatId(B)]]);
  });

  it('asked for in the place it is in already, comes into view there, the closed sidebar opened, and keeps its spot', () => {
    const right = space(A, [], [chat(B), tool('s1')]);
    const shut = writeSpace(right, A, (own) => ({ ...own, panel: { ...own.panel, collapsed: true } }));
    const shown = sound(openGuest(shut, B, SIDE));
    expect([inSide(shown), sideInView(shown).map((tab) => tab.id)]).toEqual([[chatId(B), 's1'], [chatId(B)]]);
    const main = reveal(space(A, [chat(B), tool('m1')]), A, 'm1');
    const front = sound(openGuest(main, B, MAIN));
    expect([inMain(front), model.activeTab(front.main)?.id]).toEqual([inMain(main), chatId(B)]);
    // a spot that is named is a move, within the place too
    expect(inSide(sound(openGuest(shown, B, { place: 'side', index: 1 })))).toEqual(['s1', chatId(B)]);
    expect(sideGroups(sound(openGuest(shown, B, { place: 'side', group: 'lower' })), A).lower?.shown?.id).toBe(chatId(B));
  });

  it('of the space’s own session is its own chat, brought forward', () => {
    const state = space(A, [tool('t1')]);
    const next = openGuest(state, A);
    expect([inMain(next), model.activeTab(next.main)?.id]).toEqual([[chatId(A), 't1'], chatId(A)]);
  });

  it('makes no space of the guest’s, and changes none it has', () => {
    const state = openGuest(space(A), B);
    expect(spaceKeys(state)).not.toContain(B);
    const both = space(A, [], [], space(B, [tool('b1')]));
    expect(openGuest(both, B).spaces.get(B)).toBe(both.spaces.get(B));
    expect(openGuest(both, B).recent).toEqual([A, B]); // it was not gone to
  });
});

describe('going from space to space (Bindings 2 and 5)', () => {
  it('shows each as it was left, both places, fronts, widths and the closed column with it', () => {
    let state = space(A, [tool('t1')], [tool('s1'), tool('s2')]);
    state = reveal(state, A, chatId(A));
    state = writeSpace(state, A, (now) => ({ ...now, panel: { ...now.panel, collapsed: true, width: 512 }, widths: { version: 1, wide: 512, narrow: null } }));
    const was = { main: state.main, panel: state.regions.panel, widths: state.panelWidths, side: surfaceTabs(state, A) };
    const away = sound(space(B, [file('/r/b.ts', B)], [], state));
    expect([away.shown, inSide(away), away.regions.panel.collapsed, away.panelWidths.wide]).toEqual([B, [], false, null]);
    const back = sound(visit(away, A));
    expect({ main: back.main, panel: back.regions.panel, widths: back.panelWidths, side: surfaceTabs(back, A) }).toEqual(was);
    expect(back.main).toBe(was.main);
    expect(visit(back, A)).toBe(back);
  });

  it('a session with no space yet shows its chat alone in the main area', () => {
    const state = sound(visit(space(A, [tool('t1')], [tool('s1')]), B));
    expect([inMain(state), inSide(state)]).toEqual([[chatId(B)], []]);
  });

  it('lists the sessions shown, the last first, each once, and never the home space', () => {
    let state = visit(visit(visit(visit(BLANK, A), B), HOME), A);
    expect(state.recent).toEqual([A, B]);
    for (let i = 0; i < RECENT_MAX + 5; i++) state = visit(state, at(`many-${i}` as AppSessionId));
    expect([state.recent.length, state.recent[0]]).toEqual([RECENT_MAX, at(`many-${RECENT_MAX + 4}` as AppSessionId)]);
  });

  it('goes back to the session shown before, else to the home space', () => {
    const state = visit(visit(BLANK, A), B);
    expect(before(state)).toBe(A);
    expect(before(state, A)).toBe(B);
    expect(before(visit(BLANK, A))).toBe(HOME);
  });

  it('an act on a space that is not shown leaves what is shown alone', () => {
    const state = space(A, [tool('t1')], [tool('s1')], space(B));
    const next = sound(placed(state, B, tool('b1', 'browser'), SIDE));
    expect([inSide(next, B), sideOf(next, A)]).toEqual([['b1'], sideOf(state, A)]);
    for (const key of ['shown', 'main', 'regions', 'panelWidths', 'recent'] as const) expect(next[key], key).toBe(state[key]);
    const main = sound(placed(state, C, file('/r/c.ts', C), MAIN)); // a space not made yet
    expect([inMain(main, C), main.main]).toEqual([[chatId(C), file('/r/c.ts').id], state.main]);
    expect(withSpace(state, A)).toBe(state);
  });

  it('brings a tab into view where it stands, opening its space’s sidebar, shown or not', () => {
    const state = writeSpace(space(A, [], [tool('s1'), tool('s2')]), A, (now) => ({ ...now, panel: { ...now.panel, collapsed: true } }));
    const next = reveal(state, A, 's1');
    expect([sideInView(next).map((tab) => tab.id), next.regions.panel.collapsed]).toEqual([['s1'], false]);
    const parked = reveal(visit(state, B), A, 's1');
    expect([parked.regions.panel.collapsed, parked.spaces.get(A)?.panel.collapsed]).toEqual([false, false]);
    expect([parked.shown, inMain(parked)]).toEqual([B, [chatId(B)]]);
    expect(frontIn(parked, 'side', A)?.id).toBe('s1');
    expect(reveal(state, A, 'nowhere')).toBe(state);
  });
});

describe('a tool shown in every session (D-10, with its place)', () => {
  it('from the right: on the right of every space, one tab, and back in the one space it was in', () => {
    const state = space(B, [], [], space(A, [], [tool('t1')]));
    const on = sound(shownEverywhere(state, A, 't1', true));
    expect([on.panelPinned.map((ref) => ref.id), inSide(on, A)]).toEqual([['t1'], []]);
    for (const key of [A, B, HOME] as SpaceKey[]) expect(placeOfTab(on, key, 't1'), key).toBe('side');
    expect(placeOfTab(visit(on, C), C, 't1')).toBe('side');
    const off = sound(shownEverywhere(on, B, 't1', false));
    expect([placeOfTab(off, B, 't1'), placeOfTab(off, A, 't1')]).toEqual(['side', null]); // it stays where the person was
  });

  it('kept in the home space alone again, stands in its empty main area as the same tab', () => {
    const on = shownEverywhere(space(null, [tool('t1')]), HOME, 't1', true);
    const right = sound(moved(on, 't1', SIDE));
    expect([inMain(right), right.panelPinned.map((ref) => ref.id)]).toEqual([[], ['t1']]);
    const off = sound(shownEverywhere(right, HOME, 't1', false));
    expect([model.allTabs(off.main), inSide(off), off.panelPinned, off.mainPins]).toEqual([[tool('t1')], [], [], []]);
  });

  it('from the main area: in the main area of every space, and of one made later', () => {
    const state = space(B, [], [], space(A, [tool('t1')]));
    const on = sound(shownEverywhere(state, A, 't1', true));
    for (const key of [A, B] as SpaceKey[]) expect(placeOfTab(on, key, 't1'), key).toBe('main');
    expect(inMain(sound(visit(on, C)))).toEqual(['t1', chatId(C)]);
    expect(model.activeTab(visit(on, C).main)?.id).toBe(chatId(C)); // the pin takes no front
    const off = sound(shownEverywhere(on, A, 't1', false));
    expect([placeOfTab(off, A, 't1'), placeOfTab(off, B, 't1')]).toEqual(['main', null]);
  });

  it('keeps the place it has in each strip', () => {
    const on = shownEverywhere(space(B, [tool('b1')], [], space(A, [tool('t1')])), A, 't1', true);
    const at2 = sound(moved(on, 't1', { place: 'main', pane: 'other' }));
    expect(mainIds(at2, B)).toEqual([[chatId(B), 'b1'], ['t1']]);
    expect(mainIds(at2, A)).toEqual(mainIds(on, A));
  });

  it('moved to the other place moves in every space', () => {
    const state = space(B, [], [], space(A, [], [tool('t1')]));
    const right = shownEverywhere(state, A, 't1', true);
    const left = sound(moved(right, 't1', MAIN));
    expect([left.panelPinned, left.mainPins.map((ref) => ref.id)]).toEqual([[], ['t1']]);
    for (const key of [A, B] as SpaceKey[]) expect(placeOfTab(left, key, 't1'), key).toBe('main');
    const again = sound(moved(left, 't1', SIDE));
    expect([again.panelPinned.map((ref) => [ref.id, ref.pinned]), again.mainPins]).toEqual([[['t1', true]], []]);
    for (const key of [A, B] as SpaceKey[]) expect(inMain(again, key)).not.toContain('t1');
  });

  it('closed, goes from every space, and is reopened in the one it was closed in alone', () => {
    const on = shownEverywhere(space(B, [], [], space(A, [tool('t1')])), A, 't1', true);
    const shut = sound(withoutTools(on, new Set(['t1']), { key: B, params: () => ({ cwd: '/r' }) }));
    expect([heldToolIds(shut).has('t1'), closedIn(shut, B), closedIn(shut, A)]).toEqual([false, ['t1'], []]);
    const back = reopened(shut, B)!;
    expect(back.entry.params).toEqual({ cwd: '/r' });
    expect([placeOfTab(sound(back.state), B, 't1'), placeOfTab(back.state, A, 't1'), back.state.mainPins]).toEqual(['main', null, []]);
  });

  it('is only for tools: a file, a page and a chat stay in their space', () => {
    const state = space(A, [file('/r/a.ts', A), chat(B)]);
    expect(shownEverywhere(state, A, file('/r/a.ts').id, true)).toBe(state);
    expect(shownEverywhere(state, A, chatId(B), true)).toBe(state);
  });
});

describe('closing and Reopen closed tab, in the space', () => {
  it('brings the tab closed last back where it was, in either place, and only in its space', () => {
    const state = space(A, [tool('m1'), tool('m2')], [tool('s1'), tool('s2')], space(B, [tool('b1')]));
    const shut = sound(closed(closed(closed(state, A, 'm1'), A, 's1', { params: { cwd: '/r' } }), B, 'b1'));
    expect([closedIn(shut, A), closedIn(shut, B)]).toEqual([['m1', 's1'], ['b1']]);
    const first = reopened(shut, A)!;
    expect(first.entry).toEqual({ tab: tool('s1'), place: 'side', pane: 0, index: 0, params: { cwd: '/r' } });
    expect(inSide(sound(first.state))).toEqual(['s1', 's2']);
    const second = reopened(first.state, A)!;
    expect(inMain(sound(second.state))).toEqual([chatId(A), 'm1', 'm2']);
    expect(reopened(second.state, A)).toBeNull();
    expect(closedIn(second.state, B)).toEqual(['b1']);
  });

  it('opens in the pane left when its own is gone, and brings forward a tab open again since', () => {
    const split = moved(space(A, [tool('m1')]), 'm1', { place: 'main', pane: 'other' });
    const back = reopened(closed(split, A, 'm1'), A)!.state;
    expect(mainIds(sound(back))).toEqual([[chatId(A), 'm1']]);
    const again = placed(closed(split, A, 'm1'), A, tool('m1'), SIDE);
    const shown = reopened(reveal(again, A, chatId(A)), A)!.state;
    expect([inMain(sound(shown)), inSide(shown), sideInView(shown).map((tab) => tab.id)]).toEqual([[chatId(A)], ['m1'], ['m1']]);
  });

  it('brings a tab of the sidebar’s lower group back into that group at its spot, and above once the group is gone', () => {
    const upper = space(A, [], [tool('s1'), tool('s2'), tool('l1'), tool('l2')]);
    const state = sound(moved(moved(upper, 'l1', { place: 'side', group: 'lower' }), 'l2', { place: 'side', group: 'lower' }));
    const rows = (held: Held) => [sideGroups(held, A).upper.tabs.map((ref) => ref.id), sideGroups(held, A).lower?.tabs.map((ref) => ref.id)];
    const back = sound(reopened(closed(state, A, 'l1'), A)!.state);
    expect([rows(back), sideGroups(back, A).lower?.shown?.id]).toEqual([[['s1', 's2'], ['l1', 'l2']], 'l1']);
    expect(rows(sound(reopened(closed(state, A, 's2'), A)!.state))).toEqual([['s1', 's2'], ['l1', 'l2']]);
    const gone = closed(closed(state, A, 'l1'), A, 'l2');
    expect(rows(sound(reopened(gone, A)!.state))).toEqual([['s1', 's2', 'l2'], undefined]);
  });

  it('keeps ten, and none for a tab closed without a trace', () => {
    let state = space(A);
    for (let i = 0; i < 12; i++) state = closed(placed(state, A, tool(`x${i}`), MAIN), A, `x${i}`);
    expect(closedIn(state)).toEqual(Array.from({ length: 10 }, (_, i) => `x${i + 2}`));
    const quiet = closed(placed(state, A, tool('y'), MAIN), A, 'y', { remember: false });
    expect(closedIn(quiet)).toEqual(closedIn(state));
  });
});

describe('a tab that shows something else from now on', () => {
  const page = (id: string, session = A): TabRef => ({ id: `browser:${session}:${id}`, kind: 'browser', appSessionId: session, browserTabId: id, pinned: false });
  const shows = (state: Held, from: string, to: string) => sound(retargetedAll(state, page(from).id, { kind: 'browser', appSessionId: A, browserTabId: to }));

  it('stands where it stood, in either place and in its group, in front if it was', () => {
    const main = shows(space(A, [page('old'), tool('m1')]), 'old', 'new');
    expect([inMain(main), model.activeTab(main.main)?.id]).toEqual([[chatId(A), page('new').id, 'm1'], 'm1']);
    const right = reveal(space(A, [], [tool('s1'), page('old'), tool('s2')]), A, page('old').id);
    const next = shows(right, 'old', 'new');
    expect([inSide(next), sideInView(next).map((tab) => tab.id)]).toEqual([['s1', page('new').id, 's2'], [page('new').id]]);
    const below = shows(moved(right, page('old').id, { place: 'side', group: 'lower' }), 'old', 'new');
    expect(sideGroups(below, A).lower?.tabs.map((ref) => ref.id)).toEqual([page('new').id]);
  });

  it('goes when the space has a tab of that already, which is in view if this one was', () => {
    const both = space(A, [page('new'), tool('m1')], [page('old')]);
    const next = shows(both, 'old', 'new');
    expect([inMain(next), inSide(next), model.activeTab(next.main)?.id]).toEqual([[chatId(A), page('new').id, 'm1'], [], page('new').id]);
    expect(model.activeTab(shows(reveal(space(A, [page('old'), page('new'), tool('m1')]), A, 'm1'), 'old', 'new').main)?.id).toBe('m1');
  });
});

describe('a space that becomes another session’s', () => {
  const R = addressOf(OTHER_MACHINE, 'spawned' as AppSessionId);
  // A with its chat in the split's second pane, tabs in both places and the sidebar's lower group in use
  const draft = (from: Held = BLANK) => {
    const tabs = space(A, [tool('m1'), chat(C)], [tool('s1'), tool('l1')], from);
    const below = moved(tabs, 'l1', { place: 'side', group: 'lower' });
    return sound(moved(below, chatId(A), { place: 'main', pane: 'other' }));
  };
  const named = (state: Held) => JSON.stringify([state.shown, [...state.spaces], state.main, state.recent, [...state.panelBySession], state.panelSurfaces.stacks, state.panelGroups]);

  it('keeps everything where it stands under the other name, and shown', () => {
    const state = draft(space(B));
    const next = sound(handedOver(state, A, R));
    expect([next.shown, next.recent]).toEqual([R, [R, B]]);
    expect(named(next)).toBe(named(state).replaceAll(A, R));
    expect(next.regions).toBe(state.regions);
  });

  it('not shown, stays so; its chat in the sidebar stays there; the tabs other spaces have of it follow', () => {
    const left = sound(moved(draft(), chatId(A), SIDE));
    const inHome = space(null, [chat(A)], [], left);
    const state = closed(space(B, [tool('b1')], [chat(A)], inHome), B, chatId(A));
    const guest = placed(state, B, chat(A), SIDE);
    const next = sound(handedOver(guest, A, R));
    expect([next.shown, next.recent]).toEqual([B, [B, R]]);
    expect([inSide(next, R), inSide(next, B), inMain(next, HOME)]).toEqual([['s1', 'l1', chatId(R)], [chatId(R)], [chatId(R)]]);
    expect(closedIn(next, B)).toEqual([chatId(R)]);
    expect(named(next)).not.toContain(A);
  });

  it('a chat floating over its split stays in the card, the sidebar it folded still folded', () => {
    const state = draft();
    const folded = writeSpace(state, A, (own) => ({ ...own, main: model.floatSplit(own.main, chatId(A), { foldedPanel: true }), panel: { ...own.panel, collapsed: true } }));
    const next = sound(handedOver(folded, A, R));
    expect([next.main.floating, next.regions.panel.collapsed]).toEqual([{ sessionTabId: chatId(R), foldedPanel: true }, true]);
  });

  it('joins the space the session has already, each tab once', () => {
    const own = space(R, [tool('r1'), chat(A)]);
    const state = placed(draft(own), A, chat(R), MAIN);
    const next = sound(handedOver(state, A, R));
    expect([next.shown, next.recent]).toEqual([R, [R]]);
    expect([inMain(next), inSide(next)]).toEqual([[chatId(R), 'r1', 'm1', chatId(C)], ['s1', 'l1']]);
    expect(named(next)).not.toContain(A);
  });

  // The tool reads a path on its space's machine, which is another one from now on.
  it('a file open in a tool stays the file of the machine it was opened on, as a tab of its own', () => {
    const state = { ...draft(), panelParams: { s1: { file: '/r/x/../a.ts', line: 4 }, l1: { file: '/r/b.ts', line: null } } };
    const next = sound(handedOver(state, A, R));
    expect(sideOf(next, R).map((ref) => ref.tab)).toEqual([file('/r/a.ts', A, 4), file('/r/b.ts', A)]);
    expect(sideGroups(next, R).lower?.shown?.id).toBe(file('/r/b.ts').id);
    // one with unsaved edits is what is made of it for a session that goes, wherever it stands
    const edited = placed(state, A, file('/r/c.ts', A, 2), SIDE);
    const left = sound(handedOver(edited, A, R, (tab) => (tab.id === 'l1' ? file('/r/b.ts') : tab.kind === 'file' ? { ...tab, appSessionId: null } : null)));
    expect(sideOf(left, R).map((ref) => ref.tab)).toEqual([file('/r/a.ts', A, 4), file('/r/b.ts'), file('/r/c.ts', null, 2)]);
    const here = sound(handedOver(state, A, C));
    expect(inSide(here, C)).toEqual(['s1', 'l1']);
  });

  // RW9 F1: the chat was set to that machine before it started, and had its files open
  it('a file of the session’s own machine is the session’s from now on', () => {
    const there = (path: string, session: AppSessionId): TabRef => ({ ...file(path, session), id: `file:${OTHER_MACHINE}:${path}`, machine: OTHER_MACHINE } as TabRef);
    const tabs = placed(placed(draft(), A, there('/r/m.ts', A), MAIN), A, file('/r/here.ts', A), SIDE);
    const state = { ...tabs, panelParams: { s1: { file: '/r/a.ts', line: 4, machine: OTHER_MACHINE }, l1: { file: '/r/b.ts', line: null } } };
    const next = sound(handedOver(state, A, R));
    expect(inSide(next, R)).toContain('s1');
    expect(next.panelParams.s1).toEqual({ file: '/r/a.ts', line: 4 });
    expect(heldTabs(next).filter(({ tab }) => tab.kind === 'file').map(({ tab }) => tab)).toEqual(expect.arrayContaining([expect.objectContaining(there('/r/m.ts', R)), file('/r/here.ts', A), file('/r/b.ts', A)]));
    expect(heldTabs(next).filter(({ tab }) => tab.kind === 'file')).toHaveLength(3);
    // and one closed before the chat left this Mac is opened again as this Mac's
    const closed = { tab: { id: 'c1', kind: 'tool', toolId: 'files', pinned: false }, params: { file: '/r/c.ts', line: null } } as unknown as Held['main']['closedTabs'][number];
    const reopened = handedOver({ ...state, main: { ...state.main, closedTabs: [closed] } }, A, R);
    expect(reopened.main.closedTabs.map((entry) => entry.params)).toEqual([{ file: '/r/c.ts', line: null, machine: M }]);
  });
});

describe('a session removed', () => {
  const removed = (keep?: (tab: TabRef) => TabRef | null) => {
    // B's space holds A as a guest on the right and an agent of A's; the home space holds it in the main area
    let state = space(null, [chat(A)]);
    state = space(B, [{ id: 'agent:a1', kind: 'agent', appSessionId: A, agentId: 'a1' as AgentId, pinned: false }], [chat(A), tool('s1')], state);
    state = space(A, [file('/r/dirty.ts', A), tool('t1'), chat(B)], [file('/r/other.ts', A), tool('t2')], state);
    return withoutSession(state, A, keep);
  };

  it('goes with its space, its tools and its tabs in every other space; the session shown before is shown', () => {
    const next = sound(removed());
    expect(next.shown).toBe(B);
    expect(spaceKeys(next)).not.toContain(A);
    expect([inMain(next, B), inSide(next, B), inMain(next, HOME)]).toEqual([[chatId(B)], ['s1'], []]);
    expect(next.recent).toEqual([B]);
    expect([...heldToolIds(next)]).toEqual(['s1']);
    expect(heldTabs(next).filter(({ tab }) => (tab.kind === 'session' || tab.kind === 'agent') && tab.appSessionId === A)).toEqual([]);
    expect(JSON.stringify([next.panelSurfaces.stacks, next.panelGroups])).not.toContain(A);
  });

  it('its unsaved work moves to the home space, from either place, without taking the front there', () => {
    const next = sound(removed((tab) => (tab.kind === 'file' ? tab : null)));
    expect(inMain(next, HOME)).toEqual([file('/r/dirty.ts').id, file('/r/other.ts').id]);
    expect(next.shown).toBe(B);
  });

  it('with no session shown before, the home space is shown', () => {
    const next = sound(withoutSession(space(A, [tool('t1')]), A));
    expect([next.shown, next.recent, inMain(next)]).toEqual([null, [], []]);
  });

  it('a session not shown goes without moving what is', () => {
    const state = space(A, [tool('t1')], [], space(B, [tool('b1')]));
    const next = sound(withoutSession(state, B));
    expect([next.shown, next.main, next.recent]).toEqual([A, state.main, [A]]);
    expect(spaceKeys(next)).not.toContain(B);
  });

  it('a session shown nowhere changes nothing that is drawn', () => {
    const state = space(A, [tool('t1')]);
    const next = withoutSession(state, C);
    for (const key of ['main', 'regions', 'recent', 'panelPinned', 'mainPins'] as const) expect(next[key], key).toBe(state[key]);
  });
});

describe('what keeps a tab’s work alive (Words, "Retained")', () => {
  it('is every space kept, shown or not, in either place, with the tools shown in every session', () => {
    let state = space(A, [file('/r/a.ts', A), tool('t1')], [tool('t2')]);
    state = shownEverywhere(placed(state, A, tool('t3'), SIDE), A, 't3', true);
    state = shownEverywhere(placed(state, A, tool('t4'), MAIN), A, 't4', true);
    state = space(C, [], [tool('c1')], space(B, [chat(A)], [file('/r/b.ts', B)], state));
    const held = heldTabs(state).map(({ space: key, place, tab }) => `${key} ${place} ${tab.id}`);
    for (const line of [`${A} main ${file('/r/a.ts').id}`, `${A} main t1`, `${A} side t2`, `${B} main ${chatId(A)}`, `${B} side ${file('/r/b.ts').id}`, `${C} side c1`]) expect(held).toContain(line);
    expect([...heldToolIds(state)].sort()).toEqual(['c1', 't1', 't2', 't3', 't4']);
    expect(toolRefs(state, A).map((ref) => ref.id).sort()).toEqual(['t1', 't2', 't3', 't4']); // a space's tools, wherever they stand
    expect(toolRefs(state, B).map((ref) => ref.id).sort()).toEqual(['t3', 't4']);
  });

  it('a restored tool takes the id of the instance that runs it, wherever it stands', () => {
    const ref: PanelTabRef = { id: 'fresh', toolId: 'terminal', pinned: false };
    const inBoth = space(B, [], [], space(A, [tool('t1')], [tool('t2')]));
    expect(inMain(sound(replacedTool(inBoth, 't1', ref)), A)).toEqual([chatId(A), 'fresh']);
    expect(inSide(sound(replacedTool(inBoth, 't2', ref)), A)).toEqual(['fresh']);
    const pinned = shownEverywhere(inBoth, A, 't1', true);
    const next = sound(replacedTool(pinned, 't1', { ...ref, pinned: true }));
    expect([next.mainPins.map((pin) => pin.id), inMain(next, A), inMain(next, B)]).toEqual([['fresh'], ['fresh', chatId(A)], ['fresh', chatId(B)]]);
  });
});

// A long walk of acts, each from the state the last one left: whatever the order, every state is sound, a move takes no
// tab away and gives none, and an act in one space leaves every other as it was, but for the tools shown in all.
describe('any order of acts', () => {
  const seeds = [1, 7, 42, 99, 1234];
  it.each(seeds)('keeps every space sound (seed %i)', (seed) => {
    let word = seed;
    const next = (n: number) => {
      word = (word * 1103515245 + 12345) % 2147483648;
      return Math.floor((word / 2147483648) * n);
    };
    const pick = <T,>(items: readonly T[]): T => items[next(items.length)];
    const sessions = [A, B, C, at('app-d' as AppSessionId)];
    let made = 0;
    let state = visit(BLANK, A);
    const places = (): Place => pick<Place>([
      { place: 'main' }, { place: 'main', pane: 0, index: next(4) }, { place: 'main', pane: 'other', index: next(4) }, { place: 'side' }, { place: 'side', index: next(4) }, { place: 'side', group: 'lower' }, { place: 'side', group: 'upper', index: next(3) },
    ]);
    const tabs = () => [...inMain(state), ...inSide(state), ...state.panelPinned.map((ref) => ref.id)];
    const acts: Record<string, () => Held> = {
      visit: () => visit(state, pick([...sessions, HOME] as SpaceKey[])),
      guest: () => openGuest(state, pick(sessions), pick([undefined, places()])),
      tool: () => {
        made += 1;
        return placed(state, pick([shownKey(state), ...sessions] as SpaceKey[]), tool(`tool-${made}`), places(), next(2) === 0);
      },
      file: () => { const tab = file(`/r/${next(6)}.ts`, pick(sessions)); return placeOfTab(state, shownKey(state), tab.id) === null ? placed(state, shownKey(state), tab, places()) : state; },
      move: () => (tabs().length === 0 ? state : moved(state, pick(tabs()), places())),
      close: () => (tabs().length === 0 ? state : closed(state, shownKey(state), pick(tabs()), { params: made })),
      reopen: () => reopened(state, shownKey(state))?.state ?? state,
      everywhere: () => (tabs().length === 0 ? state : shownEverywhere(state, shownKey(state), pick(tabs()), next(2) === 0)),
      gone: () => (next(4) === 0 ? withoutSession(state, pick(sessions), (tab) => (tab.kind === 'file' ? tab : null)) : state),
      handed: () => { const [from, to] = [pick(sessions), pick(sessions)]; return from === to || next(4) > 0 ? state : handedOver(state, from, to); },
      retarget: () => (tabs().length === 0 ? state : retargetedAll(state, pick(tabs().filter((id) => !id.startsWith('tool-') && !id.startsWith('session:')).concat('none')), { kind: 'file', path: `/r/${next(6)}.ts`, line: null, appSessionId: null, machine: M })),
      column: () => (next(2) === 0 ? openSide(state, shownKey(state)) : writeSpace(state, shownKey(state), (now) => ({ ...now, panel: { ...now.panel, collapsed: true } }))),
    };
    for (let i = 0; i < 600; i++) {
      const name = pick(Object.keys(acts));
      const was = state;
      const had = tabs();
      state = acts[name]();
      sound(state);
      if (name === 'move') {
        expect(tabs().sort(), `act ${i}: a move takes no tab away and gives none`).toEqual(had.sort());
        expect(closedIn(state)).toEqual(closedIn(was));
        // but for a tool shown in every session, which moves in all of them
        if (state.mainPins === was.mainPins && state.panelPinned === was.panelPinned) for (const [key, parked] of was.spaces) expect(state.spaces.get(key), `act ${i}: ${key} as it was`).toBe(parked);
      }
    }
  });
});

describe('a machine the org removed (RW11 H3), once its sessions went', () => {
  const gone = addressOf(OTHER_MACHINE, 'x' as AppSessionId);
  const there = (path: string): TabRef => ({ id: `file:${OTHER_MACHINE}:${path}`, kind: 'file', path, line: null, appSessionId: null, machine: OTHER_MACHINE, pinned: false });
  const browsing: TabRef = { id: 'browser:1', kind: 'browser', appSessionId: gone, browserTabId: 'b_aaaaaaaaaaaa' as never, pinned: false };
  const state = space(A, [there('/r/guest.ts'), file('/r/mine.ts', A)], [browsing], space(gone));

  it('is named by its sessions, wherever they are', () => {
    expect([sessionsOn(state, OTHER_MACHINE), sessionsOn(state, M)]).toEqual([[gone], [A]]);
  });

  it('has no tab of its files, or of its sessions’ pages, in another’s space, but one with the person’s edits', () => {
    const left = withoutSession(state, gone);
    expect(heldTabs(sound(withoutMachine(left, OTHER_MACHINE, () => false))).map(({ tab }) => tab.id)).toEqual([chatId(A), `file:${M}:/r/mine.ts`]);
    expect(inMain(sound(withoutMachine(left, OTHER_MACHINE, (key, tab) => key === A && tab.id.endsWith('guest.ts'))))).toEqual([chatId(A), `file:${OTHER_MACHINE}:/r/guest.ts`, `file:${M}:/r/mine.ts`]);
  });

  it('has none of its rows open', () => {
    const rows = [`machine:${OTHER_MACHINE}`, `machine:${M}`, addressOf(OTHER_MACHINE, 'p' as never), addressOf(M, 'p' as never), 'remote:github.com/a/b'];
    const open = { ...state, regions: { ...state.regions, sidebar: { ...state.regions.sidebar, expandedProjects: rows as never } } };
    expect(withoutMachine(open, OTHER_MACHINE, () => false).regions.sidebar.expandedProjects).toEqual([rows[1], rows[3], rows[4]]);
  });
});
