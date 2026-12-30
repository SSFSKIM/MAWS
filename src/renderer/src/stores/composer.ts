// Per-session composer state that outlives any one mounted composer (C7 execution document, Composer public surface,
// `useComposerStore`). M2 lands the seam the request card and the docked frame need before the composer exists:
// a pending prefill per session (the refusal dialog's Edit prompt, C6's edit-and-resubmit and C10's hand-back put the
// document here; M4's Composer takes it when mounted, so a prefill made from a session's status waits for the pane),
// and the focus targets a mounted composer registers (the docked frame gives focus back through them; UX wave U1b: the
// marks of the requests a docked placement showed went with the dock). M3 adds the `#` target each
// session remembers; M4 adds the composer's own state beside these: the synchronous `starting` gate of an unstarted
// session's first send and the resubmit state the edit-and-resubmit flow (M4b) drives, each per session so they outlive
// a tab switch. The final fixes add the models each session's engine last listed (C11's Session info and widgets read
// them; the model chip names its model from `engine.models`). W3 (B6): the user bubble a session edits in place, with
// its text, which outlives the virtualised row it sits in; the composer has no edit mode any more.
import { create } from 'zustand';
import type { TextRun } from '@shared/engine/surface';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import type { ListModelsResponse } from '@shared/wire/control';
import type { DictationSink } from '../composer/editor/controller'; // E9
import type { AttachedBlock } from '../composer/editor/pasted-block'; // UX wave U6b-5a
import { oneLine } from '../composer/editor/mention-text'; // board ticket 739
import type { Anchor } from '@shared/anchor/anchor'; // E11
import type { AnchorFrame } from '../transcript/model/rows'; // E11
import type { StoredForm } from '../composer/composed-prefill'; // ticket 733a

export interface Prefill {
  text: string; // the row's text with `[Pasted text #n +L lines]` placeholders in place
  pasted?: Array<{ name: string; text: string }>; // placeholder order; each becomes a Pasted atom; a placeholder with no entry becomes an unavailable atom
  // W3 (B6): instead of `pasted`, an edited text's bodies keyed by the placeholder that named each:
  // a placeholder takes the body it names wherever the edit moved it; one it does not name is unavailable
  bodies?: Readonly<Record<string, string>>;
  images?: Array<{ name: string; mediaType: string; data: string }>; // base64, re-attached
}

// W3 (B6; charter line 134 and §5.3 as amended 2026-10-01): a user bubble edited in place. Send rewinds the session to
// `messageUuid` (with the seen cursor, the transcript's newest user uuid when the edit began) and resends the text; a
// `blocked` prompt (a hook stopped it, so it never reached the model) is sent as a new message instead. The text keeps
// the row's pasted placeholders, whose bodies (keyed by the placeholder that named each when the edit began, so one the
// human deletes or moves takes no other's body) and the row's images go with the send.
export interface InlineEdit {
  messageUuid: MessageUuid;
  seenCursor: MessageUuid | null;
  kind: 'edit' | 'blocked';
  text: string;
  bodies: NonNullable<Prefill['bodies']>;
  images: NonNullable<Prefill['images']>;
  framing?: { anchor: Anchor } & AnchorFrame; // E11 (scale-review C scalpel-2#1): an anchored bubble's framing, which the resend restores around the edited comment
  form: StoredForm; // ticket 733a (Design 5): the stored row's form, read by its own reader when the edit began; null, a person's message
}

// P3-G: `signal` cancels an attachment still pending (§D4.2: Escape discards everything).
export interface AttachOptions {
  signal?: AbortSignal;
}

export interface FocusTarget {
  addReference?(label: string, text: string): boolean;
  focusEditor(): void;
  focusFrame(): void;
  insertText(text: string, options?: { separated?: boolean; end?: boolean }): void; // at the editor's caret, the one it left when not focused, else at the end (C11's insertComposerText); P3-G: `separated`, a space first when it would join the text before the caret; `end`, on lines of its own after all that is written
  // P3-G (§D4.3): files attached as a drop or a paste attaches them (an image to the strip, downscaled and capped),
  // added to the draft once it is restored; Mark-up's Add to chat and the attachment queue. Whether the composer took
  // them: false while it is busy (a send in flight), once it is no longer live, or once `signal` aborted (Mark-up
  // discarded while the picture was converting), in which case nothing is added.
  attachFiles?(files: File[], options?: AttachOptions): Promise<boolean>;
  openWidget?(name: string, args: string): boolean; // C11: a registered widget over the composer, with its argument (openComposerWidget)
  // R2: the engine's prompt requests on a plugin's behalf (engine-surface/asks.ts): the box as it stands, a fill taken
  // or refused (a card holds the box, the editor is read-only), a suggestion shown or refused (the box holds text, a
  // turn runs)
  prompt?: {
    read(): { text: string; cursor: number };
    fill(text: string, mode: 'replace' | 'append' | 'insert', dress?: { cursor?: number; runs?: readonly TextRun[] }): boolean; // the caret and the paint it asked for
    suggest(text: string): boolean;
  };
  // UX wave U4a M5 (decision 21): whether the box and its toolbar are shown, false while a card holds the composer's
  // place; the app's menu chords ask for nothing then
  draftShown?(): boolean;
  // E9: a dictation's words at the editor's caret (composer/dictation/); null while a card covers the box, the editor is
  // read-only or a submission is in flight. `onEnded` fires once when the composer ends the sink itself.
  dictation?: { begin(onEnded: () => void): DictationSink | null };
  // UX wave U1b (§F): whether the box is empty, the emptiness that greys Send; ⌘↩ allows a prompt only beside an empty
  // box (a target without it, like no composer at all, counts as empty)
  empty?(): boolean;
  // UX wave U6b-5a (decision 8; Interfaces §C; composer/attach-pasted.ts): an attached block, the composer deciding where
  // it stands. By 'press' (mounted at the press), where its box can take the keyboard, the block at the caret and the
  // keyboard with it: 'shown'. Where it cannot, and always by 'hand-over' (it mounted while an attach was on its way),
  // the block at the end, saved at once: 'kept'. The rest are its editor's own answers. `signal`: the hand-over ended.
  // `atPress`: where the keyboard was as the attach began.
  attachPasted?(block: AttachedBlock, by: 'press' | 'hand-over', signal?: AbortSignal, atPress?: Element | null): Promise<'shown' | 'kept' | 'present' | 'unsaved' | 'unread' | 'held' | 'busy' | 'closed' | 'gone'>;
}

// Where edit-and-resubmit stands (C7 execution document, "Edit-and-resubmit and the fork seam"); M4b drives it from
// `composer/resubmit-seam.ts` (W3: over the bubble edited in place). Every state keeps the edited text; only `sent`
// clears it (and `sent` is left at once: the accepted send ends the edit and the record returns to `idle`).
export type ResubmitState = 'idle' | 'confirming' | 'rewinding' | 'rewind_uncertain' | 'rewind_unresolved' | 'rewound_awaiting_send' | 'sent';

// The state with what its banner says: `exited` (idle after the engine exited mid-rewind), `sendFailed` (rewound, and
// the send that followed failed), `autoSend` (rewound by the human's own confirm: the composer sends the edited text
// as part of that decision; a rewind confirmed only later by the transcript waits for Send), `sending` (the edit's one
// send or fork is with the host, in whatever state it left: nothing else is taken until it answers).
export interface Resubmit {
  state: ResubmitState;
  exited: boolean;
  sendFailed: boolean;
  autoSend: boolean;
  sending: boolean;
}
const IDLE_RESUBMIT: Resubmit = Object.freeze({ state: 'idle', exited: false, sendFailed: false, autoSend: false, sending: false }) as Resubmit;

// Where `#` appends (C3's `session.memoryAppend` target): the memory dialog's project or user file, or a listed path.
export interface MemoryTarget {
  kind: 'user' | 'project' | 'path';
  path: string | null;
}
export const DEFAULT_MEMORY_TARGET: MemoryTarget = Object.freeze({ kind: 'project', path: null }) as MemoryTarget;

export interface UnconfirmedMode { text: string; at: number; target?: MemoryTarget }

export interface ComposerState {
  prefills: ReadonlyMap<AppSessionId, Prefill>;
  focusTargets: ReadonlyMap<AppSessionId, FocusTarget>;
  focusOnMount: ReadonlySet<AppSessionId>; // W9 (H3): a new tab's composer takes the keyboard when it mounts, once
  uncertain: ReadonlyMap<AppSessionId, readonly UnconfirmedMode[]>; // ! and # with no known outcome, for ↑ in this window
  memoryTargets: ReadonlyMap<AppSessionId, MemoryTarget>; // M3: the `#` target chosen per session
  starting: ReadonlySet<AppSessionId>; // M4: an unstarted session's first send is with C10's `start`
  inlineEdits: ReadonlyMap<AppSessionId, InlineEdit>; // W3 (B6): the bubble each session edits in place
  resubmit: ReadonlyMap<AppSessionId, Resubmit>; // M4b: absent is IDLE_RESUBMIT
  models: ReadonlyMap<AppSessionId, readonly ListedModel[]>; // the engine's latest `session.listModels` answer per session
  chipWidgets: ReadonlyMap<AppSessionId, ChipWidgetRequest>; // W3: the model chip's open menu (`/model`, `/effort`, `/fast`, or the chip itself)
  modeMenus: ReadonlySet<AppSessionId>; // UX wave U4a M5: the mode chip's open menu (the chip itself, or ⇧⌘M)
  chipViews: ReadonlyMap<AppSessionId, ChipView>; // UX wave U4a M5: the view the model chip's open menu shows now
  attachmentQueue: ReadonlyMap<AppSessionId, readonly QueuedAttachment[]>; // P3-G: what waits for a composer to take it
  // UX wave U4a M3 (decision 15): the stack's window-life state per session: whether a folded stack is open, the one
  // notice line, and the next-step messages a Send now was answered for (each reads "Sending…" until the engine starts it)
  stackOpen: ReadonlySet<AppSessionId>;
  stackNotices: ReadonlyMap<AppSessionId, StackNotice>;
  sendingNow: ReadonlyMap<AppSessionId, ReadonlySet<string>>;
}

// UX wave U4a M3: the stack's notice line: its words, and the row the act was about (null: none, or a key's act), whose own
// leaving does not clear it; `id` tells two notices of the same words apart.
export interface StackNotice {
  id: number;
  text: string;
  subject: string | null;
}

// P3-G (§D4.3): files and the text that goes with them (Mark-up's picture and its label), for a session's composer to add
// to its draft.
export interface QueuedAttachment {
  files: readonly File[];
  text: string;
  end?: boolean; // after all that is written, on lines of its own, and not where the caret is
}

// W3: the widget the model chip's menu shows (opened by the chip, the palette, a typed command or `openComposerWidget`),
// until it closes; `nonce` tells two opens of the same name apart.
// UX wave U4a M5 (decision 21): which of the model selector's two views is on screen; the selector moves between them
// itself (a pick returns to effort, its row opens the model list), so the menu chords read this, not the request's name.
export type ChipView = 'model' | 'effort';

export interface ChipWidgetRequest {
  name: string;
  args: string;
  nonce: number;
  focus?: 'slider'; // UX wave U4a M5 (decision 21): ⇧⌘E's effort view puts the keyboard on the slider
}

export type ListedModel = ListModelsResponse['models'][number];

const initial = (): ComposerState => ({
  prefills: new Map(),
  focusTargets: new Map(),
  focusOnMount: new Set(),
  uncertain: new Map(),
  memoryTargets: new Map(),
  starting: new Set(),
  inlineEdits: new Map(),
  resubmit: new Map(),
  models: new Map(),
  chipWidgets: new Map(),
  modeMenus: new Set(),
  chipViews: new Map(),
  attachmentQueue: new Map(),
  stackOpen: new Set(),
  stackNotices: new Map(),
  sendingNow: new Map(),
});

export const useComposerStore = create<ComposerState>()(initial);

export function resetComposerStore(): void {
  draining.clear();
  useComposerStore.setState(initial());
}

// Replaces the session's untaken prefill: the latest ask wins.
export function prefillComposer(appSessionId: AppSessionId, prefill: Prefill): void {
  useComposerStore.setState((s) => ({ prefills: new Map(s.prefills).set(appSessionId, prefill) }));
}

// P2-A (2026-10-09): a record's card continuation asks the composer to clear once the host accepted the message the
// card held; the composer takes it as it takes a prefill (an empty one), so its editor empties and its draft goes.
export function clearComposer(appSessionId: AppSessionId): void {
  prefillComposer(appSessionId, { text: '' });
}

// The composer's side: the pending prefill, removed as it is taken.
export function takePrefill(appSessionId: AppSessionId): Prefill | null {
  const prefill = useComposerStore.getState().prefills.get(appSessionId) ?? null;
  if (prefill) {
    useComposerStore.setState((s) => {
      const prefills = new Map(s.prefills);
      prefills.delete(appSessionId);
      return { prefills };
    });
  }
  return prefill;
}

// W9 (H3): the session's composer takes the keyboard when it next mounts (C5's `createSession` marks the tab it opens,
// so the strip's "+", the sidebar's New chat and "+", ⌘N and the empty pane all hand focus over). One-shot:
// the registration below takes it.
export function markFocusOnMount(appSessionId: AppSessionId): void {
  useComposerStore.setState((s) => ({ focusOnMount: new Set(s.focusOnMount).add(appSessionId) }));
}

// A mounted composer's focus target; the latest registration for a session wins and a disposer removes only its own. A
// session marked by `markFocusOnMount` gives its frame the focus as it registers (`focusFrame`: a docked card still wins).
export function registerFocusTarget(appSessionId: AppSessionId, target: FocusTarget): () => void {
  const marked = useComposerStore.getState().focusOnMount.has(appSessionId);
  useComposerStore.setState((s) => {
    const next: Partial<ComposerState> = { focusTargets: new Map(s.focusTargets).set(appSessionId, target) };
    if (marked) {
      const focusOnMount = new Set(s.focusOnMount);
      focusOnMount.delete(appSessionId);
      next.focusOnMount = focusOnMount;
    }
    return next;
  });
  if (marked) target.focusFrame();
  if (target.attachFiles) drainComposerAttachments(appSessionId); // P3-G
  return () => {
    if (useComposerStore.getState().focusTargets.get(appSessionId) !== target) return;
    useComposerStore.setState((s) => {
      const focusTargets = new Map(s.focusTargets);
      focusTargets.delete(appSessionId);
      return { focusTargets };
    });
  };
}

// ---- P3-G (§D4.3): the attachment queue ---------------------------------------------------------------------------------

// Mark-up's Add to chat for a session with no composer able to take it (none mounted, or the one asked went meanwhile).
// It never replaces the draft, as a prefill would: the composer adds the files to its restored draft and inserts the text
// at the caret, when it registers, when it accepts files again after a send, or now when one is registered.
export function queueComposerAttachment(appSessionId: AppSessionId, attachment: QueuedAttachment): void {
  useComposerStore.setState((s) => ({ attachmentQueue: new Map(s.attachmentQueue).set(appSessionId, [...(s.attachmentQueue.get(appSessionId) ?? []), attachment]) }));
  drainComposerAttachments(appSessionId);
}

// One drain at a time per session, so items land in the order they were queued; an ask while one runs makes it go round
// again once it ends (a composer that refused may accept by then).
const draining = new Map<AppSessionId, { again: boolean }>();

// The session's queue into its registered composer, in order: on its registration, on a new item, and when the composer
// accepts files again (its send settled). Each item stays queued until a composer took it; what a composer refuses
// (busy) waits for the next ask, and one that went meanwhile hands the rest to its successor.
export function drainComposerAttachments(appSessionId: AppSessionId): void {
  const running = draining.get(appSessionId);
  if (running) {
    running.again = true;
    return;
  }
  const run = { again: false };
  draining.set(appSessionId, run);
  void (async () => {
    try {
      do {
        run.again = false;
        await drainOnce(appSessionId);
      } while (run.again);
    } finally {
      if (draining.get(appSessionId) === run) draining.delete(appSessionId);
    }
  })();
}

async function drainOnce(appSessionId: AppSessionId): Promise<void> {
  for (;;) {
    const target = useComposerStore.getState().focusTargets.get(appSessionId);
    const head = useComposerStore.getState().attachmentQueue.get(appSessionId)?.[0];
    if (!target?.attachFiles || !head) return;
    if (await target.attachFiles([...head.files])) {
      unqueue(appSessionId, head);
      target.insertText(head.text, head.end === true ? { end: true } : { separated: true });
      continue;
    }
    if (useComposerStore.getState().focusTargets.get(appSessionId) === target) return; // busy: kept for the next ask
  }
}

function unqueue(appSessionId: AppSessionId, taken: QueuedAttachment): void {
  useComposerStore.setState((s) => {
    const rest = [...(s.attachmentQueue.get(appSessionId) ?? [])];
    const at = rest.indexOf(taken);
    if (at < 0) return s;
    rest.splice(at, 1);
    const attachmentQueue = new Map(s.attachmentQueue);
    if (rest.length > 0) attachmentQueue.set(appSessionId, rest);
    else attachmentQueue.delete(appSessionId);
    return { attachmentQueue };
  });
}

export const memoryTargetOf = (state: ComposerState, appSessionId: AppSessionId): MemoryTarget => state.memoryTargets.get(appSessionId) ?? DEFAULT_MEMORY_TARGET;

export function setMemoryTarget(appSessionId: AppSessionId, target: MemoryTarget): void {
  useComposerStore.setState((s) => ({ memoryTargets: new Map(s.memoryTargets).set(appSessionId, target) }));
}

// ---- M4: the composer's own per-session state ------------------------------------------------------------------------

export const isStarting = (state: ComposerState, appSessionId: AppSessionId): boolean => state.starting.has(appSessionId);

// Set synchronously before C10's `start` is awaited, cleared when it settles: a second submission in the same tick reads it.
export function setStarting(appSessionId: AppSessionId, on: boolean): void {
  if (useComposerStore.getState().starting.has(appSessionId) === on) return;
  useComposerStore.setState((s) => {
    const starting = new Set(s.starting);
    if (on) starting.add(appSessionId);
    else starting.delete(appSessionId);
    return { starting };
  });
}

// ---- W3 (B6): the bubble edited in place --------------------------------------------------------------------------

export const inlineEditOf = (state: ComposerState, appSessionId: AppSessionId): InlineEdit | null => state.inlineEdits.get(appSessionId) ?? null;

export function setInlineEdit(appSessionId: AppSessionId, edit: InlineEdit | null): void {
  useComposerStore.setState((s) => {
    const inlineEdits = new Map(s.inlineEdits);
    if (edit) inlineEdits.set(appSessionId, edit);
    else inlineEdits.delete(appSessionId);
    return { inlineEdits };
  });
}

export function setInlineText(appSessionId: AppSessionId, text: string): void {
  const edit = inlineEditOf(useComposerStore.getState(), appSessionId);
  if (edit && edit.text !== text) setInlineEdit(appSessionId, { ...edit, text });
}

export const resubmitRecordOf = (state: ComposerState, appSessionId: AppSessionId): Resubmit => state.resubmit.get(appSessionId) ?? IDLE_RESUBMIT;

// Replaces the session's record: a bare state, or a state with the flags it carries (every flag not given is false).
export function setResubmit(appSessionId: AppSessionId, next: ResubmitState | (Partial<Resubmit> & { state: ResubmitState })): void {
  const record: Resubmit = { ...IDLE_RESUBMIT, ...(typeof next === 'string' ? { state: next } : next) };
  useComposerStore.setState((s) => {
    const resubmit = new Map(s.resubmit);
    if (record.state === 'idle' && !record.exited && !record.sending) resubmit.delete(appSessionId);
    else resubmit.set(appSessionId, record);
    return { resubmit };
  });
}

// C11's ask: text at the caret of the session's mounted composer, the document kept. Unfocused (a dialog widget holds the
// keyboard), at the caret the editor left when it lost focus; at the end when it has had none since its document was set.
// Board ticket 739: what a widget inserts is a name (a skill's, an agent's), one line by its nature (`oneLine`).
export function insertComposerText(appSessionId: AppSessionId, text: string): void {
  const target = useComposerStore.getState().focusTargets.get(appSessionId);
  if (target) target.insertText(oneLine(text));
  else console.warn(`[composer] insertComposerText: no composer is mounted for ${appSessionId}`);
}

// C11 start: a registered slash widget opened over the session's mounted composer with an argument, from anywhere (the
// context widget's Compact…, Session info's actions); whether one opened.
export function openComposerWidget(appSessionId: AppSessionId, name: string, args: string): boolean {
  const target = useComposerStore.getState().focusTargets.get(appSessionId);
  if (target?.openWidget) return target.openWidget(name, args);
  console.warn(`[composer] openComposerWidget: no composer is mounted for ${appSessionId}`);
  return false;
}
// C11 end

// The session's listed models, kept past any one read (the model chip's name comes from C10's `engine.models`).
export const listedModelsOf = (state: ComposerState, appSessionId: AppSessionId): readonly ListedModel[] | null => state.models.get(appSessionId) ?? null;

export function rememberListedModels(appSessionId: AppSessionId, models: readonly ListedModel[]): void {
  useComposerStore.setState((s) => (s.models.get(appSessionId) === models ? s : { models: new Map(s.models).set(appSessionId, models) }));
}

// ---- W3: the model chip's menu, opened from the editor ----------------------------------------------------------------

let chipNonce = 0;
export function requestChipWidget(appSessionId: AppSessionId, name: string, args: string, focus?: ChipWidgetRequest['focus']): void {
  chipNonce += 1;
  const request: ChipWidgetRequest = { name, args, nonce: chipNonce, ...(focus && { focus }) };
  useComposerStore.setState((s) => {
    const chipViews = new Map(s.chipViews);
    chipViews.delete(appSessionId); // the new request's widget says its own
    return { chipWidgets: new Map(s.chipWidgets).set(appSessionId, request), chipViews };
  });
}

/** The model selector's report of the view it shows, while the chip's menu is open. */
export function setChipView(appSessionId: AppSessionId, view: ChipView): void {
  if (!useComposerStore.getState().chipWidgets.has(appSessionId) || useComposerStore.getState().chipViews.get(appSessionId) === view) return;
  useComposerStore.setState((s) => ({ chipViews: new Map(s.chipViews).set(appSessionId, view) }));
}

/** The view the chip's open menu shows: the selector's report, else the view its request opens on; null while closed. */
export function chipViewOf(state: ComposerState, appSessionId: AppSessionId): ChipView | null {
  const open = state.chipWidgets.get(appSessionId);
  if (open === undefined) return null;
  return state.chipViews.get(appSessionId) ?? (open.name === 'model' ? 'model' : 'effort');
}

export function closeChipWidget(appSessionId: AppSessionId): void {
  if (!useComposerStore.getState().chipWidgets.has(appSessionId)) return;
  useComposerStore.setState((s) => {
    const chipWidgets = new Map(s.chipWidgets);
    chipWidgets.delete(appSessionId);
    const chipViews = new Map(s.chipViews);
    chipViews.delete(appSessionId);
    return { chipWidgets, chipViews };
  });
}

// ---- UX wave U4a M5: the mode chip's menu, opened by the chip or by ⇧⌘M (decision 21) ------------------------------------

export function requestModeMenu(appSessionId: AppSessionId): void {
  if (useComposerStore.getState().modeMenus.has(appSessionId)) return;
  useComposerStore.setState((s) => ({ modeMenus: new Set(s.modeMenus).add(appSessionId) }));
}

export function closeModeMenu(appSessionId: AppSessionId): void {
  if (!useComposerStore.getState().modeMenus.has(appSessionId)) return;
  useComposerStore.setState((s) => {
    const modeMenus = new Set(s.modeMenus);
    modeMenus.delete(appSessionId);
    return { modeMenus };
  });
}

// ---- UX wave U4a M3: the stack's window-life state ------------------------------------------------------------------

export function setStackOpen(appSessionId: AppSessionId, open: boolean): void {
  useComposerStore.setState((s) => {
    if (s.stackOpen.has(appSessionId) === open) return s;
    const stackOpen = new Set(s.stackOpen);
    if (open) stackOpen.add(appSessionId);
    else stackOpen.delete(appSessionId);
    return { stackOpen };
  });
}

let noticeId = 0;
/** The stack's one notice line for the session, replacing any before it. */
export function showStackNotice(appSessionId: AppSessionId, text: string, subject: string | null = null): void {
  noticeId += 1;
  const notice: StackNotice = { id: noticeId, text, subject };
  useComposerStore.setState((s) => ({ stackNotices: new Map(s.stackNotices).set(appSessionId, notice) }));
}

/** Clears the session's notice line; with an id, only that notice (a later one stays). */
export function clearStackNotice(appSessionId: AppSessionId, id?: number): void {
  const current = useComposerStore.getState().stackNotices.get(appSessionId);
  if (current === undefined || (id !== undefined && current.id !== id)) return;
  useComposerStore.setState((s) => {
    const stackNotices = new Map(s.stackNotices);
    stackNotices.delete(appSessionId);
    return { stackNotices };
  });
}

/** The next-step messages a Send now was answered for; the set replaces the session's. */
export function setSendingNow(appSessionId: AppSessionId, messageUuids: ReadonlySet<string>): void {
  useComposerStore.setState((s) => {
    const sendingNow = new Map(s.sendingNow);
    if (messageUuids.size === 0) sendingNow.delete(appSessionId);
    else sendingNow.set(appSessionId, messageUuids);
    return { sendingNow };
  });
}
