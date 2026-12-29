// The editor's registrations (E5 execution document, Interfaces *The close guard and the action*): C5's close guard for
// `file` tabs, which closes a clean tab at once and asks about a dirty one (Save closes it only when the save answered
// `ok` and left the entry clean: the sheet closes on submit, so typing during the write stays in the document and keeps
// the tab, as a conflict keeps it showing the disk's version and an error its message). A dirty tab already in the
// merge view is never saved here: a save from it sends the hash the merge shows, so the sheet's default button would
// write the unresolved document over the disk's change; the guard keeps the tab and brings it to the front instead, for
// the owner to resolve, Reload or Keep mine there. And `file.save` (⌘S, File › Save file), which saves the focused
// pane's active tab when it is a file tab and does nothing otherwise. E11: `file.commentLine` (Comment on this line)
// opens the comment composer for that tab's cursor line, likewise.
//
// UX wave U6b-1 (docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, M2; R4, sequence 2): the question
// is asked by the file's key (`closeGuardOf`), for a file beside the chat in the same words as for a main file tab, and
// the two actions act on the file whose viewer holds the keyboard before the main tab on screen (`focusedFile`).
import type { AppSessionId } from '@shared/graph/ids';
import type { TabRef } from '@shared/ipc/schema/layout';
import type { MachineRef } from '@shared/machine/ref';
import { registerAction, registerCloseGuard } from '../../../keymap/actions-runtime';
import { pageOpen, tabOnScreen, useLayout } from '../../../stores/layout';
import { commentOnCursorLine } from '../anchor/anchor'; // E11
import { connectOpenFile } from '../files/open-chosen'; // UX wave U6e: File › Open File… (⌘O)
import { connectGoToFile } from '../files/finder'; // UX wave U6b-3b: Go › Go to file (⌘P)
import { documentOf, fileKey, heldFiles, shownElsewhere, type SideFilesViewer } from '../files/tabs';
import { keyOfDocument, showWaiting, useDocuments } from '../files/documents';
import { registerRemovalAsk, type RemovalAnswer } from '../../../shell/removal';
import { HOME, sessionOfSpace, shownKey, sideInView } from '../../../stores/spaces';
import { useViewer } from '../viewer/viewer-store';
import { askClose } from './EditorDialogs';

const basename = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path;

// Where a file is being closed: `reveal` brings it into view when the merge view vetoes the close, and `holds` says
// whether that place still holds the file once the person has answered.
export interface CloseSite {
  reveal(): void;
  holds(): boolean;
}

// The file's main tab: brought to the front on a veto, and answered as it always was.
const mainTabSite = (tabId: string): CloseSite => ({ reveal: () => useLayout.getState().activateTab(tabId), holds: () => true });

// The close question, by the document (`documentOf`). An answer that comes back to a place no longer holding the file (it moved
// while the question was open) changes nothing: what holds the file now keeps it, edits and all (sequence 2).
// UX wave U6e (the panel's finding 3): the merge view's veto guards a Save that would write the unresolved document; an
// entry whose latest admission locks it is never saved, so its question is asked as any dirty tab's, and Don't save is
// its way out (the question offers no Save while the lock stands: `EditorDialogs`).
const vetoed = (entry: { theirs: { view: string } | null; locked: unknown } | undefined) => entry?.theirs?.view === 'merge' && entry.locked === null;

export async function closeGuardOf(key: string, site: CloseSite = mainTabSite(keyOfDocument(key))): Promise<boolean> {
  const entry = useViewer.getState().entries.get(key);
  if (!entry?.dirty) return true;
  if (vetoed(entry)) {
    site.reveal();
    return false;
  }
  const choice = await askClose(key, basename(entry.path));
  if (choice === 'cancel' || !site.holds()) return false;
  // A save under way while the question was open can have settled as a conflict: the merge view's veto holds after the
  // answer too, so neither answer writes the unresolved document over the disk's change nor drops it unresolved.
  if (vetoed(useViewer.getState().entries.get(key))) {
    site.reveal();
    return false;
  }
  if (choice === 'discard') return true;
  if ((await useViewer.getState().save(key)) !== 'ok') return false;
  return !useViewer.getState().entries.get(key)?.dirty;
}

// Another tab that shows the file, in this space or another, keeps the same document: this one closes unasked.
async function guardFileClose(ref: TabRef): Promise<boolean> {
  if (ref.kind !== 'file') return true;
  const space = shownKey(useLayout.getState());
  const key = documentOf(sessionOfSpace(space), ref.id);
  if (!shownElsewhere(key, { space, tabId: ref.id }) && !(await closeGuardOf(key, mainTabSite(ref.id)))) return false;
  return space !== HOME || !showWaiting(ref.id); // another session's text of the path is still to be settled: the tab shows it
}

// R4: the file whose viewer holds the keyboard (a file beside the chat while its tab is visible, registered by its body;
// a main file tab is then the focused pane's tab on screen, since C5's Pane takes the focus on focus-in), else the main
// tab on screen when it is a file; none behind a page (UX wave U7b, §N: `tabOnScreen`, and for the side column the
// body's `visible`). A main file tab moved to the right sidebar is asked by its view's own mark (`data-key`), while it is
// in view there.
const sideFiles = new Map<Element, string>();

export function registerSideFile(body: Element, key: string): () => void {
  sideFiles.set(body, key);
  return () => {
    if (sideFiles.get(body) === key) sideFiles.delete(body);
  };
}

/** The document of the file that holds the keyboard. */
export function focusedFile(): string | null {
  const active = document.activeElement;
  if (active) for (const [body, key] of sideFiles) if (body.contains(active)) return key;
  const state = useLayout.getState();
  const held = active?.closest<HTMLElement>('[data-file-keyboard]')?.dataset.key;
  if (held !== undefined && !pageOpen(state) && sideInView(state).some((tab) => tab.kind === 'file' && tab.id === held)) return documentOf(state.shown, held);
  const tab = tabOnScreen(state);
  return tab?.kind === 'file' ? documentOf(state.shown, tab.id) : null;
}

function saveFocusedFile(): void {
  const key = focusedFile();
  if (key !== null) void useViewer.getState().save(key);
}

function commentOnFocusedLine(): void {
  const key = focusedFile();
  if (key !== null) commentOnCursorLine(key);
}

// What the side tabs' one subscriber (`files/tabs.ts`, sequence 6) asks of the viewer, which that module does not
// import: the prune; whether a file is unsaved (edits not yet saved, or a save under way); and a file's first edit (its
// entry turning dirty), which keeps the preview tab that holds it. RW9 F3: a tab whose file turns out to be one with
// unsaved text beside another chat shows that text from then on, and is kept as well.
export const sideFilesViewer: SideFilesViewer = {
  prune: () => useViewer.getState().prune(),
  unsaved: (key) => {
    const entry = useViewer.getState().entries.get(key);
    return entry !== undefined && (entry.dirty || entry.saving);
  },
  leaveSession: (key, from, to) => useViewer.getState().leaveSession(key, from, to),
  edited: (listener) => {
    const offs = [
      useViewer.subscribe((state, previous) => {
        if (state.entries === previous.entries) return;
        for (const [key, entry] of state.entries) if (entry.dirty && !previous.entries.get(key)?.dirty) listener(key);
      }),
      useDocuments.subscribe(({ shown }, { shown: before }) => {
        for (const id of new Set([...shown].filter(([place, id]) => before.get(place) !== id).map(([, id]) => id))) if (sideFilesViewer.unsaved(id)) listener(id);
      }),
    ];
    return () => offs.forEach((off) => off());
  },
};

// A file's edits before its session is removed, asked about as its tab's close asks, unless another space shows the file
// and keeps them. A merge view's veto brings the file into view in its session's space.
function askFile(tab: TabRef, session: AppSessionId): Promise<RemovalAnswer> | null {
  const find = () => heldFiles(useLayout.getState()).find((file) => file.space === session && file.tabId === tab.id);
  const held = find();
  if (held === undefined) return null;
  if (shownElsewhere(held.key, held)) return Promise.resolve('go');
  const reveal = () => {
    useLayout.getState().goTo(session);
    useLayout.getState().revealTab(session, tab.id);
  };
  return closeGuardOf(held.key, { reveal, holds: () => find()?.key === held.key }).then((gone) =>
    !gone ? 'stay' : useViewer.getState().entries.get(held.key)?.dirty ? 'drop' : 'go',
  );
}

/**
 * The files with unsaved edits under a folder that is about to go, each asked about as its tab's close asks. `saved`: one was
 * written, so the folder is not what it was when the person chose to remove it.
 */
export async function askFilesUnder(machine: MachineRef, folders: readonly string[]): Promise<'stay' | 'go' | 'saved'> {
  let saved = false;
  for (const { tabId: key, path, dirty } of [...useViewer.getState().entries.values()]) {
    if (!dirty || keyOfDocument(key) !== fileKey(machine, path) || !folders.some((folder) => path.startsWith(folder.endsWith('/') ? folder : `${folder}/`))) continue;
    const at = () => heldFiles(useLayout.getState()).find((file) => file.key === key);
    const reveal = () => {
      const held = at();
      if (held === undefined) return;
      useLayout.getState().goTo(sessionOfSpace(held.space));
      useLayout.getState().revealTab(sessionOfSpace(held.space), held.tabId);
    };
    if (!(await closeGuardOf(key, { reveal, holds: () => at() !== undefined }))) return 'stay';
    saved ||= !useViewer.getState().entries.get(key)?.dirty;
  }
  return saved ? 'saved' : 'go';
}

export function registerEditor(): () => void {
  const offs = [
    registerCloseGuard('file', guardFileClose),
    registerRemovalAsk(askFile),
    registerAction('file.save', saveFocusedFile),
    registerAction('file.commentLine', commentOnFocusedLine),
    connectOpenFile(),
    connectGoToFile(), // UX wave U6b-3b (decision 11)
  ];
  return () => offs.forEach((off) => off());
}
