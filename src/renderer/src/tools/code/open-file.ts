// The open-file seam (C8c execution document, Interfaces *Tools, slots and the open-file seam*; K4): every surface opens
// a file through `openFile`, and the file's viewer is the only reader of its bytes. The session comes first because the
// allowlist is per session; `codeTranscriptActions.openFile` is the transcript's form, filling the session from the
// focused pane (C5's Pane focuses on pointerdown, so at click time it is the transcript's). UX wave U6c (decision 15):
// opening a file that is already open reads it again when its last read failed or no watch keeps it current (`revisit`).
//
// UX wave U6b-1 (docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, Interfaces §B; Decisions 5, 9, 10):
// a file opens beside the chat, as a tab of Files in its session's space, where `placeOpen` says; as a tab of its own in
// the main area with no session, on ⌘-click (`main`), and when one already shows it. A tab opened or reused is the
// session's preview tab unless the opener keeps it (`keep`). A person's open leaves an open page first; an agent's
// (`asked`) leaves it and the Settings dialog open. An open made before the layout is read is kept, once, and made when
// it is read, in call order, so it meets the restored tabs; `openFileWhenRead` answers when it is made (`show_pane`).
//
// UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, decision 19): an agent's open of a
// file the session already has a tab of (beside the chat or in the main area) selects it and reads nothing new; a tab it
// adds or reuses holds the mark `agent`, so its reads skip the person's grants. A person's open, and `keep`, remove it.
//
// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, R2, Interfaces §B, S2): a relative path is
// resolved here, before anything reads it, against the opener's `base` (a shown Markdown file's own folder), else the
// working folder of the session the read is made for (UC-4), lexically; with neither it stays relative and the read's
// refusal says so. No other session's folder is consulted. An open kept for the layout with its path still relative is
// resolved again when it is made, with the record known then. A path that begins `~` or `~/` is the home of the session's
// machine, as the roster says it (`home`, this Mac's alone today, main's realpath of the account's home as its daemon
// reads it); where it says none the path is left as written, never the working folder's `~` (`clickTarget`, the order the
// rule of a file the transcript names and the daemon's follow share).
//
// UX wave U6b-4c (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4c-markdown-links.md, Interfaces §F; W1): an open that names
// where its link stands (`from`: a shown Markdown file, or a subagent's transcript) asks the daemon to follow it first, when
// the open is made (an open kept for the layout follows when it is made, not when it is kept), before the tab is placed,
// so the tab's read waits for it; an open the agent asked for never follows. The source is held in memory alone: nothing
// of it reaches the layout or a tab's params (UC-14).
import type { AppSessionId } from '@shared/graph/ids';
import { clickTarget, normalizeLexically } from '@shared/files/named';
import { workingFolder } from '@shared/sessions/working-folder';
import { machineFor } from '../../ipc/machine';
import { heldRecord } from '../../lane-a/terminal-records';
import { panelHost, shownSession } from '../../panel/host';
import { landedIn, pageOpen, quietly, useLayout } from '../../stores/layout';
import { HOME, placeOfTab } from '../../stores/spaces';
import { useMachines } from '../../stores/machines';
import { useTranscriptStore, type TranscriptActions, type TurnId } from '../../transcript';
import { follow, type LinkSource } from './follow'; // UX wave U6b-4c
import { readPicture } from './picture-file';
import { documentOf, fileKey, fileOfTab, FILES_TOOL_ID, heldMachine, placeOpen, sideFileOf, type FilesTabParams } from './files/tabs';
import { useViewer } from './viewer/viewer-store';

// `normalizeLexically` lives in the rule of a file the transcript names (UX wave U6c, U6b-4c: `src/shared/files/named.ts`),
// so the daemon's check reads a path as the click does; exported here as before.
export { normalizeLexically };

export interface OpenFileOptions {
  main?: boolean; // ⌘-click: in the main area, a tab of Files that holds the file moved there
  keep?: boolean; // the tab is kept, not the preview
  apart?: boolean; // kept, and never in the preview tab's place, which keeps its file (`placeOpen`'s `apart`)
  asked?: 'agent'; // not the person's act (UX wave U7b): no page closes, and what comes to the front comes behind it
  base?: string | null; // an absolute folder a relative path is resolved against; absent, the session's working folder; null, no resolution
  from?: LinkSource; // UX wave U6b-4c: where the clicked link stands; the daemon is asked to follow it before the tab reads
}

export type Opened = { surface: 'main' | 'side'; tabId: string };
// The two ends of an open kept for the layout that open no tab: its session is not one the read keeps, or the layout was
// not read within the wait.
export type NotOpened = 'unknown-session' | 'not-ready';

// How long `show_pane` waits for the layout before it answers that the window is still loading (Decision 10): under the
// host's own PANE_ANSWER_MS, so the window's answer reaches the host before it gives up.
export const PANE_LAYOUT_WAIT_MS = 5_000;

interface Request {
  appSessionId: AppSessionId | null;
  path: string;
  line: number | null;
  options: OpenFileOptions;
}

interface KeptOpen extends Request {
  settle?(result: Opened | NotOpened): void;
  timer?: ReturnType<typeof setTimeout>;
}

let kept: KeptOpen[] = [];
let watching = false;

// null: the layout is not read yet; the open is kept and made when it is.
export function openFile(appSessionId: AppSessionId | null, path: string, line?: number | null, options: OpenFileOptions = {}): Opened | null {
  return prepareFileOpen(appSessionId, path, options).open(line ?? null);
}

// Review needs the exact viewer path before deciding whether the editor can take a line.
// Resolve the original spelling once: normalizing first would turn a literal ./~/ into the home folder.
export function prepareFileOpen(appSessionId: AppSessionId | null, original: string, options: OpenFileOptions = {}) {
  const path = resolvedPath(appSessionId, original, options);
  return {
    path,
    open(line: number | null): Opened | null {
      const request: Request = { appSessionId, path, line, options };
      if (waiting()) {
        keepForLayout(request);
        return null;
      }
      return decide(request);
    },
  };
}

// The same open, answered once it is made: at once after the layout is read; before it, when it is read, or with
// `not-ready` when it is not within PANE_LAYOUT_WAIT_MS (the open withdrawn, so it never opens later unannounced), or
// with `unknown-session` when the read keeps no list for the session.
export function openFileWhenRead(appSessionId: AppSessionId, path: string, line: number | null, options: OpenFileOptions = {}): Promise<Opened | NotOpened> {
  const request: Request = { appSessionId, path: resolvedPath(appSessionId, path, options), line, options };
  if (!waiting()) return Promise.resolve(decide(request));
  return new Promise((resolve) => {
    const open: KeptOpen = { ...request, settle: resolve };
    open.timer = setTimeout(() => {
      kept = kept.filter((entry) => entry !== open);
      resolve('not-ready');
    }, PANE_LAYOUT_WAIT_MS);
    keepForLayout(open);
  });
}

// The path an open asks for: `~` expanded with the home of the session's machine, else resolved against the opener's
// base, else the working folder the session's record says now (none: no session, no record yet, a folder the index does
// not know), then lexically normal.
function resolvedPath(appSessionId: AppSessionId | null, path: string, options: OpenFileOptions): string {
  const record = options.base !== undefined || appSessionId === null ? null : heldRecord(appSessionId);
  const base = options.base !== undefined ? options.base : record === null ? null : workingFolder(record).path;
  const home = useMachines.getState().machines.get(machineFor(appSessionId))?.home ?? null;
  return clickTarget(path, base, home);
}

// An open waits while the layout is unread, and while opens kept before it are not yet made (call order).
const waiting = () => !useLayout.getState().hydrated || kept.length > 0;

function keepForLayout(open: KeptOpen): void {
  kept.push(open);
  if (watching) return;
  watching = true;
  // Made in the microtask after the read's notification, so the panel host's barrier has placed the adds it held.
  const off = useLayout.subscribe((state) => {
    if (!state.hydrated) return;
    off();
    queueMicrotask(makeKept);
  });
}

function makeKept(): void {
  watching = false;
  while (kept.length > 0) {
    const open = kept.shift()!;
    if (open.timer !== undefined) clearTimeout(open.timer);
    if (open.appSessionId !== null && !useLayout.getState().knownSession(open.appSessionId)) {
      open.settle?.('unknown-session');
      continue;
    }
    // S2: a path still relative is resolved with the record known now (it may have arrived since the open was asked)
    if (!open.path.startsWith('/')) open.path = resolvedPath(open.appSessionId, open.path, open.options);
    const made = decide(open); // made before the answer: an optional call evaluates no argument when there is no `settle`
    open.settle?.(made);
  }
}

function decide(request: Request): Opened {
  return request.options.asked === 'agent' ? quietly(() => place(request)) : place(request);
}

function place({ appSessionId, path, line, options }: Request): Opened {
  if (options.from !== undefined && options.asked !== 'agent') follow(appSessionId, path, options.from); // U6b-4c (W1)
  // A person's open from a page (a task's link) leaves the page, and is followed to the session it lands in: what would
  // show instead is a session the link says nothing of. One made over a session's space leaves that space shown (Binding 6)
  if (options.asked !== 'agent' && appSessionId !== null && pageOpen(useLayout.getState())) useLayout.getState().goTo(appSessionId);
  const layout = useLayout.getState();
  const machine = machineFor(appSessionId);
  const key = fileKey(machine, path);
  const doc = documentOf(appSessionId, key);
  const keeps = options.keep === true || options.apart === true; // the opener's own keep
  const placement = placeOpen(layout, { appSessionId, path, main: options.main ?? false, keep: keeps, apart: options.apart === true });
  const agent = options.asked === 'agent';
  if (placement.to === 'file') {
    layout.openTab({ kind: 'file', path, line, appSessionId, machine });
    // U6e (decision 19): the agent's show of a main tab of the file reads nothing new where it draws the tab again, and
    // where the view must read fresh bytes (no entry, or the tab now another session's) it reads them as the agent's
    if (!agent) useViewer.getState().revisit(doc, appSessionId);
    else if (appSessionId !== null) useViewer.getState().agentShowed(doc, appSessionId);
    return { surface: surfaceOf(appSessionId, key), tabId: key };
  }
  const session = appSessionId!;
  const params = (preview: boolean, marked: boolean): FilesTabParams => ({ file: path, line, ...(preview ? { preview: true as const } : {}), ...(marked ? { agent: true as const } : {}), ...heldMachine(session) });
  // The branch review's fourth finding: a file whose one entry has unsaved edits or a save under way (made beside another
  // chat) opens kept, as its first edit keeps a preview: a preview of it could be replaced with no close question. U6e:
  // such a keep is no person's act, so it leaves the agent's mark; only the opener's own keep removes it
  const entry = useViewer.getState().entries.get(doc);
  const kept = keeps || entry?.dirty === true || entry?.saving === true;
  let tabId: string;
  let mark = agent && !keeps; // the mark the tab holds after the open
  if (placement.tabId === null) {
    tabId = panelHost.addTool(FILES_TOOL_ID, { appSessionId: session, params: params(!kept, mark), asked: options.asked });
  } else {
    // a reused tab is the preview unless kept; a selected one stays what it was, unless the opener keeps it. U6e: a reused
    // tab takes the agent's mark with the agent's open; a selected one keeps the mark it has from the agent's show, and
    // loses it with a person's open or a keep
    const held = fileOfTab(layout.panelParams[placement.tabId]);
    const preview = placement.how === 'reuse' ? !kept : held?.preview === true && !kept && placement.how !== 'move'; // a move keeps the tab
    mark = agent && !keeps && (placement.how === 'reuse' || held?.agent === true);
    layout.setPanelParams(placement.tabId, params(preview, mark));
    tabId = placement.tabId;
    if (placement.how === 'move') layout.moveTo(tabId, { place: 'main' }, session);
    panelHost.selectTab(tabId); // in its session's space, which is not brought forward (Binding 6)
    if (agent && placement.how === 'select') {
      useViewer.getState().agentShowed(doc, session); // U6e: the tab the session has, read as it is; fresh bytes read as the agent's
      return { surface: surfaceOf(session, tabId), tabId };
    }
  }
  useViewer.getState().revisit(doc, appSessionId, mark);
  landedIn(session);
  return { surface: surfaceOf(session, tabId), tabId };
}

// U6e (decision 19): a person's act on a file's tab beside the chat (a click on it, its move into the other group) is the
// person's open of the file: the agent's mark goes from the tab and from its entry, and the file is read again as the
// person's (`revisit`).
export function personsOpenBeside(tabId: string): void {
  const side = sideFileOf(tabId);
  if (side === null) return;
  const { appSessionId, held, key } = side;
  if (held.agent) useLayout.getState().setPanelParams(tabId, { file: held.file, line: held.line, ...(held.preview ? { preview: true as const } : {}), ...(held.machine !== undefined && { machine: held.machine }) });
  useViewer.getState().revisit(key, appSessionId);
}

const surfaceOf = (appSessionId: AppSessionId | null, tabId: string): Opened['surface'] => placeOfTab(useLayout.getState(), appSessionId ?? HOME, tabId) ?? 'main';

// Tests: forget the opens kept for the layout, and their waits.
export function resetKeptOpens(): void {
  for (const open of kept) if (open.timer !== undefined) clearTimeout(open.timer);
  kept = [];
}

// The session a turn belongs to, for a call outside a click: the transcript store key whose state holds the turn, the
// session's own (`<appSessionId>`) or a child agent's (`<appSessionId>:<agentId>`), when the session is known.
function sessionOfTurn(turnId: TurnId): AppSessionId | null {
  const { entries } = useTranscriptStore.getState();
  for (const key of Object.keys(entries)) {
    if (!entries[key].state.turns.has(turnId)) continue;
    const candidates = (key.includes(':') ? [key, key.slice(0, key.indexOf(':'))] : [key]) as AppSessionId[];
    const found = candidates.find((id) => heldRecord(id) !== null);
    if (found) return found;
  }
  return null;
}

// The transcript's callbacks C8c supplies (K3), registered through C6's `registerTranscriptActions` from App.tsx's C8c
// block: a receipt's "Review changes" (and a file row of it) opens Review on the turn, a path chip opens the viewer (a
// path link's ⌘-click in the main area: UX wave U6b-1). UX wave U6b-4c (decision 9): a subagent's row opens with its agent's
// id (its transcript's mount adds it), the source of a follow. The owner, 2026-12-01 (U6b-1's Decision Log 27): a file a
// person opens from the transcript (a path link, a Read or Edit chip, a prompt's anchor chip) opens as a kept tab of its
// own (`apart`), so the file in the preview tab stays beside the chat.
export const codeTranscriptActions: Pick<TranscriptActions, 'reviewChanges' | 'openFile' | 'readPicture'> = {
  readPicture,
  reviewChanges(turnId, path, rowSession) {
    // The focused pane may have changed since the summary opened. The turn alone is
    // ambiguous across forks; prefer the session whose transcript supplied it.
    const appSessionId = rowSession ?? shownSession() ?? sessionOfTurn(turnId);
    if (appSessionId === null) return;
    panelHost.addTool('review', { appSessionId, params: { scope: 'turn', turnId, ...(path ? { path } : {}) } });
  },
  openFile: (path, line, appSessionId, options) =>
    void openFile(appSessionId ?? shownSession(), path, line, { main: options?.main === true, apart: true, ...(options?.agent !== undefined && { from: { agent: options.agent, ...(options.conversation !== undefined && { engineSessionId: options.conversation }) } }) }),
};
