// A terminal session's request read on its own, with no watch of its conversation (RW10 G1): what a card of a session
// nobody opened here is drawn from, and answered by. The view is `attention.request`'s event, as for any session's;
// `asked` beside it is what an answer to it is held against: the launch that raised it, which appearance of it this is,
// and its input's hash (RW6's `presented`), with what the view leaves out of the bridge's record. The machine that has the
// session makes it (src/services/attention/service.ts), over the input as its bridge raised it: the view of a question
// keeps only its questions.
import type { SessionEvent } from '@shared/graph/events';
import type { LaneAAsked, LaneAPresentedAnswer, LaneARaised, LaneASettled, LaneAState } from '@shared/ipc/schema/lane-a';
import { shownSha256 } from './answers';

export async function askedOf(raised: LaneARaised, launch: string | null): Promise<LaneAAsked> {
  return {
    tool: raised.tool,
    launch,
    ...(raised.async === true && { async: true as const }),
    ...(raised.appearance !== undefined && { appearance: raised.appearance }),
    ...(typeof raised.deadline === 'string' && { deadline: raised.deadline }),
    inputSha256: await shownSha256(raised.input),
  };
}

/** The bridge's record as far as an answer reads it: its kind, and the suggestions a scoped allow may take. */
export function raisedOf(event: SessionEvent, asked: LaneAAsked): Pick<LaneARaised, 'tool' | 'input' | 'suggestions' | 'async' | 'deadline' | 'appearance'> {
  const input = event.kind === 'permission.requested' || event.kind === 'plan.requested' ? (event.input as Record<string, unknown>) : {};
  const suggestions = event.kind === 'permission.requested' && event.suggestions.length > 0 ? (event.suggestions as Record<string, unknown>[]) : undefined;
  return { tool: asked.tool, input, ...(suggestions !== undefined && { suggestions }), ...(asked.async === true && { async: true }), ...(asked.deadline !== undefined && { deadline: asked.deadline }), ...(asked.appearance !== undefined && { appearance: asked.appearance }) };
}

/** The controls of a session nobody here has heard: open, since its machine's bridge refuses what it has not. */
export const UNHEARD: LaneAState['controls'] = { 'decide.scope': { available: true }, 'decide.dismiss': { available: true }, 'rpc.dismiss': { available: true } };

/** The request a card showed, as an answer to it names it. */
export async function presentedOf(event: SessionEvent, asked: LaneAAsked): Promise<LaneAPresentedAnswer> {
  const { suggestions } = raisedOf(event, asked);
  return {
    launch: asked.launch,
    ...(asked.appearance !== undefined && { appearance: asked.appearance }),
    inputSha256: asked.inputSha256,
    ...(suggestions?.length === 1 && { suggestionSha256: await shownSha256(suggestions[0]) }),
  };
}

/** A watch keeps old settlements across snapshots. Only the raise it actually saw settle can close
 * a card that carries its own view; an unbound settlement may belong to an earlier use of the id. */
export const settles = (settled: LaneASettled, shown: Pick<LaneAAsked, 'appearance' | 'launch'> | null | undefined): boolean =>
  shown == null || (shown.appearance !== undefined && shown.appearance === settled.appearance && shown.launch === settled.launch);

/** Whether what was read now is what `presented` was shown. */
export const isAsked = (presented: LaneAPresentedAnswer, asked: LaneAAsked): boolean =>
  presented.launch === asked.launch && (presented.appearance === undefined || presented.appearance === asked.appearance) && presented.inputSha256 === asked.inputSha256;
