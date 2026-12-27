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
import { TERMINAL_KEEPS_NO_QUEUE } from '../submit/submit-state'; // UX wave U4a
import type { SessionControls } from '../../session/controls/types'; // P5 O9 M4
import { startNoticeId } from '../../sessions/store'; // P2-A
import { acquireSession, acquisitionWords } from '../../sessions/acquire'; // P2-A
import { useSessions } from '../../stores/sessions'; // P2-A
import { beginRemoteSend, isOverRl2, isRemoteLaneB } from '../../lane-b/remote-session'; // P5 O7 M2; M4: beginRemoteSend; ticket 627: isOverRl2
import { isRemoteLaneA } from '../../lane-a/remote-session'; // board 525
import { readerGradeOf } from '../../sessions/share/reader'; // board 525
import { useTranscriptStore } from '../../stores/transcript';
import { sendSizeRefusal } from './attachments';
import { attachmentsOf, type ComposerDoc } from './doc';
import { liveDraftDoc, submitLiveDraft } from './drafts'; // RW6
import { composeRemoteSend, forgetUploads, planRemoteSend, STALE_UPLOADS } from './remote-uploads'; // P5 O7 M4; M8: forgetUploads, STALE_UPLOADS
import type { Serialized } from './serialize';
import { beginUnsettled, isUnsettled, sameMessage } from './unsettled'; // RW6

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
// P5 O7 M2 (A4): a message to a session on another machine that did not go keeps its text, offered as Send again; RW6: so
// is one nobody can say about, its words saying to look first
const retryLabel = (appSessionId: AppSessionId) => (isRemoteLaneB(appSessionId) ? 'Send again' : 'Retry');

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
  if (s.omitted > 0) warn(s.omitted === 1 ? '1 pasted segment was unavailable and was left out' : `${s.omitted} pasted segments were unavailable and were left out`);
  appendHistory(client, appSessionId, s, project);
}

// The prompt's row in MAWS's history; P2-F (L118): also written by a record card's continuation once the host accepted
// the composer message the card held (its display and pasted segments as the composer serialized them).
// P5 O7 M2: none for a lane B session on another machine, whose prompt history is that machine's (its link offers the
// read, `session.history.list`, and no write); ticket 627: nor for a terminal (lane A) session there over RL2.
export function appendHistory(client: MawsBridge, appSessionId: AppSessionId, s: Pick<Serialized, 'display' | 'pastedContents'>, project: string | null = null): void {
  if (isOverRl2(appSessionId)) return;
  const input = { appSessionId, display: s.display, pastedContents: s.pastedContents, ...(project === null ? {} : { project }) };
  void client.invoke('session.history.append', input).then((result) => {
    if (!result.ok) console.warn('[composer] session.history.append failed', result.error);
  });
}

// P2-0: the composer's human prompt goes through X22, with its existing pre-check, history and Retry notice.
// P2-A: an acquisition's refusal says why with Retry (the text stays); a card holding the message (`held`) keeps the
// text in the draft quietly, the card being on screen; a session with no record refuses quietly, as before.
// P2-F (L116): the size bound is checked by the seam once it has decided the prompt may go, so a session it refuses by
// state keeps an oversized draft as quietly as any other.
// P5 O9 M4: the prompt goes through the session's controls port (lane B: the seam above). P5 O9 M5: lane A's
// `unconfirmed` (the bridge took the words and had not said whether they entered) is accepted: the draft clears, and the
// port has handed the words to the pending-send strip, which keeps them by their key until their fate arrives.
// P5 O7 M2: to a session on another machine, the refusal's or error's words are main's (A4's "Not sent: <machine> is
// offline"), and Retry reads Send again.
// RW6: one main is still asking the machine about gives the box its words back at once, with no notice and no retry
// (./unsettled.ts holds Send for those words, and takes them away if they went); its end says what it was,
// offering Send again only then: the box's own submission while the box still holds the words, this message's again,
// named by its beginning, where it holds others, and nothing where none is open (the words are its draft).
// P5 O7 M8: what a remote send with uploads adds (submitRemoteSerialized): the uploads the message names, and what a
// failed send hears before its words are shown
// Board 525: another machine's terminal session has no record, and its refusal is said all the same (never nothing); one
// at the member's grade there offers no Retry, which the same grade would refuse. (A prompt the host took is kept as the
// member's own at the port, controls-for.ts.)
// UX wave U4a (l3-input-03): `when` is ⌘Enter's keep-for-after, passed to the port; a terminal session's refusal of it
// during a turn offers no Retry (sending the words then would do the opposite of what was asked).
interface RemoteExtras {
  doc: ComposerDoc; // the message as the box held it
  again(): void; // the same message sent again, not from the box
  uploads?: readonly SendUpload[];
  failed?(error: unknown): void;
}

// What a message whose end came late offers, and its words (above).
function lateRetry(appSessionId: AppSessionId, remote: RemoteExtras, s: Serialized, when?: 'after'): { named: string; retry?: () => void } {
  const holds = () => {
    const box = liveDraftDoc(appSessionId);
    return box === undefined ? 'none' : sameMessage(remote.doc, box) ? 'these' : 'others';
  };
  const box = holds();
  // read again at the press: the words may have left the box since, or come back to it, or be on their way already
  const retry = () => {
    if (holds() === 'these') submitLiveDraft(appSessionId, when);
    else if (!isUnsettled(appSessionId, remote.doc)) remote.again();
  };
  if (box === 'these') return { named: '', retry };
  const said = s.display.trim();
  return { named: ` Your message: “${said.length > 60 ? `${said.slice(0, 60)}…` : said}”`, ...(box === 'others' && { retry }) };
}

export async function submitHumanSerialized(controls: SessionControls, client: MawsBridge, appSessionId: AppSessionId, s: Serialized, retry?: () => void, remote?: RemoteExtras, when?: 'after'): Promise<boolean> {
  if (s.empty) return false;
  if (remote === undefined) return sendPrompt(controls, client, appSessionId, s, retry, undefined, when);
  return new Promise((resolve, reject) => {
    let end: ((went: boolean) => void) | null = null;
    const checking = (words: string) => {
      end = beginUnsettled(appSessionId, remote.doc, words);
      resolve(false); // the box has its words back; what became of them is said at the end
    };
    void sendPrompt(controls, client, appSessionId, s, retry, { ...remote, checking, late: () => end }, when).then((went) => {
      end?.(went);
      resolve(went);
    }, reject);
  });
}

async function sendPrompt(controls: SessionControls, client: MawsBridge, appSessionId: AppSessionId, s: Serialized, retry: (() => void) | undefined, remote: (RemoteExtras & { checking(words: string): void; late(): ((went: boolean) => void) | null }) | undefined, when?: 'after'): Promise<boolean> {
  const said = (words: string, retryable: boolean, notice?: string) => {
    const late = remote?.late() ?? null;
    if (remote === undefined || late === null) return warn(words, retryable ? retry : undefined, notice, retryLabel(appSessionId));
    late(false);
    const { named, retry: again } = lateRetry(appSessionId, remote, s, when);
    warn(`${words}${named}`, retryable ? again : undefined, notice, retryLabel(appSessionId));
  };
  const uploads = remote?.uploads ?? [];
  let tooLarge = false;
  const fits = () => {
    tooLarge = !sizeCheck(s);
    return !tooLarge;
  };
  try {
    const result = await controls.send(s.content, {
      origin: 'composer',
      display: s.display,
      pastedContents: s.pastedContents,
      precheck: fits,
      ...(s.attachmentNames !== undefined && { attachmentNames: s.attachmentNames }),
      ...(uploads.length > 0 && { uploads }),
      ...(remote !== undefined && { checking: remote.checking }),
      ...(when !== undefined && { when }),
    });
    if (result.disposition === 'held') return false;
    if (result.disposition === 'refused') {
      if (tooLarge) return false; // the pre-check said why
      const retryable = readerGradeOf(appSessionId) === null && result.reason !== TERMINAL_KEEPS_NO_QUEUE;
      if (useSessions.getState().records.has(appSessionId) || isRemoteLaneA(appSessionId)) said(result.reason ?? 'The message was not sent', retryable, startNoticeId(appSessionId));
      return false;
    }
  } catch (error) {
    remote?.failed?.(error);
    said(error instanceof Error ? error.message : String(error), true);
    return false;
  }
  const late = remote?.late() ?? null;
  if (late !== null) late(true); // the person has gone on since: nothing moves but the words
  else afterAccepted(client, appSessionId, s);
  return true;
}

// P5 O7 M8: a send the machine refused for its uploads (main's REMOTE_UPLOAD_REFUSED_WORDS, `issues.uploads`)
const refusedForUploads = (error: unknown): boolean => error instanceof Error && ((error.cause as { issues?: { uploads?: unknown } } | undefined)?.issues?.uploads === 'refused');

// P5 O7 M4 ("What a drop sends", "Uploads in parts"): a message to a lane B session on another machine. Its images go
// inline while the message fits the channel; every other attachment goes up to the machine first (remote-uploads.ts),
// counted as the send on its way ("Sending to <machine>…"), and the message then carries their paths there as mentions.
// An upload that fails keeps the text and the attachments, with the words and Send again, and sends nothing; what went
// up stays known, so a send again sends it once. A session that can't take the message uploads nothing: the send path
// refuses it as for any message.
// P5 O7 M8 ("The attachment"): the uploaded PDFs go as the send's `uploads` too, document blocks the machine reads into
// the message. A send naming an upload that went up more than a day ago (the most the machine reads one for) says so
// first, and goes. A send the machine refused for its uploads shows main's words as any send error, with Send again,
// and forgets those uploads, so a send again sends them up afresh.
export async function submitRemoteSerialized(
  controls: SessionControls,
  client: MawsBridge,
  appSessionId: AppSessionId,
  s: Serialized,
  doc: ComposerDoc,
  cwd: string,
  retry?: () => void,
  when?: 'after', // UX wave U4a
): Promise<boolean> {
  const attachments = attachmentsOf(doc);
  const again = (): void => void submitRemoteSerialized(controls, client, appSessionId, s, doc, cwd, again, when);
  const { upload } = planRemoteSend(s.text, attachments);
  if (s.empty || upload.length === 0 || !controls.capability('send').available) return submitHumanSerialized(controls, client, appSessionId, s, retry, { doc, again }, when);
  const sending = beginRemoteSend(appSessionId);
  let message: Serialized;
  let uploads: readonly SendUpload[];
  try {
    const composed = await composeRemoteSend(client, appSessionId, s, attachments, cwd);
    if (!composed.ok) {
      warn(composed.error, retry, undefined, retryLabel(appSessionId));
      return false;
    }
    message = composed.message;
    uploads = composed.uploads;
    if (composed.stale.length > 0) warn(STALE_UPLOADS(composed.stale)); // advisory, not a block
  } finally {
    sending();
  }
  return submitHumanSerialized(
    controls,
    client,
    appSessionId,
    message,
    retry,
    {
      doc,
      again,
      uploads,
      failed: (error) => {
        if (refusedForUploads(error)) forgetUploads(appSessionId, attachments);
      },
    },
    when,
  );
}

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
