// Lane B behind the controls port (P5 O9 M4, Interfaces §C): a session MAWS's own engine runs. Each method is the
// command its call site invoked before the port, with that site's arguments, answering its result unchanged; the gates
// those sites kept (the status, the availability, the holder) answer `capability`, and the chips keep their own
// `disabled` (`liveBindings`). The submit table, the side question's and the compact widget's surface words stay at
// their sites, as lane B's own reading of the session.
// P5 O7 M2 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The capability list", "Images"): a lane B session on
// another machine takes this port too, its commands reaching that machine through main's remote lane B adapter, with
// `remote`: main's overlay (`remote.session`'s controls) closes what the session there can't take with main's reason, and
// every control while one reason closes them all; a send is refused before it goes when its content would not fit the
// channel (an image past the bound waits for M4's uploads). Main resumes a released session there for the act itself, under the act's one bound (A4), so
// nothing here acquires first: a send is one invocation, and a chip changes with no acquisition.
// UX wave U1a §F: a plan answer that names a mode is carried only where it is applied: on this Mac by an engine host of
// this build's wire (`hostAppliesPlanMode`, read from main's `host.status` when asked; another build's would drop the key
// and implement in the earlier mode), and (RW10 G10) on a machine that lists `RUN_ACTS_CAPABILITY`. There it takes the
// session's owners, as Clear context and implement does (`managesSession`), so it is closed for who may only approve.
// Closed in `answerCapability`, and refused again in `answer`; the services refuse it once more where they forward it to
// the engine host (src/services/sessions/index.ts), for a caller that does not come through this port.
// UX wave U4a (decision 30; Interfaces D): the stack's Send now on a next-step row (`session.steer.sendNow`) goes only to an
// engine host of this build's wire, by the same reading of `host.status`; under another build's host the port answers the
// sentence and invokes nothing (that host does not know the command). A session on another machine is never gated here:
// its host is that machine's, and main's adapter sends the act only to a machine whose handshake lists `rl2.send-now`
// (UX wave U4b).
// The direct tell (the charter's Decision Log, 2026-11-24; src/shared/maws/tell.ts): a session whose engine took the
// built-in mod `maws-tell` tells an agent itself (`session.tellAgent`), on another machine where that one offers it (RW10
// G10); without the mod, in plan mode (which refuses the host's own call) and on an older machine there is no tell, and the
// drill-in relays through the parent.
import type { RequestAnswer } from '@shared/engine/answers';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { AgentId, AppSessionId, EventId, MessageUuid, TaskId } from '@shared/graph/ids';
import { liveEventIdOf } from '@shared/graph/event-id';
import type { SessionRecord } from '@shared/graph/session';
import type { CommandName, CommandResult, MawsBridge } from '@shared/ipc/schema';
import { ipcError } from '@shared/ipc/errors';
import type { Availability, PresentedStop } from '@shared/ipc/schema/session';
import { REMOTE_INLINE_MAX_BYTES, REMOTE_TOO_LARGE_WORDS, type RemoteSession } from '@shared/ipc/schema/remote';
import { failureWords, RUN_ACTS_CAPABILITY } from '@shared/ipc/remote-unavailable'; // RW6, RW10 G10
import { endedBindings, liveBindings, type FrameBindings, type LiveReads } from '../../composer/frame/bindings';
import { sendHumanPrompt, sendWithoutAcquiring } from '../../composer/submit/send-human-prompt';
import { ENDED, REATTACHING, reattaching, STARTING } from '../../composer/submit/submit-state';
import { availabilityIn, availabilityRefusal } from '../../sessions/availability';
import { isUnsure, untilKnown } from '../../lane-b/late-outcome'; // RW6
import { remoteStandingOf } from '../../lane-b/remote-standing'; // RW10 G10
import { remoteUnavailableOf } from '../../lane-b/remote-unavailable'; // RW10 G10
import { READER } from '../../sessions/share/copy'; // board 525
import { learnReaderGrade, whomToAsk } from '../../sessions/share/reader'; // board 525
import { hostAppliesPlanMode, managesSession, namesPlanMode, PLAN_MODE_OTHER_HOST } from '@shared/sessions/plan-next-mode';
import { useHosts } from '../../stores/hosts';
import { hostHasThisWire } from '@shared/sessions/host-wire';
import { HOST_UPDATING } from '../../composer/queue/host-wire';
import { neutraliseGrant } from '@shared/engine/grant'; // UX wave U1c
import { tellPresent } from '@shared/maws/tell'; // the direct tell
import { useSessions } from '../../stores/sessions';
import { UNBOUND_ANSWER, type Capability, type ControlKey, type ControlResult, type SessionControls } from './types';

// What the composer reads of its session beside the record; a port made without one reads the stores when asked.
export interface LaneBFrame {
  status: EngineSessionStatus | null;
  reads?: LiveReads;
  availability: Availability | null;
}

export interface LaneBInputs {
  appSessionId: AppSessionId;
  client: MawsBridge;
  frame?: LaneBFrame;
  // P5 O7 M2: a session on another machine, with main's word on it (null before the first)
  remote?: { state: RemoteSession | null };
}

// The lane A verbs lane B reaches another way, and Take over, which a session MAWS holds has no use for.
const ELSEWHERE: Partial<Record<ControlKey, string>> = {
  command: 'A slash command is sent as a message in this session',
  'stop-agent': 'A subagent is stopped through its task in this session',
  'take-over': 'MAWS already holds this session',
};
// The direct tell: why a session has none, so the drill-in relays through the parent.
export const TELL_WORDS = {
  absent: 'A subagent is messaged through its parent in this session',
  plan: 'In plan mode a subagent is messaged through its parent',
} as const;
// RW1 delayed approval, RW6: an answer names the `*.requested` event the person answered, which the engine host that holds
// the request holds it to (never to a replacement under the same request id). To another machine only an engine host's live
// event id (`${app}:${launch}:${seq}:${n}`) names one; without it the answer is refused here, sending nothing.
const bindable = (id: EventId): boolean => liveEventIdOf(id) !== null;
// What the request's own host decides, or what only reads: never gated on the session's process.
const ALWAYS = new Set<ControlKey>(['answer', 'decide', 'decide.scope', 'decide.interrupt', 'decide.addDirectory', 'elicitation.answer', 'subagent-rows']);
// What only a ready process takes: an interrupt or a stop never starts a session.
const NEEDS_PROCESS = new Set<ControlKey>(['interrupt', 'stop-task']);

const AVAILABLE: Capability = { available: true };
// U1a §F: why a plan answer that names a mode is not carried
export const PLAN_MODE_WORDS = {
  otherHost: PLAN_MODE_OTHER_HOST, // the services' forwarding boundary refuses in the same words
  older: 'That machine’s MAWS can’t apply a chosen mode yet',
  owners: 'Only the session’s owners can choose the mode that follows',
} as const;
// RW10 G10: it clears the conversation, as `/clear` does, which who may only approve can't
export const PLAN_CLEARS_OWNERS = 'Only the session’s owners can clear its context';
const refusedWith = (error: string) => async () => ({ ok: false as const, error });
const unavailable = (reason: string | null): Capability => (reason === null ? AVAILABLE : { available: false, reason });

// Board 525: the machine's refusal a remote send's error carries (main's `issues.refusal`, the error's cause).
const refusalOf = (error: unknown): unknown => ((error as { cause?: { issues?: { refusal?: unknown } } } | null)?.cause?.issues?.refusal);

// P5 O7 M2: content that would not fit one message on the channel, by the bound main's link checks (its UTF-8 JSON).
const encoder = new TextEncoder();
// board 525: whether a text block of the content starts with `/` (after leading space), which the endpoint grades by
// the command, Manage unless it is a session-only or read-only one (src/endpoint/by-effect.ts `textGrade`; the renderer
// may not import it)
const hasSlashText = (content: string | readonly unknown[]): boolean =>
  typeof content === 'string'
    ? content.trimStart().startsWith('/')
    : content.some((block) => {
        const { type, text } = (block ?? {}) as { type?: unknown; text?: unknown };
        return type === 'text' && typeof text === 'string' && text.trimStart().startsWith('/');
      });
const pastChannel = (content: string | readonly unknown[]): boolean => encoder.encode(JSON.stringify(content)).length > REMOTE_INLINE_MAX_BYTES;

// A command's result as a control's: its value done, its failure refused with the IPC error's own code and words (a
// timeout included, so a caller reads it as it read the error before).
const controlResultOf = <N extends CommandName>(result: CommandResult<N>): ControlResult =>
  result.ok ? (result.value === undefined ? { state: 'done' } : { state: 'done', result: result.value }) : { state: 'refused', code: result.error.code, message: result.error.message };

export function laneBControls(record: SessionRecord | null, { appSessionId, client, frame, remote }: LaneBInputs): SessionControls {
  const now = () => {
    if (frame) return frame;
    const state = useSessions.getState();
    return { status: state.engine.get(appSessionId) ?? null, availability: availabilityIn(state, appSessionId) };
  };
  // Why a write can't go now; null when it may (a ready process, or one the write starts), as `liveBindings` gates the chips.
  const writeRefusal = (): string | null => {
    const { status, availability } = now();
    return status?.process === 'ready' ? null : availabilityRefusal(availability, record?.holder ?? null);
  };
  const processRefusal = (): string | null => {
    const status = now().status;
    const process = status?.process;
    return process === 'ready' ? null : reattaching(status ?? null) ? REATTACHING /* P5 O16 M3b */ : process === 'starting' || process === 'initializing' ? STARTING : ENDED;
  };
  const refusedHere = (key: ControlKey): Promise<ControlResult> => Promise.resolve({ state: 'refused', code: 'unsupported', message: ELSEWHERE[key]! });
  // the direct tell: a machine that offers it, a ready process whose engine took the mod, out of plan mode
  const tellRefusal = (): string | null => {
    const there = remote ? remoteUnavailableOf(appSessionId, 'session.tellAgent') : null;
    if (there !== null) return there;
    const status = now().status;
    if (status?.process !== 'ready') return processRefusal();
    if (!tellPresent(status)) return TELL_WORDS.absent;
    return status.permissionMode.effective === 'plan' ? TELL_WORDS.plan : null;
  };
  const ownCapability = (key: ControlKey): Capability => {
    const elsewhere = ELSEWHERE[key];
    if (elsewhere !== undefined) return { available: false, reason: elsewhere };
    if (key === 'tell') return unavailable(tellRefusal());
    if (ALWAYS.has(key)) return AVAILABLE;
    return unavailable(NEEDS_PROCESS.has(key) ? processRefusal() : writeRefusal());
  };
  // P5 O7 M2: a session on another machine. Main's overlay is the verdict from its record: a released session resumes
  // there for the act, and a link down holds the act (A4) rather than closing it, so a status this page doesn't hold (it
  // forgets a departed machine's) gates nothing; one it holds still says a process is starting or gone, for an act that
  // never starts a session. Lane B's own words for what it reaches another way, and before main's first word.
  const remoteCapability = (key: ControlKey, state: RemoteSession): Capability => {
    const elsewhere = ELSEWHERE[key];
    if (elsewhere !== undefined) return { available: false, reason: elsewhere };
    if (key === 'tell') return unavailable(tellRefusal());
    const overlaid = state.controls[key];
    if (!overlaid.available) return overlaid;
    return NEEDS_PROCESS.has(key) && now().status !== null ? unavailable(processRefusal()) : AVAILABLE;
  };
  const capability = (key: ControlKey): Capability => (remote?.state ? remoteCapability(key, remote.state) : ownCapability(key));
  // RW1's delayed controls (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md, "Delayed controls"), RW6: a
  // Stop names the launch and the open turn this page shows as it is pressed, on this Mac and on another machine alike,
  // checked again directly before the interrupt is written, so one delayed past them reaches neither a successor launch
  // nor a later turn. No status held (a new page, a departed machine's), or none ready, binds nothing, and the Stop is
  // refused here: an unbound Stop would reach whatever launch and turn run when it lands. One pressed with no turn open
  // (a message written, its turn not started) names the launch alone: this Mac's engine host interrupts what was written.
  // RW8: to another machine it names that message, where it was shown for one, and main stops the turn that opens for it.
  const presentedNow = (awaited: MessageUuid | null): PresentedStop | null => {
    const status = now().status;
    if (status?.process !== 'ready') return null;
    const turnId = status.turn?.id ?? null;
    return { launchId: status.launchId, turnId, ...(remote && turnId === null && awaited !== null && { message: awaited }) };
  };
  const interrupt = async (args: Parameters<SessionControls['interrupt']>[0], checking?: (words: string) => void, awaited: MessageUuid | null = null): ReturnType<SessionControls['interrupt']> => {
    const presented = presentedNow(awaited);
    // a remote Stop's refusal is the whole sentence, as main's are; this Mac's takes its "Not stopped: " where it is shown
    const refuse = (reason: string, refusal: string) => ({ ok: false as const, error: ipcError('internal', remote ? failureWords('session.interrupt', reason) : reason, { refusal }) });
    if (presented === null) return refuse('this window hasn’t shown that session’s turn yet; try again once it shows', 'not-presented');
    const result = await client.invoke('session.interrupt', { appSessionId, ...args, presented });
    return remote ? untilKnown(client, result, checking) : result;
  };
  // U1a §F, RW10 G10: why this plan's answer can't go, or null: what applies its named mode, and on another machine who
  // may name one or clear the conversation there (`mine`: the signed-in member's own session, as its row says)
  const planRefusal = (answer: RequestAnswer): string | null => {
    const named = namesPlanMode(answer);
    if (!remote) return !named || hostAppliesPlanMode(useHosts.getState().supervisor) ? null : PLAN_MODE_WORDS.otherHost;
    if (!managesSession(answer)) return null;
    const mine = useSessions.getState().listed.get(appSessionId)?.mine;
    if (mine === false) return named ? PLAN_MODE_WORDS.owners : PLAN_CLEARS_OWNERS;
    if (remoteStandingOf(appSessionId)?.capabilities?.includes(RUN_ACTS_CAPABILITY)) return null; // it judges both by whose the session is
    return named ? PLAN_MODE_WORDS.older : mine === true ? null : PLAN_CLEARS_OWNERS; // an older one would clear it for who may only approve
  };
  const sendRemote = async (content: Parameters<SessionControls['send']>[0], options: Parameters<SessionControls['send']>[1]) => {
    const sendable = capability('send');
    if (!sendable.available) return { disposition: 'refused' as const, started: false, reason: sendable.reason };
    if (pastChannel(content)) return { disposition: 'refused' as const, started: false, reason: REMOTE_TOO_LARGE_WORDS };
    try {
      return await sendWithoutAcquiring(appSessionId, content, options, client); // one invocation: main resumes and sends under one bound
    } catch (error) {
      // board 525: another member's session refused the words at the member's grade: said with whom to ask, and learnt,
      // but only for plain words (Converse): a slash command is graded Manage, so its refusal says nothing of Converse
      if (refusalOf(error) === 'grade' && !hasSlashText(content) && learnReaderGrade(appSessionId, 'view')) return { disposition: 'refused' as const, started: false, reason: READER.notSent(whomToAsk(appSessionId)) };
      throw error;
    }
  };
  // P5 O7 M2: the chips of a session on another machine: changed with no acquisition (main resumes it for the change),
  // each closed with the overlay's reason for its key. A folder takes manage as the mode does.
  const remoteBindings = (live: FrameBindings): FrameBindings => {
    const model = capability('model');
    const mode = capability('mode');
    const disabled = mode.available ? remoteUnavailableOf(appSessionId, 'session.addDirectory') : mode.reason;
    return {
      ...live,
      model: model.available ? live.model : { ...live.model, disabled: model.reason, set: refusedWith(model.reason) },
      mode: mode.available ? live.mode : { ...live.mode, disabled: mode.reason, set: refusedWith(mode.reason) },
      directories: disabled === null ? live.directories : { ...live.directories, disabled, set: refusedWith(disabled) },
    };
  };

  return {
    capability,
    // lane B carries every RequestAnswer variant; another machine's overlay may close them, and a plan's named mode is
    // carried only where it is applied, and by who may name it (`planRefusal`)
    answerCapability: (_item, answer) => {
      const refusal = planRefusal(answer);
      return refusal === null ? capability('answer') : { available: false, reason: refusal };
    },
    send: (content, options) => (remote ? sendRemote(content, options) : sendHumanPrompt(appSessionId, content, options, client)),
    interrupt,
    answer: (item, answer, presentedEventId) => {
      const { requestId } = item.request;
      if (requestId === null) return Promise.resolve({ ok: false, error: ipcError('invalid_input', 'The request has no id to answer') });
      const refusal = planRefusal(answer);
      if (refusal !== null) return Promise.resolve({ ok: false, error: ipcError('invalid_input', refusal) });
      // RW1, RW6: bound to the event the person answered, so one without such an event goes nowhere; a scenario's events on
      // this Mac have ids of their own form, which the engine host judges
      if (presentedEventId == null || (remote && !bindable(presentedEventId))) return Promise.resolve({ ok: false, error: ipcError('invalid_input', UNBOUND_ANSWER) });
      return client.invoke('session.answer', { appSessionId, requestId, answer, presentedEventId });
    },
    bindings() {
      const { status, availability } = now();
      const reads = frame?.reads ?? {};
      if (status === null && record === null) return endedBindings();
      return remote ? remoteBindings(liveBindings(status, record, reads, client, availability, false)) : liveBindings(status, record, reads, client, availability);
    },
    queue: () => ({
      promote: (args) => client.invoke('session.queue.promote', { appSessionId, ...args }),
      hold: (args) => client.invoke('session.queue.hold', { appSessionId, ...args }),
      remove: (args) => client.invoke('session.queue.remove', { appSessionId, ...args }),
      edit: (args) => client.invoke('session.queue.edit', { appSessionId, ...args }),
      setPaused: (args) => client.invoke('session.queue.setPaused', { appSessionId, ...args }),
      cancelSteer: (args) => client.invoke('session.steer.cancel', { appSessionId, ...args }),
      sendNow: (args, pressedAt) =>
        !remote && !hostHasThisWire(useHosts.getState().supervisor)
          ? Promise.resolve({ ok: false as const, error: ipcError('invalid_input', HOST_UPDATING) })
          : client.invoke('session.steer.sendNow', { appSessionId, ...args }, ...(pressedAt === undefined ? [] : [{ pressedAt }])),
    }),
    btw: (question, options) => client.invoke('session.sideQuestion', { appSessionId, question, ...(options?.retryOf !== undefined && { retryOf: options.retryOf }) }),
    command: () => refusedHere('command'),
    // UX wave U1c: the one-writer rule (shared/engine/grant.ts `neutraliseGrant`), its last step on what goes out
    compact: async (instructions) => controlResultOf(await untilKnown(client, await client.invoke('session.send', { appSessionId, content: instructions ? neutraliseGrant(`/compact ${instructions}`) : '/compact' }))),
    stopAgent: () => refusedHere('stop-agent'),
    tell: async (agentId, text) => {
      const tellable = capability('tell');
      if (!tellable.available) return { state: 'refused', code: 'unsupported', message: tellable.reason };
      // UX wave U1c: the one-writer rule (shared/engine/grant.ts `neutraliseGrant`), its last step on what goes out
      const result = await untilKnown(client, await client.invoke('session.tellAgent', { appSessionId, agentId: agentId as AgentId, text: neutraliseGrant(text) }));
      if (!result.ok) return isUnsure(result.error) ? { state: 'unknown', why: 'timeout' } : { state: 'refused', code: result.error.code, message: result.error.message };
      return result.value.delivered ? { state: 'done' } : { state: 'refused', code: 'refused', message: result.value.reason };
    },
    stopTask: async (taskId) => controlResultOf(await client.invoke('session.stopTask', { appSessionId, taskId: taskId as TaskId })),
    turn: () => null, // C3's status is the session's own
    slash: (catalog, widgets) => ({ catalog, widgets }), // the engine's catalogue, every registered widget
  };
}
