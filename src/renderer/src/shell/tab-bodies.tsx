// One live body per tab in view (session tabs, 2026-12-22, Binding 1). A tab's body is drawn into an element of its own,
// and the pane or the sidebar group that has the tab in front holds that element (`TabOutlet`). A move changes which
// place holds it and nothing else: React sees the same body, so a terminal, a frame, an editor and a form keep running, and
// the element goes over with `moveBefore`, which keeps the keyboard, the selection and a frame's document where they were.
// Scroll offsets are the one thing the browser drops on the way, so they are carried by hand, with what was read at the top
// kept there where the new place is wider or narrower.
//
// Only what is in view is mounted, as before: a tab behind another, and every space not shown, has no body. Outside the
// shell (a harness, a test of one part) there is no layer, and an outlet draws its body in place.
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import type { PanelTabRef, TabRef } from '@shared/ipc/schema/layout';
import { toMain, type SpaceKey } from '@shared/layout/spaces';
import { shownGroups } from '../panel/shown-groups';
import { sideGroupHolding } from '../main/pane-dom';
import { ShownProvider } from '../app/shown';
import { mainAreaOnScreen } from '../app/shell-view';
import { useWindowWidth } from '../app/regions';
import { pageOpen, useLayout, type LayoutState } from '../stores/layout';
import { floatingPane } from '../stores/layout-model';
import { shownKey } from '../stores/spaces';
import { TabBody } from '../main/TabBody';

/** Where a body stands: a pane of the main area, or the right sidebar. */
export type BodyPlace = 0 | 1 | 'side';

interface Front { identity: string; space: SpaceKey; place: BodyPlace; tab: TabRef }

// A tool's instance is one everywhere, so a tool shown in every session keeps its body from space to space; what any other tab
// shows is named apart from the tab, so its identity names its space.
export const identityOf = (space: SpaceKey, tab: TabRef): string => (tab.kind === 'tool' ? tab.id : `${space}|${tab.id}`);

function frontsOf(state: LayoutState): Front[] {
  const space = shownKey(state);
  const floated = floatingPane(state.main);
  const main = state.main.panes.flatMap((pane, index): Front[] => {
    const tab = index === floated ? undefined : pane.tabs.find((entry) => entry.id === pane.activeTabId);
    return tab ? [{ identity: identityOf(space, tab), space, place: index as 0 | 1, tab }] : [];
  });
  const side = shownGroups(state, state.shown).map(({ shown }): Front => ({ identity: identityOf(space, toMain(shown)), space, place: 'side', tab: toMain(shown) }));
  return [...main, ...side.filter((front) => !main.some((other) => other.identity === front.identity))];
}

interface Bodies { hostOf(identity: string): HTMLDivElement; isFront(identity: string): boolean; park(host: HTMLElement): void }
const BodiesContext = createContext<Bodies | null>(null);

interface Scrolled { element: Element; top: number; left: number; reading: { block: Element; below: number } | null }

// How far a block's top is below its scroller's.
const below = (block: Element, scroller: Element): number => block.getBoundingClientRect().top - scroller.getBoundingClientRect().top;

// The block at a scroller's top, as the browser's own scroll anchoring picks one: the innermost whose end is still in view.
// None where a scroller says it keeps its place itself (`overflow-anchor: none`: the transcript's, a code editor's).
function readingAt(scroller: Element): Scrolled['reading'] {
  if (scroller.scrollTop === 0 || getComputedStyle(scroller).getPropertyValue('overflow-anchor') === 'none') return null;
  const { top, bottom } = scroller.getBoundingClientRect();
  let block: Element | null = null;
  for (let within: Element | null = scroller; within !== null; ) {
    const next: Element | undefined = [...within.children].find((child) => {
      const at = child.getBoundingClientRect();
      return at.height > 0 && at.bottom > top + 1 && at.top < bottom && !['sticky', 'fixed', 'absolute'].includes(getComputedStyle(child).position);
    });
    if (next === undefined) break;
    block = next;
    within = next.getBoundingClientRect().top < top ? next : null; // one that starts in view is where the reading is
  }
  return block && { block, below: below(block, scroller) };
}

const offsets = (host: HTMLElement): Scrolled[] =>
  [...host.querySelectorAll('*')].flatMap((element): Scrolled[] =>
    element.scrollTop !== 0 || element.scrollLeft !== 0 ? [{ element, top: element.scrollTop, left: element.scrollLeft, reading: readingAt(element) }] : []);

/** Puts a body's element into another container as it is: running, focused, scrolled. */
export function carry(host: HTMLElement, to: HTMLElement): void {
  if (host.parentElement === to) return;
  const live = host.isConnected && to.isConnected && 'moveBefore' in to;
  const scrolled = host.isConnected ? offsets(host) : [];
  if (live) (to as HTMLElement & { moveBefore(node: Node, child: Node | null): void }).moveBefore(host, null);
  else to.append(host);
  for (const { element, top, left, reading } of scrolled) {
    element.scrollTop = top;
    element.scrollLeft = left;
    if (live && reading?.block.isConnected) element.scrollTop += below(reading.block, element) - reading.below;
  }
}

/** The shell's layer of bodies, over everything that draws a `TabOutlet`. */
export function TabBodies({ children }: { children: ReactNode }) {
  const [hosts] = useState(() => new Map<string, HTMLDivElement>());
  const parking = useRef<HTMLDivElement>(null);
  const hostOf = useCallback((identity: string) => {
    let host = hosts.get(identity);
    if (host === undefined) {
      host = document.createElement('div');
      host.className = 'h-full min-h-0 min-w-0';
      host.dataset.tabBody = identity;
      hosts.set(identity, host);
    }
    return host;
  }, [hosts]);
  const bodies = useMemo((): Bodies => ({
    hostOf,
    isFront: (identity) => frontsOf(useLayout.getState()).some((front) => front.identity === identity),
    park: (host) => parking.current && carry(host, parking.current),
  }), [hostOf]);
  return (
    <BodiesContext.Provider value={bodies}>
      {children}
      <Layer hosts={hosts} hostOf={hostOf} />
      {/* Laid out but never seen: a body between two places in one commit, and one whose place went before it, stand here. */}
      <div ref={parking} aria-hidden inert className="pointer-events-none invisible fixed inset-0 contain-strict" />
    </BodiesContext.Provider>
  );
}

function Layer({ hosts, hostOf }: { hosts: Map<string, HTMLDivElement>; hostOf: Bodies['hostOf'] }) {
  const state = useLayout();
  const fronts = frontsOf(state);
  useLayoutEffect(() => {
    const live = new Set(frontsOf(useLayout.getState()).map((front) => front.identity));
    for (const [identity, host] of hosts) {
      if (live.has(identity)) continue;
      host.remove();
      hosts.delete(identity);
    }
  });
  return fronts.map((front) => createPortal(<Body front={front} />, hostOf(front.identity), front.identity));
}

// Whether a place is on screen: the main area as `mainAreaOnScreen` says, the sidebar while it is open and no page covers it.
function usePlaceShown(place: BodyPlace): boolean {
  const width = useWindowWidth();
  return useLayout((state) => (place === 'side' ? !state.regions.panel.collapsed && !pageOpen(state) : mainAreaOnScreen(state, width)));
}

function Body({ front: { space, place, tab } }: { front: Front }) {
  const shown = usePlaceShown(place);
  // A press or the keyboard inside a body makes its place the focused one: in the main area its pane, in the sidebar its
  // group.
  const focus = (event: SyntheticEvent<HTMLElement>) => {
    const layout = useLayout.getState();
    if (place === 'side') layout.focusPlace('side', sideGroupHolding(event.currentTarget) ?? 'upper');
    else if (layout.main.focusedPane !== place || layout.focusedPlace !== 'main') layout.focusPane(place);
  };
  // `data-pane`: the boundary a prompt's keys and a docked card's focus ask for, which the main area's panes are themselves
  return (
    <div data-pane={place === 'side' ? 'side' : undefined} className="contents" onPointerDownCapture={focus} onFocusCapture={focus}>
      <ShownProvider shown={shown}>
        <TabBody space={space} tab={tab} place={place} shown={shown} />
      </ShownProvider>
    </div>
  );
}

/** Where a place draws the tab it has in front. */
export function TabOutlet({ space, tab, place }: { space: SpaceKey; tab: TabRef; place: BodyPlace }) {
  const bodies = useContext(BodiesContext);
  const slot = useRef<HTMLDivElement>(null);
  const identity = identityOf(space, tab);
  const shown = usePlaceShown(place);
  useLayoutEffect(() => {
    if (bodies === null || slot.current === null) return;
    const host = bodies.hostOf(identity);
    for (const other of [...slot.current.children]) {
      if (other === host) continue;
      // what was in front here: it goes over to its new place, or its body is gone already
      if (bodies.isFront((other as HTMLElement).dataset.tabBody ?? '')) bodies.park(other as HTMLElement);
      else other.remove();
    }
    carry(host, slot.current);
  }, [bodies, identity]);
  // The place itself going (a pane or a group closed): its body is taken out first, still as it was.
  useLayoutEffect(() => {
    const element = slot.current;
    return () => {
      if (bodies !== null && element?.firstElementChild) bodies.park(element.firstElementChild as HTMLElement);
    };
  }, [bodies]);
  if (bodies === null) return <TabBody key={identity} space={space} tab={tab} place={place} shown={shown} />;
  return <div ref={slot} data-tab-outlet className="h-full min-h-0 min-w-0" />;
}

/** `PanelTabRef`'s form of `TabOutlet`. */
export const SideOutlet = ({ space, tab }: { space: SpaceKey; tab: PanelTabRef }) => <TabOutlet space={space} tab={toMain(tab)} place="side" />;
