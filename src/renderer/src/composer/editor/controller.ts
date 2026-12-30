// The editor's behaviour over its Tiptap instance (C7 execution document, M3), kept out of React's render: the keys, the
// draft's restore and debounced write, history navigation, pasted and dropped files, the prefill intake, submission,
// and the imperative handle the Composer drives. One controller per mounted Editor, created once; the component hands
// it the latest props after every render, so the handlers Tiptap captured at creation always act on the current ones.
import { closeHistory } from '@tiptap/pm/history';
import type { Node as DocNode } from '@tiptap/pm/model';
import { AllSelection, EditorState, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { Editor as TiptapEditor } from '@tiptap/react';
import type { HistoryEntry } from '@shared/composer/history-entry';
import type { TextRun } from '@shared/engine/surface';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { PickedFile } from '@shared/ipc/schema/layout';
import type { Draft } from '@shared/ipc/schema/session';
import { EMPTY_CATALOG, type SessionCatalog } from '../../stores/catalog';
import { checkKept, draftHeldAs, draftIsKept, draftStandsApart, draftUnanswered, keepsFilesHere, loadRemoteDraft, saveRemoteDraft, saveRemoteDraftOnce, tookRemoteDraft } from '../../lane-b/remote-drafts';
import { isRemoteLaneA, remoteMachineName } from '../../lane-a/remote-session';
import { isOverRl2, isRemoteLaneB } from '../../lane-b/remote-session';
import { drainComposerAttachments, memoryTargetOf, setMemoryTarget, requestChipWidget, takePrefill, useComposerStore, type AttachOptions, type Prefill } from '../../stores/composer';
import { toast } from '../../stores/notices';
import type { Capability } from '../../session/controls/types';
import { LANE_A_WORDS } from '../../session/controls/lane-a';
import type { PressedBox } from '../../intents/press'; // RW6
import { draftGone, holdsInPart, recordOfDraft } from '../../stores/intents'; // RW6
import { useTranscriptStore } from '../../transcript';
import { overlayHolding } from '../frame/close-focus';
import { popupTakesKeys, refreshPopupFolders } from '../mentions/popup';
import { slashWidget } from '../mentions/widgets';
import { openWidgetDialog } from '../WidgetDialog'; // W3 (C6)
import { downscaleImage, fileBase64, imageRefusal, markPersisted } from './attachments';
import { atomId, attachmentsOf, docOf, emptyDoc, hardBreak, isMultiline, MENTION, mentionNode, paragraph, textNode, type Attachment, type ComposerDoc } from './doc';
import { closeInterim, dictationStart, inlineFragment, interimOf, needsLeadingSpace, openInterim, replaceInterim, settleFinal, syncSelectionFromDOM } from './dictation-plugin'; // E9
import { clearLineDraft } from './line-draft'; // RW6
import { createDraftWriter, docOfDraft, draftOf, hasWords, isEmptyDoc, leaveWritten, registerLiveDraft, rememberingRemoteDrafts, type DraftWriter } from './drafts';
import type { EditorEnv } from './env';
import { closeSuggestions, suggesting } from './extensions';
import { awaitStored, boxTook, forgetReaders, forgetWords, holdsWordsHere, isAwaited, isStage, leaveReturned, leaveWords, stopWaiting, takeLeft, takeReturned, type Returned, type WaitingBox } from './late-draft';
import { findMatch, historyNavigation, matchPlace, recallDoc, recallEntries, recallLine, recallText, searchKeyOf, searchLine, type HistoryNav, type Recall } from './history';
import { flatten, offsetAt, posAt } from '../live-edit/flat'; // mod client repair, U4
import { LiveEdits } from '../live-edit/live-edit';
import { painted } from '../live-edit/paint';
import { classifyFile, classifyText, mentionPath, pathRefusal, type FileAction } from './paste';
import { holdsBlock, pastedBlock, type AttachedBlock } from './pasted-block'; // UX wave U6b-5a
import { UNREAD, type Unread } from './unread'; // UX wave U6b-5a
import { classifyRemoteFile, PICKED_BY_PATH } from './remote-uploads'; // P5 O7 M4
import { mentionLabel, prefillToDoc } from './recall';
import { modeOf, plainTextOf, serializeDraft, type Serialized } from './serialize';
import { FOLLOW_UP_PLACEHOLDER, TASK_PLACEHOLDER } from '../copy';
import { onHistoryAppended, submitSerialized } from './submit';

// Where the draft lives: C4's `session.drafts.*` by default; C10's intent on an unstarted session (M4 passes it).
export interface DraftPort {
  load(): Promise<Draft | null | Unread>; // UX wave U6b-5a: `UNREAD`, a store that could not be read (restored as none)
  // UX wave U4a (decision 13; Interfaces D): `replaces`, when given, names what the save replaces (a take-back's settle
  // form, which the writer names until one save is acknowledged); the answer is whether the store took it
  save(draft: Draft | null, replaces?: string | null): Promise<boolean>;
  // RW6: the loaded draft was taken into a box, whose saves start from it (null: none kept). A load that no box takes in
  // (one passed over for a send, one a prefill stands for) moves nothing.
  took?(loaded: Draft | null): void;
  // Whether an accepted submission clears the stored draft (C4's drafts: yes). C10's intent while unstarted: no, the
  // accepted first message is C10's to hold and the intent refuses a patch while its start runs (M4).
  clearsOnSend?(): boolean;
  // A New chat can still hold the only copy of a first message’s files after the link was cut.
  whole?(doc: ComposerDoc): boolean;
}

// P3-G: `separated` text (Mark-up's label) gets a space before it when it would otherwise join the text before the caret
// (a word or a chip), and none at the start of a line, after whitespace or after a line break (dictation's rule).
export interface InsertOptions {
  separated?: boolean;
  end?: boolean; // after all that is written, on lines of its own, wherever the caret is
}

// A submission is asked for one way (W10): Enter and ⌘Enter, and the Composer's Send, reach the caller's `onSubmit`
// through the same path, which decides what it does (while a turn runs the Composer makes it a `next` steer). UX wave
// U4a (l3-input-03): ⌘Enter names `when: 'after'`, which keeps the message for after a running turn.
export interface EditorHandle {
  focus(): void;
  submit(when?: 'after'): void; // the submit control: as a key would (refused while one is in flight)
  insertText(text: string, options?: InsertOptions): void; // at the caret, the one it left when not focused, else at the end (C11's insertComposerText)
  doc(): ComposerDoc;
  serialize(): Serialized;
  clear(): void;
  removeAttachment(id: string): void;
  attachPicked(files: PickedFile[] | Promise<PickedFile[]>, canAddDirectory?: boolean): Promise<void>; // `layout.pickFiles`'s answer: bytes attach, a path is mentioned
  // P3-G (§D4.3): as a drop of the files at the caret, once the stored draft is restored (Mark-up's Add to chat, the
  // composer store's attachment queue); whether the editor took them (false while busy, once unmounted, or once the
  // options' `signal` aborted, nothing added then)
  attachFiles(files: File[], options?: AttachOptions): Promise<boolean>;
  addReference(label: string, text: string): boolean;
  restored(): Promise<void>; // P5 O7 M4: settles once this mount's stored draft is restored (or found empty)
  openSlash(): void; // the "+" menu's Slash commands: the palette at `/`
  openWidget(name: string, args?: string): boolean; // whether a widget is registered for the name (C11: `args`, default '')
  // R2: the engine's prompt requests on a plugin's behalf: the box as it stands (its text as sent, and the
  // caret in it), a fill (`replace` the draft, `append` after it, `insert` at
  // the caret), and the placeholder redrawn after the suggestion changed
  promptBox(): { text: string; cursor: number };
  fill(text: string, mode: 'replace' | 'append' | 'insert', dress?: { cursor?: number; runs?: readonly TextRun[] }): boolean; // false while the draft is locked or disabled
  refreshPlaceholder(): void;
  // UX wave U4a (M3; Interfaces F): an empty box takes the document, the caret at its end; false, and nothing changed,
  // when the box holds text or a submission is in flight (the composer refuses it while a card holds the box)
  load(doc: ComposerDoc): boolean;
  replaceDoc(doc: ComposerDoc | null): void; // after a take-back's settle answered stale: what is kept, in place of this copy
  settleWith(replaces: string, taken: () => void): void; // a take-back's settle form, which the writer names until a save of it is acknowledged (`taken`)
  clearSettle(): void; // the take-back settled otherwise: the writer names the form no more
  // E9: a dictation's words at the caret (Design §7); null while busy or disabled. `onEnded` fires once when the editor
  // ends the sink itself (an edit inside the words, a submission, a replaced document, disabled, unmounted, or
  // `settleDictation`); the sink's own `final` and `cancel` do not fire it.
  beginDictation(onEnded: () => void): DictationSink | null;
  settleDictation(): void; // the interim words become ordinary text where they stand and the sink ends (a card covered the box)
  // UX wave U6b-5a (decisions 8 and 30; Interfaces §C): an attached block, once this mount's draft is restored. 'present'
  // when the document holds a block of its id, or a send of the session holding one was accepted while it waited
  // (nothing changes); else one block, at the caret the editor left (the
  // keyboard with it, the caret after the block) or at the end (the caret, any selection and the keyboard untouched),
  // never over a selection (Decision Log 14 (iv)). After the restore (the branch panel's fix wave): 'unread' when the
  // restore could not read the store and nothing this mount saved has been taken since; 'held' when `held` says the box is
  // another's (a take-back in hand); a caret insertion becomes one at the end, saved at once, when `keyboard` says the box
  // can no longer take the keyboard. 'busy': a submission is in flight. 'closed':
  // the editor takes no typing. 'gone': it unmounted meanwhile. Nothing changes in those three. With `save`, the pending
  // write is dropped and the draft saved now through the port: 'taken' when the port answered true, 'unsaved' when not.
  // `signal`: its asker gave up (the hand-over ended); a wait on the restore then ends 'gone', as an unmount ends it.
  attachPasted(block: AttachedBlock, options: EditorAttachOptions): Promise<EditorAttach>;
}

export type EditorAttach = 'taken' | 'present' | 'unsaved' | 'unread' | 'held' | 'busy' | 'closed' | 'gone';
export interface EditorAttachOptions { at: 'caret' | 'end'; save: boolean; signal?: AbortSignal; held?: () => boolean; keyboard?: () => boolean }

// E9: what one capture writes through; every method is a no-op once the sink ended.
export interface DictationSink {
  partial(text: string): void;
  final(text: string): void;
  cancel(): void;
}

// What the controller reads from the component, refreshed after every render.
export interface ControllerInputs {
  appSessionId: AppSessionId;
  cwd: string;
  additionalDirectories: readonly string[];
  sessionId: string | null;
  disabled: string | null;
  catalog: SessionCatalog;
  widgets: ReadonlySet<string>;
  hasTranscript: boolean; // the session's transcript draws rows: its empty box asks for a follow-up
  onSubmit?(s: Serialized, when?: 'after'): Promise<Submitted>;
  onPrefill?(prefill: Prefill): void;
  onDocChange?(doc: ComposerDoc): void;
  onEdit?(doc: ComposerDoc): void; // ticket 851, M3: a change the person made (typed, pasted, a prefill), never a load or a clear
  onEscape?(): boolean;
  onRestore?(doc: ComposerDoc): void; // a draft was restored into the editor
  suggestion?: string | null; // R2: a plugin's suggested prompt, the empty box's placeholder; Tab takes it
  onSuggestionTaken?(): void;
  placeholder?: string | null; // UX wave U4a: the empty box's words while a turn runs; a plugin's suggestion still wins
  // UX wave U4a M3 (l3-input-04): ↑ in an empty box, not recalling: true when the composer took the key (a take-back began,
  // or was refused with its sentence); false lets history walk
  onTakeBack?(): boolean;
  // UX wave U4a M3 (decision 13, step 5): a restored draft that is a take-back's stage is handed over, not loaded
  onStage?(draft: Draft): void;
  uploadsTo?: string | null; // a remote destination never takes a local file by path
  terminalMedia?: Capability; // a terminal there takes only image and PDF blocks, never lane B's generic uploads
  // P5 O7 M4 (fix wave 1): whether the @-menu offers this Mac's files (false: the chat is to start on another machine,
  // where none of them can be read)
  searchesFiles?: boolean;
  marksPress?: boolean; // RW8: what becomes of a message is a round trip away: the box shows it leaving, and takes typing meanwhile
  tellsMods?: boolean; // mod client repair, U4: the session's message box, whose edits its mods hear (`prompt.edit`)
}

// The component's state the controller sets.
// P5 O7 M4: what a file becomes for this composer: classifyFile's here, remote-uploads.ts's for another machine
type DropAction = FileAction | { kind: 'upload' };

// Only the local classifier's byte attachments, with the same type and size limits. A local path
// doesn't identify anything there; nor does a terminal understand a generic upload.
function terminalFile(file: Pick<File, 'name' | 'type' | 'size'>): FileAction {
  return file.type.startsWith('image/') || file.type === 'application/pdf'
    ? classifyFile(file, '')
    : { kind: 'refused', reason: LANE_A_WORDS.otherContent };
}
export interface ControllerView {
  setMode(mode: Serialized['mode']): void;
  setBusy(busy: boolean): void;
  setHistory(line: string | null): void; // UX wave U4a M6: the line under the text while recalling or searching, else null
  setLeaving(words: LeavingWords | null): void; // RW8
}

/** RW8: a likeness of the words on their way, which the box shows while it is already empty for what is typed next. */
export interface LeavingWords {
  likeness: HTMLElement;
  scrollTop: number;
  typing: boolean; // they have been on their way for long, and there is something typed to show under them
}
/** RW8: what is typed behind words on their way stays unseen for this long: by then they are gone or their line stands. */
const TYPING_SHOWN_AFTER_MS = 500;

/**
 * What became of a submission: accepted (the box empties, its draft goes), not (the words stay), or, RW6, `line`: the
 * message's line has the words (../../intents/press.ts), so the box empties and the stored draft stays theirs.
 */
export type Submitted = boolean | 'line';
/** RW6: the stored version a message's words are, or are about to be, and whether the store has answered that it keeps them whole. */
export type SentDraft = { version: string; stored: boolean };

const HISTORY_LIMIT = 200;
export const warn = (text: string): void => void toast({ level: 'warning', text, actions: [], dismissible: true });

// E3 start: the composer's refusals of a `/btw` draft it will not ask (submit below)
const BTW_UNAVAILABLE = 'Side questions are not available here';
const BTW_TEXT_ONLY = 'Side questions take text only; remove the attachment';
// E3 end

// C4's drafts, which need the session's index record: a session the index does not hold has no draft to restore, and
// its writes fail. RW6: through the session's one queue (../../lane-b/remote-drafts.ts), since an owner's other device
// writes this row too; a save's answer is its own.
export function ipcDrafts(client: MawsBridge, appSessionId: AppSessionId): DraftPort {
  return {
    load: () => loadRemoteDraft(client, appSessionId, () => null),
    took: (loaded) => tookRemoteDraft(appSessionId, loaded),
    save: async (draft, replaces) => {
      if (replaces == null) return saveRemoteDraft(client, appSessionId, draft, () => {});
      const result = await saveRemoteDraftOnce(client, appSessionId, draft, replaces);
      return !('withheld' in result) && result.ok;
    },
  };
}

/** The session's stored draft, on whichever machine keeps it, for a caller with no box. */
export const sessionDrafts = (client: MawsBridge, appSessionId: AppSessionId): DraftPort =>
  rememberingRemoteDrafts(ipcDrafts(client, appSessionId), appSessionId, () => isOverRl2(appSessionId), client);

// Nothing holds the keyboard: the page's body has it (or no element does).
const focusIsOnThePage = () => document.activeElement === null || document.activeElement === document.body;
// R2: plain text as a document (one paragraph a line) and as inline content (lines joined by hard breaks).
const textDoc = (text: string): ComposerDoc => docOf(text.split('\n').map((line) => paragraph(...(line ? [textNode(line)] : []))));
const inlineContent = (text: string) => text.split('\n').flatMap((line, i) => [...(i > 0 ? [hardBreak()] : []), ...(line ? [textNode(line)] : [])]);

/** RW6: words given back during a composition wait for its end, looked for this often. */
const COMPOSING_RETRY_MS = 100;

// C11 start: how long Enter on a typed `/<widget> <args>` waits for the widget to decide before opening it
export const TYPED_DECIDE_MS = 300;
// C11 end

// A pending submission belongs to the session, not the mounted tab. A remount joins its outcome and locked document;
// only the initiating flight writes the stored draft, even if no editor remains mounted.
// `takenIn`: the box had taken in the stored draft, so the message holds it.
// `draft`: the stored version its words go by (RW6).
interface Submission { doc: ComposerDoc; done: Promise<boolean>; takenIn: boolean; draft: SentDraft | null }
const submissions = new Map<AppSessionId, Submission>();
/** A page reload (tests): the new page holds no submission of the old one's, whose answer it never sees. */
export const forgetSubmissions = (): void => {
  submissions.clear();
  forgetReaders();
};
/** RW6: the stored version the words of the session's submission in flight go by, or null. */
export const sentDraftOf = (appSessionId: AppSessionId): SentDraft | null => submissions.get(appSessionId)?.draft ?? null;

// RW6: the open box of each session, which takes back the words of a message that did not go
const boxes = new Map<AppSessionId, EditorController>();
/**
 * The words of a message the person took back (Cancel, Edit), or that a card holds, into the session's box, before what
 * was typed since. With no box open they are its stored draft: where `draft`, the version they went by, is kept there
 * still, nothing changes. Settles once a box has them, or the session's store has answered that it does; it may never.
 */
export function giveBackWords(client: MawsBridge, appSessionId: AppSessionId, doc: ComposerDoc, draft: string | null, less = false): Promise<void> {
  // `less`: that draft holds the message's files too, which are in the session, so it is not what comes back
  const cleared = less && draft !== null ? clearLineDraft(client, appSessionId, draft) : null;
  let taken!: () => void;
  const kept = new Promise<void>((resolve) => (taken = resolve));
  const returned: Returned = { doc, draft: cleared === null ? draft : null, taken };
  const box = boxes.get(appSessionId);
  if (box !== undefined) return (box.putBack(returned), kept);
  const leave = () => leaveReturned(appSessionId, sessionDrafts(client, appSessionId), returned);
  if (cleared === null) leave();
  else void cleared.then(leave); // no box shows them: they are saved before whatever draft is read, which must not be that one
  return kept;
}
/** RW9 F6: how often it is looked whether a session's words are stored. */
export const STORED_LOOK_MS = 250;
/** RW9 F6: settles once the session's store has answered that it has all that stands in its box, or was given back to it, every file too. */
export async function untilStored(appSessionId: AppSessionId): Promise<void> {
  const stored = () => (boxes.get(appSessionId)?.handedOver() ?? !holdsWordsHere(appSessionId)) && !draftUnanswered(appSessionId) && !keepsFilesHere(appSessionId);
  while (!stored()) await new Promise((resolve) => setTimeout(resolve, STORED_LOOK_MS));
}
/** Another person is signed in: what was given back for these sessions and is in no box yet is not theirs. */
export function forgetGivenBack(which: (id: AppSessionId) => boolean): void {
  for (const [id, box] of boxes) if (which(id)) box.dropReturned();
  forgetWords(which);
}
/**
 * The words of a message a card held, out of the box they came back to, now that they have gone: `theirs` says whether a
 * document given back is that message. False: they are not there as they came back.
 */
export const takeOutReturned = (appSessionId: AppSessionId, theirs: (doc: ComposerDoc) => boolean): boolean => boxes.get(appSessionId)?.takeOut(theirs) ?? false;
/** RW6: the session's box as a message of its goes (../../intents/press.ts). */
export const boxOf = (client: MawsBridge, appSessionId: AppSessionId, doc: ComposerDoc, draft: string | null): PressedBox => ({
  back: () => void giveBackWords(client, appSessionId, doc, draft),
});
/**
 * UX wave U6b-5a (S1; Interfaces §C): the session's send in flight, whether or not a composer is still mounted for it;
 * it settles once the send has, after the controller handed over the send's own write of the draft (a clear when it was
 * accepted, the text back when it was refused), true when it was accepted. Null: none.
 */
export const submissionOf = (appSessionId: AppSessionId): Promise<boolean> | null => submissions.get(appSessionId)?.done ?? null;
// UX wave U6b-5a (S1; Decision Log 14 (ii)): who hears each accepted send's document, by session
const sendWatchers = new Map<AppSessionId, Set<(doc: ComposerDoc) => void>>();
/**
 * UX wave U6b-5a (S1; Decision Log 14 (ii)): `heard` is told the document of each send of the session accepted from now
 * on, before its submission settles, so a hand-over knows a block it handed went with a message. Returns the unwatch.
 */
export function watchAcceptedSends(appSessionId: AppSessionId, heard: (doc: ComposerDoc) => void): () => void {
  const watchers = sendWatchers.get(appSessionId) ?? new Set();
  sendWatchers.set(appSessionId, watchers.add(heard));
  return () => {
    watchers.delete(heard);
    if (watchers.size === 0 && sendWatchers.get(appSessionId) === watchers) sendWatchers.delete(appSessionId);
  };
}

// E9: the open dictation sink's bookkeeping.
interface Dictation { ended: boolean; onEnded(): void }

export class EditorController {
  private inputs: ControllerInputs;
  private editor: TiptapEditor | null = null;
  private readonly writer: DraftWriter;
  private silent = false;
  private replacing = false; // ticket 851, M3's review (finding 10): a setDoc's two transactions tell no edit of their own
  private busy = false;
  // RW8: the words on their way, and the box as they left it, while the box itself has what was typed since
  private aside: { flight: Submission; state: EditorState; nav: HistoryNav } | null = null;
  private loaded = false;
  private restoring: Promise<void> = Promise.resolve(); // P3-G: this mount's draft restoration
  // Whether the box has taken in the stored draft, which may come after the person began (./late-draft.ts); until then no
  // save is made. It goes before what was typed; a document given in its place (a prefill, a clear) stands for it, and it
  // is then not wanted.
  private takenIn = false;
  private stageTold = false;
  private readonly waiting: WaitingBox = { arrive: (loaded) => this.arrive(loaded) };
  private revision = 0; // local edits and submission
  private mountedAt = 0; // the revision this mount began at
  private lifetime = 0;
  private live = false;
  private unread = false; // UX wave U6b-5a: this mount could not read the store
  private readonly leaving = new Set<() => void>(); // UX wave U6b-5a: the waits on a restore that an unmount ends
  private attachmentEpoch = 0;
  private readingBatches = 0;
  private nav: HistoryNav = { index: null, draft: null };
  private recalls: Recall[] = [];
  private listed: HistoryEntry[] = [];
  private historyRead = 0;
  // UX wave U4a M6 (decision 22): Ctrl+R's search, beside the recall and excluding it: what is typed, the match shown
  // (an index into `texts`, the recalls newest first, read when it began; null while the draft shows) and the draft it
  // puts back
  private search: { query: string; at: number | null; texts: string[]; draft: ComposerDoc } | null = null;
  private dictation: Dictation | null = null; // E9: the open sink, if any
  private liveEdits: LiveEdits | null = null; // mod client repair, U4
  // P2-B M6: whether the selection is a caret the human left: the editor lost focus since its document was last set
  // while unfocused. A dialog widget's insertion (C11's insertComposerText, "Use in chat") runs while the dialog holds
  // the keyboard, and lands there, not at the end.
  private caretLeft = false;
  // UX wave U4a M3 (decision 14): what the last fresh Escape answered; its auto-repeats answer the same and reach no one
  private escapeTaken = false;
  // UX wave U4a M3 (decision 13, step 4): a take-back's settle form, named at each save until one is acknowledged
  private settleForm: { replaces: string; taken: () => void } | null = null;
  // RW6: the stored version that holds the words in the box, exactly; null once they changed. `whole`: every file too.
  private storedAs: { version: string; whole: boolean } | null = null;
  private writing: DocNode | null = null; // the document of the writer's pending change
  private returning: Returned[] = []; // words given back while the box could not take them
  private cameBack: ComposerDoc | null = null; // the last it took

  /** The box takes nothing: a message is on its way, and the box still has it. */
  private get locked(): boolean {
    return this.busy && this.aside === null;
  }

  constructor(
    private readonly client: MawsBridge,
    private readonly drafts: DraftPort,
    private readonly view: ControllerView,
    inputs: ControllerInputs,
  ) {
    this.inputs = inputs;
    this.writer = createDraftWriter((draft) => {
      this.noteStored(draft);
      void this.saveDraft(draft);
    }, { whole: (doc) => this.drafts.whole?.(doc) ?? false });
  }

  private change(doc: ComposerDoc): void {
    this.writing = this.editor?.state.doc ?? null;
    this.writer.change(doc);
  }
  private noteStored(draft: Draft | null, holds = this.writing): void {
    const doc = docOfDraft(draft);
    const shown = this.editor?.state.doc;
    // a message recalled or searched for is shown with no edit made: the change written is not of it
    const exact = shown !== undefined && holds !== null && holds.eq(shown);
    this.storedAs = draft === null || doc === null || !this.takenIn || !exact ? null : { version: draft.updatedAt, whole: attachmentsOf(doc).length === attachmentsOf(shown.toJSON() as ComposerDoc).length };
  }

  // The version a message's words go by: the one that holds them, or one they are saved under once the line has them. None
  // where the box's words are not the session's stored draft (an unstarted session's, or a box still waiting for it).
  private sentDraft(): SentDraft | null {
    const { appSessionId } = this.inputs;
    if (!this.takenIn || !(this.drafts.clearsOnSend?.() ?? true) || draftStandsApart(appSessionId)) return null;
    const version = this.storedAs?.version ?? new Date().toISOString();
    const doc = this.editor!.getJSON();
    const whole = this.storedAs?.whole ?? attachmentsOf(docOfDraft(draftOf(doc, version)) ?? doc).length === attachmentsOf(doc).length;
    if (!whole) holdsInPart(version);
    return { version, stored: this.storedAs !== null && whole && draftIsKept(appSessionId, version) };
  }

  // Every save of this mount's draft: one that a take-back left to settle names its settle form until acknowledged. The
  // answer is whether the port took it (UX wave U6b-5a: an attach that saves at once says so).
  private saveDraft(draft: Draft | null): Promise<boolean> {
    if (!this.takenIn) return Promise.resolve(this.hold(draft));
    const form = this.settleForm;
    const saved = form === null ? this.drafts.save(draft) : this.drafts.save(draft, form.replaces).then((taken) => {
      if (taken && this.settleForm === form) {
        this.settleForm = null;
        form.taken();
      }
      return taken;
    });
    return Promise.resolve(saved); // a port of the suites may answer nothing at all
  }

  // A save before the stored draft was taken in: an open box saves what it holds once it has. A closed one's is a send
  // refused after it closed, whose text a box opened since shows, or else is left. A clear says only that what the box
  // held is gone, and none of it was kept.
  private hold(draft: Draft | null): false {
    const doc = docOfDraft(draft);
    const { appSessionId } = this.inputs;
    if (!this.live && doc && !isAwaited(appSessionId)) leaveWords(appSessionId, this.drafts, doc);
    return false;
  }

  // The stored draft read for this box; false: not now, read it again.
  private arrive(loaded: Draft | null | Unread): boolean {
    this.loaded = true;
    this.unread = loaded === UNREAD && !this.takenIn; // UX wave U6b-5a: restored as none, but not known to be none
    if (loaded === UNREAD) return this.takenIn;
    // UX wave U4a M3 (decision 13, step 5): a stage is the take-back's to carry forward, never a draft to load. Words
    // typed before it was found wait until it is settled.
    if (isStage(loaded)) {
      if (this.revision === this.mountedAt) this.hasStored();
      if (!this.stageTold) this.inputs.onStage?.(loaded);
      this.stageTold = true;
      return this.takenIn;
    }
    if (this.takenIn) return true;
    // not over a message being sent, nor one recalled or searched for, nor within a composition
    if (!this.editor || this.busy || this.search !== null || this.nav.index !== null || this.editor.view.composing) return false;
    this.drafts.took?.(loaded);
    const alone = isEmptyDoc(this.editor.getJSON());
    this.takeIn(this.editor, docOfDraft(loaded));
    if (alone) this.noteStored(loaded, this.editor.state.doc);
    this.returning = boxTook(this.inputs.appSessionId, this.returning, loaded);
    this.takeReturned();
    return true;
  }

  /** RW6: words given back to the box, before what was typed since; later, where it can't take them now. */
  putBack(returned: Returned): void {
    this.returning.push(returned);
    if (!this.takenIn && returned.draft !== null) return void awaitStored(this.inputs.appSessionId, this.drafts, this.waiting); // the draft it is reading may hold them
    this.takeReturned();
  }
  /** RW9 F6: hands what stands in the box to its store now; false: it can't take it yet, or not all of it. */
  handedOver(): boolean {
    if (!this.takenIn || this.busy || this.returning.length > 0) return false;
    this.writer.flush();
    return this.editor === null || markPersisted(attachmentsOf(this.editor.getJSON())).every(({ persisted }) => persisted); // what a draft has no room for stays in the box alone
  }
  dropReturned(): void {
    this.returning = [];
  }
  private takeReturned(): void {
    const editor = this.editor;
    const ready = this.returning.filter(({ draft }) => this.takenIn || draft === null);
    if (ready.length === 0 || !this.live || !editor || this.busy) return;
    if (editor.view.composing) return void setTimeout(() => this.takeReturned(), COMPOSING_RETRY_MS);
    this.endSearch();
    this.nav = { index: null, draft: null };
    this.returning = this.returning.filter((returned) => !ready.includes(returned));
    for (const { doc } of ready.reverse()) {
      this.cameBack = doc;
      if (isEmptyDoc(editor.getJSON())) this.setDoc(doc, { silently: true, caret: 'end' });
      else this.insertBefore(editor, doc);
    }
    this.revision += 1;
    this.publishHistory();
    this.change(editor.getJSON());
    for (const { taken } of ready) taken?.();
  }
  /** RW6: the last words that came back, removed where they stand first and unchanged. */
  takeOut(theirs: (doc: ComposerDoc) => boolean): boolean {
    const editor = this.editor;
    const doc = this.cameBack;
    if (!editor || this.busy || doc === null || !theirs(doc)) return false;
    const [now, came] = [editor.state.doc, editor.schema.nodeFromJSON(doc)];
    const untouched = came.childCount <= now.childCount && came.content.content.every((block, i) => block.eq(now.child(i)));
    if (!untouched) return false;
    this.cameBack = null;
    const files = new Set(attachmentsOf(doc).map((file) => file.id));
    const rest = now.content.content.slice(came.childCount).map((block) => block.toJSON() as ComposerDoc);
    this.setDoc(docOf(rest.length > 0 ? rest : [paragraph()], attachmentsOf(editor.getJSON()).filter((file) => !files.has(file.id))), { silently: true, caret: editor.isFocused ? 'end' : null });
    this.revision += 1;
    this.change(editor.getJSON());
    return true;
  }

  /** The box has the stored draft, or a document given in its place: what an earlier box left is no longer all there is. */
  private hasStored(): void {
    this.takenIn = true;
    leaveWritten(this.inputs.appSessionId, null);
  }

  private takeIn(editor: TiptapEditor, stored: ComposerDoc | null): void {
    this.hasStored();
    if (stored && isEmptyDoc(editor.getJSON())) {
      this.setDoc(stored, { silently: true, caret: null });
      this.inputs.onRestore?.(stored);
    } else if (stored) this.insertBefore(editor, stored);
    if (this.revision !== this.mountedAt) this.change(editor.getJSON()); // the saves held meanwhile
  }

  // before the words typed, the caret staying in them, and no step of the person's to undo
  private insertBefore(editor: TiptapEditor, doc: ComposerDoc): void {
    const attachments = [...attachmentsOf(doc), ...attachmentsOf(editor.getJSON())];
    const words = hasWords(doc) ? (doc.content ?? []) : []; // RW9 F6: files alone bring no empty line with them
    this.byApp(() =>
      editor.chain().command(({ commands }) => words.length === 0 || commands.insertContentAt(0, words, { updateSelection: false }))
        .command(({ tr }) => Boolean(tr.setDocAttribute('attachments', attachments).setMeta('addToHistory', false)))
        .run(),
    );
  }

  // The box was given a document in the stored one's place.
  private supersede(): void {
    this.hasStored();
    this.unread = false;
    if (this.returning.length > 0) queueMicrotask(() => this.takeReturned()); // RW6: before the document it was given
  }

  /** UX wave U4a M3: a take-back could not have its settling save acknowledged: this writer names it from now on. */
  settleWith(replaces: string, taken: () => void): void {
    this.settleForm = { replaces, taken };
  }

  /** UX wave U4a M3: what is kept, in place of this mount's copy, after a take-back's settle was answered stale. */
  replaceDoc(doc: ComposerDoc | null): void {
    if (this.busy) return;
    this.revision += 1;
    this.supersede();
    this.writer.cancel(); // the copy it replaces had a write pending: superseded (the panel's finding 1)
    this.setDoc(doc ?? emptyDoc(), { silently: true, caret: null });
  }

  update(inputs: ControllerInputs): void {
    const before = this.inputs.uploadsTo ?? null;
    const hadTranscript = this.inputs.hasTranscript;
    const commandsChanged = this.inputs.catalog !== inputs.catalog || this.inputs.widgets !== inputs.widgets;
    this.inputs = inputs;
    if (this.editor && !this.editor.isDestroyed) refreshPopupFolders(this.editor, inputs);
    // the word cut (C2): the empty box's words follow the transcript appearing (an existing session's history arriving
    // after the editor mounted) or going, which nothing else redraws
    if (hadTranscript !== inputs.hasTranscript && this.editor && !this.editor.isDestroyed) this.editor.view.dispatch(this.editor.state.tr.setMeta('placeholder', true));
    // A late catalogue can change the decoration of a restored command without any typing or draft write.
    else if (commandsChanged && this.editor && !this.editor.isDestroyed && this.editor.state.doc.firstChild?.firstChild?.text?.startsWith('/')) {
      this.editor.view.updateState(this.editor.state);
    }
    // P5 O7 M4 (fix wave 1): the chat is now to run on another machine: a local drop's mention becomes its upload
    const after = inputs.uploadsTo ?? null;
    if (before === null && after !== null && this.heldDrops.size > 0) {
      const converting = this.heldDropsToUploads(after).finally(() => {
        if (this.converting === converting) this.converting = null;
      });
      this.converting = converting;
    }
  }

  attach(editor: TiptapEditor): void {
    this.editor = editor;
  }

  env(): EditorEnv {
    const { appSessionId, cwd, additionalDirectories, catalog, widgets, hasTranscript } = this.inputs;
    return {
      appSessionId,
      cwd,
      additionalDirectories,
      catalog: catalog ?? EMPTY_CATALOG,
      widgets,
      searchesFiles: this.inputs.searchesFiles ?? true, // P5 O7 M4
      placeholder: this.inputs.suggestion ?? this.inputs.placeholder ?? (hasTranscript ? FOLLOW_UP_PLACEHOLDER : TASK_PLACEHOLDER),
      files: (files, at) => void this.addFiles(files, at),
      pasteText: (text) => this.pasteText(text),
      openWidget: (name, args) => void this.openWidget(name, args),
    };
  }

  // A registered widget opened where it belongs (W3): the selector's names in the model chip's menu, every other one as
  // the app's floating dialog, never in the box; false when none is registered.
  private openWidget(name: string, args: string): boolean {
    const widget = this.widgetFor(name);
    if (!widget) return false;
    if (widget.placement === 'modelChip') requestChipWidget(this.inputs.appSessionId, name, args);
    else openWidgetDialog(this.inputs.appSessionId, name, args);
    return true;
  }

  // The widget registered for a name that this session opens (P5 O9 M5: a lane A session opens only those a lane A read or
  // op backs, its port's `slash` says which; any other typed `/<name>` goes on as text, to the session's own route).
  private widgetFor(name: string) {
    return this.inputs.widgets.has(name) ? slashWidget(name) : null;
  }

  // ---- Tiptap's callbacks ---------------------------------------------------------------------------------------

  blurred(): void {
    this.caretLeft = true; // ProseMirror keeps the selection across the blur
    this.endSearch(); // UX wave U4a M6: a search ends where the keyboard leaves it, the match kept (Desktop's dismissal)
  }

  updated(editor: TiptapEditor, changed: boolean): void {
    // E9: the human edited inside the interim words: they stay as typed over, and the sink ends
    if (this.dictation && interimOf(editor.state)?.settledByEdit) this.endDictation(null);
    if (this.aside !== null) return; // RW8: told once the words on their way are gone or back (`standBack`)
    const doc = editor.getJSON();
    if (changed) this.storedAs = null;
    const mode = modeOf(doc);
    this.view.setMode(mode);
    this.inputs.onDocChange?.(doc);
    if (!this.silent && changed) {
      if (this.nav.index !== null) this.nav = historyNavigation(this.nav, 'edit', 0, doc).nav;
      this.search = null; // UX wave U4a M6: an edit ends a search as it ends a recall, the box keeping what it shows
    }
    this.publishHistory(); // UX wave U4a M6: the line follows every document set (a send's clear, a load, a prefill)
    if (this.silent || !changed) return;
    this.revision += 1;
    this.change(doc);
    if (!this.replacing) this.inputs.onEdit?.(doc); // ticket 851, M3: the edits the draft's save follows, told at once
  }

  keyDown(view: EditorView, event: KeyboardEvent): boolean {
    const editor = this.editor;
    if (!editor) return false;
    if (event.defaultPrevented) return true; // C5's dispatcher ran a composer chord for this key (⌘Enter, Ctrl+R)
    // UX wave U4a M6 (decision 22): while searching, the keys are the search's; a fresh Esc it took answers its repeats
    if (this.search !== null) {
      if (view.composing) {
        this.endSearch(); // a composition goes on in the box, the match kept (as `yield`)
        return false;
      }
      const taken = this.searchKey(event);
      if (event.key === 'Escape' && !event.repeat) this.escapeTaken = taken;
      return taken;
    }
    if (event.isComposing || view.composing) return false;
    if (this.aside !== null && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && isEmptyDoc(editor.getJSON())) return true; // RW8: the box only seems empty
    if (suggesting(editor) && popupTakesKeys(editor)) return false; // an open list takes Enter and the arrows
    const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;
    // UX wave U4a (l3-input-08): Enter sends whatever the line count; Shift+Enter (the hard break's own key) and ⌥Enter
    // break the line; ⌘Enter reached the dispatcher as `composer.queue` above
    if (event.key === 'Enter' && plain) {
      // a held Enter's repeats are consumed and send nothing: the press may have been one that took a search's match
      // (the panel's finding 6), and no send is made by holding the key
      if (!event.repeat) void this.submit();
      return true;
    }
    if (event.key === 'Enter' && event.altKey && !event.shiftKey && !event.metaKey && !event.ctrlKey) return editor.commands.setHardBreak();
    // R2: Tab takes a plugin's suggestion into the empty box
    if (event.key === 'Tab' && plain && !this.busy && !submissions.has(this.inputs.appSessionId) && this.inputs.disabled === null && this.inputs.suggestion && isEmptyDoc(editor.getJSON())) {
      this.setDoc(textDoc(this.inputs.suggestion), { silently: false, caret: 'end', edit: true });
      this.inputs.onSuggestionTaken?.();
      return true;
    }
    // UX wave U4a M3 (l3-input-04): ↑ in an empty box, not recalling, is the composer's take-back first
    if (event.key === 'ArrowUp' && plain && this.nav.index === null && isEmptyDoc(editor.getJSON()) && this.inputs.onTakeBack?.()) return true;
    if (event.key === 'ArrowUp' && plain) return this.history('up');
    if (event.key === 'ArrowDown' && plain) return this.history('down');
    // UX wave U4a M3 (decision 14): only a fresh press acts; a held key's repeats answer what that press answered
    if (event.key === 'Escape') {
      if (event.repeat) return this.escapeTaken;
      this.escapeTaken = this.inputs.onEscape?.() ?? false;
      return this.escapeTaken;
    }
    return false;
  }

  // ---- lifecycle ------------------------------------------------------------------------------------------------

  // The stored draft is restored, before what was typed first (`takeIn`); a pending write is flushed on unmount.
  mount(): () => void {
    this.live = true;
    this.loaded = false;
    this.unread = false;
    this.takenIn = false;
    this.stageTold = false;
    this.lifetime += 1;
    this.mountedAt = this.revision;
    this.aside = null;
    const { appSessionId } = this.inputs;
    const off = registerLiveDraft(appSessionId, () => this.loaded || this.revision > 0 ? (this.aside?.flight.doc ?? this.editor?.getJSON()) : undefined);
    boxes.set(appSessionId, this);
    const flight = submissions.get(appSessionId);
    const left = takeLeft(appSessionId);
    this.returning.push(...takeReturned(appSessionId));
    if (flight) {
      if (flight.takenIn) this.hasStored();
      this.setDoc(flight.doc, { silently: true, caret: null });
      void this.followSubmission(flight);
    } else if (left) {
      this.setDoc(left, { silently: true, caret: null });
      this.revision += 1;
    }
    this.restoring = awaitStored(appSessionId, this.drafts, this.waiting);
    const offHistory = onHistoryAppended((session) => {
      if (session === appSessionId) void this.refreshHistory();
    });
    void this.refreshHistory();
    if (this.inputs.tellsMods && this.editor) {
      this.liveEdits = new LiveEdits({
        client: this.client,
        appSessionId: this.inputs.appSessionId,
        editor: this.editor,
        isApp: () => this.silent || this.replacing,
        isHeld: () => this.busy || submissions.has(this.inputs.appSessionId) || this.inputs.disabled !== null || this.dictation !== null || this.search !== null || this.nav.index !== null,
        put: (tr) => this.byApp(() => this.editor!.view.dispatch(tr)),
      });
    }
    return () => {
      this.liveEdits?.stop();
      this.liveEdits = null;
      this.endDictation('remove'); // E9: before the flush, so the draft keeps no provisional words
      this.live = false;
      const onWay = this.aside?.flight.done;
      const next = onWay === undefined ? null : (this.editor?.getJSON() ?? null);
      // RW8: the next message, begun while one is on its way: kept once it is known what became of that one
      if (next !== null && !isEmptyDoc(next)) void onWay!.then(() => giveBackWords(this.client, appSessionId, next, null));
      this.leaving.forEach((left) => left());
      this.attachmentEpoch += 1;
      off();
      offHistory();
      if (boxes.get(appSessionId) === this) {
        boxes.delete(appSessionId);
        const left = this.search?.draft ?? this.nav.draft ?? this.editor?.getJSON();
        // a box that never had the stored draft leaves what the last one wrote, and its own as `left`
        if (this.takenIn) leaveWritten(appSessionId, submissions.has(appSessionId) || this.aside !== null || !left ? null : plainTextOf(left)); // one on its way is its line's to say
      }
      this.returning.splice(0).forEach((returned) => leaveReturned(appSessionId, this.drafts, returned));
      stopWaiting(appSessionId, this.waiting);
      if (this.takenIn) return this.writer.flush();
      this.writer.cancel();
      const typed = this.search?.draft ?? this.nav.draft ?? this.editor?.getJSON(); // an older message shown is not what was typed
      if (this.revision !== this.mountedAt && !submissions.has(appSessionId) && typed && !isEmptyDoc(typed)) leaveWords(appSessionId, this.drafts, typed);
    };
  }

  // A prefill for this session (Edit prompt, edit-and-resubmit, C10's hand-back) replaces the document.
  takePrefill(): void {
    // Leave the replacement queued until the session-owned submission releases its document.
    if (this.busy || submissions.has(this.inputs.appSessionId)) return;
    const taken = takePrefill(this.inputs.appSessionId);
    if (!taken) return;
    this.nav = { index: null, draft: null };
    this.search = null;
    this.supersede();
    this.setDoc(prefillToDoc(taken), { silently: false, caret: 'end', edit: true });
    this.inputs.onPrefill?.(taken);
  }

  setDisabled(disabled: string | null): void {
    if (disabled !== null) this.endDictation('keep'); // E9: the words heard so far stay
    if (!this.busy) this.editor?.setEditable(disabled === null);
    if (disabled === null) this.payFocusOwed();
  }

  // UX wave U4a (the panel's finding 5): a load asks for the focus, which a held (read-only) view cannot take; the hold
  // ending gives it, unless the focus has gone somewhere since (a dialog, another field), which is the person's
  private focusOwed: { from: Element | null } | null = null;
  private payFocusOwed(): void {
    const owed = this.focusOwed;
    const editor = this.editor;
    this.focusOwed = null;
    if (owed === null || !editor || !editor.isEditable || document.activeElement !== owed.from) return;
    editor.view.focus();
    if (editor.view.hasFocus()) editor.view.dispatch(editor.state.tr.scrollIntoView());
  }

  // ---- behaviour ------------------------------------------------------------------------------------------------

  async submit(when?: 'after'): Promise<void> {
    if (this.readingBatches > 0) return warn('Wait for the files to finish loading, then send again.');
    // M4c fix wave 2: a local drop's conversion to its upload under way: the submission waits for it
    const converting = this.converting;
    if (converting !== null) {
      if (this.submitAfterConverting) return; // one submission waits; another Send meanwhile adds none
      this.submitAfterConverting = true;
      try {
        await converting;
      } finally {
        this.submitAfterConverting = false;
      }
      return this.submit(when);
    }
    const editor = this.editor;
    const { appSessionId, sessionId, cwd, disabled } = this.inputs;
    if (!editor || disabled !== null || this.busy || submissions.has(appSessionId)) return;
    this.endSearch(); // UX wave U4a M6: a send from a search (⌘Enter, the button) sends the match it shows
    // E9: what is on screen is what is sent (and what a refused send keeps): the interim words settle first
    this.endDictation('keep');
    const s = serializeDraft(editor.getJSON(), { sessionId, cwd });
    if (s.empty) return;
    // E3 start: a `/btw` draft is a side question to the engine, never a prompt (E3 execution document, Design §7). The
    // typed seam below asks it through C11's `btw` widget, a draft it would not take (several lines, pasted text) with
    // its whole text; one holding an attachment, or with no `btw` widget registered, is refused here and kept, so no
    // `/btw` draft reaches `session.send` or `session.steer`.
    const btw = /^\/btw(?:\s|$)/.test(s.display.trim());
    if (btw) {
      const refusal = !this.widgetFor('btw') ? BTW_UNAVAILABLE : typeof s.content !== 'string' ? BTW_TEXT_ONLY : null;
      if (refusal !== null) {
        warn(refusal);
        return;
      }
    }
    // E3 end
    this.revision += 1;
    this.attachmentEpoch += 1;
    // C11 start: a typed `/<name> <args>` naming a registered widget is the widget's (a registered widget wins over the
    // headless text path): an argument the widget resolves fully applies through the widget's own control path with no
    // widget shown, and otherwise the widget opens with its argument, as choosing the row does. The document and its
    // draft clear as a palette choice's do. Only a one-line document: a multi-line draft that starts with a widget's name
    // is a message, and sends as text.
    const plain =
      s.mode === 'send' && typeof s.content === 'string' && Object.keys(s.pastedContents).length === 0 && !isMultiline(editor.getJSON());
    const command = plain ? s.display.trim() : btw ? plainTextOf(editor.getJSON()).trim() : null; // E3: a non-plain `/btw`
    const typed = command !== null ? /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(command) : null;
    const widget = typed ? this.widgetFor(typed[1]) : null;
    if (typed && widget) {
      this.writer.cancel();
      void this.saveDraft(null);
      this.setDoc(emptyDoc(), { silently: true, caret: null });
      const args = typed[2] ?? '';
      const open = () => void this.openWidget(typed[1], args);
      if (!widget.apply || args.trim() === '') {
        open();
        return;
      }
      // The draft is gone already, so a decision that takes long (a catalogue read, up to its 8 s bound) opens the
      // widget after TYPED_DECIDE_MS instead of leaving nothing on screen, and `apply` is told it is too late to apply.
      const tooLate = new AbortController();
      let shown = false;
      const openOnce = () => {
        if (!shown) open();
        shown = true;
      };
      const timer = setTimeout(() => {
        tooLate.abort();
        openOnce();
      }, TYPED_DECIDE_MS);
      const decided = (applied: boolean) => {
        clearTimeout(timer);
        if (!applied) openOnce();
      };
      void widget.apply(appSessionId, args.trim(), tooLate.signal).then(decided, () => decided(false));
      return;
    }
    // C11 end
    const target = memoryTargetOf(useComposerStore.getState(), appSessionId);
    const doc = editor.getJSON();
    const onSubmit = this.inputs.onSubmit;
    this.writer.cancel(); // an unstarted session refuses draft writes while its start runs
    let settle!: (accepted: boolean) => void;
    const draft = this.sentDraft();
    const flight: Submission = { doc, done: new Promise((resolve) => { settle = resolve; }), takenIn: this.takenIn, draft };
    submissions.set(appSessionId, flight);
    const following = this.followSubmission(flight);
    let accepted: Submitted = false;
    try {
      // Keep C10's synchronous start gate: it owns the first message before another event can close the tab.
      // a caller that names no `when` is called as before
      accepted = await (onSubmit ? (when === undefined ? onSubmit(s) : onSubmit(s, when)) : submitSerialized(this.client, appSessionId, s, 'send', target));
    } catch (error) {
      warn(error instanceof Error ? error.message : String(error));
    }
    if (accepted) {
      sendWatchers.get(appSessionId)?.forEach((heard) => heard(doc));
      // RW6: the line's words are stored under the version its record names, if they are not yet. One that has its message
      // already needs them no more.
      const record = draft === null ? null : recordOfDraft(appSessionId, draft.version);
      if (accepted === 'line' && draft === null) {
        if (draftStandsApart(appSessionId)) void this.saveDraft(null); // they stood apart from the draft kept there, which stays
      } else if (accepted === 'line' && record !== null && record.stands !== 'landed') {
        if (draftHeldAs(appSessionId) !== draft!.version) void this.saveDraft(draftOf(doc, draft!.version));
        else void checkKept(this.client, appSessionId);
      } else if (this.drafts.clearsOnSend?.() ?? true) {
        if (draft !== null && draftHeldAs(appSessionId) !== draft.version) draftGone(this.client, appSessionId, draft.version); // it was never stored
        void this.saveDraft(null);
      }
    } else {
      this.change(doc);
      if (!this.live) this.writer.flush();
    }
    submissions.delete(appSessionId);
    settle(accepted !== false);
    await following;
  }

  private async followSubmission(flight: Submission): Promise<void> {
    const lifetime = this.lifetime;
    const focused = this.editor?.isFocused;
    this.revision += 1;
    this.busy = true;
    this.view.setBusy(true);
    // An unsent command or note cannot be joined to later typing: that can change its mode.
    const typing = this.inputs.marksPress === true && this.editor !== null && modeOf(flight.doc) === 'send';
    if (typing) this.standAside(this.editor!, flight);
    else this.editor?.setEditable(false);
    const accepted = await flight.done;
    // a composition is left alone: words that come back wait for its end, as those given back do
    while (typing && !accepted && this.live && this.lifetime === lifetime && this.editor?.view.composing) await new Promise((resolve) => setTimeout(resolve, COMPOSING_RETRY_MS));
    if (!this.live || this.lifetime !== lifetime) return;
    this.busy = false;
    this.view.setBusy(false);
    this.editor?.setEditable(this.inputs.disabled === null);
    // The caret comes back only if the focus has not gone elsewhere since the send: going read-only for the flight
    // drops it to the page in Chromium, and then the editor takes it again; an editor that kept it keeps it (an empty
    // document has one caret place); a focus the person moved meanwhile, to a transcript row's Copy or another pane,
    // stays where they put it.
    const back = focused && !this.editor?.isFocused && focusIsOnThePage();
    if (accepted) {
      this.inputs.onSuggestionTaken?.();
      this.nav = { index: null, draft: null };
    }
    if (typing) this.standBack(this.editor!, accepted);
    else if (accepted) this.setDoc(emptyDoc(), { silently: true, caret: back ? 'end' : null });
    // P5 O7 M8: a refused send (a greyed `!` or `#`, a failed send) keeps its text, and the caret where it was
    else if (back) this.editor?.view.focus();
    if (accepted && !isRemoteLaneB(this.inputs.appSessionId)) void this.refreshHistory();
    this.takePrefill();
    this.takeReturned(); // RW6: words given back meanwhile
    if (!this.takenIn) {
      this.nav = { index: null, draft: null }; // a recalled message that was sent and refused is the person's own words now
      this.publishHistory();
      this.restoring = awaitStored(this.inputs.appSessionId, this.drafts, this.waiting); // passed over for the send
    }
    drainComposerAttachments(this.inputs.appSessionId); // P3-G: what the queue held while this composer was busy, after a prefill (it adds to the document)
  }

  // RW8: the press of a message whose fate is a round trip away. The box empties and stays the person's, who may be typing
  // the next words already, in a composition even, which no change of the document or the focus must cut; a likeness of the
  // words stands over it until they are gone.
  private standAside(editor: TiptapEditor, flight: Submission): void {
    const likeness = editor.view.dom.cloneNode(true) as HTMLElement;
    for (const name of ['contenteditable', 'role', 'aria-label', 'aria-multiline']) likeness.removeAttribute(name);
    const words: LeavingWords = { likeness, scrollTop: editor.view.dom.parentElement?.scrollTop ?? 0, typing: false };
    this.aside = { flight, state: editor.state, nav: this.nav };
    this.nav = { index: null, draft: null };
    this.setDoc(emptyDoc(), { silently: true, caret: null });
    // the next message's own undo: a step back there must not bring these words, or their files, into it
    const { doc: empty, plugins } = editor.state;
    editor.view.updateState(EditorState.create({ doc: empty, plugins }));
    this.publishHistory();
    this.view.setLeaving(words);
    const show = () => {
      if (this.aside?.flight !== flight || !this.live) return;
      if (isEmptyDoc(editor.getJSON())) return void setTimeout(show, COMPOSING_RETRY_MS);
      this.view.setLeaving({ ...words, typing: true });
    };
    setTimeout(show, TYPING_SHOWN_AFTER_MS);
  }
  private standBack(editor: TiptapEditor, accepted: boolean): void {
    const { flight: { doc }, state, nav } = this.aside!;
    this.aside = null;
    const typed = !isEmptyDoc(editor.getJSON());
    if (accepted) {
      this.storedAs = null;
      this.updated(editor, typed); // told only now, of an empty box too
    } else if (typed) {
      this.cameBack = doc; // a card may yet send them (`takeOut`)
      this.insertBefore(editor, doc); // which tells of it all, and saves it
    } else {
      this.nav = nav;
      this.setDoc(doc, { silently: true, caret: null });
      editor.view.updateState(state); // the caret where it was, and what could be undone
      this.writing = state.doc; // the save its sender made of it is of what is shown again
    }
    this.view.setLeaving(null);
    this.liveEdits?.resume();
  }

  // Mod client repair, U4: a change of the document that is no edit of the person's, its words kept as the draft all the same
  private byApp(change: () => void): void {
    const { replacing } = this;
    this.replacing = true;
    try {
      change();
    } finally {
      this.replacing = replacing;
    }
  }

  // Replaces the document; with a caret, also places it and focuses the editor at once. Tiptap's focus command waits a
  // frame, so a key pressed in that frame would land outside the editor, and then takes the focus from wherever it went
  // meanwhile (on the hosted Macs that frame came 223 ms later, after a transcript row's Copy had taken the focus); it
  // is kept for an editor the focus did not reach at once (one not on the page yet).
  // Ticket 851, M3's review (finding 10): `edit`, a replacement the person made (a fill, a prefill, a suggestion taken),
  // is told as one edit once the whole document is in; a clear and every silent set tell none. The two transactions
  // below (the content, then the attachments) tell nothing themselves: between them the document is neither the old one
  // nor the new one.
  private setDoc(doc: ComposerDoc, options: { silently: boolean; caret: 'start' | 'end' | null; edit?: boolean }): void {
    const editor = this.editor;
    if (!editor) return;
    this.endDictation('keep'); // E9: the document is replaced; the range goes with it
    this.silent = options.silently;
    this.replacing = true;
    try {
      editor.commands.setContent(doc, { emitUpdate: true });
      // `setContent` replaces the content and keeps the document node's own attributes: the strip goes with it here
      editor.view.dispatch(editor.state.tr.setDocAttribute('attachments', attachmentsOf(doc)));
    } finally {
      this.silent = false;
      this.replacing = false;
    }
    if (!options.silently && options.edit === true) this.inputs.onEdit?.(editor.getJSON());
    if (options.caret === null) {
      if (!editor.isFocused) this.caretLeft = false; // a document set behind the human's back has no caret of theirs
      return;
    }
    const at = options.caret === 'start' ? Selection.atStart(editor.state.doc) : Selection.atEnd(editor.state.doc);
    editor.view.dispatch(editor.state.tr.setSelection(at));
    editor.view.focus();
    // ProseMirror scrolls only to a selection inside the editor, so the caret is scrolled to once the focus is there
    if (editor.view.hasFocus()) editor.view.dispatch(editor.state.tr.scrollIntoView());
    else editor.commands.focus(options.caret);
  }

  private async refreshHistory(): Promise<void> {
    const read = ++this.historyRead;
    const result = await this.client.invoke('session.history.list', { appSessionId: this.inputs.appSessionId, limit: HISTORY_LIMIT });
    if (read === this.historyRead && result.ok) this.listed = result.value.entries;
  }

  private recalled(recall: Recall): ComposerDoc {
    if (recall.source === 'mode' && recall.target) setMemoryTarget(this.inputs.appSessionId, recall.target);
    return recallDoc(recall);
  }

  private history(direction: 'up' | 'down'): boolean {
    const editor = this.editor!;
    const navigating = this.nav.index !== null;
    const doc = editor.getJSON();
    // ArrowUp from an empty editor starts; while recalling, both arrows move between entries (an edit ends it)
    if (direction === 'up' ? !navigating && !isEmptyDoc(doc) : !navigating) return false;
    if (!navigating) {
      const transcript = useTranscriptStore.getState();
      this.recalls = recallEntries(transcript.rows(this.inputs.appSessionId), transcript.activity(this.inputs.appSessionId), this.listed, useComposerStore.getState().uncertain.get(this.inputs.appSessionId));
    }
    const next = historyNavigation(this.nav, direction, this.recalls.length, doc);
    this.nav = next.nav;
    if (next.show?.kind === 'entry') this.setDoc(this.recalled(this.recalls[next.show.index]), { silently: true, caret: 'end' });
    else if (next.show?.kind === 'draft') this.setDoc(next.show.doc, { silently: true, caret: 'end' });
    // The caret sits at the end of what is shown, where a recalled `/compact` would open the palette and take the next
    // arrow and Enter from the walk: a recall opens no popup.
    if (next.show) closeSuggestions(editor);
    this.publishHistory();
    return next.show !== null || navigating;
  }

  // ---- UX wave U4a M6 (l3-input-12; decision 22): the history line and Ctrl+R's search --------------------------------

  private publishHistory(): void {
    const s = this.search;
    if (s !== null) this.view.setHistory(searchLine(s.query, matchPlace(s.texts, s.query, s.at)));
    else this.view.setHistory(this.nav.index !== null ? recallLine(this.nav.index, this.recalls.length) : null);
  }

  /** Ctrl+R (`composer.historySearch`): starts a search of the list ↑ walks, or, while searching, goes to an older match. */
  searchHistory(): void {
    const editor = this.editor;
    if (!editor || this.inputs.disabled !== null || this.busy || submissions.has(this.inputs.appSessionId) || !editor.isEditable) return;
    if (this.search !== null) return this.searchMove(1);
    // A search begun while recalling starts from the recalled entry's place and puts back the draft the recall began from
    const recalling = this.nav.index;
    if (recalling === null) {
      const transcript = useTranscriptStore.getState();
      this.recalls = recallEntries(transcript.rows(this.inputs.appSessionId), transcript.activity(this.inputs.appSessionId), this.listed, useComposerStore.getState().uncertain.get(this.inputs.appSessionId));
    }
    const draft = recalling === null ? editor.getJSON() : (this.nav.draft ?? emptyDoc());
    this.nav = { index: null, draft: null };
    this.search = { query: '', at: recalling === null ? null : this.recalls.length - 1 - recalling, texts: this.recalls.map(recallText).reverse(), draft };
    closeSuggestions(editor);
    this.publishHistory();
  }

  // One key while searching; whether the search took it (a `yield`ed key ends the search and goes to the editor).
  private searchKey(event: KeyboardEvent): boolean {
    const key = searchKeyOf(event);
    const s = this.search!;
    switch (key.kind) {
      case 'older':
      case 'newer':
        this.searchMove(key.kind === 'older' ? 1 : -1);
        return true;
      case 'restore':
        this.endSearch(s.draft);
        return true;
      case 'erase':
        if (s.query === '') this.endSearch(s.draft);
        else this.searchFor(s.query.slice(0, -1));
        return true;
      case 'take':
        this.endSearch();
        return true;
      case 'yield':
        this.endSearch();
        return false;
      case 'type':
        this.searchFor(s.query + key.char);
        return true;
      case 'ignore':
        return true;
    }
  }

  // The next match older (+1) or newer (-1) than the one shown; with none, what is shown stays.
  private searchMove(step: 1 | -1): void {
    const s = this.search!;
    const at = findMatch(s.texts, s.query, (s.at ?? -1) + step, step);
    if (at !== null) this.showMatch(at);
  }

  // The typed text changed: the match is the first from the one shown, older, that holds it, else the newest that does;
  // nothing typed shows the draft; with no match, what is shown stays and the line says so.
  private searchFor(query: string): void {
    const s = this.search!;
    s.query = query;
    if (query === '') {
      s.at = null;
      this.setDoc(s.draft, { silently: true, caret: 'end' });
    } else {
      const at = findMatch(s.texts, query, s.at ?? 0, 1) ?? findMatch(s.texts, query, 0, 1);
      if (at !== null) return this.showMatch(at);
    }
    this.publishHistory();
  }

  private showMatch(at: number): void {
    const s = this.search!;
    s.at = at;
    this.setDoc(this.recalled(this.recalls[this.recalls.length - 1 - at]), { silently: true, caret: 'end' });
    if (this.editor) closeSuggestions(this.editor);
    this.publishHistory();
  }

  // The search ends: the box keeps what it shows, or takes `restore` (the draft put back).
  private endSearch(restore?: ComposerDoc): void {
    if (this.search === null) return;
    this.search = null;
    if (restore) this.setDoc(restore, { silently: true, caret: 'end' });
    this.publishHistory();
  }

  private pasteText(text: string): boolean {
    const editor = this.editor;
    if (!editor || classifyText(text) === 'inline') return false;
    this.insertPasted(text, 'Pasted text #1'); // the chip shows its place in the document
    return true;
  }

  private insertPasted(text: string, name: string): void {
    if (this.locked) return;
    this.editor?.chain().focus().insertContent(pastedBlock(text, undefined, name)).run(); // UX wave U6b-5a: the one maker
  }

  // UX wave U6b-5a (decisions 8 and 30; S1): an attached block, as `EditorHandle.attachPasted` says. A remount meanwhile
  // is waited for in its turn, as files from outside are (`attachFromOutside`). A document that holds the block answers
  // `present` first, even while it is being sent: the block then goes with the message, once; so does a send of the
  // session that held it, accepted while this waited (Decision Log 17).
  private async attachPasted(block: AttachedBlock, options: EditorAttachOptions): Promise<EditorAttach> {
    const { signal } = options;
    // Decision Log 17: a send of the session accepted while this waits on its restore, holding the block, took it. The
    // watch lasts no longer than the wait, which an unmount or the asker's giving up ends.
    let sent = false;
    const unwatch = watchAcceptedSends(this.inputs.appSessionId, (doc) => {
      if (holdsBlock(doc, block.id)) sent = true;
    });
    try {
      for (;;) {
        const lifetime = this.lifetime;
        if (signal?.aborted) return 'gone';
        await this.restoredOrLeft(signal);
        if (signal?.aborted || !this.live) return 'gone';
        if (this.lifetime === lifetime) break;
      }
    } finally {
      unwatch();
    }
    const editor = this.editor;
    if (!editor || editor.isDestroyed) return 'gone';
    if (sent || holdsBlock(editor.getJSON(), block.id)) return 'present';
    if (this.busy || this.submitAfterConverting || submissions.has(this.inputs.appSessionId)) return 'busy';
    if (this.inputs.disabled !== null || !editor.isEditable) return 'closed';
    // the branch panel's fix wave: never into a box whose draft was not read (its next save would write over it), nor one
    // another holds by now, read at once rather than from a render that may not have come
    if (this.unread) return 'unread';
    if (options.held?.()) return 'held';
    // a box that can no longer take the keyboard takes the block at the end, saved at once
    const caret = options.at === 'caret' && options.keyboard?.() !== false;
    const save = options.save || (options.at === 'caret' && !caret);
    const node = pastedBlock(block.text, block.id);
    const { state } = editor;
    // Decision Log 14 (iv): at a collapsed position, never over a selection, which keeps the words it holds
    if (caret) {
      // the caret the person left (a range's head; one in no text, as ⌘A leaves it, at the nearest text before), else the end
      const { $head } = state.selection;
      const at = editor.isFocused || this.caretLeft ? ($head.parent.inlineContent ? $head.pos : Selection.near($head, -1).head) : Selection.atEnd(state.doc).head;
      editor.chain().insertContentAt(at, node).run(); // the caret after the block
      editor.view.focus();
    } else {
      // as `appendPasted` places it in a stored draft: into an empty last paragraph, else a paragraph of its own. Every
      // position before the end keeps its number, so the person's caret and selection are set back as they were (mapped,
      // a caret in that empty paragraph would move past the block).
      const last = state.doc.lastChild;
      const atom = state.schema.nodeFromJSON(node);
      const empty = last !== null && last.type.name === 'paragraph' && last.content.size === 0;
      const tr = empty ? state.tr.insert(state.doc.content.size - 1, atom) : state.tr.insert(state.doc.content.size, state.schema.nodes.paragraph.create(null, atom));
      // Select All is kept as a selection of the old content, which never comes to cover the block
      const kept = state.selection instanceof AllSelection ? TextSelection.between(tr.doc.resolve(Selection.atStart(state.doc).from), tr.doc.resolve(Selection.atEnd(state.doc).to)) : Selection.fromJSON(tr.doc, state.selection.toJSON());
      editor.view.dispatch(tr.setSelection(kept));
    }
    if (!save) return 'taken';
    // the insertion's pending write is this save's only once it is taken: a save that fails leaves it to the writer, so
    // what the box holds is still saved at its pause or its unmount (the branch panel's fix wave)
    const revision = this.revision;
    const doc = editor.getJSON();
    const taken = await this.saveDraft(draftOf(doc, new Date().toISOString(), { whole: this.drafts.whole?.(doc) ?? false }));
    if (taken && this.revision === revision) this.writer.cancel();
    return taken ? 'taken' : 'unsaved';
  }

  // This mount's restore, or its unmount, or the signal's abort, whichever comes first. A restore that fails fails the
  // wait: an editor whose draft never came is not an empty box to put the block in and save over that draft.
  private restoredOrLeft(signal: AbortSignal | undefined): Promise<void> {
    return new Promise((resolve, reject) => {
      const off = () => {
        this.leaving.delete(left);
        signal?.removeEventListener('abort', left);
      };
      const left = () => {
        off();
        resolve();
      };
      this.leaving.add(left);
      signal?.addEventListener('abort', left);
      this.restoring.then(left, (error: unknown) => {
        off();
        reject(error);
      });
    });
  }

  private insertMention(path: string): string | null {
    if (this.locked) return null;
    const id = mentionPath(path, this.inputs.cwd);
    this.editor
      ?.chain()
      .focus()
      .insertContent([mentionNode({ id, label: mentionLabel(id), kind: 'file' }), textNode(' ')])
      .run();
    return id;
  }

  // P5 O7 M4 (fix wave 1): each local drop's mention (by its id) with the file it named, while this mount lives: if the
  // chat is then to run on another machine, the bytes go up instead (a path on this Mac names nothing there)
  private heldDrops = new Map<string, File>();
  // M4c fix wave 2: the conversion under way; a submission waits for it, so it never goes without the files
  private converting: Promise<void> | null = null;
  private submitAfterConverting = false;

  // M4c fix wave 2: transactional. Every file is judged and read first; then, in one transaction, the mentions of those
  // that can go are replaced by their attachments. A refused or unreadable one keeps its mention, with words that say
  // why; a document changed meanwhile (an unmount, a submission) takes nothing.
  private async heldDropsToUploads(machine: string): Promise<void> {
    const editor = this.editor;
    if (!editor) return;
    const ids = new Set<string>();
    editor.state.doc.descendants((node) => {
      const id = String(node.attrs.id);
      if (node.type.name === MENTION && node.attrs.kind === 'file' && this.heldDrops.has(id)) ids.add(id);
    });
    const ready = new Map<string, Attachment>();
    const said: string[] = [];
    for (const id of ids) {
      const file = this.heldDrops.get(id)!;
      const action = classifyRemoteFile(file, machine);
      if (action.kind === 'refused') {
        said.push(action.reason);
        continue;
      }
      try {
        ready.set(id, await this.remoteAttachmentOf(file, action.kind));
      } catch {
        said.push(`${file.name} could not be read`);
      }
    }
    if (!this.live || this.busy || this.editor !== editor) return;
    said.forEach((words) => warn(words));
    if (ready.size === 0) return;
    const tr = editor.state.tr;
    const spans: { from: number; to: number }[] = [];
    tr.doc.descendants((node, pos) => {
      if (node.type.name === MENTION && ready.has(String(node.attrs.id))) spans.push({ from: pos, to: pos + node.nodeSize });
    });
    // the mentions go (their trailing space with them), the attachments come in, in one step
    for (const { from, to } of spans.reverse()) tr.delete(from, tr.doc.textBetween(to, Math.min(to + 1, tr.doc.content.size)) === ' ' ? to + 1 : to);
    tr.setDocAttribute('attachments', markPersisted([...attachmentsOf(editor.getJSON()), ...ready.values()]));
    editor.view.dispatch(tr);
    for (const id of ready.keys()) this.heldDrops.delete(id);
  }

  // What a file becomes on a session on another machine, read whole (no refusal: classified first).
  private async remoteAttachmentOf(file: File, kind: 'image' | 'pdf' | 'upload'): Promise<Attachment> {
    if (kind === 'pdf') return { id: atomId('attachment'), kind: 'document', name: file.name, mediaType: 'application/pdf', bytes: file.size, data: await fileBase64(file), persisted: true };
    if (kind === 'image') {
      const out = await downscaleImage(file, file.type).catch(() => null);
      if (out !== null && imageRefusal(file.name, out.bytes) === null) return { id: atomId('attachment'), kind: 'image', name: file.name, mediaType: out.mediaType, bytes: out.bytes, data: out.data, persisted: true };
    }
    return this.uploadOf(file.name, file, file.type);
  }

  private setAttachments(next: Attachment[]): void {
    if (this.locked) return;
    const editor = this.editor;
    if (editor) editor.view.dispatch(editor.state.tr.setDocAttribute('attachments', markPersisted(next)));
  }

  private addAttachment(attachment: Attachment): void {
    if (this.editor) this.setAttachments([...attachmentsOf(this.editor.getJSON()), attachment]);
  }

  // Whether attachments started at `epoch` may still land: the editor live and not busy, no submission or unmount since,
  // and the asker's `signal` (P3-G: Mark-up discarded meanwhile) not aborted.
  private taking(epoch: number, signal?: AbortSignal): boolean {
    return this.live && !this.locked && this.attachmentEpoch === epoch && !signal?.aborted;
  }

  // False when the editor stopped taking attachments meanwhile (a submission, an unmount, the asker's cancel); a refused
  // or unreadable image is warned about and counts as taken.
  private async attachImage(name: string, blob: Blob, mediaType: string, epoch: number, signal?: AbortSignal): Promise<boolean> {
    try {
      const out = await downscaleImage(blob, mediaType);
      if (!this.taking(epoch, signal)) return false;
      const refusal = imageRefusal(name, out.bytes);
      // P5 O7 M4 (fix wave 1): to another machine, an image past the inline bound goes up as the file it is
      if (refusal && this.inputs.uploadsTo && !this.inputs.terminalMedia) {
        const upload = await this.uploadOf(name, blob, mediaType);
        if (!this.taking(epoch, signal)) return false;
        this.addAttachment(upload);
      } else if (refusal) warn(refusal);
      else this.addAttachment({ id: atomId('attachment'), kind: 'image', name, mediaType: out.mediaType, bytes: out.bytes, data: out.data, persisted: true });
    } catch {
      warn(`${name} could not be read as an image`);
    }
    return true;
  }

  // P5 O7 M4: a file to go up to the session's machine at the send, its bytes held as a PDF's are
  private async uploadOf(name: string, blob: Blob, mediaType: string): Promise<Attachment> {
    return { id: atomId('attachment'), kind: 'file', name, mediaType: mediaType === '' ? 'application/octet-stream' : mediaType, bytes: blob.size, data: await fileBase64(blob), persisted: true };
  }

  // Until the editor has the remote terminal's controls, never turn a file on this machine into a path there.
  private refusesLocalFiles(): boolean {
    if (this.inputs.terminalMedia || !isRemoteLaneA(this.inputs.appSessionId)) return false;
    warn(LANE_A_WORDS.checkingMedia(remoteMachineName(this.inputs.appSessionId)));
    return true;
  }

  // A terminal takes one batch before its caption. Sending a prefix would also invalidate the outstanding reads.
  private async readBatch<T>(read: () => Promise<T>): Promise<T> {
    if (!this.inputs.terminalMedia) return read();
    this.readingBatches += 1;
    try {
      return await read();
    } finally {
      this.readingBatches -= 1;
    }
  }

  // `at`: the document position a drop landed on (FileHandler answers 0 when it could not tell, never a place a chip
  // can go, so the caret stays where it is then); mentions and read-in text go there, attachments to the strip. Whether
  // every file was taken: false when the editor was busy or unmounted, or became so before the last one landed, or when
  // `signal` aborted first (P3-G).
  addFiles(files: File[], at?: number, signal?: AbortSignal): Promise<boolean> {
    return this.readBatch(() => this.readFiles(files, at, signal));
  }

  private async readFiles(files: File[], at?: number, signal?: AbortSignal): Promise<boolean> {
    const epoch = this.attachmentEpoch;
    const taking = () => this.taking(epoch, signal);
    if (!taking() || (files.length > 0 && this.refusesLocalFiles())) return false;
    if (at !== undefined && at > 0 && this.editor) this.editor.commands.setTextSelection(at);
    const machine = this.inputs.uploadsTo ?? null; // P5 O7 M4
    const { terminalMedia } = this.inputs;
    if (files.length > 0 && terminalMedia && !terminalMedia.available) {
      warn(terminalMedia.reason);
      return false;
    }
    for (const file of files) {
      if (!taking()) return false;
      const action: DropAction = terminalMedia ? terminalFile(file) : machine === null ? classifyFile(file, this.client.pathForFile(file)) : classifyRemoteFile(file, machine);
      if (action.kind === 'image') {
        if (!(await this.attachImage(file.name, file, file.type, epoch, signal))) return false;
      } else if (action.kind === 'pdf') {
        const data = await fileBase64(file);
        if (!taking()) return false;
        this.addAttachment({ id: atomId('attachment'), kind: 'document', name: file.name, mediaType: 'application/pdf', bytes: file.size, data, persisted: true });
      } else if (action.kind === 'upload') {
        const upload = await this.uploadOf(file.name, file, file.type);
        if (!taking()) return false;
        this.addAttachment(upload);
      } else if (action.kind === 'mention') {
        const id = this.insertMention(action.path);
        if (id !== null) this.heldDrops.set(id, file);
      }
      else if (action.kind === 'text') {
        const text = await file.text();
        if (!taking()) return false;
        this.insertPasted(text, file.name);
      } else warn(action.reason);
    }
    return true;
  }

  // P3-G (§D4.3): files from outside the editor (Mark-up's Add to chat, the attachment queue) wait for the stored draft
  // to be restored, so they join it: the restoration fills only an editor still empty, and would otherwise be skipped
  // (and the draft written over). A remount meanwhile is waited for in its turn. An aborted `signal` adds nothing.
  private async attachFromOutside(files: File[], signal?: AbortSignal): Promise<boolean> {
    for (;;) {
      const lifetime = this.lifetime;
      await this.restoring;
      if (!this.live || signal?.aborted || this.busy) return false; // a message on its way: they come again after it, with their words
      if (this.lifetime === lifetime) return this.addFiles(files, undefined, signal);
    }
  }

  // ---- E9: dictation (E9 execution document, Design §7) -----------------------------------------------------------

  // Opens the interim range at the caret (the editor takes focus first: at its selection, read from the DOM, when
  // focused, else at the caret the human left, else at the end, as `insertText` does; P2-F, L135), deleting nothing: a selection stays and the words go after it, inside its last text
  // block, so a refused or cancelled capture leaves the document exactly as it was. Whether the words get a leading
  // space is decided once, here.
  private beginDictation(onEnded: () => void): DictationSink | null {
    const editor = this.editor;
    if (!editor || editor.isDestroyed || this.busy || submissions.has(this.inputs.appSessionId) || this.inputs.disabled !== null) return null;
    this.endDictation('remove'); // one sink at a time
    if (editor.isFocused) syncSelectionFromDOM(editor.view); // the selection the arrow keys moved, which ProseMirror may not have read
    else editor.commands.focus(this.caretLeft ? null : 'end'); // `null`: the kept selection
    editor.view.focus();
    const at = dictationStart(editor.state);
    const space = needsLeadingSpace(editor.state, at);
    openInterim(editor.view, at);
    const session: Dictation = { ended: false, onEnded };
    this.dictation = session;
    const words = (text: string) => inlineFragment(editor.schema, inlineContent(text === '' || !space ? text : ` ${text}`));
    const closing = () => {
      if (session.ended) return false;
      session.ended = true;
      this.dictation = null;
      return true;
    };
    return {
      partial: (text) => {
        if (!session.ended) replaceInterim(editor.view, words(text));
      },
      final: (text) => {
        if (closing()) settleFinal(editor.view, words(text));
      },
      cancel: () => {
        if (closing()) closeInterim(editor.view, true);
      },
    };
  }

  // The editor ends the open sink itself and says so: the words kept as ordinary text (`keep`), removed (`remove`), or
  // left as an edit already settled them (null).
  private endDictation(words: 'keep' | 'remove' | null): void {
    const session = this.dictation;
    if (!session) return;
    session.ended = true;
    this.dictation = null;
    const editor = this.editor;
    if (words !== null && editor && !editor.isDestroyed) closeInterim(editor.view, words === 'remove');
    session.onEnded();
  }


  // Mod client repair, U4: the caret a fill asked for, an offset into the whole draft it left, and the paint over its words
  private dressFill(text: string, mode: 'replace' | 'append' | 'insert', cursor: number | undefined, runs: readonly TextRun[]): void {
    const { state, view } = this.editor!;
    const flat = flatten(state.doc);
    const from = Math.max(0, (mode === 'append' ? flat.text.length : offsetAt(flat, state.selection.head)) - text.length);
    const tr = painted(state.tr, flat, runs.map((run) => ({ ...run, start: run.start + from, end: run.end + from })));
    if (cursor !== undefined) tr.setSelection(TextSelection.create(state.doc, posAt(flat, cursor)));
    this.byApp(() => view.dispatch(tr));
  }

  handle(): EditorHandle {
    const editor = () => this.editor!;
    return {
      // Tiptap's command, in a frame of our own (its own defers a frame too): the frame yields to a menu, dialog or popover
      // opened since the call (⇧⌘M right after a chip's menu gave the keyboard back), which the late focus closed
      // Focused already, or a view not mounted yet: Tiptap's command itself, which returns before its frame and dispatches
      // its transaction as ever. Else its call-time part as it does it (the transaction, stored marks kept on a text
      // selection), and the focus and scroll in our frame.
      focus: () => {
        const tiptap = editor();
        let deferred = false;
        try {
          deferred = !tiptap.view.hasFocus();
        } catch {
          // not mounted: the command's own guard answers
        }
        if (!deferred) return void tiptap.commands.focus();
        tiptap.commands.command(({ tr }) => {
          if (tr.selection instanceof TextSelection && tr.storedMarks) tr.setStoredMarks(tr.storedMarks);
          return true;
        });
        const asked = overlayHolding();
        requestAnimationFrame(() => {
          if (tiptap.isDestroyed) return;
          const holder = overlayHolding();
          if (holder !== null && holder !== asked) return;
          tiptap.view.focus();
          tiptap.commands.scrollIntoView();
        });
      },
      submit: (when) => void this.submit(when),
      insertText: (text, options) => {
        if (this.busy) return;
        const at = options?.end ? editor().chain().focus('end') : editor().isFocused ? editor().chain() : editor().chain().focus(this.caretLeft ? null : 'end'); // `null`: the kept selection
        if (options?.end) {
          at.insertContent(inlineContent(isEmptyDoc(editor().getJSON()) ? text : `\n\n${text}`)).run();
          return;
        }
        // board ticket 739: text nodes and hard breaks, never a string the editor would parse as markup (ticket 733a: its
        // writer checked these bytes, and a parse would decode entities and break lines after the check)
        if (!options?.separated) {
          at.insertContent(inlineContent(text)).run();
          return;
        }
        at.run(); // P3-G: the caret first, so the text before it can be read
        editor().chain().insertContent(inlineContent(needsLeadingSpace(editor().state, editor().state.selection.from) ? ` ${text}` : text)).run();
      },
      doc: () => this.aside?.flight.doc ?? editor().getJSON(),
      serialize: () => serializeDraft(this.aside?.flight.doc ?? editor().getJSON(), { sessionId: this.inputs.sessionId, cwd: this.inputs.cwd }),
      clear: () => {
        if (this.busy) return;
        this.supersede();
        this.setDoc(emptyDoc(), { silently: false, caret: null });
      },
      removeAttachment: (id) => this.setAttachments(attachmentsOf(editor().getJSON()).filter((a) => a.id !== id)),
      attachPicked: (files, canAddDirectory) => this.readBatch(async () => {
        // The native picker may already be open while a previous submission is settling. Hold this
        // batch through its selection, at the same editor epoch, and judge availability on return.
        const epoch = this.attachmentEpoch;
        const picked = Array.isArray(files) ? files : await files;
        if (this.busy) await submissions.get(this.inputs.appSessionId)?.done;
        if (!this.taking(epoch) || picked.length === 0 || this.refusesLocalFiles()) return;
        const { terminalMedia } = this.inputs;
        if (terminalMedia && !terminalMedia.available) return warn(terminalMedia.reason);
        for (const file of picked) {
          if (!this.taking(epoch)) return;
          if (terminalMedia) {
            const action = terminalFile({ name: file.name, type: file.mediaType ?? '', size: file.bytes });
            if (action.kind === 'refused' || file.data === null) {
              warn(action.kind === 'refused' ? action.reason : LANE_A_WORDS.otherContent);
              continue;
            }
          }
          const machine = this.inputs.uploadsTo ?? null;
          if (machine !== null && !terminalMedia) {
            if (file.mediaType === 'inode/directory') {
              warn(canAddDirectory ? `To add a folder on ${machine}, use Add directory…` : `A folder on ${machine} can’t be added from here.`);
              continue;
            }
            const action = classifyRemoteFile({ name: file.name, type: file.mediaType ?? '', size: file.bytes }, machine);
            if (action.kind === 'refused') {
              warn(action.reason);
              continue;
            }
            if (action.kind === 'upload' && file.data !== null) {
              this.addAttachment({ id: atomId('attachment'), kind: 'file', name: file.name, mediaType: file.mediaType ?? 'application/octet-stream', bytes: file.bytes, data: file.data, persisted: true });
              continue;
            }
          }
          if (file.data === null) {
            const refusal = pathRefusal(file.name, file.path); // U1c: such a path is mentioned by no one (paste.ts)
            if (machine !== null) warn(PICKED_BY_PATH(file.name, machine));
            else if (refusal !== null) warn(refusal);
            else this.insertMention(file.path);
          }
          else if (file.mediaType === 'application/pdf')
            this.addAttachment({ id: atomId('attachment'), kind: 'document', name: file.name, mediaType: 'application/pdf', bytes: file.bytes, data: file.data, persisted: true });
          else {
            const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
            await this.attachImage(file.name, new Blob([bytes], { type: file.mediaType ?? '' }), file.mediaType ?? '', epoch);
          }
        }
      }),
      attachFiles: (files, options) => this.attachFromOutside(files, options?.signal), // P3-G
      addReference: (label, text) => {
        // Only the live, ordinary draft the user can see. No pending edit that could arrive after a send.
        const current = this.editor;
        if (!this.live || !this.loaded || this.unread || !current || current.isDestroyed || !current.isEditable || current.view.composing) return false;
        const { appSessionId, disabled, sessionId, cwd } = this.inputs;
        if (disabled !== null || this.busy || this.submitAfterConverting || this.converting || submissions.has(appSessionId)) return false;
        if (this.dictation || this.search || this.nav.index !== null) return false;
        const message = serializeDraft(current.getJSON(), { sessionId, cwd });
        if (message.mode !== 'send' || /^\s*[!#/]/.test(message.display)) return false;
        // A named text atom keeps the locator inert, inspectable and transferable using the normal draft format.
        const { state, view } = current;
        const end = Selection.atEnd(state.doc).to;
        const chip = state.schema.nodeFromJSON(pastedBlock(text, atomId('reference'), label));
        const tr = closeHistory(state.tr).insert(end, chip);
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end + chip.nodeSize)).scrollIntoView());
        view.focus();
        return true;
      },
      restored: () => this.restoring, // P5 O7 M4
      openSlash: () => { if (!this.busy) editor().chain().focus().insertContentAt(1, '/').run(); },
      openWidget: (name, args = '' /* C11: the argument a widget opens with */) => this.openWidget(name, args),
      // R2
      promptBox: () => {
        const { doc, selection } = this.aside?.state ?? editor().state;
        const text = serializeDraft(doc.toJSON() as ComposerDoc, { sessionId: this.inputs.sessionId, cwd: this.inputs.cwd }).display;
        return { text, cursor: Math.min(text.length, offsetAt(flatten(doc), selection.head)) };
      },
      fill: (text, mode, { cursor, runs } = {}) => {
        // UX wave U6e (ticket 675): nor while a Send waits for a drop's conversion, whose serialise would carry the fill
        if (this.busy || this.submitAfterConverting || submissions.has(this.inputs.appSessionId) || this.inputs.disabled !== null) return false;
        this.revision += 1;
        if (mode === 'replace') {
          this.supersede(); // even an empty box with empty text
          this.setDoc(textDoc(text), { silently: false, caret: 'end', edit: true });
        } else {
          this.byApp(() => editor().chain().focus(mode === 'append' ? 'end' : null).insertContent(inlineContent(text)).run());
          this.inputs.onEdit?.(editor().getJSON());
        }
        if (cursor !== undefined || runs) this.dressFill(text, mode, cursor, runs ?? []);
        return true;
      },
      refreshPlaceholder: () => {
        const view = editor().view;
        view.dispatch(view.state.tr.setMeta('placeholder', true)); // the placeholder's decoration is read again
      },
      // UX wave U4a M3 (Interfaces F): a take-back's document into an empty box; its own read-only hold does not refuse it
      load: (doc) => {
        const current = this.editor;
        if (!current || this.busy || submissions.has(this.inputs.appSessionId) || !isEmptyDoc(current.getJSON())) return false;
        this.revision += 1;
        this.supersede();
        // and every pending write of the document it replaces, the timer's and the unmount flush's: an emptied box's
        // write landing after the settle would save nothing over the message (the panel's finding 1)
        this.writer.cancel();
        this.nav = { index: null, draft: null };
        this.search = null;
        if (current.isEditable) {
          this.setDoc(doc, { silently: true, caret: 'end' });
          return true;
        }
        // held: a view that is not editable takes no focus, and Tiptap's deferred focus would take it later from wherever
        // it went meanwhile; the caret goes to the end and the focus is owed to the hold's end
        this.setDoc(doc, { silently: true, caret: null });
        current.view.dispatch(current.state.tr.setSelection(Selection.atEnd(current.state.doc)));
        this.focusOwed = { from: document.activeElement };
        return true;
      },
      replaceDoc: (doc) => this.replaceDoc(doc),
      settleWith: (replaces, taken) => this.settleWith(replaces, taken),
      clearSettle: () => void (this.settleForm = null),
      beginDictation: (onEnded) => this.beginDictation(onEnded), // E9
      settleDictation: () => this.endDictation('keep'), // E9
      attachPasted: (block, options) => this.attachPasted(block, options), // UX wave U6b-5a
    };
  }
}
