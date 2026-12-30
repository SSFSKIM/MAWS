// Which controls a session has (P5 O9 M4, Interfaces §C): one port per session, chosen from its record and its lane A
// state, never by a component. A session MAWS holds, or nobody holds (`contestedBy` included: MAWS holds it), gets lane
// B. A session a terminal or a background job holds gets lane A while its bridge is live (M5); with no bridge, or one
// that answers but can't be driven, it gets none: it is read-only, with the holder notice and "Take over here", as
// before. P5 O9 M9: another machine's terminal session (a listed row of lane A, which has no record) gets lane A's port
// over main's remote adapter, its state the page's watch's (starting until the first), its gaps the remote ones.
// P5 O7 M2: another machine's lane B session (lane-b/remote-session.ts) gets lane B's port over main's remote lane B
// adapter, with the overlay main says for it (`remote.session`'s controls). Board 525: on another member's session whose
// machine refused the member's read or words at their grade (sessions/share/reader.ts), every control but a subagent's
// rows is closed with why and whom to ask, and a send is refused in those words without going. Board 940
// (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §6): a held session keeps lane A's port while it moves
// to its successor (its state `moving`, its bridge starting), so the composer stays through the move; the port opens
// its send alone (session/controls/lane-a.ts).

import type { RequestAnswer } from '@shared/engine/answers';
import type { SendContent } from '@shared/engine/session-state-store';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, EventId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { CommandResult, MawsBridge } from '@shared/ipc/schema';
import { isAddress, machineOf } from '@shared/machine/address';
import { ipcError } from '@shared/ipc/errors';
import type { LaneAState } from '@shared/ipc/schema/lane-a';
import type { HumanPromptOptions, HumanPromptResult } from '../../composer/submit/send-human-prompt';
import { ipc } from '../../ipc/client';
import { press, type Go } from '../../intents/press'; // RW6
import { contentWords } from '../../intents/words';
import { holderWords } from '../../sessions/holder-words';
import { conversationOf } from '../../sessions/runs-where';
import { heldRecord } from '../../lane-a/terminal-records';
import { isRemoteLaneA, remoteMachineCapabilities, remoteMachineName, startingRemoteState, useRemoteLaneA, useRemoteMachineCapabilities } from '../../lane-a/remote-session';
import { laneAStateOf, useLaneACatalog, useLaneAModels, useLaneAState } from '../../stores/lane-a';
import { isRemoteLaneB, remoteLaneBStateOf, remoteViewOf, useIsRemoteLaneB, useRemoteLaneBState, useRemoteView } from '../../lane-b/remote-session'; // P5 O7 M2
import { useRemoteStanding } from '../../lane-b/remote-standing'; // RW10 G10
import { useAttention } from '../../stores/attention';
import { useSessions } from '../../stores/sessions';
import { closedWords, noteOwnPrompt, noteOwnQueued, readerGradeOf, useReaderGrade, useWhomToAsk, whomToAsk } from '../../sessions/share/reader';
import { unwatchedControls } from './asked'; // RW10 G1
import { FILES_MAX, LANE_A_WORDS, laneAControls } from './lane-a';
import { laneBControls, type LaneBFrame, type LaneBInputs } from './lane-b';
import type { Capability, ControlResult, SessionControls } from './types';

const heldElsewhere = (record: SessionRecord | null): boolean => record?.holder.kind === 'terminal' || record?.holder.kind === 'background_job';
// Whether a held session's bridge drives it now: live, or (board 940) moving to its successor's
const bridged = (laneA: LaneAState | null | undefined): laneA is LaneAState => laneA?.bridge === 'live' || laneA?.moving === true;

// `record` null: an id the renderer holds no record for (a status-only session); lane B reaches it by its status.
export function controlsFor(record: SessionRecord | null, laneA: LaneAState | null, inputs: LaneBInputs): SessionControls | null {
  return noting(gated(portFor(record, laneA, inputs), inputs.appSessionId), inputs.appSessionId);
}

// Board 525: every send goes through a port, so here a prompt the host took for another member's session is kept as the
// member's own: by its message uuid, or, queued, by its queue id (the uuid comes when the entry is submitted).
function noting(controls: SessionControls | null, appSessionId: AppSessionId): SessionControls | null {
  if (controls === null) return null;
  return {
    ...controls,
    send: async (content, options) => {
      const result = await controls.send(content, options);
      if (result.disposition !== 'refused' && result.disposition !== 'held') {
        noteOwnPrompt(appSessionId, result.messageUuid);
        if (result.disposition === 'queued') noteOwnQueued(appSessionId, result.queueId);
      }
      return result;
    },
  };
}

// Board 525: the port of another member's session closed at the grade its machine's refusal taught.
function gated(controls: SessionControls | null, appSessionId: AppSessionId): SessionControls | null {
  const grade = controls === null ? null : readerGradeOf(appSessionId);
  if (controls === null || grade === null) return controls;
  const reason = closedWords(grade, whomToAsk(appSessionId));
  const closed: Capability = { available: false, reason };
  return {
    ...controls,
    capability: (key) => (key === 'subagent-rows' ? controls.capability(key) : closed),
    answerCapability: () => closed,
    send: async () => ({ disposition: 'refused', started: false, reason }),
  };
}

function portFor(record: SessionRecord | null, laneA: LaneAState | null, inputs: LaneBInputs): SessionControls | null {
  const { appSessionId, client } = inputs;
  if (record === null && isRemoteLaneA(appSessionId)) {
    const remote = { machine: remoteMachineName(appSessionId), capabilities: remoteMachineCapabilities(appSessionId), view: remoteViewOf(appSessionId) };
    const port = laneAControls(laneA ?? startingRemoteState(appSessionId), heldRecord(appSessionId), { appSessionId, client, git: inputs.frame?.reads?.git ?? null, remote });
    const card = unwatchedControls(port, { appSessionId, client, remote });
    if (laneA === null || (laneA.bridge === 'starting' && laneA.moving !== true)) return card;
    // The watch can open before the machine restates its pending set. Until it speaks for this request,
    // answer by the card's own view, still bound to the launch and appearance the person saw.
    return { ...port, answer: (item, answer, shown) => {
      const now = laneAStateOf(appSessionId);
      const known = now?.pending.some((r) => r.request === item.request.requestId);
      return (known ? port : card).answer(item, answer, shown);
    } };
  }
  if (heldElsewhere(record)) return bridged(laneA) ? laneAControls(laneA, record, { appSessionId, client }) : null;
  if (isRemoteLaneB(appSessionId)) return laneBControls(record, { ...inputs, remote: { state: remoteLaneBStateOf(appSessionId) } }); // P5 O7 M2
  return laneBControls(record, inputs);
}

// Whether the session is driven through its terminal's bridge now (lane A): its ops' outcomes arrive as the watch's
// `op` messages, not as the host's.
export const drivenByBridge = (appSessionId: AppSessionId): boolean =>
  (heldElsewhere(useSessions.getState().records.get(appSessionId) ?? null) && bridged(laneAStateOf(appSessionId))) ||
  (!useSessions.getState().records.has(appSessionId) && isRemoteLaneA(appSessionId));

// UX wave U5a (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, decision 9): how many screenshots one
// message to the session can carry, with the sentence its composer says for the rest; null when the route sets no count
// (a session MAWS runs: a size it refuses comes back as the send's refusal). A session driven through its bridge takes the
// bridge's four files while its `media` control is open, and none when it is closed (another machine's, whose words
// name why).
export function screenshotRoom(appSessionId: AppSessionId, controls: SessionControls | null = sessionControls(appSessionId)): { max: number; reason: string } | null {
  if (!drivenByBridge(appSessionId)) return null;
  const media = controls?.capability('media') ?? { available: false as const, reason: LANE_A_WORDS.noBridge };
  return media.available ? { max: FILES_MAX, reason: LANE_A_WORDS.tooManyFiles } : { max: 0, reason: media.reason };
}

// The session's port as the stores have it now, for a caller outside a component (a store, a card's continuation).
export function sessionControls(appSessionId: AppSessionId, client: MawsBridge = ipc): SessionControls | null {
  return controlsFor(useSessions.getState().records.get(appSessionId) ?? null, laneAStateOf(appSessionId), { appSessionId, client });
}

// The session's port for a component, following its record, its lane A state and its catalog's body (which the lane A
// port reads when asked: the model chip, the palette, MCP's capabilities); `frame` is what the composer reads beside it.
export function useSessionControls(appSessionId: AppSessionId, options: { client?: MawsBridge; frame?: LaneBFrame } = {}): SessionControls | null {
  const record = useSessions((s) => s.records.get(appSessionId) ?? null);
  const laneA = useLaneAState(appSessionId);
  useLaneACatalog(appSessionId); // read through the port; subscribed here so its arrival renders again
  useLaneAModels(appSessionId); // its machine's models, the same
  useRemoteLaneA(appSessionId); // M9: a listed row of another machine's lane A takes the port; subscribed so its listing renders again
  useRemoteMachineCapabilities(appSessionId); // 2026-11-06: its endpoint's capabilities lift a gap (`subagent-rows`)
  useIsRemoteLaneB(appSessionId); // P5 O7 M2: another machine's lane B session takes main's overlay; subscribed so its state renders again
  useRemoteLaneBState(appSessionId);
  useRemoteView(appSessionId); // RW4: a view not known to be current closes its requests' answers
  useAttention((s) => isAddress(appSessionId) && s.offline.has(machineOf(appSessionId))); // RW10 G1: a request answered with no watch, while its machine is reached
  useRemoteStanding(appSessionId); // RW10 G10: what its machine takes (a word to an agent, a plan's next mode), and whose the session is
  useSessions((s) => s.listed.get(appSessionId)?.mine);
  useReaderGrade(appSessionId); // board 525: a refusal at the member's grade closes the port; subscribed so it renders again
  useWhomToAsk(appSessionId);
  return controlsFor(record, laneA, { appSessionId, client: options.client ?? ipc, ...(options.frame && { frame: options.frame }) });
}

// What a caller says when no port drives the session: who holds it, in the words an acquisition's refusal used.
export const heldWords = (appSessionId: AppSessionId): string => `Held by ${holderWords(useSessions.getState().records.get(appSessionId)?.holder ?? { kind: 'none' })}`;

/** RW6: how words from outside a composer go, by their press: the session's port's send, or a refusal naming who holds it. */
export const portSends = (client: MawsBridge, appSessionId: AppSessionId, content: SendContent, options: HumanPromptOptions, shown?: SessionControls | null): Go => async (press) => {
  const controls = shown === undefined ? sessionControls(appSessionId, client) : shown;
  if (controls === null) return { disposition: 'refused', started: false, reason: heldWords(appSessionId) };
  return controls.send(content, { ...options, press, current: () => !press.gone() && (options.current?.() ?? true) });
};

/**
 * A person's words to a session from outside its composer (a quick reply, an answer, a comment, a card's continuation).
 * RW6: it answers with the send's end when that comes within 300 ms of the press, as it threw or refused; past that, or
 * where nobody can say whether they arrived, the words are the message's line's (`unconfirmed`, with its `intent`), and
 * the caller lets them go as it does for a sent one.
 */
export async function sendToSession(appSessionId: AppSessionId, content: SendContent, { following, ...options }: HumanPromptOptions & { following?: { ready: Promise<string | null>; done(): void } }, client: MawsBridge = ipc, shown?: SessionControls | null): Promise<HumanPromptResult> {
  const media = typeof content !== 'string' && content.some((block) => block.type !== 'text');
  // Bind remote media before waiting for main or a previous press. A comment may already have waited for its screenshot.
  const bound = shown === undefined && media && isRemoteLaneA(appSessionId) ? sessionControls(appSessionId, client) : shown;
  const send = portSends(client, appSessionId, content, options, media ? bound : undefined);
  // A session still catching up waits *inside* the press: the same line owns the words and Cancel.
  const go: Go = following === undefined ? send : async (one) => {
    const why = await following.ready;
    return why ? { disposition: 'refused', started: false, reason: why } : send(one);
  };
  const answer = await press(client, { to: appSessionId, finished: following?.done, words: contentWords(content, options), conversation: conversationOf(appSessionId), draft: null, after: options.when === 'after', files: media && (bound !== undefined || drivenByBridge(appSessionId)) }, go);
  if (answer.line !== null) return { disposition: 'unconfirmed', started: false, intent: answer.line };
  if (answer.error !== undefined) throw answer.error;
  return answer.result;
}

// An answer to a request from a card or a preview: its session's port, or, when none drives the session, a failure
// naming who holds it (the card's Retry stays). RW1: `presentedEventId`, the event the person answered (`SessionControls.answer`).
export async function answerSession(item: AttentionItem, answer: RequestAnswer, client: MawsBridge = ipc, presentedEventId?: EventId | null): Promise<CommandResult<'session.answer'>> {
  const controls = sessionControls(item.appSessionId, client);
  return controls ? controls.answer(item, answer, presentedEventId) : { ok: false, error: ipcError('internal', heldWords(item.appSessionId)) };
}

// A control answering a `ControlResult`, refused in the holder's words when no port drives the session.
const heldControl = (appSessionId: AppSessionId): ControlResult => ({ state: 'refused', code: 'held', message: heldWords(appSessionId) });

// Compact now, from the compact widget or the context popover.
export async function compactSession(appSessionId: AppSessionId, instructions?: string, client: MawsBridge = ipc): Promise<ControlResult> {
  const controls = sessionControls(appSessionId, client);
  return controls ? controls.compact(instructions) : heldControl(appSessionId);
}

// A background task's or a subagent's task's Stop, from the agents tools.
export async function stopSessionTask(appSessionId: AppSessionId, taskId: string, client: MawsBridge = ipc): Promise<ControlResult> {
  const controls = sessionControls(appSessionId, client);
  return controls ? controls.stopTask(taskId) : heldControl(appSessionId);
}

// A side question from the side pane: its session's port, or a failure naming who holds the session.
export async function askSession(appSessionId: AppSessionId, question: string, retryOf: string | undefined, client: MawsBridge = ipc): Promise<CommandResult<'session.sideQuestion'>> {
  const controls = sessionControls(appSessionId, client);
  return controls ? controls.btw(question, retryOf === undefined ? {} : { retryOf }) : { ok: false, error: ipcError('internal', heldWords(appSessionId)) };
}
