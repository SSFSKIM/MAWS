// RW6 (docs/doperpowers/specs/2026-12-27-rw6-operations-design.md, "What is checked last, and by whom"): what a Stop or an
// answer to a terminal session was given on, held against the session as this side last heard it, the same for a session on
// this Mac (src/services/lane-a/driver.ts) and on another machine (src/main/lane-a/remote.ts). Each checks here before
// anything is posted or sealed; an sminos that takes the turn's id or the request's appearance checks again as it acts.
import type { LaneAPresentedAnswer, LaneAPresentedStop, LaneARaised, LaneAState } from '@shared/ipc/schema/lane-a';
import { TERMINAL_TOOLS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { shownSha256 } from './answers';

export type Stale = { code: string; message: string };

/** The control by which an sminos says its interrupt compares the turn named with the one that runs, as it stops it. */
export const TURN_CONTROL = 'interrupt.turn';

/** A bridge can take local dismissals long before its uplink and the machine endpoint can carry one. */
export const relaysDismiss = (controls: LaneAState['controls'], capabilities: readonly string[] | null | undefined, appearance: string | undefined): boolean =>
  capabilities?.includes(TERMINAL_TOOLS_CAPABILITY) === true && controls['rpc.dismiss']?.available === true && controls['decide.dismiss']?.available === true && !!appearance;

const there = (machine?: string): string => (machine === undefined ? '' : ` on ${machine}`);
export const TURN_ENDED = (machine?: string): string => `the turn you stopped had already ended${there(machine)}`;
export const NO_TURN = (machine?: string): string => `no turn was running${there(machine)} when you pressed Stop`;
/** RW10 G2: an sminos that can't be told which turn to stop: its Stop would take whichever runs as it lands. */
export const STOPS_ANY = (machine: string): string => `update sminos on ${machine} to stop a turn from here`;
export const REQUEST_CHANGED_WORDS = (machine?: string): string => `Not answered: the request changed${there(machine)}. Review the current request.`;

/** Why a Stop pressed on `presented` stops nothing, or null while its launch and turn stand as far as this side heard. */
export function staleStop(presented: LaneAPresentedStop, now: Pick<LaneAState, 'launch' | 'turn'>, machine?: string): Stale | null {
  if (presented.turn === null) return { code: 'no-turn', message: NO_TURN(machine) };
  const ended = { code: 'turn-ended', message: TURN_ENDED(machine) };
  if (presented.launch !== now.launch) return ended; // its process, and every turn of it, is gone
  if (!now.turn.running && !now.turn.unknown) return ended;
  return presented.turn !== undefined && now.turn.id !== undefined && now.turn.id !== presented.turn ? ended : null;
}

/** `raised`, as a window or this side holds it, named as an answer to it names it. */
export async function presentedAnswerOf(raised: Pick<LaneARaised, 'input' | 'suggestions' | 'appearance'>, launch: string | null): Promise<LaneAPresentedAnswer> {
  const one = raised.suggestions?.length === 1 ? raised.suggestions[0] : undefined; // the only one a scoped allow can take
  const [inputSha256, suggestionSha256] = await Promise.all([shownSha256(raised.input), one === undefined ? undefined : shownSha256(one)]);
  return { launch, ...(raised.appearance !== undefined && { appearance: raised.appearance }), inputSha256, ...(suggestionSha256 !== undefined && { suggestionSha256 }) };
}

/** Whether the request pending now is the one `presented` was shown. An sminos with no `appearance` tells one raised again only by its input. */
export async function sameRequestShown(presented: LaneAPresentedAnswer, now: { launch: string | null; input?: unknown; appearance?: unknown }): Promise<boolean> {
  if (presented.launch !== now.launch) return false;
  if (presented.appearance !== undefined && presented.appearance !== now.appearance) return false;
  return (await shownSha256(now.input)) === presented.inputSha256;
}
