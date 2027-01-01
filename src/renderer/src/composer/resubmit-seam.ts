// Edit-and-resubmit (C7 execution document, "Edit-and-resubmit and the fork seam"; M4b; W3 B6, charter line 134 and
// §5.3 as amended 2026-10-01). A bubble's Edit (C6's `editAndResubmit`) turns the bubble itself into an editor, Codex's
// pattern: nothing is pulled into the composer. Its Send rewinds this session to that message and resends the edited
// text (the terminal's Esc Esc semantics); its Fork opens a forked session from that message through the provider C10
// registers; its Cancel puts the bubble back. A prompt a hook blocked (W1's `editPrompt`) never reached the model, so its
// in-place Send sends the text as a new message. The rewind is driven by the state machine below over the composer
// store's per-session `Resubmit` record, the text by the session's `InlineEdit`.
//
//   idle ─Send→ (confirming, only when a newer turn began after the edit did ─confirm→) rewinding
//     rewinding ─rewound: true→ the edited text is sent at once ─accepted→ idle (the edit ends)
//                                                              ╰failed→ rewound_awaiting_send (Retry sends again)
//              ├ rewound: false → idle, the engine's reason as a toast (the edit stays)
//              ├ target_not_found → the edit ends, its text goes into the composer
//              ├ the process left → idle, the exit note (the edit and its text kept)
//              ╰ an IpcError while ready → rewind_uncertain
//   rewind_uncertain: nothing is issued; C3's `boundary.rewind` for the target → rewound_awaiting_send (Send is the
//   human's); a process exit → idle; the window with no boundary → rewind_unresolved: Rewind again (one more rewind),
//   Send without rewinding, or Keep editing; a boundary still confirms it, and a Send without rewinding that fails
//   reconciles it again (the transcript read, then watched).
//
// The gate: `session.rewind` is issued once per human decision (a Send, a confirm, or Rewind again) and never repeated
// here; a rewind whose outcome the host could not report is reconciled against the transcript's `boundary.rewind`
// before any retry is offered; a send that fails after a rewind retries the send alone; one send or fork is with the
// host at a time, and until it answers nothing else is taken (the record's `sending`). Timers and subscriptions live
// here, per session, not in a component, so the flow outlives a tab switch and the bubble leaving the list (a rewind
// hides the turn it edits); the session's event batches are subscribed only while the rewind is uncertain or unresolved.
// An edit does not survive a reload (as Codex's does not): nothing in flight resumes on its own.
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { machineOf } from '@shared/machine/address';
import { press } from '../intents/press'; // RW6
import { contentWords } from '../intents/words';
import { conversationOf, runsWhere } from '../sessions/runs-where';
import { listenToLaunch } from '../lane-b/open-launch'; // RW5
import { isRemoteLaneB } from '../lane-b/remote-session';
import { acquireSession, refusalWords } from '../sessions/acquire'; // P2-A
import { inlineEditOf, resubmitRecordOf, setInlineEdit, setResubmit, useComposerStore, type InlineEdit, type Resubmit, type ResubmitState } from '../stores/composer';
import { useLayout } from '../stores/layout';
import { toast } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import type { TranscriptEntry } from '../stores/transcript';
import { useTranscriptStore } from '../transcript';
import { focusedSession } from './ComposerAppKeys';
import { newestUserUuid, type UserRow } from './edit-prefill';
import { composedPrefill, storedRowEdit } from './composed-prefill'; // ticket 733a
import { handBackEdit } from './hand-back'; // ticket 733a, the branch's review
import { prefillToDoc } from './editor/recall';
import { serializeDraft, type Serialized } from './editor/serialize';
import { anchoredTextOf } from '../transcript/model/user-text';
import { appendHistory, precheck, submitSerialized, type Dispatch } from './editor/submit';
import { sendErrorWords } from './submit/send-human-prompt';
import type { ContentBlock } from '@shared/graph/events';

// ---- the fork seam (C10 registers; null until then) ------------------------------------------------------------------

export interface ResubmitProvider {
  forkFrom(req: { appSessionId: AppSessionId; messageUuid: MessageUuid; content: string | ContentBlock[] }): Promise<{ appSessionId: AppSessionId }>;
}

let provider: ResubmitProvider | null = null;

export function registerResubmitProvider(p: ResubmitProvider): () => void {
  provider = p;
  return () => {
    if (provider === p) provider = null;
  };
}

export const resubmitProvider = (): ResubmitProvider | null => provider;

// ---- C6's two actions (registered from App.tsx's C7 block) ------------------------------------------------------------

const record = (appSessionId: AppSessionId): Resubmit => resubmitRecordOf(useComposerStore.getState(), appSessionId);
// A rewind in flight or unconfirmed, or the edit's send or fork with the host.
const inFlight = (appSessionId: AppSessionId) => {
  const { state, sending } = record(appSessionId);
  return sending || state === 'rewinding' || state === 'rewind_uncertain';
};
// The record at `state` with nothing with the host.
const at = (appSessionId: AppSessionId, state: ResubmitState) => record(appSessionId).state === state && !record(appSessionId).sending;

// The message `messageUuid` of the session's transcript, its bubble in place: `edit` rewinds and resends, `blocked` sends
// anew. Refused while the session's rewind is in flight or unconfirmed, or its edit is being sent (what goes is the edit
// in hand). Ticket 733a (Design 5): the row is the transcript store's, read by its message id, never one a caller hands
// over (a surface mod's rewrite is a drawing, not the message); a message the store does not hold opens no edit. The
// row's form, read by its own reader, goes with the edit and says what its resend is.
// A dialog's edit was requested before its answer was delivered: a turn since then needs confirmation too.
export function startInlineEdit(appSessionId: AppSessionId, messageUuid: MessageUuid, kind: InlineEdit['kind'], seenCursor?: MessageUuid): boolean {
  if (inFlight(appSessionId)) {
    toast({ level: 'info', text: record(appSessionId).sending ? 'Your edited message is being sent' : 'A rewind is in progress', actions: [], dismissible: true });
    return false;
  }
  const rows = useTranscriptStore.getState().rows(appSessionId);
  const row = rows.find((r): r is UserRow => r.kind === 'user' && r.messageUuid === messageUuid);
  if (row === undefined) return false;
  const opened = storedRowEdit(row);
  dispose(appSessionId);
  const framing = row.anchor && row.anchorFrame ? { framing: { anchor: row.anchor, ...row.anchorFrame } } : {}; // E11: the bubble edits the comment alone
  setInlineEdit(appSessionId, { messageUuid, seenCursor: kind === 'edit' ? seenCursor ?? newestUserUuid(rows) : null, kind, ...opened, ...framing });
  setResubmit(appSessionId, 'idle');
  return true;
}

// The action receives only the row, so the registered default's session is the focused pane's active tab (a click on the
// bubble's Edit has just moved focus into that pane); a surface drawing another session's transcript (the comment card's
// thread, P2-F F-C1) binds `editRowOf` to its own. Either edits that session's stored row of the message, when it holds one.
export function editRowOf(appSessionId: AppSessionId | null, row: UserRow, kind: InlineEdit['kind']): void {
  if (appSessionId === null || row.messageUuid === null) return;
  startInlineEdit(appSessionId, row.messageUuid, kind);
}

export const editAndResubmitRow = (row: UserRow): void => editRowOf(focusedSession(), row, 'edit');
// C6's editPrompt (W1): a prompt a hook blocked, edited in the same place, sent as a new message.
export const editPromptRow = (row: UserRow): void => editRowOf(focusedSession(), row, 'blocked');

// ---- the explicit-rewind state machine ---------------------------------------------------------------------------------

// C3's late window: a `rewind_conversation` response that arrives within it still yields `boundary.rewind`.
export const REWIND_WINDOW_MS = 60_000;

export type RewindOutcome = 'rewound' | 'refused' | 'uncertain' | 'stale';

interface Flight {
  generation: number; // a disposed flight's late answers are ignored
  offs: (() => void)[];
}
const flights = new Map<AppSessionId, Flight>();
// P2-A: the sessions whose edit is starting its session (the acquisition and the wait for ready): Cancel ends it there
// (the start itself goes on, the gesture having asked for it; nothing is rewound or sent).
const starting = new Set<AppSessionId>();

export const REWOUND_COPY = 'The conversation was already rewound past that message; your edited text is in the composer';

// Ends whatever the session's flow was waiting on (its timer, its subscriptions, an answer still in flight).
function dispose(appSessionId: AppSessionId): Flight {
  const flight = flights.get(appSessionId) ?? { generation: 0, offs: [] };
  starting.delete(appSessionId); // P2-A: a start the flight was waiting on is no longer this edit's
  flight.offs.splice(0).forEach((off) => off());
  flight.generation += 1;
  flights.set(appSessionId, flight);
  return flight;
}

// A hydrated transcript shows the edited message `target` rewound: a `boundary.rewind` names it (a rewind boundary is
// always a loose event of the transcript state; C6's row names no target), or a rewind to an earlier message hid the
// turn holding it (a hidden turn stays in `turns` but leaves `order`; a folded one leaves both). A rewind to any later
// message, or one this launch's transcript cannot place, proves nothing: a resumed launch's transcript begins after
// earlier launches' messages. Pure.
export function entryShowsRewind(entry: TranscriptEntry | undefined, target: MessageUuid): boolean {
  if (entry?.phase !== 'live') return false;
  const { loose, index, turns, order } = entry.state;
  const rewinds = loose.filter((event) => event.kind === 'boundary.rewind');
  if (rewinds.some((event) => event.targetMessageUuid === target)) return true;
  const turn = index.messages.get(target);
  return rewinds.length > 0 && turn !== undefined && turns.has(turn) && !order.includes(turn);
}

export const transcriptShowsRewind = (appSessionId: AppSessionId, target: MessageUuid): boolean => entryShowsRewind(useTranscriptStore.getState().entries[appSessionId], target);

const ready = (appSessionId: AppSessionId): boolean => useSessions.getState().engine.get(appSessionId)?.process === 'ready';
const editOf = (appSessionId: AppSessionId): InlineEdit | null => inlineEditOf(useComposerStore.getState(), appSessionId);

function exited(appSessionId: AppSessionId): void {
  dispose(appSessionId);
  setResubmit(appSessionId, { state: 'idle', exited: true });
}

// The edit ends: the bubble is a bubble again (or, rewound, gone with its turn), and the record is idle.
function end(appSessionId: AppSessionId): void {
  dispose(appSessionId);
  setInlineEdit(appSessionId, null);
  setResubmit(appSessionId, 'idle');
}

// Cancel, Keep editing's way out, or the dock line's ×. Refused while the rewind is in flight or unconfirmed, or the
// edit is being sent. After a rewind (the bubble is gone) the edited text goes into the composer rather than nowhere,
// each pasted placeholder with the body it named when the edit began; ticket 733a: as its form's reader says (`handBackEdit`).
export function cancelInlineEdit(appSessionId: AppSessionId): boolean {
  if (inFlight(appSessionId) && !starting.has(appSessionId)) return false; // P2-A: a session still starting for the edit may be left
  const edit = editOf(appSessionId);
  const rewound = record(appSessionId).state === 'rewound_awaiting_send';
  end(appSessionId);
  if (rewound && edit) handBackEdit(appSessionId, edit);
  return true;
}

// What the edit sends: its text through the composer's serialiser as a prompt as written (a leading `!` or `#` is
// text, never the composer's bash or memory mode), the pasted bodies framed as the terminal frames them and the images
// re-attached, so a resend is the message as typed; an anchored bubble's comment goes back in its framing. Ticket 733a
// (Design 5): a row of one of MAWS's forms goes with what a model, a command or a page wrote in it as its form's reader
// says (`composedPrefill`).
function serialized(appSessionId: AppSessionId, edit: InlineEdit) {
  return framed(serializeDraft(prefillToDoc(composedPrefill(edit)), { sessionId: conversationOf(appSessionId), cwd: runsWhere(appSessionId), literal: true }), edit.framing);
}

// E11 (scale-review C scalpel-2#1): the edited comment (X10's anchored message) framed again with the lead, the
// side-thread preamble and the `<maws_anchor/>` tag it was sent with, so the agent still knows what it is about and the
// resent row draws its chip; the lead names a screenshot only while the resend still carries an image.
function framed(s: Serialized, framing: InlineEdit['framing']): Serialized {
  if (!framing || s.empty) return s;
  const blocks = typeof s.content === 'string' ? [] : s.content.filter((block) => block.type !== 'text');
  const text = anchoredTextOf({ ...framing, screenshot: framing.screenshot && blocks.some((block) => block.type === 'image') }, s.text);
  return { ...s, text, content: blocks.length === 0 ? text : [...blocks, { type: 'text', text }] };
}

// The edit's one send or fork (the old composer controller's guard): `sending` holds Send, Fork, Cancel and another edit
// until the host answers. It takes the session's flight over, ending whatever the flow was waiting on (Send without
// rewinding stops watching the transcript while it is with the host), and its answer acts only while that flight is
// current, so it never ends or alters an edit other than the one it was sent for: accepted, the edit ends; refused, the
// record is `failed`, and a rewind still unresolved is reconciled again (a boundary that came meanwhile confirms it).
async function submitOnce(client: MawsBridge, appSessionId: AppSessionId, go: () => Promise<boolean>, failed: Partial<Resubmit> & { state: ResubmitState }): Promise<boolean> {
  const flight = dispose(appSessionId);
  const generation = flight.generation;
  setResubmit(appSessionId, { ...record(appSessionId), sending: true });
  const accepted = await go();
  if (flights.get(appSessionId)?.generation !== generation) return accepted;
  if (accepted) end(appSessionId);
  else {
    setResubmit(appSessionId, failed);
    if (failed.state === 'rewind_unresolved') reconcileRewind(client, appSessionId, flight, editOf(appSessionId)!.messageUuid);
  }
  return accepted;
}

// The edited text sent with `session.send` (after the rewind, without one by the human's choice, or a blocked prompt
// sent anew); a send that fails after the rewind says so and waits for Retry.
function sendEdited(client: MawsBridge, appSessionId: AppSessionId, pressedAt?: number): Promise<boolean> {
  const edit = editOf(appSessionId);
  if (!edit) return Promise.resolve(false);
  const s = serialized(appSessionId, edit);
  const before = record(appSessionId);
  const dispatch: Dispatch = async () => {
    // RW6: by its press, as every message goes: one still out past 300 ms leaves the edit for its line, which says the rest
    // (`after`: it is sent, never steered into a running turn, from its line again too)
    const words = contentWords(s.content, { origin: 'composer', display: s.display, when: 'after' });
    const answer = await press(client, { to: appSessionId, words, conversation: conversationOf(appSessionId), draft: null, after: true, ...(pressedAt !== undefined && { pressedAt }) }, async (message) => {
      const result = await message.send('session.send', { appSessionId, content: s.content });
      // The line can take the edit before the machine answers. Only that answer confirms a remote send.
      if (result.ok && isRemoteLaneB(appSessionId)) appendHistory(client, appSessionId, s, null, message.conversation);
      return result.ok ? { disposition: 'sent', started: false } : { disposition: 'refused', started: false, reason: sendErrorWords(result.error) };
    });
    return answer.line !== null || answer.result.disposition !== 'refused' ? null : (answer.result.reason ?? 'The message was not sent');
  };
  const failed = before.state === 'rewound_awaiting_send' ? { state: before.state, sendFailed: true } : before;
  return submitOnce(client, appSessionId, () => submitSerialized(client, appSessionId, s, 'send', null, { dispatch }), failed);
}

// Whether a turn began after the edit did: the rewind would discard it too, so the human confirms first.
export function newerTurnSince(appSessionId: AppSessionId): MessageUuid | null {
  const edit = editOf(appSessionId);
  if (!edit || edit.kind !== 'edit') return null;
  const newest = newestUserUuid(useTranscriptStore.getState().rows(appSessionId));
  return newest !== null && newest !== edit.seenCursor ? newest : null;
}

// P2-A start (2026-10-09; the execution document §5.6): an edit's Send on a session with a record and no ready process
// starts it first (`session.acquire`, reason resubmit) and then runs the flow as today. The record holds `sending` while
// the start runs (Cancel, Fork and another edit wait, as they do for a send with the host) and the flow goes on only
// when the renderer's status reads ready, since the rewind and the send go to the process the renderer knows; a
// refused start says why and leaves the edit as it was. A rewind in flight or awaiting its send is never restarted here.
const hasRecord = (appSessionId: AppSessionId): boolean => useSessions.getState().records.has(appSessionId);

// How long the renderer's status may trail an acquisition that answered ready before the edit gives up and is released.
export const READY_WAIT_MS = 15_000;
export const DID_NOT_START = 'The session did not start';
export const NOT_READY_IN_TIME = 'The session did not become ready';


// The renderer's status reading ready for the acquired process. Main answered ready, so the host's own status is read
// (and applied: it is authoritative) beside the status events; a new launch that exited, the bound or the flight's
// disposal (Cancel, another edit) ends the wait, whose subscription, timer and read go with it.
function whenReady(client: MawsBridge, appSessionId: AppSessionId, flight: Flight): Promise<'ready' | 'exited' | 'timeout' | 'cancelled'> {
  return new Promise((resolve) => {
    if (ready(appSessionId)) return resolve('ready');
    const before = useSessions.getState().engine.get(appSessionId)?.launchId ?? null; // a trailing exited status is the old launch's
    let done = false;
    const finish = (answer: 'ready' | 'exited' | 'timeout' | 'cancelled') => {
      if (done) return;
      done = true;
      off();
      clearTimeout(timer);
      flight.offs = flight.offs.filter((f) => f !== cancel);
      resolve(answer);
    };
    const off = useSessions.subscribe((s) => {
      const status = s.engine.get(appSessionId);
      if (status?.process === 'ready') finish('ready');
      else if (status?.process === 'exited' && status.launchId !== before) finish('exited');
    });
    const timer = setTimeout(() => finish('timeout'), READY_WAIT_MS);
    const cancel = () => finish('cancelled');
    flight.offs.push(cancel);
    void client.invoke('session.status', { appSessionId }).then(
      (result) => {
        if (done || !result.ok) return;
        if (result.value.process === 'ready') useSessions.getState().applyStatus({ appSessionId, status: result.value }, machineOf(appSessionId)); // the subscription finishes it
        else if (result.value.process === 'exited') finish('exited');
      },
      () => undefined, // the events and the bound still answer
    );
  });
}

// Whether the edit is starting its session (Cancel may end it then).
export const startingEdit = (appSessionId: AppSessionId): boolean => starting.has(appSessionId);

async function startThenSend(client: MawsBridge, appSessionId: AppSessionId, how: 'send' | 'without_rewinding'): Promise<RewindOutcome | 'sent' | 'stale'> {
  const pressedAt = Date.now();
  const flight = dispose(appSessionId);
  const generation = flight.generation;
  const current = () => flights.get(appSessionId)?.generation === generation;
  setResubmit(appSessionId, { ...record(appSessionId), sending: true });
  starting.add(appSessionId);
  let refusal: string | null;
  try {
    const outcome = await acquireSession(appSessionId, 'resubmit', {}, client);
    refusal = refusalWords(outcome);
    if (refusal === null && current()) {
      const answer = await whenReady(client, appSessionId, flight);
      refusal = answer === 'exited' ? DID_NOT_START : answer === 'timeout' ? NOT_READY_IN_TIME : null;
    }
  } catch (error) {
    refusal = error instanceof Error ? error.message : String(error);
  } finally {
    if (current()) starting.delete(appSessionId);
  }
  if (!current()) return 'stale'; // cancelled, or another edit took the flight: it owns the record now
  setResubmit(appSessionId, { ...record(appSessionId), sending: false });
  if (refusal !== null) {
    toast({ level: 'warning', text: refusal, actions: [], dismissible: true });
    return 'stale';
  }
  return sendInlineEdit(client, appSessionId, how, pressedAt);
}
// P2-A end

// The editor's Send: a blocked prompt goes as a new message; an edit rewinds first (confirming a newer turn), resends
// once rewound, retries the send after a failed one, and from unresolved sends without rewinding by the human's choice.
export function sendInlineEdit(client: MawsBridge, appSessionId: AppSessionId, how: 'send' | 'without_rewinding' = 'send', pressedAt?: number /* of the press this goes on for */): Promise<RewindOutcome | 'sent' | 'stale'> {
  const edit = editOf(appSessionId);
  if (!edit || record(appSessionId).sending) return Promise.resolve('stale');
  if (!ready(appSessionId)) return hasRecord(appSessionId) ? startThenSend(client, appSessionId, how) : Promise.resolve('stale'); // P2-A
  const { state } = record(appSessionId);
  if (edit.kind === 'blocked' || state === 'rewound_awaiting_send' || (state === 'rewind_unresolved' && how === 'without_rewinding'))
    return sendEdited(client, appSessionId, pressedAt).then((accepted) => (accepted ? 'sent' : 'stale'));
  if (state !== 'idle') return Promise.resolve('stale');
  if (newerTurnSince(appSessionId) !== null) {
    setResubmit(appSessionId, 'confirming');
    return Promise.resolve('stale');
  }
  return issueRewind(client, appSessionId, pressedAt);
}

export function cancelRewind(appSessionId: AppSessionId): void {
  if (at(appSessionId, 'confirming')) setResubmit(appSessionId, 'idle');
}

// The human's confirm of a rewind past a newer turn: the cursor advances to the newest message they saw.
export function confirmRewind(client: MawsBridge, appSessionId: AppSessionId): Promise<RewindOutcome> {
  const edit = editOf(appSessionId);
  if (!at(appSessionId, 'confirming') || !edit) return Promise.resolve('stale');
  const newest = newerTurnSince(appSessionId);
  if (newest !== null) setInlineEdit(appSessionId, { ...edit, seenCursor: newest });
  return issueRewind(client, appSessionId);
}

// Rewind again, from unresolved: the engine answers `rewound: true` when the first attempt never applied and refuses
// otherwise, so the transcript, not an inference, says what happened.
export function rewindAgain(client: MawsBridge, appSessionId: AppSessionId): Promise<RewindOutcome> {
  if (!at(appSessionId, 'rewind_unresolved')) return Promise.resolve('stale');
  return issueRewind(client, appSessionId);
}

export function keepEditing(appSessionId: AppSessionId): void {
  if (!at(appSessionId, 'rewind_unresolved')) return;
  dispose(appSessionId);
  setResubmit(appSessionId, 'idle');
}

// The Fork: a forked session from that message, sent the edited text, in a tab of its own; this session is untouched.
// Refused while a rewind or the edit's send is in flight.
export async function forkInlineEdit(client: MawsBridge, appSessionId: AppSessionId): Promise<boolean> {
  const edit = editOf(appSessionId);
  const fork = provider;
  if (!edit || !fork || edit.kind !== 'edit' || inFlight(appSessionId)) return false;
  const s = serialized(appSessionId, edit);
  let opened: AppSessionId | null = null;
  const dispatch: Dispatch = async () => {
    try {
      opened = (await fork.forkFrom({ appSessionId, messageUuid: edit.messageUuid, content: s.content })).appSessionId;
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };
  const accepted = await submitOnce(client, appSessionId, () => submitSerialized(client, appSessionId, s, 'send', null, { dispatch }), record(appSessionId));
  if (accepted && opened) useLayout.getState().openSession(opened);
  return accepted;
}

// The rewind applied: the record waits for the edit's send, which goes at once when the human's own Send rewound it
// (`autoSend`) and is the human's when the transcript confirmed it later.
function rewoundTo(appSessionId: AppSessionId, autoSend: boolean): void {
  dispose(appSessionId);
  setResubmit(appSessionId, { state: 'rewound_awaiting_send', autoSend });
}

// A rewind of `target` whose outcome the host could not report, reconciled without another rewind: the process gone is
// the exit; a `boundary.rewind` for it that the transcript already shows confirms it; otherwise the session's event
// batches are watched while `flight` stays current, its boundary confirming it and a `process.exited` the exit.
function reconcileRewind(client: MawsBridge, appSessionId: AppSessionId, flight: Flight, target: MessageUuid): 'stale' | 'rewound' | 'uncertain' {
  if (!ready(appSessionId)) {
    exited(appSessionId);
    return 'stale';
  }
  if (transcriptShowsRewind(appSessionId, target)) {
    rewoundTo(appSessionId, false);
    return 'rewound';
  }
  const { generation } = flight;
  const hear = (events: readonly SessionEvent[]) => {
    if (flights.get(appSessionId)?.generation !== generation) return;
    for (const event of events) {
      if (event.kind === 'process.exited') return exited(appSessionId);
      if (event.kind === 'boundary.rewind' && event.targetMessageUuid === target) return rewoundTo(appSessionId, false);
    }
  };
  flight.offs.push(
    listenToLaunch(client, { appSessionId, kinds: ['process.exited', 'boundary.rewind'] }, {
      events: ({ events }) => hear(events),
      part: ({ launch }) => hear(launch.events), // a rewind just made is among the newest of it
      readAgain() {}, // the transcript shown asks for the launch, whose rewinds are heard here
    }),
  );
  return 'uncertain';
}

async function issueRewind(client: MawsBridge, appSessionId: AppSessionId, pressedAt = Date.now()): Promise<RewindOutcome> {
  const edit = editOf(appSessionId)!;
  if (!precheck(serialized(appSessionId, edit))) return 'stale';
  const flight = dispose(appSessionId);
  const generation = flight.generation;
  const current = () => flights.get(appSessionId)?.generation === generation;
  setResubmit(appSessionId, 'rewinding');
  // The process leaving while the call is in flight: nothing is sent, and a late answer cannot come from a process that is gone.
  flight.offs.push(
    useSessions.subscribe((s) => {
      if (current() && s.engine.get(appSessionId)?.process !== 'ready') exited(appSessionId);
    }),
  );
  const result = await client.invoke('session.rewind', {
    appSessionId,
    targetMessageUuid: edit.messageUuid,
    lastSeenMessageUuid: edit.seenCursor ?? edit.messageUuid, // the target itself when the transcript showed nothing newer
    files: false,
  }, { pressedAt });
  if (!current()) return 'stale';
  if (result.ok && result.value.rewound) {
    rewoundTo(appSessionId, true);
    void sendEdited(client, appSessionId, pressedAt); // rewound by the human's own Send: the text goes as part of it
    return 'rewound';
  }
  if (result.ok && result.value.reason === 'target_not_found') {
    // the target left the conversation (an earlier rewind applied): the edit cannot apply, and its text is not lost
    end(appSessionId);
    handBackEdit(appSessionId, edit); // ticket 733a: as its form's reader says
    toast({ level: 'info', text: REWOUND_COPY, actions: [], dismissible: true });
    return 'refused';
  }
  if (result.ok) {
    dispose(appSessionId);
    setResubmit(appSessionId, 'idle');
    const reason = result.value.reason ?? result.value.error ?? 'no reason given';
    toast({ level: 'warning', text: `The rewind was refused · ${reason}`, actions: [], dismissible: true });
    return 'refused';
  }
  // its machine was away, and nothing of it went: the edit stands as it was, to press again
  if (['offline', 'not-sent'].includes(String((result.error.issues as { refusal?: unknown } | undefined)?.refusal))) {
    dispose(appSessionId);
    setResubmit(appSessionId, 'idle');
    toast({ level: 'warning', text: result.error.message, actions: [], dismissible: true });
    return 'refused';
  }
  // Neither C3's `timeout` nor C1's nor an `internal` failure proves the rewind unapplied: the transcript decides, and
  // its boundary may already be there (a late answer can arrive before the rejection).
  const reconciled = reconcileRewind(client, appSessionId, flight, edit.messageUuid);
  if (reconciled !== 'uncertain') return reconciled;
  setResubmit(appSessionId, 'rewind_uncertain');
  const timer = setTimeout(() => {
    if (current() && record(appSessionId).state === 'rewind_uncertain') setResubmit(appSessionId, 'rewind_unresolved');
  }, REWIND_WINDOW_MS);
  flight.offs.push(() => clearTimeout(timer));
  return 'uncertain';
}
