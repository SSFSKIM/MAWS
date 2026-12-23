// Moving a tab (session tabs, 2026-12-22, Binding 1), by a drag, a menu or the keyboard: one act for every kind of tab,
// from either place to either place of the shown space. A move changes the place and nothing else: the tab's instance, its
// editor's state and its view stay as they are (`shell/tab-bodies.tsx`), so no close question is asked and nothing is
// handed over. The one hand-over left is `openRecordInTab`: the artifact the Artifacts tool shows into a tab of its own,
// its editor's state with it (P4-B3's Decision Log 19).
//
// The drag (P4-B3, X38). A tab or a session's row starts it; `layout.dragging` says what is under way, and the drop
// targets decide acceptance from it, since a `dragover` cannot read the payload; they act on the payload at `drop`.
// While it is set, the browser cover is held, so no page's native view covers a target.
import { useSyncExternalStore, type DragEvent } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { tabId as tabIdOf, type TabRef } from '@shared/ipc/schema/layout';
import { ARTIFACTS_TOOL_ID } from '@shared/maws/panes';
import { adoptStagedArtifactEditorState, stageArtifactEditorState } from '../artifacts/registry';
import { focusTabElement } from '../main/pane-dom';
import type { EditorHostScope } from '../panel/editor-host';
import { instanceOf, usePanelHost } from '../panel/host';
import { SESSION_DRAG_TYPE } from '../sidebar/drop';
import { useLayout, type LayoutState } from '../stores/layout';
import { currentSet, locateTab } from '../stores/layout-model';
import { toast } from '../stores/notices';
import { chatId, frontIn, mainInView, moveRefusal, placeOfTab, shownKey, sideInView, tabOf, type Place, type PlaceName } from '../stores/spaces';
import type { ArtifactsHandle } from '../tools/artifacts/ArtifactsTool';
import { withdrawVersionRequest } from '../tools/artifacts/viewers/requests'; // P4-B4: a stale main ask goes with a hand-over
import { holdCover } from '../tools/browser/covering';
import { keep, sideFileOf } from '../tools/code/files/tabs';
import { personsOpenBeside } from '../tools/code/open-file'; // UX wave U6e (decision 19): a person's move is the person's open of the file
import { useViewer } from '../tools/code/viewer/viewer-store';
import { markTranscriptCarry } from '../transcript/view/scroll-carry';
import { groupOf, sideGroups } from '../panel/surface-model';
import { SPACE_COPY } from './copy';

export const TAB_DRAG_TYPE = 'application/x-maws-tab'; // the id of a tab of the shown space, in either place

export type Dragging = NonNullable<LayoutState['dragging']>;

const layout = () => useLayout.getState();

// ---- the move ------------------------------------------------------------------------------------------------------------

/** Why a tab of the shown space cannot go to a place now, or null: read by the drop targets, the menus and the keymap actions, so all of them refuse alike. */
export function refusalOf(id: string, to: PlaceName): string | null {
  const state = layout();
  if (placeOfTab(state, shownKey(state), id) === null) return SPACE_COPY.gone;
  if (usePanelHost.getState().closing.has(id)) return SPACE_COPY.closing;
  return moveRefusal(state, id, to) === null ? null : SPACE_COPY.alone;
}

const subscribeMoves = (listener: () => void) => {
  const offs = [useLayout.subscribe(listener), usePanelHost.subscribe(listener)];
  return () => offs.forEach((off) => off());
};
export const useRefusal = (id: string, to: PlaceName): string | null => useSyncExternalStore(subscribeMoves, () => refusalOf(id, to));

// A move the person makes keeps a file's preview, and is the person's open of the file: the agent's mark goes, which reads
// it again. An unmarked file in view is left as it is, since reading a frame again would start it over (Binding 1).
export function openedByPerson(tab: TabRef, inView: boolean): void {
  if (tab.kind === 'tool') keep(tab.id);
  else if (tab.kind !== 'file') return;
  const side = tab.kind === 'tool' ? sideFileOf(tab.id) : null;
  const key = tab.kind === 'file' ? tab.id : side?.key;
  const entry = key === undefined ? undefined : useViewer.getState().entries.get(key);
  if (inView && entry?.agent === false && side?.held.agent !== true) return;
  if (tab.kind === 'file') useViewer.getState().revisit(tab.id, tab.appSessionId);
  else personsOpenBeside(tab.id);
}

const LAST = Number.MAX_SAFE_INTEGER;

/** Moves a tab of the shown space, as the person asked, to the end of the row when `to` names no spot; the refusal in a toast. `focus`: the keyboard goes with it. */
export function moveTab(id: string, to: Place, { focus = false }: { focus?: boolean } = {}): boolean {
  const refusal = refusalOf(id, to.place);
  if (refusal !== null) {
    refused(refusal);
    return false;
  }
  const tab = tabOf(layout(), shownKey(layout()), id)!;
  const inView = [...mainInView(layout()), ...sideInView(layout())].some((shown) => shown.id === id);
  if (!layout().moveTo(id, to.place === 'main' ? { ...to, index: to.index ?? LAST } : to)) return false;
  if (to.place === 'main') layout().revealMain();
  openedByPerson(tab, inView);
  if (focus) focusTabElement(id);
  return true;
}

/** Another session's conversation as a tab of the shown space (Binding 4), at `to`. */
export function openHere(session: AppSessionId, to: Place, { focus = false }: { focus?: boolean } = {}): void {
  const refusal = session === layout().shown && placeOfTab(layout(), session, chatId(session)) !== to.place ? refusalOf(chatId(session), to.place) : null;
  if (refusal !== null) return refused(refusal);
  layout().openSession(session, { here: to });
  if (to.place === 'main') layout().revealMain();
  if (focus) focusTabElement(chatId(session));
}

const refused = (text: string) => void toast({ id: 'transfer-refused', level: 'info', text, actions: [], dismissible: true });

// The keymap actions: the tab in front in the main area to the right sidebar, and the one in view there to the main area.
export function moveFrontTab(to: PlaceName): void {
  const state = layout();
  const front = state.destination === null ? frontIn(state, to === 'side' ? 'main' : 'side') : null;
  if (front === null) return refused(SPACE_COPY.gone);
  moveTab(front.id, { place: to }, { focus: true });
}

// A space left with a conversation in front: its transcript is taken down with it, so its next mount, in that space or as a
// guest elsewhere, comes back where the reader was (Decision Log 14's carry).
useLayout.subscribe((state, before) => {
  if (state.shown === before.shown) return;
  const fronts = [
    ...before.main.panes.map((pane) => pane.tabs.find((tab) => tab.id === pane.activeTabId)),
    ...Object.values(sideGroups(before, before.shown)).flatMap((group) => (typeof group === 'object' && group !== null ? [group.shown?.tab] : [])),
  ];
  for (const tab of fronts) if (tab?.kind === 'session') markTranscriptCarry(tab.appSessionId);
});

// ---- an artifact out of the Artifacts tool -----------------------------------------------------------------------------------

const artifactsHandleOf = (tabId: string): ArtifactsHandle | null => {
  const instance = instanceOf(tabId);
  return instance?.tool.id === ARTIFACTS_TOOL_ID ? (instance.state as ArtifactsHandle) : null;
};

/** Whether an artifact can be opened in a session's Artifacts tool (with no session, in one shown in every session), while a build registers it. */
export const canShowArtifactInPanel = (
  appSessionId: AppSessionId | null,
  pinned = [...layout().panelPinned, ...layout().mainPins],
  registered = usePanelHost.getState().tools.has(ARTIFACTS_TOOL_ID),
): boolean => registered && (appSessionId !== null || pinned.some((t) => t.toolId === ARTIFACTS_TOOL_ID));

/**
 * The artifact the Artifacts tool shows, in a tab of its own in the main area, with its editor's state (what is typed, the
 * version shown, an unsent comment); the tool goes back to its list. When the space has a tab of that artifact already, that
 * one comes forward and the tool keeps its own view: two editors, neither asked to close.
 */
export function openRecordInTab(toolTabId: string): boolean {
  const handle = artifactsHandleOf(toolTabId);
  const view = handle?.snapshot().view;
  if (!handle || view?.kind !== 'record') return false;
  if (usePanelHost.getState().closing.has(toolTabId)) {
    refused(SPACE_COPY.closing);
    return false;
  }
  const { artifactId, machine } = view;
  const target = { kind: 'artifact', artifactId, machine } as const;
  const id = tabIdOf(target);
  const key = shownKey(layout());
  withdrawVersionRequest(artifactId, machine, { surface: 'main', space: key, tabId: id }); // an open left for that tab before its editor took it
  if (placeOfTab(layout(), key, id) !== null) {
    if (placeOfTab(layout(), key, id) === 'main') layout().revealMain();
    layout().openTab(target);
    return true;
  }
  const source: EditorHostScope = { surface: 'panel', tabId: toolTabId };
  stageArtifactEditorState(source); // synchronous from here to the adoption
  if (!handle.handOff()) {
    adoptStagedArtifactEditorState(artifactId, machine, source);
    return false;
  }
  layout().revealMain();
  layout().openTab(target);
  layout().moveTo(id, { place: 'main', index: LAST });
  adoptStagedArtifactEditorState(artifactId, machine, { surface: 'main', space: key, tabId: id });
  return true;
}

// ---- the drag ------------------------------------------------------------------------------------------------------------

// Decision Log 39 (3): a Browser page is a native view drawn above the whole renderer, so a drop target over a pane or
// the sidebar showing one would lie under it, out of the pointer's reach. While a drag is on, the window's browser cover is
// held (the pages show their pictures, as under the Overview); it is released as the drag state clears, by whichever path
// the drag ends (a drop, `dragend`, Escape, the source unmounting).
let releaseCover: (() => void) | null = null;
useLayout.subscribe(({ dragging }) => {
  if ((dragging !== null) === (releaseCover !== null)) return;
  if (dragging !== null) releaseCover = holdCover();
  else {
    const release = releaseCover;
    releaseCover = null;
    release?.();
  }
});

const clearOnWindow = () => endDrag();

/** A drag starts: its payload, and the drag state, cleared when it ends anywhere. A tab moves; a session's row may also be copied to, so other targets keep their own effect. */
export function beginDrag(event: DragEvent, dragging: Dragging): void {
  if (dragging.source === 'session') event.dataTransfer.setData(SESSION_DRAG_TYPE, dragging.appSessionId);
  else event.dataTransfer.setData(TAB_DRAG_TYPE, dragging.tabId);
  event.dataTransfer.effectAllowed = 'move';
  window.addEventListener('drop', clearOnWindow);
  window.addEventListener('dragend', clearOnWindow);
  layout().setDragging(dragging);
}

export function endDrag(): void {
  window.removeEventListener('drop', clearOnWindow);
  window.removeEventListener('dragend', clearOnWindow);
  if (layout().dragging !== null) layout().setDragging(null);
}

/** A drag source unmounting mid-drag (its `dragend` then reaches no listener): the drag it started ends with it. */
export function endDragFrom(source: Dragging['source'], id: string): void {
  const dragging = layout().dragging;
  if (dragging === null || dragging.source !== source) return;
  if ((dragging.source === 'session' ? dragging.appSessionId : dragging.tabId) === id) endDrag();
}

/** Where a row of tabs takes a drop: `index` counts the row as it is drawn, the dragged tab in it when it is one of the row's. */
export type RowPlace = { place: 'main'; pane: 0 | 1; index?: number } | { place: 'side'; group?: 'upper' | 'lower'; index?: number };

// The place in the terms of a move, whose index counts the row without the tab.
function placeFor(id: string, to: RowPlace): Place {
  if (to.index === undefined) return to;
  const state = layout();
  const row = to.place === 'main'
    ? (currentSet(state.main).panes[to.pane]?.tabs ?? [])
    : (() => {
        const groups = sideGroups(state, state.shown);
        return to.group === 'lower' ? (groups.lower?.tabs ?? []) : groups.upper.tabs;
      })();
  const at = row.findIndex((tab) => tab.id === id);
  return { ...to, index: at !== -1 && at < to.index ? to.index - 1 : to.index };
}

/** What a drop carries, a tab or a session, put where it was dropped. */
export function dropOn(event: DragEvent, to: RowPlace): void {
  const id = event.dataTransfer.getData(TAB_DRAG_TYPE);
  const session = event.dataTransfer.getData(SESSION_DRAG_TYPE) as AppSessionId;
  endDrag();
  if (id !== '') moveTab(id, placeFor(id, to));
  else if (session !== '') openHere(session, placeFor(chatId(session), to));
}

/**
 * Whether a kind of target takes the drag under way. A row of tabs, or the area under it, takes whatever may go there;
 * `split`, the strip along the main area's right side that opens a second pane, takes a tab only while something stays
 * beside it.
 */
export type DropTarget = 'main' | 'side' | 'split';
export function dragAccepted(where: DropTarget, dragging: Dragging | null = layout().dragging): boolean {
  if (dragging === null) return false;
  const state = layout();
  const id = dragging.source === 'session' ? chatId(dragging.appSessionId) : dragging.tabId;
  const from = placeOfTab(state, shownKey(state), id);
  if (from !== null && refusalOf(id, where === 'side' ? 'side' : 'main') !== null) return false;
  if (where !== 'split') return true;
  const { panes } = currentSet(state.main);
  const at = from === 'main' ? locateTab(state.main, id) : null;
  return at === null ? panes.some((pane) => pane.tabs.length > 0) : (panes[at.pane]?.tabs.length ?? 0) > 1;
}
export const useDragAccepted = (where: DropTarget): boolean => useSyncExternalStore(subscribeMoves, () => dragAccepted(where));

/**
 * The layer over an area's content (the sidebar's, a pane's) during a drag from elsewhere: 'accepted' when it takes the drag,
 * 'refused' otherwise, null with no such drag. It covers the content for a refused drag too, so content that takes every
 * drag (an editable document) never shows it a drop cursor.
 */
export type CoverState = 'accepted' | 'refused' | null;
export function coverState(where: 'main' | 'side', dragging: Dragging | null = layout().dragging): CoverState {
  if (dragging === null) return null;
  const state = layout();
  const id = dragging.source === 'session' ? chatId(dragging.appSessionId) : dragging.tabId;
  if (placeOfTab(state, shownKey(state), id) === where) return null; // along its own place, the rows take it
  return dragAccepted(where, dragging) ? 'accepted' : 'refused';
}
export const useCoverState = (where: 'main' | 'side'): CoverState => useSyncExternalStore(subscribeMoves, () => coverState(where));

/** The side tab under the drag that may join `group`, one of the sidebar's other group. */
export function draggedAcross(session: AppSessionId | null, group: 'upper' | 'lower', state: LayoutState = layout()): string | null {
  const { dragging } = state;
  if (dragging?.source !== 'side') return null;
  const from = groupOf(sideGroups(state, session), dragging.tabId);
  return from !== null && from !== group ? dragging.tabId : null;
}
