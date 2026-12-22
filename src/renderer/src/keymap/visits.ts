// The record's one reader, the step Back and Forward take, and their two handlers (UX wave U6b-5a, M3; since session tabs,
// 2026-12-22, a step goes from space to space). The reader reads the layout once per turn of the event loop, in a
// microtask after the first change, and compares only the navigation projection (`places.ts`), so an act that writes the
// store twice in one run is one visit, and a write that changes nothing of the projection is no event. `opened` is what
// the palette's Recent reads (M4): the sessions shown, the artifacts that came to be in front in the main area, and those
// shown in the Artifacts tool (decision 18), newest first, each once. Nothing here stores anything: a step goes through the
// layout store's own acts.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { MachineRefSchema, type MachineRef } from '@shared/machine/ref';
import { ARTIFACTS_TOOL_ID } from '@shared/maws/panes';
import { ipc } from '../ipc/client';
import { useLayout, type LayoutState } from '../stores/layout';
import { activeTab, currentSet } from '../stores/layout-model';
import { sessionOfSpace, spaceKeys, toolRefs } from '../stores/spaces';
import { focusPaneElement } from '../main/pane-dom';
import { returnOverviewFocusTo } from '../overview/OverviewPanel';
import { registerAction } from './actions-runtime';
import { available } from './shell-navigation';
import { shellGeometryOf } from '../app/shell-view';
import { EMPTY_RECORD, gone, PLACES_MAX, placeOf, projectionOf, seen, target, type PlaceRecord, type Projection } from './places';

export type Opened = { kind: 'session'; appSessionId: AppSessionId } | { kind: 'artifact'; artifactId: string; machine: MachineRef };
export const OPENED_MAX = PLACES_MAX;

export const useVisits = create<{ record: PlaceRecord; opened: readonly Opened[] }>()(() => ({ record: EMPTY_RECORD, opened: [] }));

const sameOpened = (a: Opened, b: Opened) =>
  a.kind === 'session' ? b.kind === 'session' && a.appSessionId === b.appSessionId : b.kind === 'artifact' && a.artifactId === b.artifactId && a.machine === b.machine;

// What the person came to look at in the main area: the session whose space is shown, and an artifact in front in it.
function inFront(state: LayoutState): Opened[] {
  if (state.destination !== null) return [];
  const tab = activeTab(state.main);
  return [
    ...(tab?.kind === 'artifact' ? [{ kind: 'artifact', artifactId: tab.artifactId, machine: tab.machine } as const] : []),
    ...(state.shown === null ? [] : [{ kind: 'session', appSessionId: state.shown } as const]),
  ];
}

// UX wave U6b-5a M4 (decision 18; Decision Log 11 (iii)): the opened list's second source, an artifact shown in the
// Artifacts tool, in either place, read from the layout with no edit in the Artifacts tool: it writes `{ target, machine }` under its tab's
// `panelParams` while the tab shows a record (`tools/artifacts/ArtifactsTool.tsx`, `persist`). What hydration restored
// is the baseline, and a change of a tab's value after it is an artifact opened. A record stored before records named
// their machine reads as this Mac's, as the tool restores it, so the tool writing it back with this Mac opens nothing.
type ArtifactOpened = Extract<Opened, { kind: 'artifact' }>;

function shownBeside(state: LayoutState): Map<string, ArtifactOpened> {
  const shown = new Map<string, ArtifactOpened>();
  for (const tab of spaceKeys(state).flatMap((key) => toolRefs(state, key))) {
    if (tab.toolId !== ARTIFACTS_TOOL_ID) continue;
    const params = state.panelParams[tab.id];
    const { target, machine } = typeof params === 'object' && params !== null ? (params as { target?: unknown; machine?: unknown }) : {};
    if (typeof target !== 'string' || target === '') continue;
    const ref = MachineRefSchema.safeParse(machine);
    shown.set(tab.id, { kind: 'artifact', artifactId: target, machine: ref.success ? ref.data : ipc.localMachine });
  }
  return shown;
}

// The artifacts the Artifacts tabs came to show since the last read join `opened`, newest first.
function readBeside(last: ReadonlyMap<string, ArtifactOpened>, next: ReadonlyMap<string, ArtifactOpened>): void {
  const came = [...next].filter(([tab, shown]) => {
    const before = last.get(tab);
    return before === undefined || !sameOpened(before, shown);
  });
  if (came.length === 0) return;
  addOpened(came.map(([, shown]) => shown));
}

function addOpened(came: readonly Opened[]): void {
  let { opened } = useVisits.getState();
  for (const entry of came) opened = [entry, ...opened.filter((o) => !sameOpened(o, entry))];
  if (came.length > 0) useVisits.setState({ opened: opened.slice(0, OPENED_MAX) });
}

// One read: a change of the place is `seen`; then spaces that went take their entries. The change is classified against the
// record as it stood: a removal of the space shown is a new visit to what is shown then, never a step back from a page.
function read(last: Projection, next: Projection): void {
  let record: PlaceRecord = useVisits.getState().record;
  if (last.overview !== next.overview || last.shown !== next.shown || JSON.stringify(last.page) !== JSON.stringify(next.page)) record = seen(record, placeOf(next));
  const left = new Set([...last.spaces].filter((key) => !next.spaces.has(key)));
  if (left.size > 0) record = gone(record, left);
  if (record !== useVisits.getState().record) useVisits.setState({ record });
}

// A step, in one synchronous run: the position first, then the layout written whole through the store's own acts, so the
// reader's next read finds the projection equal to the entry it stands at and records nothing. The Settings dialog closes;
// the Overview is set both ways; a step to a space shows it as it was left, and below 700 px folds the side sheet that
// covers its main area. The keyboard goes to the tab in front on the next frame, unless the person pressed something
// meanwhile; an Overview the step opens or keeps gives it to that tab when it closes.
let focusing: (() => void) | null = null;

function step(delta: 1 | -1): void {
  const { record } = useVisits.getState();
  const to = target(record, delta);
  if (to === null) return;
  focusing?.();
  const layout = () => useLayout.getState();
  const under = to.place.kind === 'overview' ? to.place.over : to.place;
  // A space dropped in this turn, before the reader took its entries out: the step moves nothing.
  if (under.kind === 'space' && !spaceKeys(layout()).includes(under.key)) return;
  useVisits.setState({ record: { ...record, at: to.at } });
  layout().closeSettings();
  // From one Overview entry to another the Overview stays open, the same panel with the keyboard: only what it is over
  // changes. Closed and opened again in one run it would stay mounted, its focus on opening would not run again, and the
  // keyboard would stay behind it.
  const keepsOverview = to.place.kind === 'overview' && layout().overviewOpen;
  if (under.kind === 'space') {
    if (layout().overviewOpen) returnOverviewFocusTo(null);
    layout().goTo(sessionOfSpace(under.key));
    if (shellGeometryOf(layout(), window.innerWidth).sheet) layout().setPanel({ collapsed: true });
  }
  if (layout().overviewOpen && !keepsOverview) layout().setOverviewOpen(false);
  if (under.kind === 'page') layout().openDestination(under.destination);
  if (to.place.kind === 'overview' && !keepsOverview) layout().setOverviewOpen(true);
  if (to.place.kind === 'space') focusOnFrame();
}

function focusOnFrame(): void {
  const cancel = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('keydown', cancel, true);
    window.removeEventListener('pointerdown', cancel, true);
    focusing = null;
  };
  const frame = requestAnimationFrame(() => {
    cancel();
    const region = document.getElementById('region-main');
    if (region && available(region)) focusPaneElement(currentSet(useLayout.getState().main).focusedPane);
  });
  window.addEventListener('keydown', cancel, true);
  window.addEventListener('pointerdown', cancel, true);
  focusing = cancel;
}

// The ends by registration (decision 16): `go.back` has a handler while there is an entry before, `go.forward` while
// there is one after, so the menu's items, the palette and the chords are disabled at the ends.
function connectHandlers(): () => void {
  const offs: Partial<Record<'go.back' | 'go.forward', () => void>> = {};
  const sync = () => {
    const { record } = useVisits.getState();
    for (const [id, delta] of [['go.back', -1], ['go.forward', 1]] as const) {
      const want = target(record, delta) !== null;
      if (want && !offs[id]) offs[id] = registerAction(id, () => step(delta));
      if (!want && offs[id]) {
        offs[id]();
        delete offs[id];
      }
    }
  };
  sync();
  const off = useVisits.subscribe(sync);
  return () => {
    off();
    for (const dispose of Object.values(offs)) dispose();
  };
}

// The reader, the step and the two handlers; mounted once from App.tsx after the layout's persistence is connected. The
// record starts with this run: nothing is read before the layout is hydrated, and the first read makes the restored
// place the record's first entry, which opens nothing, and takes the tools' artifacts as they were restored.
export function connectVisits(): () => void {
  useVisits.setState({ record: EMPTY_RECORD, opened: [] });
  let last: Projection | null = null;
  let fronts: readonly Opened[] = [];
  let beside: ReadonlyMap<string, ArtifactOpened> | null = null;
  let pending = false;
  let live = true;
  const take = () => {
    pending = false;
    const state = useLayout.getState();
    if (!live || !state.hydrated) return;
    const next = projectionOf(state);
    const front = inFront(state);
    if (last === null) useVisits.setState({ record: seen(EMPTY_RECORD, placeOf(next)) });
    else {
      read(last, next);
      addOpened(front.filter((entry) => !fronts.some((before) => sameOpened(before, entry))).reverse());
    }
    last = next;
    fronts = front;
    const shown = shownBeside(state);
    if (beside !== null) readBeside(beside, shown);
    beside = shown;
  };
  take();
  const offLayout = useLayout.subscribe(() => {
    if (pending) return;
    pending = true;
    queueMicrotask(take);
  });
  const offHandlers = connectHandlers();
  return () => {
    live = false;
    offLayout();
    offHandlers();
    focusing?.();
  };
}
