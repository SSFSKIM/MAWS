// The Files tool (C8c execution document, Interfaces *Tools, slots and the open-file seam*; M2's decisions): the
// session's roots as a tree, one root per directory the session may read, listed lazily as directories expand and kept
// current by `files.changed` for the expanded ones; `.git` hidden as a root's child, dotfiles shown, symlinks named and
// not followed. A click on a directory toggles it, on a file opens it (`openFile`). X5: `id: 'files'`, pinnable, no
// summary. Its state is a store handle (C8a's React Compiler rule): the expansion, selection and scroll per session.
//
// UX wave U6b-1 (docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, Decisions 1, 8 and 21): a file opens
// beside the chat as a tab of this tool, so Files is multi-instance and a tab of it either holds a file (its params,
// `files/tabs.ts`) and draws the file viewer, or holds none and draws the tree. What a tab holds is read from the layout
// store, for a tab restored and for one opened now alike; an add of a tab with a file writes its params before the tab
// is listed, so no reader meets a file's tab without its file. An add with no file shows the tree-only tab the scope has
// (`reuse`), and adds one only when it has none. The reveal of `params.path`, which nothing in the window asked for,
// is gone with its two waiting states. M2: a tab that holds a file closes as a main file tab closes, asking about unsaved
// edits (`beforeClose`), and its viewer is where ⌘S and Comment on this line act while it holds the keyboard.
// M3 (Interfaces §C): every Files tab draws the tree in a column at the right of its file, where `treePlace` says (the
// owner's answer on card R8: in a tab too narrow for both, the button shows the tree in the file's place), and the tree's
// state is the session's (`tree-state.ts`), so the tool's instance keeps nothing. A row's click opens the file in the
// preview tab, a double-click keeps it, ⌘-click opens a main tab; the row of the file in view is marked.
// UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, §D; "Reported" 1, K6, K7, K9): the
// tree's context menu (a right-click in it, or ⇧F10 with the keyboard in it) holds the one row "Open File…", the menus'
// component as the Files icon's menu draws it, with no chord; for a session on another machine the row is disabled and
// names the machine (until U6f). A tab's agent's mark is handed to its file's viewer (decision 19).
// UX wave U6b-3a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3a-what-changed.md, M2): the drawn tree holds the git
// store's watch of the working folder; a Changed group of what git lists as changed stands as the list's first rows, the
// tree's rows carry the same letters and a dot above each change, and the entries git ignores are muted. A status whose
// set of entries changed lists the drawn directories of its repository again (decision 14 (b)).
// UX wave U6b-3b (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3b-go-to-file.md, M1; decision 9, "The look"): Go to
// file's field stands above the tree in every tree column, outside the tree's context menu; in the file's place, under the
// "Files" bar. A tab Go to file chose is finding: its column is drawn for the search whatever the fold, and the tree's
// button ends that before it does what it did. M2: while the field holds text the list stands in the tree's place, the
// tree kept mounted (its hold on the git store) and drawing nothing.
// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, M3; decision 9, "The look"): a root or folder
// whose listing failed says the notice's sentences for a folder (`viewer/notice.ts`): the roots' failure all of them, with
// the list's own refresh as Retry where reading again can help; a row of the tree its first sentence, at its height.
import { Mark } from '../../../ui/Mark';
import { FolderIcon as FilesIcon } from '../../../ui/icons';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { ContextMenu } from 'radix-ui';
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { GitStatus } from '@shared/ipc/schema/git';
import type { SessionRecord } from '@shared/graph/session';
import { workingFolder } from '@shared/sessions/working-folder';
import { useShownFolder } from '../../../sessions/gone-folder';
import { GoneNotice, OfferedFolder } from '../../../sessions/GoneFolder';
import { useMachineMark } from '../../../app/machine-mark';
import { Resizer } from '../../../app/Resizer';
import { panelHost } from '../../../panel/host';
import { followKeyShow } from '../../../panel/SurfaceRow'; // UX wave U6b-5a
import { available } from '../../../keymap/shell-navigation'; // UX wave U6b-5a
import { addressOf } from '@shared/machine/address';
import { SESSION_STANDING, useRecordOwed, useSessionStanding } from '../../../panel/session-standing';
import type { PanelTool, PanelToolContext, PanelToolInit } from '../../../panel/tool';
import { ipc } from '../../../ipc/client';
import { checkoutKey, machineFor } from '../../../ipc/machine';
import { placeKey, usePlace } from '../../../ipc/place'; // RW9 F1
import { openChosenFolder } from '../../../sessions/chosen-folder';
import { BEFORE_CHAT, folderNotice, PLACE } from '../../../sessions/folder-words';
import { chooseAnother } from '../../../sessions/open-folder'; // RW9 F2
import { useOffersBeside } from '../../../sessions/offered-beside';
import { usePlaceState } from '../../../sessions/place-state';
import { useGit } from '../../../stores/git';
import { useMachines } from '../../../stores/machines';
import { machineName } from '../../../stores/org-projects';
import { useLayout } from '../../../stores/layout';
import { paramsHoldFile } from '../../../stores/layout-model';
import { FILES_COPY, NOTICE_COPY, OPEN_FILE_COPY, REVIEW_COPY } from '../copy';
import { closeGuardOf, registerSideFile } from '../editor/register';
import { openFile, type Opened } from '../open-file';
import { FileViewer } from '../viewer/FileViewer';
import { classifyFailure, type FileFailure } from '../viewer/notice'; // UX wave U6b-4b
import { useNoticePlace, type NoticePlace } from '../viewer/notice-place'; // UX wave U6b-4b
import { moveTab, useRefusal } from '../../../shell/transfer'; // M4
import { SPACE_COPY } from '../../../shell/copy';
import { placeOfTab, shownKey } from '../../../stores/spaces';
import { useRemoteUnavailable } from '../../../lane-b/remote-unavailable';
import { changedRows, labelOf, LETTER_TONE, marksOf, pathUnder, reviewEntry, shownPath, statusSet, type ChangedRow, type ChangeLetter, type Marks } from './changed';
import { useTakesRemoteRoute } from './elsewhere';
import { FinderColumn } from './FinderView';
import { requestKeyboard, takeKeyboard, useKeyboardRequest, withdrawKeyboard } from './finder'; // UX wave U6b-5a
import { openChosenFor } from './open-chosen';
import { folderFromEnd, measureIn } from './path-cut';
import { FILES_ROW_HEIGHT, indent, rowFonts, useWidth } from './row-metrics';
import { listingKey, useFiles } from './store';
import { useHoldsWhileShown, useShown } from '../../../app/shown'; // perf-under-load M7
import { useDocument } from '../viewer/viewer-store';
import { fileKey, fileOfTab, FILES_TOOL_ID, keep, machineOfHeld, shownElsewhere, sideFileOf, type FilesTabParams } from './tabs';
import { basename, expandTo, firstRoot, roleOf, rootsFor, rowsOf, sameFile, workingRoot, type ListedRow, type RootRole, type TreeRow } from './tree';
import { FILE_WIDTH_MIN, treeOf, treePlace, TREE_WIDTH_DEFAULT, TREE_WIDTH_MIN, useTreeState } from './tree-state';
import { useSetup } from '../../../sessions/store'; // E11
import type { SetupIntent } from '@shared/sessions/intent'; // E11
import { RefusedMenuItem } from '../../../ui/refused-menu-item'; // the word cut (N29)
import { NamedGlyph } from '../../../ui/glyph'; // board ticket 815: the glyphs' words, tips the keyboard reaches
import { Standing, type StandingState } from '../../../ui/standing';
import { Tip } from '../../../ui/tip';

export { FILES_TOOL_ID };
export { FILES_ROW_HEIGHT }; // U6b-3b: kept in `row-metrics.ts`, which the result rows read too

// What an add of Files is given: a file to show (`openFile`'s), or nothing for the tree. A restored tab's params are
// whatever the layout holds for it (X5), read through `fileOfTab`.
export type FilesParams = FilesTabParams | undefined;

// M3: the tree's state is the session's (`tree-state.ts`), the same in each of its Files tabs: the instance keeps only
// its id.
export interface FilesState {
  readonly tabId: string;
}

// A tab opened now with a file stores it first, before the host lists the tab; a restored tab's are in the layout already.
function createState({ instanceId, params, restored }: PanelToolInit<FilesParams>): FilesState {
  if (!restored && paramsHoldFile(params)) useLayout.getState().setPanelParams(instanceId, params);
  return { tabId: instanceId };
}

// Decision 21: an add with no file re-targets the scope's first tab that holds no file (the pinned tree, else the
// session's own); an add with a file always makes its own tab.
function reuse(refs: readonly { id: string }[], params: FilesParams): string | null {
  if (paramsHoldFile(params)) return null;
  const held = useLayout.getState().panelParams;
  return refs.find((ref) => !paramsHoldFile(held[ref.id]))?.id ?? null;
}

// M2 (sequence 2): a tab that holds a file asks what a main file tab's close asks, of the file's key, and its answer acts
// only while this tab still holds that file; a merge view's veto brings the tab into view. Nothing is asked while another tab
// shows the file, in this space or another: it is the same document, and nothing of it goes.
async function beforeClose(state: FilesState): Promise<boolean> {
  const at = sideFileOf(state.tabId);
  if (!at || shownElsewhere(at.key, { space: at.appSessionId, tabId: state.tabId })) return true;
  return closeGuardOf(at.key, { reveal: () => panelHost.selectTab(state.tabId), holds: () => sideFileOf(state.tabId)?.key === at.key });
}

export { FilesIcon };

function TreeIcon({ className }: { className?: string }) {
  return (
    <Mark className={className}>
      <path d="M3 4h.01M3 10h.01M3 16h.01" strokeWidth="3" />
      <path d="M7.5 4H17m-9.5 6H17m-9.5 6H17" strokeWidth="1.9" />
    </Mark>
  );
}

function RefreshIcon({ className }: { className?: string }) {
  return (
    <Mark className={className}>
      <path d="M16.9 7.25a7.2 7.2 0 1 0 .15 4.95m-.1-9.3v4.6h-4.6" strokeWidth="1.9" />
    </Mark>
  );
}

// E11: an unstarted session's directories as its intent names them, for re-listing when they change: a new worktree's
// path too, which replaces its repository in main's listing once the setup makes it (F2a review 4).
const unstartedRootsKey = (intent: SetupIntent | undefined): string =>
  intent ? JSON.stringify([intent.location, intent.additionalDirectories, intent.progress.worktree?.path ?? null]) : '';

function FilesBody({ state, ctx }: { state: FilesState; ctx: PanelToolContext }) {
  const held = fileOfTab(useLayout((s) => s.panelParams[state.tabId]));
  if (ctx.appSessionId === null) return <Standing state={{ kind: 'nothing', title: FILES_COPY.standing.open }} />;
  return <FilesTab tabId={state.tabId} appSessionId={ctx.appSessionId} session={ctx.session} held={held} visible={ctx.visible} focus={{ request: ctx.focusRequest, of: state }} />;
}

// UX wave U6b-5a (M1, decision 4): the last focus request each tab acted on; X5's counter outlives the tab's mounts, so a
// remount under the same counter takes no keyboard. And the number of the request for the keyboard each tab made for a
// surface's key, withdrawn when that showing ends (the tab hidden or unmounted) if it still waits.
const focusSeen = new WeakMap<FilesState, number>();
const keyboardAsked = new WeakMap<FilesState, number>();

const treeBar = 'flex min-h-8 shrink-0 items-center gap-x-2 border-b border-border bg-bg px-3 py-1 text-ui-sm';

function Unlisted({ appSessionId, state }: { appSessionId: AppSessionId; state: StandingState }) {
  const shown = useShown();
  useOffersBeside(appSessionId, shown && 'act' in state && state.act !== undefined); // RW9 F2
  return <Standing state={state} />;
}

// The right sidebar's five states (2026-12-23): the sessions whose folders are not asked for, since no answer could list
// them: one whose record names no folder, one a terminal runs on another machine until that machine gave its record, and
// one whose machine is away before its record came. The state goes with what caused it, and the tree lists then. Every other session is asked with or
// without a record here: main and the other machine know the folders by their own, and a new chat's by its setup.
// RW9 F1: and a chat set to another machine that has no folder open there, each with why and, where one press helps, that press.
function useUnlisted(appSessionId: AppSessionId, session: SessionRecord | null): StandingState | null {
  const standing = useSessionStanding(appSessionId, session, FILES_COPY.standing);
  const owed = useRecordOwed(appSessionId);
  const place = usePlace(appSessionId);
  const mark = useMachineMark(addressOf(place.machine, 'none'));
  const state = usePlaceState(appSessionId);
  const drawn = useFiles((s) => s.listings.get(listingKey(appSessionId, null))?.status === 'ok' && [...s.listings].some(([key, { status }]) => status === 'ok' && key.startsWith(`${appSessionId}\n/`)));
  if (state !== null) {
    const { name } = state;
    if (state.is === 'here') return null;
    if (state.is === 'left') return { kind: 'nothing', title: state.words };
    // RW9 F2: the tree drawn before the machine went stays, and says from when it is; with none, nothing is claimed of the folder
    if (state.is === 'away') return place.at === 'folder' && drawn ? null : { kind: 'away', machine: name, words: state.words, since: state.since, returns: SESSION_STANDING.returns(FILES_COPY.standing.subject) };
    if (state.is === 'waiting') {
      const opening = place.at === 'none' && place.why === 'opening' && mark.phase === 'up';
      if (place.at === 'folder' && (drawn || mark.phase === 'up')) return null;
      return { kind: 'reading', what: opening ? folderNotice('opening', name).title : BEFORE_CHAT.connecting(name), retry: opening ? () => void openChosenFolder(appSessionId) : null };
    }
    const { title, detail, again, choose } = folderNotice(state.what, name);
    const act = again !== undefined
      ? { label: again.label, run: () => void openChosenFolder(appSessionId, again.open === true ? { open: true } : {}) }
      : choose !== undefined ? { label: choose.label, run: () => void chooseAnother(appSessionId) } : null;
    return { kind: 'nothing', title, ...(detail !== undefined && { detail }), ...(act !== null && { act }) };
  }
  if (standing === null) return null;
  if (session !== null) return rootsFor(session).some((root) => root.path !== '') ? null : standing;
  return owed !== null || standing.kind === 'away' ? standing : null;
}

// A Files tab: the tree alone when it holds no file; with a file, the tree in a column at the file's right, folded away,
// or in the file's place (`treePlace`). The file is drawn as a main file tab draws it (law 3): the same viewer and its bar,
// under the key the file's main tab would have, with the tree's button at the bar's start. While the tab is visible the
// file's own column is where the keyboard can hold the file (R4); the tree beside it is not. While the tree stands in the
// file's place the viewer stays mounted, hidden and inert, so the file keeps its editor's state and its viewer entry
// stays mounted (the cap never takes it), and it is not where the keyboard is.
// UX wave U6b-2 (Decision Log 29): while the tree stands in the file's place or the panel is not on screen, the file is
// not in view, and a framed file's element is not in the document.
function FilesTab({ tabId, appSessionId, session, held, visible, focus }: { tabId: string; appSessionId: AppSessionId; session: SessionRecord | null; held: FilesTabParams | null; visible: boolean; focus: { request: number; of: FilesState } }) {
  const machine = held ? machineOfHeld(held, appSessionId) : machineFor(appSessionId);
  const key = held ? fileKey(machine, held.file) : null;
  const doc = useDocument(appSessionId, key);
  const [tabWidth, measure] = useWidth();
  const [fileColumn, setFileColumn] = useState<HTMLDivElement | null>(null);
  useEffect(() => void useTreeState.getState().load(), []);
  const loaded = useTreeState((s) => s.loaded);
  const tree = useTreeState((s) => treeOf(s, appSessionId));
  // The button pressed in this tab while it is too narrow for both (not stored), for the file it was pressed over: any
  // change of the file the tab holds ends it (a file chosen, a reuse of the tab from a link), so a file that comes back
  // later is shown, not the tree.
  const file = held?.file ?? null;
  const [shown, setShown] = useState<{ file: string | null; on: boolean }>({ file, on: false });
  if (shown.file !== file) setShown({ file, on: false });
  // U6b-3b (decision 9): when the search ends the column is where the stored fold and the tab's width put it, so a press
  // of the button in a narrow tab does not outlast a search begun over it.
  if (tree.finding === tabId && shown.on) setShown({ file, on: false });
  const treeWidth = Math.max(TREE_WIDTH_MIN, tree.width ?? TREE_WIDTH_DEFAULT);
  const roomy = tabWidth >= treeWidth + FILE_WIDTH_MIN;
  const finding = tree.finding === tabId; // U6b-3b (decision 9): Go to file chose this tab
  const place = treePlace({ holdsFile: held !== null, tabWidth, treeWidth, folded: tree.folded, shown: shown.file === file && shown.on, finding });
  useEffect(() => (visible && doc !== null && fileColumn && place !== 'instead' ? registerSideFile(fileColumn, doc) : undefined), [visible, doc, fileColumn, place]);
  const inView = visible && place !== 'instead'; // UX wave U6b-2 (Decision Log 29)
  // The button: with room for both it folds the tree for the session (stored); too narrow, it shows the tree in the file's
  // place in this tab, until a file is chosen or it is pressed again. U6b-3b (M1 decision 6): it ends finding first, then
  // hides the column it showed, so a fold the person had needs no write.
  const toggleTree = () => {
    if (held === null) return;
    if (finding) useTreeState.getState().setFinding(appSessionId, null);
    const hide = place === 'beside' || place === 'instead';
    if (roomy) {
      if (tree.folded !== hide) useTreeState.getState().setFolded(appSessionId, hide);
    } else setShown({ file, on: !hide });
  };
  const button = <TreeToggle drawn={place === 'beside' || place === 'instead'} onToggle={toggleTree} keepKeyboard={finding} />;
  const treeId = `files-tree-${tabId}`;
  // UX wave U6b-5a (M1, decision 4): the focus request of a surface's key (`followKeyShow`, by the counter's value the key
  // made) is answered once, by U6b-3b's request for the keyboard (`finder.ts`), whose taker takes it when it is drawn,
  // which the person's next key or pointer press drops, and which is withdrawn when the key's show ends (the panel fix
  // wave, G3: a newer act, or a later request of the host's for any tab) or this tab's showing does (hidden, unmounted).
  // It is the file's view while the tab holds a file not covered by the tree (it hands the keyboard to its editor once one
  // is drawn), else the tree (`TreeList`: its selected row, else its first row, else itself). Go to file's field is not
  // where it lands. The host's other requests (an open of a file from a link or the tree, the agent's show) are used up
  // and answered with nothing, as before this landing: the keyboard stays where the person has it.
  useEffect(() => {
    if (focus.request <= (focusSeen.get(focus.of) ?? 0)) return;
    focusSeen.set(focus.of, focus.request);
    let asked: number | null = null;
    const ended = () => {
      if (asked !== null) withdrawKeyboard(asked);
    };
    if (!followKeyShow(tabId, focus.request, ended)) return; // an open, not the key's
    asked = requestKeyboard(key !== null && place !== 'instead' ? { into: 'file', key } : { into: 'tree', tabId });
    keyboardAsked.set(focus.of, asked);
  }, [focus.request, focus.of, key, place, tabId]);
  useEffect(() => {
    if (!visible) return;
    const of = focus.of;
    return () => {
      const asked = keyboardAsked.get(of);
      if (asked !== undefined) withdrawKeyboard(asked);
    };
  }, [visible, focus.of]);
  const unlisted = useUnlisted(appSessionId, session);
  // Once the session's checkout is gone the tree lists none, until the person takes the one offered: then that one, as the
  // folder of a session filed there, under a line that says whose it is not
  const { directory, gone, offered } = useShownFolder(session);
  const offeredPath = offered?.path ?? null;
  const listed = useMemo(() => (session === null || offeredPath === null ? session : { ...session, directory: offeredPath, worktree: null, launchFolder: undefined, agentFolder: undefined }), [session, offeredPath]);
  // U6b-3b: the field above the tree, outside its menu, and while it holds text the list in the tree's place
  const column = unlisted !== null ? (
    <Unlisted appSessionId={appSessionId} state={unlisted} />
  ) : gone !== null && offered === null ? (
    <GoneNotice appSessionId={appSessionId} gone={gone} />
  ) : (
    <OfferedFolder appSessionId={appSessionId} offered={offered}>
      <FinderColumn
        appSessionId={appSessionId}
        directory={directory}
        tabId={tabId}
        visible={visible}
        clicked={chosenFile}
        tree={(searching) => (loaded ? <SessionTree key={`${appSessionId}\0${offeredPath ?? ''}`} tabId={tabId} appSessionId={appSessionId} session={listed} marked={machine === machineFor(appSessionId) ? file : null} chosen={() => setShown({ file, on: false })} searching={searching} /> : null)}
      />
    </OfferedFolder>
  );
  return (
    <div ref={measure} data-files-tab data-file={file ?? ''} onDoubleClick={(event) => keepChosen(tabId, event.target)} className="flex h-full min-h-0 min-w-0">
      {place === 'alone' ? (
        <div id={treeId} data-files-tree data-place={place} className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
          {column}
        </div>
      ) : null}
      {held ? (
        <div ref={setFileColumn} hidden={place === 'instead'} inert={place === 'instead'} className="h-full min-h-0 min-w-0 flex-1">
          <FileViewer tab={{ id: fileKey(machine, held.file), kind: 'file', path: held.file, line: held.line, appSessionId, machine, pinned: false }} start={button} end={<MoveToMain tabId={tabId} />} host="side" inView={inView} agent={held.agent === true} />
        </div>
      ) : null}
      {place === 'beside' ? (
        <>
          <Resizer
            label={FILES_COPY.resizeTree}
            controls={treeId}
            value={treeWidth}
            min={TREE_WIDTH_MIN}
            max={Math.floor(tabWidth) - FILE_WIDTH_MIN}
            defaultValue={TREE_WIDTH_DEFAULT}
            onChange={(width) => useTreeState.getState().setWidth(appSessionId, width)}
            onReset={() => useTreeState.getState().setWidth(appSessionId, null)}
            grow={-1}
            className="-mr-1.5 z-10 shrink-0"
          />
          <div id={treeId} data-files-tree data-place={place} className="flex h-full min-h-0 shrink-0 flex-col border-l border-border bg-bg" style={{ width: treeWidth }}>
            {column}
          </div>
        </>
      ) : null}
      {place === 'instead' ? (
        <div id={treeId} data-files-tree data-place={place} className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
          <div className={treeBar}>
            {button}
            <span className="truncate text-fg-muted">{FILES_COPY.title}</span>
          </div>
          {column}
        </div>
      ) : null}
    </div>
  );
}

// A double-click on a tree row keeps the tab its first click opened (L1). Where the tree stood in the file's place, the
// first click ends it and the second lands on the file now drawn there, so the row's own double-click never fires. So a
// row's click that opened its file beside the chat records the file and the tab it is in, and the record holds for the
// very next click in the window only: when that click is the pair's second (`detail`, the system's click count, two or
// more), the double-click that follows it keeps the file, if it lands in that same tab, on no control of its own (a
// button, the divider, a row), and the tab still holds the file. Any other click, any key, and that double-click end the
// record. A single click is not delayed. One record for the window: the second click is heard wherever it lands.
let chosenByClick: { tabId: string; path: string; second: boolean } | null = null;
let listening = false;
function listenForThePair(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  // Capture, so the record is judged before any handler of the click (the row's own sets the next record after it).
  window.addEventListener('click', (event) => void (chosenByClick = chosenByClick && !chosenByClick.second && event.detail >= 2 ? { ...chosenByClick, second: true } : null), true);
  window.addEventListener('keydown', () => void (chosenByClick = null), true);
  window.addEventListener('dblclick', () => void (chosenByClick = null)); // after the page's handlers
}
function chosenFile(path: string, opened: Opened | null): void {
  listenForThePair();
  chosenByClick = opened !== null && opened.tabId.startsWith(`${FILES_TOOL_ID}:`) ? { tabId: opened.tabId, path, second: false } : null;
}
const OWN_DOUBLE_CLICK = 'button, a, input, textarea, select, [role="button"], [role="separator"], [role="treeitem"]';
function keepChosen(tabId: string, target: EventTarget): void {
  const chosen = chosenByClick;
  chosenByClick = null;
  if (chosen === null || !chosen.second || chosen.tabId !== tabId || sideFileOf(tabId)?.held.file !== chosen.path) return;
  if (target instanceof Element && target.closest(OWN_DOUBLE_CLICK)) return; // a control's own double-click
  keep(tabId);
}

// M4: the file into the main area from its bar, as from its tab's menu; greyed with the reason while it cannot move
// (board ticket 815: it keeps Tab, its reason the tip and the description).
const BAR_GLYPH = 'inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2';
function MoveToMain({ tabId }: { tabId: string }) {
  const refusal = useRefusal(tabId, 'main');
  const beside = useLayout((s) => placeOfTab(s, shownKey(s), tabId) === 'side');
  if (!beside) return null;
  return (
    <NamedGlyph data-move-to-main="" label={SPACE_COPY.toMain} unavailable={refusal} onClick={() => moveTab(tabId, { place: 'main' }, { focus: true })} className={BAR_GLYPH}>
      <MoveToMainIcon className="size-3.5" />
    </NamedGlyph>
  );
}

// A box with an arrow leaving it towards the main area, at the left.
function MoveToMainIcon({ className }: { className?: string }) {
  return (
    <Mark className={className}>
      <path d="M9 3h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9M2.5 10H12m-5.5-4-4 4 4 4" strokeWidth="1.8" />
    </Mark>
  );
}

// U6b-3b (the task review's finding 1): while finding, a press of the button leaves the keyboard in the field, so the
// field's blur does not end the search and fold the column before the click acts on the column the person pressed.
function TreeToggle({ drawn, onToggle, keepKeyboard }: { drawn: boolean; onToggle(): void; keepKeyboard: boolean }) {
  const label = drawn ? FILES_COPY.hideTree : FILES_COPY.showTree;
  return (
    <NamedGlyph data-files-tree-toggle="" label={label} onMouseDown={keepKeyboard ? (event) => event.preventDefault() : undefined} onClick={onToggle} className={BAR_GLYPH}>
      <TreeIcon className="size-3.5" />
    </NamedGlyph>
  );
}

// Per status the git store holds, the sessions for which one of their drawn trees has listed again (decision 14 (b)).
const relisted = new WeakMap<GitStatus, Set<AppSessionId>>();
function firstToRelist(status: GitStatus, appSessionId: AppSessionId): boolean {
  const sessions = relisted.get(status) ?? new Set<AppSessionId>();
  relisted.set(status, sessions);
  if (sessions.has(appSessionId)) return false;
  sessions.add(appSessionId);
  return true;
}

// The session's tree. `marked`: the file the tab holds, whose row is marked when it is listed (Decision 8: the tree marks
// and does not follow); a tab with no file marks the row last activated. `chosen`: a file was chosen from it. U6b-3b:
// `searching`, Go to file's list stands in its place: it keeps its holds and draws nothing.
function SessionTree({ tabId, appSessionId, session, marked, chosen, searching }: { tabId: string; appSessionId: AppSessionId; session: SessionRecord | null; marked: string | null; chosen(): void; searching: boolean }) {
  const view = useTreeState((s) => treeOf(s, appSessionId));
  const listings = useFiles((s) => s.listings);
  const roots = listings.get(listingKey(appSessionId, null));

  const folder = session ? workingFolder(session) : null;
  // UX wave U8c-2 (M4 decision 4): while the session is moved, the working folder's root is listed first; the order of the
  // roots is the only thing that changes, and a root the listing does not hold is never put first.
  const rootEntries = useMemo(() => {
    const listed = roots?.status === 'ok' ? roots.value.entries : [];
    const working = session ? workingFolder(session) : null;
    if (!working?.moved) return listed;
    const first = workingRoot(listed.map((root) => root.path), working.path);
    return first === null ? listed : [...listed.filter((root) => root.path === first), ...listed.filter((root) => root.path !== first)];
  }, [roots, session]);
  const roles = useMemo(() => {
    const candidates = session ? rootsFor(session) : [];
    return new Map(rootEntries.flatMap((root): [string, RootRole][] => {
      const role = roleOf(root.path, candidates);
      return role ? [[root.path, role]] : [];
    }));
  }, [rootEntries, session]);
  const rows = useMemo(
    () => rowsOf({ roots: rootEntries, listing: (path) => listings.get(listingKey(appSessionId, path)), expanded: view.expanded, roles }),
    [rootEntries, listings, appSessionId, view.expanded, roles],
  );

  // Open the working root once so Files starts with useful content. A deliberate collapse survives refresh/remount;
  // a newly created worktree gets its own first expansion when it replaces the original directory, and so does the
  // working folder an agent moved into (UX wave U8c-2), nothing else being collapsed.
  const defaultRoot = firstRoot(rootEntries.map((root) => root.path), roles, folder);
  // UX wave U6b-1 (M3): the session's tree, so after a relaunch the stored folders stand (`firstRoot`).
  useEffect(() => {
    if (defaultRoot !== null) useTreeState.getState().firstRoot(appSessionId, defaultRoot);
  }, [defaultRoot, appSessionId]);

  // The roots, again whenever the record changes the directories the session may read; before the session starts, its
  // setup intent's location, which main lists until the record exists (E11), so a project chosen after the pane opened
  // is listed then.
  // RW9 F1: or its folder on another machine, whose files these are (`placeMoved` keeps what is drawn to that)
  const place = usePlace(appSessionId);
  const unstarted = useSetup((s) => (session ? '' : place.at === 'session' ? unstartedRootsKey(s.intents.get(appSessionId)) : placeKey(place)));
  const declared = session ? [...rootsFor(session).map((c) => c.path), folder?.launch, folder?.path].join('\0') : unstarted; // U8c-2: and when the launch or the working folder changes
  // perf-under-load M7, Landing 2 confirming review (board 951): only while the tree is shown; a change made while it is
  // hidden is listed once when it is shown again
  const onScreen = useShown();
  const rootsListed = useRef<string | null>(null); // the session and directories the roots were last listed for
  useEffect(() => {
    const asked = `${appSessionId}\n${declared}`;
    if (!onScreen || rootsListed.current === asked) return;
    rootsListed.current = asked;
    useFiles.getState().list(appSessionId, null);
  }, [appSessionId, declared, onScreen]);
  // its machine away, the roots cannot be asked for; they are asked for again when it is back
  const mark = useMachineMark(place.at === 'session' ? appSessionId : addressOf(place.machine, 'none'));
  const offline = !mark.local && mark.offline;
  useEffect(() => {
    if (!offline && onScreen && useFiles.getState().listing(appSessionId, null)?.status === 'error') useFiles.getState().list(appSessionId, null);
  }, [appSessionId, offline, onScreen]);
  // Watches follow the expanded directories that are shown: one under a collapsed parent keeps its expansion in memory
  // but is not watched (nor listed) while hidden. Declared before the listing effect, so a first listing waits for its
  // watch.
  const shown = rows.flatMap((row) => (row.kind !== 'notice' && row.expanded ? [row.path] : [])).join('\0'); // NUL: the one byte no path holds
  // perf-under-load M7 (board 951): and only while the tool itself is shown; hidden (a collapsed panel, a page over it, a
  // hidden window) it holds no watch past the grace, keeps what it drew, and lists again on return
  useHoldsWhileShown(shown === '' ? [] : shown.split('\0').map((path) => listingKey(appSessionId, path)), (key) => {
    const hold = useFiles.getState().watch(appSessionId, key.slice(key.indexOf('\n') + 1), 'files');
    return (keep) => hold.release(keep);
  });
  // perf-under-load M7, group C fix (board 951): and again when the tool is shown again, for a folder whose listing went
  // while it was hidden (invalidated in the grace), so no expanded folder is left blank
  useEffect(() => {
    if (shown === '' || !onScreen) return;
    for (const path of shown.split('\0')) if (!useFiles.getState().listing(appSessionId, path)) useFiles.getState().list(appSessionId, path);
  }, [appSessionId, shown, onScreen]);

  // UX wave U6b-3a (M2 decision 1): the git store's watch of the working folder, the drawn tree's while it is drawn, and
  // the status it holds; none: no Changed group and no mark (decision 3).
  const machine = machineFor(appSessionId);
  const working = folder?.path || null; // '' is a session with no folder: no checkout
  useHoldsWhileShown(working === null ? [] : [`${checkoutKey(machine, working)}\n${appSessionId}`], () => useGit.getState().watch(machine, working!, appSessionId, 'files', { diff: false })); // perf-under-load M7: while shown
  const gitKey = working === null ? null : checkoutKey(machine, working);
  const status = useGit((s) => (gitKey === null ? null : (s.entries.get(gitKey)?.status ?? null)));
  const changes = useMemo(() => (status === null ? [] : changedRows(status)), [status]);
  const marks = useMemo(() => marksOf(changes), [changes]);
  // The Changed group, as the list's first rows once the roots' listing has answered (decision 6); folded to its heading.
  const listed = roots?.status === 'ok';
  const section = useMemo((): TreeRow[] => {
    if (!listed || changes.length === 0) return [];
    const heading: TreeRow = { kind: 'changed-heading', key: 'changed\n', count: changes.length, folded: view.changedFolded };
    return view.changedFolded ? [heading] : [heading, ...changes.map((row): TreeRow => ({ kind: 'changed', key: `changed\n${row.rel}`, row }))];
  }, [listed, changes, view.changedFolded]);
  const listRows = useMemo(() => [...section, ...rows], [section, rows]);

  // Decision 14 (b): a status whose set of entries differs from the last one this tree drew from lists again every drawn
  // directory in its repository; the first status, and one of another folder, list nothing (S3, S5). The listings are
  // the session's, so of its trees drawn at once only the first to see a status lists again for it (the branch panel's
  // sweep): the trees of one session draw the same directories.
  const seen = useRef<{ key: string; set: string } | null>(null);
  useEffect(() => {
    // perf-under-load M7, Landing 2 confirming review (board 951): hidden, the tree takes no status in, whoever else holds
    // its folders; shown again, it compares the status then with the last it drew from, and lists once if the set moved
    if (status === null || gitKey === null || !onScreen) return;
    const set = statusSet(status);
    const last = seen.current;
    seen.current = { key: gitKey, set };
    if (last === null || last.key !== gitKey || last.set === set || shown === '' || !firstToRelist(status, appSessionId)) return;
    for (const path of shown.split('\0')) if (pathUnder(status.repoRoot, path) !== null) useFiles.getState().list(appSessionId, path);
  }, [status, gitKey, shown, appSessionId, onScreen]);

  // A Changed row's click (decision 6): a file on disk opens as a tree row's does; a folder opens in the tree; a row with
  // nothing on disk, and one outside every listed root (R6), opens Review on Uncommitted at its entry.
  const rootPaths = rootEntries.map((root) => root.path);
  // A link at a Changed row's path (the ruling on the panel's sweep 1): the status says so for a tracked path; for an
  // untracked one, the listing the store holds of its folder, when it holds one. The viewer opens no link.
  const isLink = (row: ChangedRow, inside: { path: string; ancestors: readonly string[] }) => {
    if (row.link) return true;
    const folder = inside.ancestors.at(-1);
    const listing = folder === undefined ? undefined : useFiles.getState().listing(appSessionId, folder);
    return listing?.status === 'ok' && listing.value.entries.some((entry) => entry.name === basename(inside.path) && entry.kind === 'symlink');
  };
  const activateChanged = (row: ChangedRow, main: boolean) => {
    const inside = expandTo(rootPaths, row.path);
    if (inside === null || !row.onDisk || (!row.folder && isLink(row, inside))) {
      panelHost.addTool('review', { appSessionId, params: { scope: 'uncommitted', path: reviewEntry(row) } });
      return;
    }
    if (row.folder) {
      // a folder on the way whose listing failed is asked again, as a tree row's expansion asks it (the branch panel's
      // scalpel 4), so the folder can arrive
      for (const folder of [...inside.ancestors, inside.path]) if (useFiles.getState().listing(appSessionId, folder)?.status === 'error') useFiles.getState().list(appSessionId, folder);
      return useTreeState.getState().revealIn(appSessionId, inside.path, inside.ancestors);
    }
    useTreeState.getState().select(appSessionId, inside.path);
    chosen();
    if (main) return void openFile(appSessionId, row.path, null, { main: true });
    chosenFile(row.path, openFile(appSessionId, row.path, null));
  };
  const keepChanged = (row: ChangedRow) => {
    const inside = expandTo(rootPaths, row.path);
    if (row.onDisk && !row.folder && inside !== null && !isLink(row, inside)) openFile(appSessionId, row.path, null, { keep: true });
  };
  const changed: ChangedProps = {
    marks,
    working,
    rootPaths,
    activate: activateChanged,
    keep: keepChanged,
    fold: (folded) => useTreeState.getState().foldChanged(appSessionId, folded),
  };

  // A click: a folder opens or closes; a file opens in the preview tab, or with ⌘ as a main tab (L3).
  const activate = (row: TreeRow, main: boolean) => {
    if (row.kind !== 'root' && row.kind !== 'entry') return;
    const directory = row.kind === 'root' || row.entry.kind === 'dir';
    // Expanding a directory whose listing failed asks again (a refused root stays expandable for a retry).
    if (directory && !row.expanded && useFiles.getState().listing(appSessionId, row.path)?.status === 'error') useFiles.getState().list(appSessionId, row.path);
    useTreeState.getState().select(appSessionId, row.path);
    if (directory) useTreeState.getState().toggle(appSessionId, row.path);
    if (row.kind !== 'entry' || row.entry.kind !== 'file') return;
    chosen();
    if (main) return void openFile(appSessionId, row.path, null, { main: true });
    chosenFile(row.path, openFile(appSessionId, row.path, null));
  };
  // A double-click on a file keeps the tab its first click opened (L1).
  const keepRow = (row: TreeRow) => {
    if (row.kind === 'entry' && row.entry.kind === 'file') openFile(appSessionId, row.path, null, { keep: true });
  };
  const refresh = () => {
    useFiles.getState().list(appSessionId, null);
    for (const path of view.expanded) useFiles.getState().list(appSessionId, path);
  };

  // With nothing to list, why: the roots on their way, a new chat with no project yet, a session main has not taken in
  // yet (its record lists the roots again), or roots that hold nothing.
  const settingUp = useSetup((s) => s.intents.has(appSessionId));
  const unplaced = roots?.status === 'error' && roots.message.startsWith(UNKNOWN_SESSION);
  const away = offline && roots?.status === 'error' && !unplaced;
  const quiet: StandingState | null =
    listRows.length > 0 || (roots?.status === 'error' && !unplaced && !away)
      ? null
      : away
        ? { kind: 'away', machine: mark.name, since: mark.since, returns: SESSION_STANDING.returns(FILES_COPY.standing.subject) }
        : unplaced
          ? settingUp
            ? { kind: 'nothing', title: FILES_COPY.noFolderYet, detail: FILES_COPY.noFolderYetDetail }
            : { kind: 'reading', what: SESSION_STANDING.reading, retry: refresh }
          : roots?.status === 'ok'
            ? { kind: 'nothing', title: FILES_COPY.noFiles }
            : { kind: 'reading', what: FILES_COPY.reading, retry: refresh };

  // RW9 F1: a folder before a chat is listed without asking Git what it ignores, and says so rather than drawing an ignored
  // file as any other
  const ignoredUnknown = place.at === 'folder' && listed;
  const asOf = ignoredUnknown && offline ? PLACE.asOf(mark.name) : FILES_COPY.ignoredUnknown; // RW9 F2: in the same line, so nothing moves
  if (searching) return null;
  return (
    <FilesMenu appSessionId={appSessionId}>
      <div data-tool="files" className="flex h-full min-h-0 flex-col">
        {roots?.status === 'error' && !unplaced && !away ? <RootsFailure failure={roots.failure} appSessionId={appSessionId} refresh={refresh} /> : null}
        <div className="relative flex min-h-0 flex-1 flex-col">
          {quiet !== null && (
            // over the empty list, which stays mounted: a surface's key gives it the keyboard
            <div className="absolute inset-0">
              <Standing state={quiet} />
            </div>
          )}
          <TreeList rows={listRows} selected={marked ?? view.selected} activate={activate} keepRow={keepRow} appSessionId={appSessionId} refresh={refresh} changed={changed} tabId={tabId} settled={roots !== undefined && roots.status !== 'loading'} />
        </div>
        {ignoredUnknown && <p className="m-0 shrink-0 border-t border-border px-3 py-1.5 text-ui-sm text-fg-muted">{asOf}</p>}
      </div>
    </FilesMenu>
  );
}

// UX wave U6e: the Files list's menu, in the classes of the Files icon's (`panel/SurfaceRow.tsx`, K9), at most 24rem wide
// (K6), its least and its most width never wider than its column less 1rem (the tree can be 160 px), the column (the
// list's own box) measured as the menu opens and its edges the menu's collision boundary (K12). ⇧F10 opens it at the
// element that holds the keyboard, as it opens an icon's. Its one row draws no chord: no in-page menu of the app draws
// one, and the File menu shows ⌘O (K7).
const MENU = 'z-50 min-w-[min(12rem,calc(var(--files-menu-column,25rem)_-_1rem))] max-w-[min(24rem,calc(var(--files-menu-column,25rem)_-_1rem))] rounded-md border border-border-strong bg-bg-overlay p-1 text-fg shadow-float';
const MENU_ROW = 'block h-8 cursor-default truncate rounded-sm px-2 text-ui leading-8 outline-none data-highlighted:bg-bg-hover data-disabled:text-fg-faint aria-disabled:text-fg-faint';
// A greyed row whose reason is its note (the word cut, N29): not cut by its own box, which the note opens under
const MENU_REFUSED = 'flex h-8 cursor-default items-center rounded-sm px-2 text-ui outline-none data-highlighted:bg-bg-hover aria-disabled:text-fg-faint';

function FilesMenu({ appSessionId, children }: { appSessionId: AppSessionId; children: ReactNode }) {
  const list = useRef<HTMLElement>(null);
  const [column, setColumn] = useState<{ box: Element; width: number } | null>(null);
  // A menu that closes hands the keyboard back to where it was a task later (Radix's focus scope, in a timer). Opened
  // again before that task runs, the menu holds the keyboard, and the late hand-back would land outside it and close it
  // (a menu that is not modal closes when the keyboard leaves it): so while the menu is open again, nothing is handed back.
  // The menu opened again so (a second right-click while it is open closes and opens it in one gesture) has recorded the
  // page as where the keyboard was: so the element that held the keyboard when the menu first opened is kept, and a
  // close with no reopen hands the keyboard back to it while it is in the page. A close by a press elsewhere leaves the
  // keyboard where that press put it, as Radix does.
  const open = useRef(false);
  const owed = useRef(false); // a close whose hand-back has not run yet
  const opener = useRef<HTMLElement | null>(null);
  const outside = useRef(false);
  const opened = (now: boolean) => {
    if (now && !owed.current) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!now) owed.current = true;
    open.current = now;
    const box = list.current;
    if (now && box) setColumn({ box, width: box.getBoundingClientRect().width });
  };
  const handBack = (event: Event) => {
    const pressedElsewhere = outside.current;
    owed.current = false;
    outside.current = false;
    if (open.current) event.preventDefault();
    else if (!pressedElsewhere && opener.current?.isConnected) {
      event.preventDefault();
      opener.current.focus({ preventScroll: true });
    }
  };
  const machine = machineFor(appSessionId);
  const elsewhere = useMachines((s) => (machine === ipc.localMachine ? null : machineName(s.machines, machine, ipc.localMachine)));
  const atKeyboard = (event: KeyboardEvent<HTMLElement>) => {
    if (!event.shiftKey || event.key !== 'F10') return;
    event.preventDefault();
    const box = (event.target as Element).getBoundingClientRect();
    event.target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left, clientY: box.bottom }));
  };
  // Another machine (U6e's Decision Log 6): the row greyed, its parenthesis in the muted colour, a long name cut with
  // the whole row as its title. A session that takes the remote route (UX wave U6f, §E; decision 12): the row opens MAWS's
  // own chooser there, or is greyed with the helper's sentence (the sentence alone, decision 12's words). The word cut
  // (N28, N29; "What the cut builds"): a greyed row keeps the menu's keyboard, drawn aria-disabled, and selecting it does
  // nothing; the helper's sentence is its description and its row note, no longer a system tooltip.
  const remote = useTakesRemoteRoute(appSessionId);
  const unavailable = useRemoteUnavailable(remote ? appSessionId : null, 'files.chooseOutside');
  const whole = elsewhere === null || remote ? null : OPEN_FILE_COPY.elsewhere(elsewhere);
  return (
    <ContextMenu.Root modal={false} onOpenChange={opened}>
      <ContextMenu.Trigger ref={list} asChild onKeyDown={atKeyboard}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          data-files-menu=""
          className={MENU}
          collisionBoundary={column?.box}
          collisionPadding={8}
          onCloseAutoFocus={handBack}
          onInteractOutside={() => void (outside.current = true)}
          style={column && column.width > 0 ? ({ '--files-menu-column': `${column.width}px` } as CSSProperties) : undefined}
        >
          {remote && unavailable !== null ? (
            <RefusedMenuItem kit={ContextMenu} data-open-file="" label={OPEN_FILE_COPY.row} reason={unavailable} className={MENU_REFUSED} />
          ) : whole === null ? (
            <ContextMenu.Item data-open-file="" className={MENU_ROW} onSelect={() => void openChosenFor(appSessionId)}>
              {OPEN_FILE_COPY.row}
            </ContextMenu.Item>
          ) : (
            <ContextMenu.Item data-open-file="" aria-disabled title={whole} onSelect={(event) => event.preventDefault()} className={MENU_ROW}>
              {OPEN_FILE_COPY.row}
              <span className="text-fg-muted">{whole.slice(OPEN_FILE_COPY.row.length)}</span>
            </ContextMenu.Item>
          )}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

// UX wave U6b-3a: what the list needs to draw the Changed group and the marks.
interface ChangedProps {
  marks: Marks;
  working: string | null; // the working folder's path, from which a row under it names its folder
  rootPaths: readonly string[]; // the roots the files service listed: a row under none is outside the session's folders
  activate(row: ChangedRow, main: boolean): void;
  keep(row: ChangedRow): void;
  fold(folded: boolean): void;
}

// UX wave U6b-3a (S2; M2 decision 4; the task review's findings): when the Changed group gains or loses rows while a tree
// row is the first row in view, the offset moves by the same height, so the tree does not move under the person's eyes as
// the agent writes. A press on the heading moves nothing (`folded` is the person's fold, from the tree's state: a folded
// heading that comes or goes with the status is a change of the group), nor does a group that changes while the list is
// at its top (it grows in view) or while an offset is being restored. The offset it starts from is the list's real one
// before the change, read from the page before React applies the commit: then the list still has its old height, so the
// browser has clamped nothing, and a person's scroll whose event has not come yet is counted. A class, because only a
// class reads the page before a commit is applied (`getSnapshotBeforeUpdate`); it draws nothing.
class KeepTreeInView extends Component<{ scroller: RefObject<HTMLDivElement | null>; length: number; folded: boolean; restoring(): boolean }> {
  override getSnapshotBeforeUpdate(previous: Readonly<{ length: number; folded: boolean }>): number | null {
    if (previous.length === this.props.length || previous.folded !== this.props.folded) return null;
    return this.props.scroller.current?.scrollTop ?? null;
  }

  override componentDidUpdate(previous: Readonly<{ length: number }>, _state: unknown, before: number | null): void {
    const el = this.props.scroller.current;
    if (before === null || el === null || this.props.restoring()) return;
    if (before <= 0 || Math.floor(before / FILES_ROW_HEIGHT) < previous.length) return;
    el.scrollTop = Math.max(0, before + (this.props.length - previous.length) * FILES_ROW_HEIGHT);
  }

  override render(): null {
    return null;
  }
}

// The rows as one virtual list. Its own component because the React Compiler skips any component that calls
// `useVirtualizer` (its API returns functions it cannot memoise); the tree above stays compiled.
function TreeList({
  rows,
  selected,
  activate,
  keepRow,
  appSessionId,
  refresh,
  changed,
  tabId,
  settled,
}: {
  rows: TreeRow[];
  selected: string | null;
  activate: (row: TreeRow, main: boolean) => void;
  keepRow: (row: TreeRow) => void;
  appSessionId: AppSessionId;
  refresh(): void;
  changed: ChangedProps;
  tabId: string; // UX wave U6b-5a: the tab whose tree this is, for the keyboard a surface's key asks of it
  settled: boolean; // UX wave U6b-5a: the roots' listing has answered (with roots, none, or a failure)
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const place = useNoticePlace(appSessionId); // UX wave U6b-4b: what a failed folder's row is said with
  // UX wave U6b-3a (M2 decision 8; Decision Log 6, note 1): Refresh and its room are the first root's row's, wherever in
  // the list it stands, with or without a Changed group above it.
  const rootAt = rows.findIndex((row) => row.kind === 'root');
  const [width, measureWidth] = useWidth(); // the rows' width, from which a Changed row's folder gets its room
  const fonts = useMemo(rowFonts, []);
  const getItemKey = useCallback((index: number) => rows[index].key, [rows]);
  // The row the keyboard is in stays drawn while it is out of the drawn range (the branch panel's scalpel 4): a group
  // that grows above it moves it out of that range before the offset is corrected, and an unmounted row would drop the
  // keyboard to the page.
  const [focused, setFocused] = useState<string | null>(null);
  const focusedRow = useRef<{ row: TreeRow; element: Element } | null>(null); // where the keyboard is, read once that element is gone (board ticket 815)
  const kept = useMemo(() => (focused === null ? -1 : rows.findIndex((row) => row.key === focused)), [rows, focused]);
  const rangeExtractor = useCallback(
    (range: Range) => {
      const base = defaultRangeExtractor(range);
      return kept < 0 || base.includes(kept) ? base : [...base, kept].sort((a, b) => a - b);
    },
    [kept],
  );
  // eslint-disable-next-line react-hooks/incompatible-library -- see above
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => FILES_ROW_HEIGHT,
    getItemKey,
    overscan: 12,
    rangeExtractor,
  });
  // The scroll offset lives in the session's tree state across unmounts (the host mounts only the selected tab): restored once
  // per mount, written back on unmount. A tab hidden past the watch grace comes back with its directories unlisted, so
  // the scroller clamps the offset to the rows there are; the offset is then pending, re-applied as the rows arrive
  // until the content reaches it once, and dropped if the owner scrolls first. Unmounted while pending, it keeps it.
  const pending = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current!;
    const saved = treeOf(useTreeState.getState(), appSessionId).scrollTop;
    el.scrollTop = saved;
    pending.current = el.scrollTop < saved ? saved : null;
    return () => {
      const kept = pending.current ?? el.scrollTop;
      useTreeState.getState().scrolled(appSessionId, kept);
    };
  }, [appSessionId]);
  const total = virtualizer.getTotalSize();
  useLayoutEffect(() => {
    const want = pending.current;
    if (want === null) return;
    const el = scroller.current!;
    el.scrollTop = want;
    if (el.scrollTop >= want) pending.current = null;
  }, [total]);
  // UX wave U6b-3a (S4): a folder opened from its Changed row is scrolled into view in the first render in which its row
  // exists, and the note is dropped; the person's own scroll or another selection drops it first.
  const reveal = useTreeState((s) => treeOf(s, appSessionId).reveal);
  const revealAt = reveal === null ? -1 : rows.findIndex((row) => (row.kind === 'root' || row.kind === 'entry') && sameFile(row.path, reveal));
  useLayoutEffect(() => {
    if (revealAt < 0) return;
    const el = scroller.current!;
    const top = revealAt * FILES_ROW_HEIGHT;
    const height = el.clientHeight || el.offsetHeight; // happy-dom lays nothing out: its offsetHeight is the tests' viewport
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + FILES_ROW_HEIGHT > el.scrollTop + height) el.scrollTop = top + FILES_ROW_HEIGHT - height;
    useTreeState.getState().revealed(appSessionId);
  }, [revealAt, appSessionId]);
  // UX wave U6b-3a (S2; M2 decision 4): the rows of the Changed group above the tree, and the person's fold of it
  // (`KeepTreeInView`).
  const treeAt = rows.findIndex((row) => row.kind !== 'changed-heading' && row.kind !== 'changed');
  const sectionLength = treeAt < 0 ? rows.length : treeAt;
  const folded = useTreeState((s) => treeOf(s, appSessionId).changedFolded);
  const scrolledByOwner = () => {
    pending.current = null;
    useTreeState.getState().revealed(appSessionId);
  };
  // UX wave U6b-5a (M1, decision 4): the keyboard a surface's key asked of this tab's tree, taken once the roots' listing
  // has answered. Taken under a cover (a page over the column) it moves nothing. Its row is read from the rows, not from
  // what is drawn: the selected row, else the first row; it is scrolled into view and kept drawn (`focused`), then
  // focused once drawn. With no row (no roots, or their listing failed), the tree itself.
  const asked = useKeyboardRequest({ into: 'tree', tabId });
  const aim = useRef<string | null>(null);
  useLayoutEffect(() => {
    const element = tree.current;
    const scrolling = scroller.current;
    if (asked === 0 || element === null || scrolling === null || !settled || !takeKeyboard({ into: 'tree', tabId }) || !available(element)) return;
    const at = keyboardRow(rows, selected);
    if (at < 0) {
      element.tabIndex = -1; // focusable by this answer alone, no stop of Tab's
      element.focus({ preventScroll: true });
      return;
    }
    const top = at * FILES_ROW_HEIGHT;
    const height = scrolling.clientHeight || scrolling.offsetHeight; // happy-dom lays nothing out: its offsetHeight is the tests' viewport
    if (top < scrolling.scrollTop) scrolling.scrollTop = top;
    else if (top + FILES_ROW_HEIGHT > scrolling.scrollTop + height) scrolling.scrollTop = top + FILES_ROW_HEIGHT - height;
    pending.current = null; // the restored offset no longer pulls the list back over the row
    aim.current = rows[at].key;
    setFocused(rows[at].key);
  }, [asked, settled, rows, selected, tabId]);
  // Board ticket 815: a failure's sentence takes Tab for its words; when the folder lists again its row goes, and the
  // keyboard that was in it is given to the folder's row (an unmounted row drops it to the page, and the list keeps only
  // a row that is still there). What is read is whether the focused element survived, not its row: a failure that lists
  // again to nothing keeps its row's key (the empty notice's) but not its sentence. It is the element last focused,
  // forgotten when the keyboard leaves one still drawn.
  useLayoutEffect(() => {
    const last = focusedRow.current;
    if (last === null || last.row.kind !== 'notice' || last.element.isConnected) return;
    const lost = last.row;
    focusedRow.current = null;
    if (document.activeElement !== null && document.activeElement !== document.body) return; // the keyboard went elsewhere
    const at = rows.findIndex((row) => (row.kind === 'root' || row.kind === 'entry') && sameFile(row.path, lost.path));
    if (at < 0) return;
    aim.current = rows[at].key;
    setFocused(rows[at].key);
  }, [rows]);
  useLayoutEffect(() => {
    const key = aim.current;
    if (key === null) return;
    const item = [...(tree.current?.querySelectorAll<HTMLElement>('[data-row-key]') ?? [])].find((drawn) => drawn.dataset.rowKey === key)?.querySelector<HTMLElement>('[role="treeitem"]');
    if (!item) return;
    aim.current = null;
    item.focus({ preventScroll: true });
  });
  return (
    <div ref={scroller} data-files-scroller onWheel={scrolledByOwner} onPointerDown={scrolledByOwner} onKeyDown={scrolledByOwner} className="min-h-0 flex-1 overflow-auto">
      <KeepTreeInView scroller={scroller} length={sectionLength} folded={folded} restoring={() => pending.current !== null} />
      <div ref={measureWidth} className="relative w-full">
        <div ref={tree} role="tree" aria-label={FILES_COPY.title} style={{ height: total }}>
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index];
            return (
              <div
                key={item.key}
                data-row-key={row.key}
                className={`absolute inset-x-0 flex items-center ${item.index === rootAt ? 'pr-8' : 'pr-1'}`}
                style={{ top: item.start, height: FILES_ROW_HEIGHT }}
                onFocus={(event) => {
                  focusedRow.current = { row, element: event.target };
                  setFocused(row.key);
                }}
                onBlur={(event) => {
                  if (event.target.isConnected && focusedRow.current?.element === event.target) focusedRow.current = null;
                  setFocused((key) => (key === row.key ? null : key));
                }}
              >
                {row.kind === 'changed-heading' ? (
                  <ChangedHeading count={row.count} folded={row.folded} fold={changed.fold} />
                ) : row.kind === 'changed' ? (
                  <ChangedItem row={row.row} changed={changed} width={width} fonts={fonts} />
                ) : (
                  <Row row={row} marks={changed.marks} selected={selected !== null && row.kind !== 'notice' && sameFile(row.path, selected)} activate={activate} keepRow={keepRow} place={place} />
                )}
              </div>
            );
          })}
        </div>
        {rootAt >= 0 && (
          <div className="absolute right-1" style={{ top: rootAt * FILES_ROW_HEIGHT }}>
            <RefreshButton refresh={refresh} />
          </div>
        )}
      </div>
    </div>
  );
}

// UX wave U6b-5a (M1, decision 4): the row a surface's key gives the keyboard to: the selected row, else the first row
// that is one (a notice is not); -1 when there is none.
function keyboardRow(rows: readonly TreeRow[], selected: string | null): number {
  const chosen = selected === null ? -1 : rows.findIndex((row) => (row.kind === 'root' || row.kind === 'entry') && sameFile(row.path, selected));
  return chosen >= 0 ? chosen : rows.findIndex((row) => row.kind !== 'notice');
}

// E11: what main says of a session it cannot place (a New chat with no project yet): why there is nothing to list, not
// an error.
const UNKNOWN_SESSION = 'unknown app session';

function RefreshButton({ refresh }: { refresh(): void }) {
  return (
    <NamedGlyph label={FILES_COPY.refresh} onClick={refresh} className={BAR_GLYPH}>
      <RefreshIcon className="size-3.5" />
    </NamedGlyph>
  );
}

// UX wave U6b-4b: the notice's sentences for a folder, the command's own words under them, and Retry (the list's refresh).
// Fix wave 1 (review, Minor a): one control lists the roots again: Retry where the notice offers it, else Refresh beside.
function RootsFailure({ failure, appSessionId, refresh }: { failure: FileFailure; appSessionId: AppSessionId; refresh(): void }) {
  const place = useNoticePlace(appSessionId);
  const notice = classifyFailure(failure, { ...place, subject: 'folder' });
  return (
    <div className="flex items-center justify-between pr-1">
      <div role="alert" data-notice-cause={notice.cause} className="flex min-w-0 flex-col items-start gap-1 px-3 py-2 text-ui-sm">
        {notice.lines.map((line) => (
          <p key={line} className="text-danger">
            {line}
          </p>
        ))}
        {notice.retry ? (
          <button type="button" data-notice-retry="" className="rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg hover:bg-bg-hover" onClick={refresh}>
            {NOTICE_COPY.retry}
          </button>
        ) : null}
        {notice.detail !== '' ? (
          <p data-notice-detail="" className="text-fg-muted break-all">
            {notice.detail}
          </p>
        ) : null}
      </div>
      {notice.retry ? null : <RefreshButton refresh={refresh} />}
    </div>
  );
}

// Exported for the chooser of another machine's files (UX wave U6f, §E): a folder's mark there, closed.
export function Chevron({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={`size-3 shrink-0 text-fg-faint transition-transform ${open ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 4l4 4-4 4" />
    </svg>
  );
}

// A letter's words, Review's (`REVIEW_COPY.kinds`): after a name for a screen reader, and as the letter's title.
const KIND: Record<ChangeLetter, string> = {
  M: REVIEW_COPY.kinds.modified,
  A: REVIEW_COPY.kinds.added,
  U: REVIEW_COPY.kinds.untracked,
  D: REVIEW_COPY.kinds.deleted,
  R: REVIEW_COPY.kinds.renamed,
  '!': REVIEW_COPY.kinds.conflict,
};

// UX wave U6b-3a (decision 9): the mark's slot at the row's end, 16 px after the row's gap, only on a row that carries a
// letter or a dot; hidden from a screen reader, which hears the state after the name. `plain`: the selected row, whose
// letter takes the row's own colour. The letter's kind is a line of its row's tip (board ticket 815), the row its owner.
function ChangeMark({ letter, dot, plain }: { letter: ChangeLetter | null; dot: ChangeLetter | null; plain: boolean }) {
  if (letter !== null) {
    return (
      <span data-mark aria-hidden="true" className={`ml-auto inline-flex w-4 shrink-0 justify-center text-ui-sm font-semibold ${plain ? '' : LETTER_TONE[letter]}`}>
        {letter}
      </span>
    );
  }
  if (dot === null) return null;
  return (
    <span data-mark aria-hidden="true" className={`ml-auto inline-flex w-4 shrink-0 items-center justify-center ${LETTER_TONE[dot]}`}>
      <span className="size-1.5 rounded-full bg-current" />
    </span>
  );
}

// UX wave U6b-3a (decision 11; the owner's answer on the card): the Changed group's heading, a button that folds the
// group to its one line; its chevron at the tree's root indent, as a root's row has one.
function ChangedHeading({ count, folded, fold }: { count: number; folded: boolean; fold(folded: boolean): void }) {
  return (
    <button
      type="button"
      role="treeitem"
      aria-level={1}
      aria-expanded={!folded}
      aria-selected={false}
      data-files-changed=""
      data-count={count}
      onClick={() => fold(!folded)}
      className="flex h-full min-w-0 flex-1 items-center gap-1.5 truncate pr-2 text-left text-ui-sm text-fg-muted hover:bg-bg-hover"
      style={indent(0)}
    >
      <Chevron open={!folded} />
      <span className="truncate">{FILES_COPY.changed(count)}</span>
    </button>
  );
}

// What a Changed row leaves of its width for the folder, besides its name, mirroring the classes it is drawn with (the
// architect's ruling 2, Decision Log 14): the list row's `pr-1` (4), the button's `pr-2` (8), one level's indent
// (`indent(1)`, 20), the button's `gap-1.5` twice (6 after the name, 6 before the slot), and the slot's `w-4` (16). A
// change of any of these classes changes this number.
const CHANGED_ROW_FIXED = 4 + 8 + 20 + 6 + 6 + 16;

// UX wave U6b-3a (decisions 6 and 8): a Changed row, one level in: its name, then its folder in the muted colour, cut at
// its start where it does not fit and gone below two characters of room, then its letter.
function ChangedItem({ row, changed, width, fonts }: { row: ChangedRow; changed: ChangedProps; width: number; fonts: { name: string; folder: string } }) {
  const label = labelOf(row, changed.working);
  const outside = expandTo(changed.rootPaths, row.path) === null;
  const oldPath = row.oldRel === null ? null : row.path.slice(0, row.path.length - row.rel.length) + row.oldRel;
  // the rename's words, a fact of their own beside the destination's path
  const renamed = !outside && row.letter === 'R' && oldPath !== null && row.oldRel !== null ? REVIEW_COPY.renamedFrom(shownPath(oldPath, row.oldRel, changed.working)) : null;
  const title = outside ? FILES_COPY.outside(`${row.rel}${row.folder ? '/' : ''}`) : (renamed ?? label.shown);
  // The folder gives way first; until the list has a width (its first layout) it is drawn whole.
  const folder = label.folder === '' || width <= 0 ? label.folder : folderFromEnd(label.folder, width - CHANGED_ROW_FIXED - measureIn(fonts.name)(label.name), measureIn(fonts.folder));
  // Board ticket 815: the row's tip (once its title), the letter's kind under it; a fact the row does not draw is its
  // description too: the whole path where the folder is cut or gone (a narrow list), and the tip's other words. Built
  // from separate facts (the destination, the source): an outside row's sentence already holds its path.
  const cut = folder !== label.folder;
  const description = outside ? title : [cut ? label.shown : null, renamed].filter((fact) => fact !== null).join(' · ') || null;
  return (
    <Tip content={<RowTip words={title} under={KIND[row.letter]} />} description={description}>
      <button
        type="button"
        role="treeitem"
        aria-level={2}
        aria-selected={false}
        data-changed-row=""
        data-path={row.path}
        data-letter={row.letter}
        data-folder={row.folder ? '' : undefined}
        data-outside={outside ? '' : undefined}
        onClick={(event) => changed.activate(row, event.metaKey)}
        onDoubleClick={() => changed.keep(row)}
        className="flex h-full min-w-0 flex-1 items-center gap-1.5 overflow-hidden pr-2 text-left text-ui text-fg hover:bg-bg-hover"
        style={indent(1)}
      >
        <span data-name className="truncate">
          {label.name}
        </span>
        {folder ? <span className="shrink-0 whitespace-nowrap text-ui-sm text-fg-muted">{folder}</span> : null}
        <span className="sr-only"> {KIND[row.letter]}</span>
        <ChangeMark letter={row.letter} dot={null} plain={false} />
      </button>
    </Tip>
  );
}

// A row's tip: its words, and what qualifies them (a change letter's kind, a failure's own words) on a line under them.
function RowTip({ words, under }: { words: string; under: string | null }) {
  return (
    <>
      <span className="block">{words}</span>
      {under !== null && <span className="block text-fg-muted">{under}</span>}
    </>
  );
}

function Row({ row, marks, selected, activate, keepRow, place }: { row: ListedRow; marks: Marks; selected: boolean; activate: (row: TreeRow, main: boolean) => void; keepRow: (row: TreeRow) => void; place: NoticePlace }) {
  if (row.kind === 'notice') {
    // UX wave U6b-4b: a failed listing's row reads its notice's first sentence; its title holds that sentence whole (a narrow
    // row cuts it) and the command's own words (fix wave 1). Board ticket 815: where there are such words, the title is a
    // tip on the sentence, which takes Tab for it, the words its description; the sentence alone stays the system tooltip.
    const failed = row.failure === null ? null : classifyFailure(row.failure, { ...place, subject: 'folder' });
    const text = row.notice === 'empty' ? FILES_COPY.empty : row.notice === 'truncated' ? FILES_COPY.truncated : (failed?.lines[0] ?? NOTICE_COPY.other.folder);
    const tone = row.notice === 'refused' || row.notice === 'error' ? 'text-danger' : '';
    const detail = failed === null || failed.detail === '' ? null : failed.detail;
    return (
      <div data-notice={row.notice} data-notice-cause={failed?.cause} title={failed !== null && detail === null ? failed.lines[0] : undefined} className="flex h-full items-center gap-2 truncate text-ui-sm text-fg-muted" style={indent(row.depth + 1)}>
        {failed === null || detail === null ? (
          <span className={tone}>{text}</span>
        ) : (
          <Tip content={<RowTip words={failed.lines[0]} under={detail} />} description={detail}>
            <span tabIndex={0} className={`rounded-sm outline-accent focus-visible:outline-2 ${tone}`}>
              {text}
            </span>
          </Tip>
        )}
        {row.notice === 'refused' ? <span className="truncate font-mono text-fg-faint">{row.path}</span> : null}
      </div>
    );
  }
  const directory = row.kind === 'root' || row.entry.kind === 'dir';
  const name = row.kind === 'root' ? row.name : row.entry.name;
  // The word cut (T314): the session's own folder is its name alone; the other roots keep the word that tells them apart.
  // (T316) A link reads its arrow and target, its kind's words kept for a screen reader.
  const link = row.kind === 'entry' && row.entry.kind === 'symlink';
  const secondary = row.kind === 'root' ? (row.role === 'directory' ? null : row.role) : row.entry.kind === 'symlink' ? FILES_COPY.symlink(row.entry.target) : null;
  const inert = row.kind === 'entry' && (row.entry.kind === 'symlink' || row.entry.kind === 'other');
  // UX wave U6b-3a (decisions 9 and 15): a changed entry's letter, a dot on a folder with a change beneath it and no letter
  // of its own, and an entry git ignores muted (the selected row keeps its own colour)
  const letter = marks.letter(row.path);
  const dot = directory && letter === null ? marks.dot(row.path) : null;
  const ignored = row.kind === 'entry' && row.entry.ignored === true;
  const state = letter !== null ? KIND[letter] : dot !== null ? FILES_COPY.containsChanges : null;
  // Board ticket 815: the full path is the row's tip and its description, the letter's kind under it in the tip
  return (
    <Tip content={<RowTip words={row.path} under={letter !== null ? KIND[letter] : null} />} description={row.path}>
      <button
        type="button"
        role="treeitem"
        aria-level={row.depth + 1}
        aria-expanded={directory ? row.expanded : undefined}
        aria-selected={selected}
        data-path={row.path}
        data-kind={row.kind === 'root' ? 'root' : row.entry.kind}
        data-letter={letter ?? undefined}
        data-dot={dot ?? undefined}
        data-ignored={ignored ? '' : undefined}
        onClick={(event) => activate(row, event.metaKey)}
        onDoubleClick={() => keepRow(row)}
        className={`flex h-full min-w-0 flex-1 items-center gap-1.5 truncate pr-2 text-left text-ui hover:bg-bg-hover ${selected ? 'bg-bg-active text-fg' : inert ? 'text-fg-muted' : 'text-fg'}`}
        style={indent(row.depth)}
      >
        {directory ? <Chevron open={row.expanded} /> : <span className="size-3 shrink-0" />}
        <span data-name className={`truncate ${row.kind === 'root' ? 'font-medium' : ''} ${ignored && !selected ? 'text-fg-muted' : ''}`}>
          {name}
        </span>
        {secondary ? (
          <span className="truncate text-ui-sm text-fg-faint">
            {link ? <span className="sr-only">{FILES_COPY.symlinkName} </span> : null}
            {secondary}
          </span>
        ) : null}
        {ignored ? <span className="sr-only"> {FILES_COPY.ignored}</span> : null}
        {state !== null ? <span className="sr-only"> {state}</span> : null}
        <ChangeMark letter={letter} dot={dot} plain={selected} />
      </button>
    </Tip>
  );
}

export const filesTool: PanelTool<FilesState, FilesParams> = {
  id: FILES_TOOL_ID,
  title: 'Files',
  icon: FilesIcon,
  pinnable: true, // the tree-only tab; a tab that holds a file never (the layout store's gate)
  multiInstance: true,
  createState,
  reuse,
  beforeClose, // the tree alone: nothing to lose; a file: the question a main file tab asks
  dispose: () => {}, // the watches are the mounted tree's, released when it unmounts (after the grace)
  render: FilesBody,
};
