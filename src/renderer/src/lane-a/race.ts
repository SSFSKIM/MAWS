// The approval race on a terminal session's request (P5 O9 M6, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, "The
// race"; the owner's Q3, built as recommended): a request a session's sminos bridge raised is asked in the terminal too,
// and the first answer wins. A card reads here whether that is so (the bridge holds it pending, or settled it), who
// settled it and with what (`settled {winner, outcome, by}` on the state, or what a late answer of this page was told),
// and whether it is the terminal's alone to answer: a background subagent's request past its window, less 200 ms, or one
// the bridge refused as `terminalOnly`. Facts of the request, from its session's lane A state; never of the lane.
import { useEffect, useState } from 'react';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, RequestId } from '@shared/graph/ids';
import type { LaneAAsked, LaneAState } from '@shared/ipc/schema/lane-a';
import { settles } from '@shared/lane-a/asked';
import { askedOfView, useAttention } from '../stores/attention';
import { toldOf, useLaneA, type RequestSettlement } from '../stores/lane-a';

export const RACE = {
  asked: 'Also asked in the terminal: the first answer wins',
  terminal: 'Answer this in the terminal',
};

const WINDOW_MARGIN_MS = 200; // the bridge closes a background request's window a little before its deadline

export type RaceWinner = 'terminal' | 'maws' | 'elsewhere';
export interface Race {
  asked: boolean; // the terminal asks it too
  settled: { where: RaceWinner; outcome: string | null; by: string | null } | null; // `by`: who, as the bridge named it
  terminalOnly: boolean;
}

// Whether a background request's window has closed: the terminal alone answers it now.
export const pastWindow = (raised: { deadline?: string }, now: number): boolean => raised.deadline !== undefined && now >= Date.parse(raised.deadline) - WINDOW_MARGIN_MS;

// RW10 G1: `asked`, of a request whose session is not watched here (no state of it, or none yet), what its own view says.
export function raceOf(state: LaneAState | null, told: RequestSettlement | null, request: RequestId | string | null, now: number, asked: LaneAAsked | null = null): Race {
  const listed = request === null ? undefined : state?.pending.find((p) => p.request === request);
  const raised = listed ?? (request !== null && (state === null || state.bridge === 'starting') ? (asked ?? undefined) : undefined);
  const fromState = request === null ? undefined : state?.settled.find((s) => s.request === request && settles(s, asked));
  const settlement: RequestSettlement | null = fromState ? { winner: fromState.winner, outcome: fromState.outcome, by: fromState.by } : toldOf(told, listed === undefined ? asked : { launch: state!.launch, appearance: listed.appearance });
  const decided = settlement !== null && (settlement.winner !== null || settlement.by !== null);
  return {
    asked: raised !== undefined || decided,
    settled: decided ? { where: settlement.winner === 'terminal' || settlement.by === 'terminal' ? 'terminal' : settlement.by === 'maws' ? 'maws' : 'elsewhere', outcome: settlement.outcome, by: settlement.by } : null,
    terminalOnly: settlement?.terminalOnly === true || (raised !== undefined && pastWindow(raised, now)),
  };
}

const OUTCOME: Record<string, string> = { allow: 'Allowed', deny: 'Denied' };
const WHERE: Record<RaceWinner, string> = { terminal: 'Answered in the terminal', maws: 'Answered in MAWS', elsewhere: 'Answered elsewhere' };

// The bridge's own name for itself as the one who settled (sminos's `RESERVED_BY`): a `/clear`, or the session's end.
const BY_BRIDGE = 'bridge';

// "Answered in the terminal: Allowed" (Q3); a question's answers are not carried by the settlement, so it says only where.
// UX wave U1a §G: a withdrawn asynchronous question was dismissed, said by who did it ("Dismissed in the terminal",
// "Dismissed elsewhere"; this app's own says nothing, null: its card leaves at once); withdrawn by the bridge, or any
// other request withdrawn, is "No longer asked".
export function settledWords(settled: NonNullable<Race['settled']>, request: { asyncQuestion?: boolean } = {}): string | null {
  if (settled.outcome === 'withdrawn') {
    if (request.asyncQuestion !== true || settled.by === BY_BRIDGE) return 'No longer asked';
    return settled.where === 'terminal' ? 'Dismissed in the terminal' : settled.where === 'maws' ? null : 'Dismissed elsewhere';
  }
  const outcome = settled.outcome === null ? undefined : OUTCOME[settled.outcome];
  return outcome ? `${WHERE[settled.where]}: ${outcome}` : WHERE[settled.where];
}

// The race of an item's request as the lane A store holds it now, outside render.
type Asking = Pick<AttentionItem, 'id' | 'appSessionId' | 'request'>;
const askedNow = (id: AttentionItem['id']) => askedOfView(useAttention.getState().requests.get(id));
function raceNow(item: Asking, now: number): Race {
  const s = useLaneA.getState();
  const { requestId } = item.request;
  return raceOf(s.states.get(item.appSessionId) ?? null, requestId === null ? null : (s.told.get(item.appSessionId)?.get(requestId) ?? null), requestId, now, askedNow(item.id));
}

// Whether a request is the terminal's alone and still unsettled: an answer the bridge refused as past its window is no
// settlement, so the card stays, saying so, until the terminal's answer settles it.
export function terminalOnlyNow(item: Asking): boolean {
  const race = raceNow(item, Date.now());
  return race.terminalOnly && race.settled === null;
}

// The race of an item's request, following its session's lane A state and turning terminal-only when its window closes.
export function useRace(item: Asking): Race {
  const appSessionId = item.appSessionId as AppSessionId;
  const { requestId } = item.request;
  const state = useLaneA((s) => s.states.get(appSessionId) ?? null);
  const told = useLaneA((s) => (requestId === null ? null : (s.told.get(appSessionId)?.get(requestId) ?? null)));
  const asked = useAttention((s) => askedOfView(s.requests.get(item.id)));
  const [now, setNow] = useState(() => Date.now());
  const deadline = requestId === null ? undefined : (state?.pending.find((p) => p.request === requestId) ?? asked)?.deadline;
  useEffect(() => {
    if (deadline === undefined) return;
    // a window already closed when the request was first seen (its state hydrated late) reads at once
    const wait = Math.max(0, Date.parse(deadline) - WINDOW_MARGIN_MS - Date.now());
    const timer = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(timer);
  }, [deadline]);
  return raceOf(state, told, requestId, now, asked);
}

// P5 O9 M6 (the owner's Q3): a request its terminal (or another client) answered first says so for SETTLED_MS where it
// stood; one this app answered, or one another request replaces, leaves at once. UX wave U1b: the card's follower holds
// it in the attention store (`request-card/receipts.ts`, `followSettling`), since the end row leaves with its last request.
export const SETTLED_MS = 3_000;
