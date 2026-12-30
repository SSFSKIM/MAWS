// What a submitted draft does (C7 execution document, "Document model and serialisation", "History", "`!` and `#`"): a
// prompt goes through `session.send`, or into the running turn through `session.steer` with priority `next` (W10: Send
// while a turn runs; the priority is always explicit because the command's default interrupts); a `!` command through
// `session.bash`; a `#` note through `session.memoryAppend`. Every submission runs the same three steps, one copy each:
// the pre-check (nothing empty, nothing over C3's send bounds is written), a dispatch (the mode's own, above, chosen by
// the Composer's submit state, unless the caller supplies one: an unstarted session's start, M4), and the steps after
// the host accepted (the unavailable-segments notice and the history append).
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { SendUpload } from '@shared/ipc/schema/files'; // P5 O7 M8
import { DEFAULT_MEMORY_TARGET, type MemoryTarget } from '../../stores/composer';
import { toast, useNotices } from '../../stores/notices';
import { runBash } from '../modes/bash';
import { appendMemory } from '../modes/memory';
import { dispatchHumanPrompt, sendErrorWords } from '../submit/send-human-prompt';
import { LANE_A_WORDS } from '../../session/controls/lane-a';
import { drivenByBridge } from '../../session/controls/controls-for'; // RW6
import type { SessionControls } from '../../session/controls/types'; // P5 O9 M4
import { startNoticeId } from '../../sessions/store'; // P2-A
import { acquireSession, acquisitionWords } from '../../sessions/acquire'; // P2-A
import { useSessions } from '../../stores/sessions'; // P2-A
import { isOverRl2, isRemoteLaneB } from '../../lane-b/remote-session'; // P5 O7 M2; ticket 627: isOverRl2
import { isRemoteLaneA } from '../../lane-a/remote-session'; // board 525
import { useTranscriptStore } from '../../stores/transcript';
import { sendSizeRefusal } from './attachments';
import { attachmentsOf, type ComposerDoc } from './doc';
import { composeRemoteSend, forgetUploads, planRemoteSend, STALE_UPLOADS } from './remote-uploads'; // P5 O7 M4; M8: forgetUploads, STALE_UPLOADS
import type { Serialized } from './serialize';
import type { SentDraft, Submitted } from './controller';
import { press, type Go, type PressedBox } from '../../intents/press'; // RW6
import { boxWords } from '../../intents/box-words';

// A dispatch answers null when the host accepted the submission, else the error to show.
export type Dispatch = () => Promise<string | null>;

export interface SubmitOptions {
  dispatch?: Dispatch; // replaces the mode's own dispatch
  project?: string | null; // an unstarted session's intended directory, for the history row (main uses it only without a record)
  retry?: () => void; // offered on the refusal's toast
}

export const warn = (text: string, retry?: () => void, notice?: string /* P2-A: one notice per start */, label = 'Retry') => {
  const id = toast({ ...(notice !== undefined && { id: notice }), level: 'warning', text, actions: retry ? [{ label, run: () => (useNotices.getState().dismiss(id), retry()) }] : [], dismissible: true });
};

// The pre-check: whether the submission may go (a refusal is shown).
export function precheck(s: Serialized): boolean {
  return !s.empty && sizeCheck(s);
}
const sizeCheck = (s: Serialized): boolean => {
  const tooLarge = s.mode === 'send' ? sendSizeRefusal(s.content) : null;
  if (tooLarge) warn(tooLarge);
  return tooLarge === null;
};

// The mode's own dispatch: bash, memory, or a prompt sent (or steered with priority 'next').
export async function dispatchByMode(client: MawsBridge, appSessionId: AppSessionId, s: Serialized, how: 'send' | 'steer', target: MemoryTarget | null): Promise<string | null> {
  if (s.mode === 'bash') {
    const ran = await runBash(client, appSessionId, s.text);
    return ran.ok ? null : ran.error;
  }
  if (s.mode === 'memory') {
    const saved = await appendMemory(client, appSessionId, s.text, target ?? DEFAULT_MEMORY_TARGET);
    if (!saved.ok) return saved.error;
    toast({ level: 'info', text: `Saved to ${saved.path}`, actions: [], dismissible: true });
    return null;
  }
  const result = await dispatchHumanPrompt(client, appSessionId, s.content, how);
  return result.ok ? null : sendErrorWords(result.error);
}

// After the host accepted: what was left out is said, and the prompt goes into MAWS's history.
export function afterAccepted(client: MawsBridge, appSessionId: AppSessionId, s: Serialized, project: string | null = null): void {
  // A new instruction returns to the conversation's live end; a refusal or a memory save leaves the reader alone.
  if (s.mode === 'send') useTranscriptStore.getState().requestSendFollow(appSessionId);
  noteSent(client, appSessionId, s, project);
}
function noteSent(client: MawsBridge, appSessionId: AppSessionId, s: Serialized, project: string | null = null, conversation: string | null = null): void {
  if (s.omitted > 0) warn(s.omitted === 1 ? '1 pasted segment was unavailable and was left out' : `${s.omitted} pasted segments were unavailable and were left out`);
  appendHistory(client, appSessionId, s, project, conversation);
}

// An accepted remote send can outlive the box that sent it. Tell the box open now, once the write lands.
const historyListeners = new Set<(session: AppSessionId) => void>();
export function onHistoryAppended(listener: (session: AppSessionId) => void): () => void {
  historyListeners.add(listener);
  return () => void historyListeners.delete(listener);
}

// The prompt's row in MAWS's history; P2-F (L118): also written by a record card's continuation once the host accepted
// the composer message the card held (its display and pasted segments as the composer serialized them).
// A remote prompt follows its press, never the session a later message might reach. Terminals keep their own history.
export function appendHistory(client: MawsBridge, appSessionId: AppSessionId, s: Pick<Serialized, 'display' | 'pastedContents'>, project: string | null = null, conversation: string | null = null): void {
  const remote = isOverRl2(appSessionId);
  if (remote && (!isRemoteLaneB(appSessionId) || !conversation)) return;
  const input = { appSessionId, display: s.display, pastedContents: s.pastedContents, ...(remote && conversation ? { conversation } : project === null ? {} : { project }) };
  const save = async () => {
    const result = await client.invoke('session.history.append', input);
    if (!result.ok) console.warn('[composer] session.history.append failed', result.error);
    else if (remote) historyListeners.forEach((notify) => notify(appSessionId));
  };
  void save().catch((error: unknown) => console.warn('[composer] session.history.append failed', error));
}

// RW6 (docs/doperpowers/specs/2026-12-27-rw6-intent-report.md): the composer's message. It goes through the session's
// controls port by its press (../../intents/press.ts): to 300 ms the box holds the words, and a refusal in that time
// before anything was handed to main leaves them there with a notice (none for a card that holds the message: the card is
// on screen; none for a session with no record, unless it is another machine's terminal session, which has none: board 525).
// From there the message's line has the words and says the rest.
export interface BoxMessage {
  appSessionId: AppSessionId;
  s: Serialized;
  doc: ComposerDoc; // as the box held it
  cwd: string;
  when?: 'after'; // UX wave U4a (l3-input-03): ⌘Enter's keep-for-after, passed to the port
}
export interface PressedInBox extends BoxMessage {
  controls: SessionControls;
  conversation: string | null; // the engine session shown
  draft: SentDraft | null;
  box: PressedBox;
}

export async function submitMessage(client: MawsBridge, message: PressedInBox): Promise<Submitted> {
  const { appSessionId, s, doc, when, controls, conversation, draft, box } = message;
  const answer = await press(client, { to: appSessionId, words: boxWords(doc, s.display), conversation, draft, after: when !== undefined, files: goesUpFirst(appSessionId, s, doc), box }, goFromBox(client, controls, message));
  // A new instruction returns to the conversation's live end; a refusal leaves the reader alone.
  if (answer.line !== null) return follow(appSessionId, 'line');
  if (answer.result.disposition === 'held') return false;
  if (answer.result.disposition !== 'refused') return follow(appSessionId, true);
  const words = answer.error === undefined ? answer.result.reason : answer.error instanceof Error ? answer.error.message : String(answer.error);
  if (answer.error !== undefined || useSessions.getState().records.has(appSessionId) || isRemoteLaneA(appSessionId)) warn(words ?? 'The message was not sent', undefined, startNoticeId(appSessionId));
  return false;
}
// Whether files of it go up by themselves before the message: to another machine's session, or to a terminal.
const goesUpFirst = (appSessionId: AppSessionId, s: Serialized, doc: ComposerDoc): boolean =>
  isRemoteLaneB(appSessionId) ? planRemoteSend(s.text, attachmentsOf(doc)).upload.length > 0 : attachmentsOf(doc).length > 0 && drivenByBridge(appSessionId);
const follow = <T>(appSessionId: AppSessionId, submitted: T): T => {
  useTranscriptStore.getState().requestSendFollow(appSessionId);
  return submitted;
};

/**
 * How a box's message goes, pressed there or sent again from its line. To a lane B session on another machine its files
 * go up first (P5 O7 M4, "What a drop sends", "Uploads in parts"): its images go inline while the message fits the
 * channel, every other attachment up to the machine (remote-uploads.ts), and the message then carries their paths there
 * as mentions, the PDFs as its `uploads` too (P5 O7 M8). What went up stays known, so a send again sends it once; a send
 * the machine refused for its uploads forgets them, so the next one sends them up afresh. An upload that went up more
 * than a day ago (the most the machine reads one for) is said first, and goes. A session that can't take the message
 * uploads nothing: the send path refuses it as for any message.
 */
export const goFromBox = (client: MawsBridge, controls: SessionControls, message: BoxMessage): Go => async (press) => {
  const { appSessionId, doc, cwd, when } = message;
  let { s } = message;
  const attachments = attachmentsOf(doc);
  let uploads: readonly SendUpload[] = [];
  // A restored generic upload has no content block. A terminal would silently get just the words.
  if (isRemoteLaneA(appSessionId)) {
    if (attachments.some((a) => a.kind === 'file')) return { disposition: 'refused', started: false, reason: LANE_A_WORDS.otherContent };
  } else if (isRemoteLaneB(appSessionId) && planRemoteSend(s.text, attachments).upload.length > 0 && controls.capability('send').available) {
    const composed = await composeRemoteSend(client, appSessionId, s, attachments, cwd);
    if (!composed.ok) return { disposition: 'refused', started: false, reason: composed.error };
    s = composed.message;
    uploads = composed.uploads;
    if (composed.stale.length > 0) warn(STALE_UPLOADS(composed.stale)); // advisory, not a block
  }
  // P2-F (L116): the size bound is checked by the seam once it has decided the prompt may go, so a session it refuses by
  // state says that first
  let tooLarge: string | null = null;
  try {
    const result = await controls.send(s.content, {
      origin: 'composer',
      display: s.display,
      pastedContents: s.pastedContents,
      precheck: () => (tooLarge = sendSizeRefusal(s.content)) === null,
      current: () => !press.gone(),
      press,
      ...(s.attachmentNames !== undefined && { attachmentNames: s.attachmentNames }),
      ...(uploads.length > 0 && { uploads }),
      ...(when !== undefined && { when }),
    });
    if (result.disposition === 'refused') return tooLarge === null ? result : { ...result, reason: tooLarge };
    // `unconfirmed` too: a terminal has the words, and may yet take them in
    if (result.disposition !== 'held') noteSent(client, appSessionId, s, null, press.conversation);
    return result;
  } catch (error) {
    if (refusedForUploads(error)) forgetUploads(appSessionId, attachments);
    throw error;
  }
};
// P5 O7 M8: a send the machine refused for its uploads (main's REMOTE_UPLOAD_REFUSED_WORDS, `issues.uploads`)
const refusedForUploads = (error: unknown): boolean => error instanceof Error && ((error.cause as { issues?: { uploads?: unknown } } | undefined)?.issues?.uploads === 'refused');

// P2-A: a `!` or `#` submission on a record with no ready process acquires the session first. Whether it may go on: a
// card the attempt docks carries no message (the text stays in the draft), and a refusal says why with Retry.
export async function acquireBeforeMode(client: MawsBridge, appSessionId: AppSessionId, retry?: () => void): Promise<boolean> {
  try {
    const outcome = await acquireSession(appSessionId, 'send', {}, client);
    if (outcome.status === 'ready') return true;
    const words = acquisitionWords(outcome);
    if (words !== null) warn(words, retry, startNoticeId(appSessionId));
  } catch (error) {
    warn(error instanceof Error ? error.message : String(error), retry);
  }
  return false;
}

// Whether the host accepted it (the editor then clears and the draft goes); on false the text stays where it was.
export async function submitSerialized(client: MawsBridge, appSessionId: AppSessionId, s: Serialized, how: 'send' | 'steer', target: MemoryTarget | null, options: SubmitOptions = {}): Promise<boolean> {
  if (!precheck(s)) return false;
  const error = await (options.dispatch ?? (() => dispatchByMode(client, appSessionId, s, how, target)))();
  if (error !== null) {
    warn(error, options.retry);
    return false;
  }
  afterAccepted(client, appSessionId, s, options.project ?? null);
  return true;
}
