// The controls port (P5 O9 M4, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, Interfaces §C): every control a session
// pane, its composer, its chips, its cards and its tools offer, behind one object per session. `controlsFor` picks the
// implementation from the session's record and its lane A state; nothing that draws a control asks which lane it has.
// Lane B's (`lane-b.ts`) is today's commands; lane A's (M5) is the bridge's, over `laneA.*`.
//
// The rule: a method that wraps a lane B command takes that command's input less `appSessionId` and answers its result,
// so lane B passes through unchanged; lane A maps into the same types (a member added only where M5 notes one).
import type { RequestAnswer } from '@shared/engine/answers';
import type { SendContent } from '@shared/engine/session-state-store';
import type { AttentionItem } from '@shared/graph/attention';
import type { EventId, MessageUuid } from '@shared/graph/ids';
import type { CommandInput, CommandName, CommandResult } from '@shared/ipc/schema';
import type { ControlResult } from '@shared/ipc/schema/lane-a';
import type { ControlKey } from '@shared/ipc/schema/remote';
import type { FrameBindings } from '../../composer/frame/bindings';
import type { HumanPromptOptions, HumanPromptResult } from '../../composer/submit/send-human-prompt';
import type { SessionCatalog } from '../../stores/catalog';

export type { ControlResult };

// Every control the port names, in the order Session info lists the unreachable ones. P5 O7 M2: the list is the shared
// one main says each control's state by for a session on another machine (`remote.session`), so there is one source.
export { CONTROL_KEYS, type ControlKey } from '@shared/ipc/schema/remote';

// RW1: the refusal of an answer that names no request it was given on, sending nothing.
export const UNBOUND_ANSWER = 'The request this answer was for could not be named, so it was not sent; open it again';
export type Capability = { available: true } | { available: false; reason: string };

export type Args<N extends CommandName> = Omit<CommandInput<N>, 'appSessionId'>;

export interface SessionControls {
  capability(key: ControlKey): Capability;
  answerCapability(item: AttentionItem, answer: RequestAnswer): Capability; // per option on a card
  send(content: SendContent, options: HumanPromptOptions): Promise<HumanPromptResult>;
  // Stop holds the engine's queue, Esc doesn't. RW6: `checking` hears main's words when the end isn't known in its bound (lane B on another machine)
  // RW8: `awaited`, the message on its way this Stop was shown for, no turn being open (composer/submit/submit-state.ts)
  interrupt(args: Args<'session.interrupt'>, checking?: (words: string) => void, awaited?: MessageUuid | null): Promise<CommandResult<'session.interrupt'>>;
  // RW1, RW6: `presentedEventId`, the event of the request as the person was shown it (null: none shown). Every port holds
  // the answer to it and, without one, refuses (`UNBOUND_ANSWER`), sending nothing
  answer(item: AttentionItem, answer: RequestAnswer, presentedEventId?: EventId | null): Promise<CommandResult<'session.answer'>>;
  bindings(): FrameBindings; // model, mode, directories: today's chips
  queue(): QueueControls | null; // lane B's queue; null on lane A (capability 'queue')
  btw(question: string, options?: { retryOf?: string }): Promise<CommandResult<'session.sideQuestion'>>;
  command(name: string, args: string): Promise<ControlResult>; // lane A only: a bridge slash route
  compact(instructions?: string): Promise<ControlResult>; // lane B: today's `/compact` send; lane A: the op
  stopAgent(agentId: string): Promise<ControlResult>;
  tell(agentId: string, text: string): Promise<ControlResult>;
  stopTask(taskId: string): Promise<ControlResult>;
  // P5 O9 M5, the two members lane A needs that lane B never produces. The turn of a session another process runs, as
  // that process reports it (lane A: the bridge's main loop); null where C3's status is the session's own turn (lane B),
  // which the composer reads instead.
  // `unknown`: the process cannot say whether a turn runs (board 940: while the session moves to its successor), which
  // is not at rest (`turnAtRest`)
  turn(): { running: boolean; unknown?: true } | null;
  // What the `/` palette lists and opens for this session, from what the editor read (the engine's catalogue and every
  // registered widget): lane B's are those; lane A's are its bridge's catalog, with each command it can't run named and
  // why, and only the widgets a lane A read or op backs.
  slash(engine: SessionCatalog, registered: ReadonlySet<string>): { catalog: SessionCatalog; widgets: ReadonlySet<string> };
}

// Today's `QueueList` and Esc operations, and (UX wave U4a, Interfaces D) the stack's two acts on a message at the next
// step: withdrawing it, and the engine's send-now.
export interface QueueControls {
  promote(args: Args<'session.queue.promote'>): Promise<CommandResult<'session.queue.promote'>>;
  hold(args: Args<'session.queue.hold'>): Promise<CommandResult<'session.queue.hold'>>;
  remove(args: Args<'session.queue.remove'>): Promise<CommandResult<'session.queue.remove'>>;
  edit(args: Args<'session.queue.edit'>): Promise<CommandResult<'session.queue.edit'>>;
  setPaused(args: Args<'session.queue.setPaused'>): Promise<CommandResult<'session.queue.setPaused'>>;
  cancelSteer(args: Args<'session.steer.cancel'>): Promise<CommandResult<'session.steer.cancel'>>;
  /** `pressedAt`: when the person pressed, where it is not the press's first step. */
  sendNow(args: Args<'session.steer.sendNow'>, pressedAt?: number): Promise<CommandResult<'session.steer.sendNow'>>;
}

/** Whether a session another process runs is at rest: its port says no turn runs, and knows it. */
export const turnAtRest = (turn: { running: boolean; unknown?: true } | null | undefined): boolean => turn?.running === false && turn.unknown !== true;
