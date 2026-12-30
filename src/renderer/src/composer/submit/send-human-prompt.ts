// P2-0 (parent docs/doperpowers/plans/2026-10-08-p2-daily-driver.md §4.3, X22): one human prompt path for the
// composer and callers outside its box. Read the same status/queue predicate as the submit control; a busy Send is
// always a next steer, never a preempting now steer. Bash and memory dispatch stay in editor/submit.ts.
// P2-A (2026-10-09; X22's final shape, the execution document §5.4): a session with a record and no ready process is
// acquired first (`session.acquire`, joining a start in flight) and then sent; `started` says this call launched the
// engine or joined its launch, beside the host's own answer. A trust or relay card holds a composer message (`held`,
// the text staying in the composer's draft until the host accepts it); no other origin's text is handed to a card.
// P5 O9 M4: this seam is lane B's `send` behind the session's controls port (`session/controls/`); callers go through
// the port, never here.
import type { PastedContent } from '@shared/composer/history-entry';
import type { SendContent } from '@shared/engine/session-state-store';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import type { CommandInput, CommandOutput, CommandResult, MachineOptions, MawsBridge } from '@shared/ipc/schema';
import type { IntentSend } from '@shared/ipc/schema/intent';
import type { SendUpload } from '@shared/ipc/schema/files';
import { RESUME_REFUSED, type Resume } from '@shared/ipc/schema/session';
import { HOST_GONE, type IpcError } from '@shared/ipc/errors';
import { ipc } from '../../ipc/client';
import type { Press } from '../../intents/press';
import { acquireSession, acquisitionWords, cardWords } from '../../sessions/acquire';
import { readSessionQueue, useQueueStore } from '../../stores/queue';
import { useSessions } from '../../stores/sessions';
import { ENDED, STARTING, isBusy } from './submit-state';

// P3-H (Decision Log 87): 'sendTo', the library's Send to request; internal typing, never an IPC name
export type HumanPromptOrigin = 'composer' | 'answer' | 'reply' | 'comment' | 'peer' | 'sendTo';
export interface HumanPromptOptions {
  pressedAt?: number; // a reply may have spent part of the Send grace already, waiting for the terminal's view
  origin: HumanPromptOrigin; // the caller's provenance; not a plugin-origin submission or a new engine/written field
  display?: string; // C12's first-message display: the composer preserves its pasted-segment markers
  // P2-F (L116): the caller's own check (the composer's size bound), consulted once the seam has decided the prompt may
  // go, before an acquisition or a dispatch, never when the seam refuses by state; false refuses it with no reason
  precheck?: () => boolean;
  pastedContents?: Record<string, PastedContent>; // P2-F (L118): the composer's pasted segments, held with its message for the history row
  // P2-F F-C1: whether the caller still wants the prompt (a setup card's continuation: its card still docked), consulted
  // before every dispatch and handed to an acquisition so a gone caller's card is not docked again; false refuses it
  // with no reason, nothing sent
  current?: () => boolean;
  // P3-H (P3 Decision Log 88): the send must not release a prompt the session holds (Send to's request). An acquisition
  // this call makes carries main's guard, which refuses while a first message is retained there and leaves it in place;
  // absent, an acquisition keeps today's semantics (a retained resume message goes first).
  requireEmptyMessage?: true;
  // P5 O9 M7: the attachments' names as the person gave them, in the order of `content`'s image and document blocks; lane
  // A names its upload's files by them (a block carries no name), lane B reads nothing of it
  attachmentNames?: readonly string[];
  // P5 O7 M8 ("The attachment"): the PDFs uploaded to a lane B session's machine, which its endpoint reads into the
  // message as document blocks (its mentions are in `content` already); read by the remote send alone, which then sends
  // rather than steers, since a steer carries no uploads
  uploads?: readonly SendUpload[];
  // UX wave U4a (l3-input-03, ⌘Enter): keep it for after the running turn. While a turn runs the prompt is
  // `session.send`, never a steer, and the host's queue holds it; with no turn running it changes nothing. Lane A, which
  // keeps no queue, refuses it during a turn (`TERMINAL_KEEPS_NO_QUEUE`).
  when?: 'after';
  // Peers M3 (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §8): the send may not start an engine. Where the
  // seam would acquire the session it refuses instead, with `NOT_RUNNING` (or, in a launch already running, its starting
  // words), and nothing is started: a peer that is a sminos thread is never taken over from the panel, however stale
  // what the panel last read. Absent, the seam acquires as before. A session of another machine, which main resumes for
  // the send itself at the act's turn, has the rule carried there (`resume: 'never'`), and main's refusal is this one.
  acquire?: 'never';
  // RW6: the message's press (../../intents/press.ts), by whose record it goes: every message a person sends has one
  press?: Press;
}

const NO_OPTIONS = <N extends IntentSend>() => [] as unknown as MachineOptions<N>; // none of these names a machine beside its session
/** The message as its command: by its press's record, whose answer is the command's own at its end. */
export const postMessage = <N extends IntentSend>(client: MawsBridge, press: Press | undefined, name: N, input: CommandInput<N>): Promise<CommandResult<N>> =>
  press === undefined ? client.invoke(name, input, ...NO_OPTIONS<N>()) : press.send(name, input);
export interface HumanPromptResult {
  // RW6: 'unconfirmed': the message has not ended, or nobody can say whether it arrived; its line says the rest
  disposition: 'sent' | 'steered' | 'queued' | 'held' | 'refused' | 'unconfirmed';
  started: boolean; // P2-A: this call acquired the engine first (launched it, or joined a launch in flight)
  messageUuid?: MessageUuid; // sent, steered
  queueId?: string; // queued (the host's queue, paused or non-empty)
  reason?: string; // refused: the words; held: 'trust' | 'relay'
  unsure?: true; // refused, but nobody can say whether its files arrived
  intent?: string; // unconfirmed: the record whose line has the words
}

// The extracted wire dispatch, also used by the standalone editor's existing explicit send/steer API. Only the
// shared seam below chooses the action from session state; this primitive preserves that editor API and its tests.
export const dispatchHumanPrompt = (client: MawsBridge, appSessionId: AppSessionId, content: SendContent, how: 'send' | 'steer', uploads: readonly SendUpload[] = [], resume?: Resume, press?: Press) =>
  how === 'steer'
    ? postMessage(client, press, 'session.steer', { appSessionId, content, priority: 'next', ...(resume !== undefined && { resume }) })
    : postMessage(client, press, 'session.send', { appSessionId, content, ...(uploads.length > 0 && { uploads: [...uploads] }), ...(resume !== undefined && { resume }) });

/** Peers M3: why a send that may not acquire was refused where it would have (`HumanPromptOptions.acquire`). */
export const NOT_RUNNING = RESUME_REFUSED.notRunning;

export const mayHaveArrivedHere = (error: IpcError): boolean => {
  const unknown = (error.issues as { unknown?: unknown } | null | undefined)?.unknown;
  return unknown === HOST_GONE || (error.code === 'timeout' && unknown === undefined);
};
/** RW6: a send's error in words: a host of this Mac that didn't answer in time, or went before it did, may have taken it, and can't be asked (main words another machine's). */
export const sendErrorWords = (error: IpcError): string => (mayHaveArrivedHere(error) ? `${error.message}. It may have arrived: check the conversation before sending it again.` : error.message);
const hostError = (error: IpcError): Error => new Error(sendErrorWords(error), { cause: error });

const notReady = (process: string | undefined): HumanPromptResult => ({ disposition: 'refused', started: false, reason: process === 'starting' || process === 'initializing' ? STARTING : ENDED });
const declined = (options: HumanPromptOptions): HumanPromptResult | null =>
  (options.current?.() ?? true) && (options.precheck?.() ?? true) ? null : { disposition: 'refused', started: false };

export async function sendHumanPrompt(appSessionId: AppSessionId, content: SendContent, options: HumanPromptOptions, client: MawsBridge = ipc): Promise<HumanPromptResult> {
  let status = useSessions.getState().engine.get(appSessionId) ?? null;
  // P2-A: a record with no ready process is acquired, then sent, whatever ended its last process
  const hasRecord = () => useSessions.getState().records.has(appSessionId);
  if (status?.process !== 'ready' && hasRecord()) return sendAcquiring(appSessionId, content, options, client);
  if (!useSessions.getState().engine.has(appSessionId)) {
    const result = await client.invoke('session.status', { appSessionId });
    // An event that arrived during the read wins, as in the composer's useSessionStatus.
    status = useSessions.getState().engine.get(appSessionId) ?? (result.ok ? result.value : null);
  }
  if (status === null || status.process !== 'ready') return notReady(status?.process);
  const queue = await readSessionQueue(appSessionId, client);
  // The unmounted caller's queue read may have spanned a process exit or launch. Never send using an older status.
  status = useSessions.getState().engine.get(appSessionId) ?? status;
  if (status.process !== 'ready') return hasRecord() ? sendAcquiring(appSessionId, content, options, client) : notReady(status.process);
  const refusal = declined(options);
  if (refusal !== null) return refusal;
  const how = options.when !== 'after' && isBusy(status, queue.entries) ? 'steer' : 'send';
  const result = await dispatchHumanPrompt(client, appSessionId, content, how, [], undefined, options.press);
  if (!result.ok) throw hostError(result.error);
  return hostAnswer(result.value, how, false);
}

// P5 O7 M2 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Acts"): a lane B session on another machine is sent
// to with one invocation, whatever its process. Main's remote adapter resumes a released session itself under the send's
// one bound (A4's hold, a minute from the Send), so an acquisition here would spend a bound of its own first, and a status
// or queue read would cross the link; the status this page holds, if any, chooses a steer while a turn runs.
export async function sendWithoutAcquiring(appSessionId: AppSessionId, content: SendContent, options: HumanPromptOptions, client: MawsBridge = ipc): Promise<HumanPromptResult> {
  const refusal = declined(options);
  if (refusal !== null) return refusal;
  const status = useSessions.getState().engine.get(appSessionId) ?? null;
  const entries = useQueueStore.getState().bySession.get(appSessionId)?.entries ?? [];
  const uploads = options.uploads ?? [];
  // P5 O7 M8: a message naming uploads is sent (the host queues it behind a running turn): a steer carries none; UX wave
  // U4a: so is one kept for after the turn
  const how = uploads.length === 0 && options.when !== 'after' && status?.process === 'ready' && isBusy(status, entries) ? 'steer' : 'send';
  const result = await dispatchHumanPrompt(client, appSessionId, content, how, uploads, options.acquire, options.press);
  if (!result.ok && (result.error.issues as { refusal?: unknown } | undefined)?.refusal === 'not-running') return { disposition: 'refused', started: false, reason: NOT_RUNNING };
  // main's words (A4's, or that nobody can say what became of it); P5 O7 M8: the refusal itself kept as the cause, so a
  // caller can tell a send refused for its uploads (`issues.uploads`)
  if (!result.ok) throw new Error(result.error.message, { cause: result.error });
  return hostAnswer(result.value, how, false);
}

// P2-A start: acquire, then `session.send` (never a steer: the renderer's status may trail the acquisition's answer,
// and the host's queue orders a send behind whatever the joined launch already submitted).
async function sendAcquiring(appSessionId: AppSessionId, content: SendContent, options: HumanPromptOptions, client: MawsBridge): Promise<HumanPromptResult> {
  if (options.acquire === 'never') {
    const process = useSessions.getState().engine.get(appSessionId)?.process;
    return { disposition: 'refused', started: false, reason: process === 'starting' || process === 'initializing' ? STARTING : NOT_RUNNING };
  }
  const refusal = declined(options);
  if (refusal !== null) return refusal;
  const composer = options.origin === 'composer';
  const display = options.display ?? (typeof content === 'string' ? content : content.filter((block) => block.type === 'text').map((block) => block.text).join('\n'));
  const dockMessage = { content, display, ...(options.pastedContents !== undefined && { pastedContents: options.pastedContents }) };
  const outcome = await acquireSession(
    appSessionId,
    'send',
    { ...(composer && { dockMessage }), ...(options.current && { current: options.current }), ...(options.requireEmptyMessage && { requireEmptyMessage: true }) },
    client,
  );
  if (options.current?.() === false) return { disposition: 'refused', started: outcome.status === 'ready' && (outcome.launched || outcome.joined) }; // P2-F F-C1
  if (outcome.status === 'needs_trust' || outcome.status === 'relay_unreachable') {
    if (composer) return { disposition: 'held', started: false, reason: outcome.status === 'needs_trust' ? 'trust' : 'relay' };
    return { disposition: 'refused', started: false, reason: cardWords(outcome) };
  }
  if (outcome.status !== 'ready') return { disposition: 'refused', started: false, reason: acquisitionWords(outcome) ?? 'The session could not start' };
  const result = await dispatchHumanPrompt(client, appSessionId, content, 'send', [], undefined, options.press);
  if (!result.ok) throw hostError(result.error);
  return hostAnswer(result.value, 'send', outcome.launched || outcome.joined);
}
// P2-A end

// The host's own answer, passed through: `queued` (its queue paused or non-empty) carries the queue id and no uuid.
function hostAnswer(value: CommandOutput<'session.send'> | CommandOutput<'session.steer'>, how: 'send' | 'steer', started: boolean): HumanPromptResult {
  if ('disposition' in value && value.disposition === 'queued') return { disposition: 'queued', started, queueId: value.queueId };
  return { disposition: how === 'steer' ? 'steered' : 'sent', started, ...(value.messageUuid !== null && { messageUuid: value.messageUuid }) };
}
