// A file in the Files tool (UX wave U6b-1, docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, Interfaces
// §A and §B; session tabs, 2026-12-22): a file opens as a tab of Files in its session's space, its path among the tab's
// params (`panelTools.params`, under `file`), and a tab of Files that holds no file is the tree alone. The params are the
// one source of what a tab holds, wherever it stands. One document per file in the window (Decision 3): `fileKey` names a
// path on a machine, whichever space, place or kind of tab shows it, and ./documents.ts the document each space has of it
// (RW9 F3), so two spaces with one file open edit one document and each closes its own tab of it. A file's tab is its session's and never shown in every session (Decision 16; the
// store's gate reads `paramsHoldFile`). Pure but for `keep`, `showFiles` and `connectSideFiles`, which write through the
// layout store and the panel host.
import type { AppSessionId } from '@shared/graph/ids';
import { normalizeLexically } from '@shared/files/named';
import { EMPTY_STRIP, tabId, type PanelTabRef } from '@shared/ipc/schema/layout';
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { machineFor } from '../../../ipc/machine';
import { lastInViewOf, panelHost } from '../../../panel/host';
import { groupForOpen, sideGroups } from '../../../panel/surface-model';
import { registerUnsaved, useLayout, type LayoutState } from '../../../stores/layout';
import { useSessions } from '../../../stores/sessions';
import { paramsHoldFile, repairFileTabs, toRef } from '../../../stores/layout-model';
import { letGo } from '../../../shell/removal';
import { documentOf, keyOfDocument } from './documents';
import { heldTabs, placeOfTab, sessionOfSpace, stripOfSpace, toolRefs, type SpaceKey } from '../../../stores/spaces';

export { documentOf } from './documents';
export const FILES_TOOL_ID = 'files';

export interface FilesTabParams {
  // lexically normal and absolute, `openFile` resolving a relative path chip's (UX wave U6b-4b, R2); relative only where no
  // folder was known or an earlier build stored it, which the viewer's read refuses as a main tab's does
  file: string;
  line: number | null;
  preview?: true;
  agent?: true; // UX wave U6e (decision 19): an open the agent asked for made the tab; its reads say so until the person opens it
  // RW9 F1: the file's machine, where the session's id doesn't name it: a chat set to another machine before it starts. The
  // tab keeps it when the chat is set elsewhere since, so it never becomes another machine's file of the same path
  machine?: MachineRef;
}

/** The machine of the file a session's tab holds. */
export const machineOfHeld = (held: Pick<FilesTabParams, 'machine'>, session: AppSessionId | null): MachineRef => held.machine ?? (session === null ? machineFor(null) : machineOf(session));
/** What a tab's params say of the machine of a file opened for the session now. */
export const heldMachine = (session: AppSessionId): Pick<FilesTabParams, 'machine'> => (machineFor(session) === machineOf(session) ? {} : { machine: machineFor(session) });

// What a tab of Files holds, read from its stored params: a file whenever they hold one (`paramsHoldFile`: a non-empty
// string `file`, whatever path it is, so the viewer gives its own answer for it, as in a main tab); null for the tree
// alone (no params, or params of another shape, build F's `path` among them).
export function fileOfTab(params: unknown): FilesTabParams | null {
  if (!paramsHoldFile(params)) return null;
  const { file, line, preview, agent, machine } = params as { file: string; line?: unknown; preview?: unknown; agent?: unknown; machine?: unknown };
  const at = typeof line === 'number' && Number.isInteger(line) && line >= 1 ? line : null;
  return { file: normalizeLexically(file), line: at, ...(preview === true ? { preview: true as const } : {}), ...(agent === true ? { agent: true as const } : {}), ...(typeof machine === 'string' ? { machine: machine as MachineRef } : {}) };
}

// The id a main tab of the file has (`file:<machine>:<path>`), which is also the viewer's key for the file beside the chat.
export const fileKey = (machine: MachineRef, path: string): string => tabId({ kind: 'file', path, line: null, appSessionId: null, machine });
/** The machine a file's key, or its document's id, names; null for one that is no file's. */
export const machineOfFileKey = (key: string): MachineRef | null => (/^file:([^:]+):/.exec(keyOfDocument(key))?.[1] as MachineRef | undefined) ?? null;

// The strip's pin glyph: never on a tab that holds a file (Decision 16).
export const pinnableTab = (params: unknown): boolean => !paramsHoldFile(params);

/** `file`: the tab's path on its machine; `key`: the document its space has of it. */
export interface HeldFile { space: SpaceKey; tabId: string; file: string; key: string; files: FilesTabParams | null }

// Every tab some space keeps that shows a file, shown or not: a `file` tab, or one of Files (`files`: what it holds).
export function heldFiles(state: LayoutState): HeldFile[] {
  return heldTabs(state).flatMap(({ space, tab }): HeldFile[] => {
    const chat = sessionOfSpace(space);
    if (tab.kind === 'file') return [{ space, tabId: tab.id, file: tab.id, key: documentOf(chat, tab.id), files: null }];
    const files = tab.kind === 'tool' && tab.toolId === FILES_TOOL_ID ? fileOfTab(state.panelParams[tab.id]) : null;
    if (files === null) return [];
    const file = fileKey(machineOfHeld(files, chat), files.file);
    return [{ space, tabId: tab.id, file, key: documentOf(chat, file), files }];
  });
}

/** Whether another tab than this one shows the document: closing this one then loses nothing of it. An archived session's tabs are kept for its return, where nobody would look for the text now. */
export const shownElsewhere = (key: string, tab: { space: SpaceKey; tabId: string }, state: LayoutState = useLayout.getState()): boolean =>
  heldFiles(state).some((held) => held.key === key && (held.tabId !== tab.tabId || held.space !== tab.space) && (held.space === tab.space || !isArchived(sessionOfSpace(held.space))));
const isArchived = (session: AppSessionId | null): boolean => session !== null && useSessions.getState().records.get(session)?.archived === true;

// A session's own Files tabs, in either place of its space.
const filesTabs = (state: LayoutState, appSessionId: AppSessionId): PanelTabRef[] =>
  toolRefs(state, appSessionId).filter((ref) => ref.toolId === FILES_TOOL_ID && !ref.pinned);

export interface OpenRequest {
  appSessionId: AppSessionId | null;
  path: string; // lexically normal, as the opener gave it
  main: boolean; // ⌘-click: a tab of the file in the main area
  keep: boolean; // the opener keeps the tab (no preview)
  apart?: boolean; // a kept tab of its own: the preview tab is left holding its file (the transcript's opens, 2026-12-01)
}

// `file`: a tab of the file's own, opened in the main area or brought forward where it stands. `files`: a tab of Files, held
// already, or (null) a new one, in the group `groupForOpen` names. `move`: that tab goes to the main area.
export type Placement =
  | { to: 'file' }
  | { to: 'files'; tabId: string; how: 'select' | 'reuse' | 'move' }
  | { to: 'files'; tabId: null; group: 'upper' | 'lower' };

// Where an open goes, in the session's own space (Interfaces §B, "placeOpen, in order"). (1) No session: the main area.
// (2) A tab of the file's own is there: that one. (3) Files holds it: that tab, moved to the main area on ⌘-click.
// (4) ⌘-click: the main area. (5) The preview tab: reused. (6) The tree-only tab: reused (one shown in every session is
// never taken). (7) A new tab of Files. `request.keep` decides what the tab is after the placement, not where it goes;
// `request.apart` skips (5), so the preview tab keeps its file (the owner, 2026-12-01: a file opened from the transcript adds
// a tab).
export function placeOpen(state: LayoutState, request: OpenRequest): Placement {
  const { appSessionId, path } = request;
  if (appSessionId === null || placeOfTab(state, appSessionId, fileKey(machineFor(appSessionId), path)) !== null) return { to: 'file' };
  const files = filesTabs(state, appSessionId).map((ref) => ({ ref, held: fileOfTab(state.panelParams[ref.id]) }));
  const holding = files.find(({ held }) => held?.file === path && machineOfHeld(held, appSessionId) === machineFor(appSessionId));
  if (holding) return { to: 'files', tabId: holding.ref.id, how: request.main && placeOfTab(state, appSessionId, holding.ref.id) === 'side' ? 'move' : 'select' };
  if (request.main) return { to: 'file' };
  const preview = request.apart ? undefined : files.find(({ held }) => held?.preview === true);
  if (preview) return { to: 'files', tabId: preview.ref.id, how: 'reuse' };
  const tree = files.find(({ held }) => held === null);
  if (tree) return { to: 'files', tabId: tree.ref.id, how: 'reuse' };
  return { to: 'files', tabId: null, group: groupForOpen(sideGroups(state, appSessionId), FILES_TOOL_ID, null, null) };
}

// The preview tab becomes a kept tab (a double-click on it, the first edit, a move); nothing for any other tab. UX wave
// U6e (decision 19): the agent's mark goes with it.
export function keep(tabId: string): void {
  const held = fileOfTab(useLayout.getState().panelParams[tabId]);
  if (!held?.preview) return;
  useLayout.getState().setPanelParams(tabId, { file: held.file, line: held.line, ...(held.machine !== undefined && { machine: held.machine }) });
}

// Files in view for the session: its Files tab last in view, else the tree-only tab it has (its own or the pinned one),
// else a tree-only tab added (the tool's `reuse` makes the last two one call). Its id.
export function showFiles(appSessionId: AppSessionId): string {
  const last = lastInViewOf(appSessionId, FILES_TOOL_ID);
  if (last) {
    panelHost.selectTab(last.id);
    return last.id;
  }
  return panelHost.addTool(FILES_TOOL_ID, { appSessionId });
}

// The one subscriber on the tabs of Files (Interfaces §B; sequence 6): when a space, the pins or the params change, the live
// layout is held to the read's rules (`repairFileTabs`: within a side list the tree-only Files tab before those that hold a
// file, Decision 17; no pin and no second preview), and then the viewer's prune runs, which counts every file some space
// holds. Beside it, a file's first edit keeps the preview tab that holds it (L1). Connected once with the code tools; the
// viewer is handed in (`editor/register.ts`), so this module imports no viewer.
export interface SideFilesViewer {
  prune(): void;
  unsaved(key: string): boolean; // edits not yet saved, or a save under way
  leaveSession(key: string, from: AppSessionId, to: AppSessionId | null): void; // the session a file is read and saved under is removed
  edited(listener: (key: string) => void): () => void; // a file's entry turning dirty
}

// Set while a change is under way that the rules and the prune wait for: the subscriber's own writes, which notify again, and
// an exchange (`inOneChange`).
let holding = false;
const connected = new Set<(state: LayoutState) => void>();

/** Several writes that come to one change of which tab holds a file: the rules and the viewer's prune see only what they come to, so a file no tab holds between two of them loses nothing. */
export function inOneChange<T>(write: () => T): T {
  if (holding) return write();
  holding = true;
  let done: T;
  try {
    done = write();
  } finally {
    holding = false;
  }
  for (const settle of connected) settle(useLayout.getState());
  return done;
}
/** Whether such a change is under way: nothing is dropped for being held by no tab until it is over. */
export const changingHolders = (): boolean => holding;

export function connectSideFiles(viewer: SideFilesViewer): () => void {
  const settle = (state: LayoutState) => {
    holding = true;
    try {
      holdToRules(state);
    } finally {
      holding = false;
    }
    viewer.prune();
  };
  connected.add(settle);
  const off = useLayout.subscribe((state, prev) => {
    if (holding || !state.hydrated) return;
    if (HOLDERS.every((key) => state[key] === prev[key])) return;
    settle(state);
  });
  const offEdited = viewer.edited(keepFile);
  // A session's removal cannot be refused here: its file with unsaved edits, or a save under way, stays where another space
  // shows it, saved under that space's session from now on, and else becomes a file tab of the home space, of no session
  // (R5). What the person let go as they removed the session goes.
  const offUnsaved = registerUnsaved((tab, session) => {
    const state = useLayout.getState();
    const held = heldFiles(state).find((file) => file.space === session && file.tabId === tab.id);
    if (held === undefined || !viewer.unsaved(held.key) || letGo(session, tab.id)) return null;
    const others = heldFiles(state).filter((file) => file.key === held.key && file.space !== session);
    viewer.leaveSession(held.key, session, others.map((file) => sessionOfSpace(file.space)).find((id) => id !== null) ?? null);
    if (others.length > 0) return null;
    const line = tab.kind === 'file' ? tab.line : held.files!.line;
    return toRef({ kind: 'file', path: tab.kind === 'file' ? tab.path : held.files!.file, line, appSessionId: null, machine: tab.kind === 'file' ? tab.machine : machineOfHeld(held.files!, session) });
  });
  return () => {
    connected.delete(settle);
    off();
    offEdited();
    offUnsaved();
  };
}

const HOLDERS = ['main', 'spaces', 'panelBySession', 'panelHome', 'panelPinned', 'mainPins', 'panelParams'] as const;

// The preview tabs that hold the file, in every space, become kept tabs (its first edit): so a preview tab is never
// unsaved, and nothing replaces an unsaved file beside the chat.
function keepFile(key: string): void {
  for (const held of heldFiles(useLayout.getState())) if (held.key === key && held.files?.preview) keep(held.tabId);
}

// The file a tab of Files holds, with the session of its space and the viewer's key; null for a tree-only tab, one of the
// home space, or an id no space holds.
export function sideFileOf(tabId: string): { appSessionId: AppSessionId; held: FilesTabParams; key: string } | null {
  const found = heldFiles(useLayout.getState()).find((held) => held.tabId === tabId && held.files !== null);
  const appSessionId = found === undefined ? null : sessionOfSpace(found.space);
  return found === undefined || appSessionId === null ? null : { appSessionId, held: found.files!, key: found.key };
}

// Each session's side list against its own main area: a file another session's space has open is nothing to this one's.
function repairedSpaces(state: LayoutState): Pick<LayoutState, 'panelBySession' | 'panelParams'> {
  const { panelPinned } = state;
  let { panelParams } = repairFileTabs({ main: EMPTY_STRIP, panelPinned, panelBySession: new Map(), panelParams: state.panelParams });
  let { panelBySession } = state;
  for (const [session, own] of state.panelBySession) {
    const read = { main: stripOfSpace(state, session) ?? EMPTY_STRIP, panelPinned: [], panelBySession: new Map([[session, own]]), panelParams };
    const repaired = repairFileTabs(read);
    panelParams = repaired.panelParams;
    if (repaired.panelBySession === read.panelBySession) continue;
    if (panelBySession === state.panelBySession) panelBySession = new Map(panelBySession);
    panelBySession.set(session, repaired.panelBySession.get(session)!);
  }
  return { panelBySession, panelParams };
}

function holdToRules(state: LayoutState): void {
  const repaired = repairedSpaces(state);
  if (repaired.panelBySession === state.panelBySession && repaired.panelParams === state.panelParams) return;
  const layout = useLayout.getState();
  for (const [appSessionId, own] of repaired.panelBySession) {
    if (state.panelBySession.get(appSessionId)?.tabs === own.tabs) continue;
    layout.updatePanelTabs(appSessionId, (refs) => [...refs.filter((ref) => ref.pinned), ...own.tabs]);
  }
  for (const [id, params] of Object.entries(state.panelParams)) {
    if (repaired.panelParams[id] !== params) layout.setPanelParams(id, id in repaired.panelParams ? repaired.panelParams[id] : null);
  }
}
