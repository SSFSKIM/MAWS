// RW10 X8 (docs/protocol/whose-session.md, which has the rules and their examples): the endpoint's one way from a record
// of the machine's index to the session that is really there, and from something that is sent to the session it is of.
//
// The index keeps a record of every session it finds, under an id of its own, and says of none who runs it. sminos does:
// it holds one record per engine session, a terminal's (lane A) or one of MAWS's own (lane B). So a record is a terminal
// session where sminos holds a terminal's record under the engine session it names (`sessionOf`), and the machine lists
// that session by its engine session id.
//
// What is sent has its own answer (`whose`). A request, a summary or a snippet is of the engine session it came from,
// and a request of the process that raised it, neither of which a record need name any more: it moves on with a /clear,
// and with a session that goes to the background, before what hangs on it does.
import { machineNameKey, standingCertMachines } from 'org-protocol';
import type { Ownership } from './rl10/ownership';
import type { EndpointState } from './state/store';
import { kept, oneOwner, ownerNoteOnDisk } from './state/owner-note';
import { isLaneAItem } from '@shared/attention/lane-a-item';
import type { SessionRank } from '@shared/ipc/grades';
import type { LaneASession, SessionRanks } from './authorize';
import { isMark } from './board-mark';
import type { RecordSource, SessionTarget } from './sources';
import type { Placement } from './targets';

/** Prepare the org's facts once with the ranks. An org entry's administrators
 * aren't its owners. A name in an earlier membership must resolve uniquely;
 * a certificate may be the only thing naming the machine. */
export async function theirsAlone(state: EndpointState, member: string, now: number): Promise<(name?: string) => boolean> {
  const { enrollment, org } = state;
  const evidence = await state.checkedOwners();
  if (!evidence?.complete || enrollment !== state.enrollment || org !== state.org) return () => false;
  const { ownerNote } = state;
  if (!org?.head || !enrollment || enrollment.state !== 'org-listed' || !ownerNote || ownerNote === 'shared' ||
      ownerNote.org !== org.org || enrollment.org !== org.org || ownerNote.owner !== member) return () => false;
  const durable = ownerNoteOnDisk(state.dir);
  if (!durable || durable === 'shared' || durable.owner !== member || durable.org !== org.org) return () => false;
  const head = org.head.state;
  const { certificates, claims } = evidence;
  const names = new Map<string, string | null>();
  const active = new Set(head.machines.map(m => m.ref));
  const add = (name: string, ref: string) => {
    const key = machineNameKey(name);
    names.set(key, names.has(key) && names.get(key) !== ref ? null : ref);
  };
  for (const { name, ref } of head.machineNames) add(name, ref);
  for (const cert of await standingCertMachines(head, certificates, new Date(now))) {
    if (cert.contested) active.delete(cert.ref);
    else active.add(cert.ref);
    add(cert.name, cert.ref);
  }
  const facts = kept(org);
  return name => {
    if (state.org !== org || state.enrollment !== enrollment || state.ownerNote !== ownerNote) return false;
    const ref = name === undefined ? enrollment.ref : names.get(machineNameKey(name));
    if (!ref || !active.has(ref)) return false;
    return oneOwner(org, ref, facts, claims, ref === enrollment.ref ? enrollment : undefined) === member;
  };
}

const hasEnded = (held: Ownership) => held.standing === 'never' ||
  (held.standing === 'ended' && ['ended', 'retire', 'continued', 'replaced'].includes(held.reason ?? ''));

/** A confirmed predecessor gives no right of its own. Its evidence can still contradict the successor’s owner. */
export function agreesWithOwner(held: Ownership, member: string, alone: (name: string) => boolean): boolean {
  if (!hasEnded(held) || held.record === 'unread' || held.record === 'provisional') return false;
  if (held.named.some(owner => owner !== member) || !held.machines.every(alone)) return false;
  const owners = held.record === 'final' ? held.owners.filter(owner => owner !== '@machine') : [];
  return owners.length ? owners.every(owner => owner === member) : !held.bound;
}

/** P6. Neither an old share nor today's resolution of @machine confers a right.
 * The process and the freshness of this statement are the caller's to check. */
export function mayReadEnded(held: Ownership, member: string, alone: (name?: string) => boolean): boolean {
  if (!hasEnded(held)) return false;
  if (held.record === 'unread' || held.record === 'provisional') return false;
  if (held.record === 'final') {
    const named = held.owners.filter(owner => owner !== '@machine');
    if (named.length) return named.includes(member);
  }
  return !held.bound && held.named.every(owner => owner === member) && alone() && held.machines.every(name => alone(name));
}

type RunByMaws = Extract<SessionTarget, { lane: 'B' }>;
type Ranks = Pick<SessionRanks, 'holds' | 'terminal' | 'recorded' | 'ended'>;

/** Whether sminos holds a terminal's record of an engine session. */
export const isTerminal = (records: Pick<RecordSource, 'record'>, engineSession: string): boolean => records.record({ lane: 'A', session: engineSession }) !== null;

/** The session a record is, which names `target`'s engine session: a terminal's, or as `target` has it the one MAWS runs. */
export const sessionOf = (target: RunByMaws, terminal: boolean): SessionTarget => (terminal ? { lane: 'A', session: target.session, appSessionId: target.appSessionId } : target);

/** Whether the member holds `grade` on the session a record is, whichever kind it is. */
export function holdsSession(ranks: Ranks, placement: Placement, grade: SessionRank): boolean {
  if (placement === null) return false;
  const target = sessionOf(placement.target, (ranks.terminal?.(placement.target.session) ?? null) !== null);
  return ranks.holds(target.lane === 'A' ? { target } : placement, grade);
}

/** Where something that is sent came from. */
export type Came = {
  /** Its engine session; null where that isn't known, which is no terminal session's. */
  session: string | null;
  /**
   * Of what lives and ends with a process (a request): which one, a terminal's by the launch its bridge names (null for
   * none, which matches none), or MAWS's. Absent for what stays with the conversation whoever runs it (its text, a turn's failure).
   */
  by?: { launch: string | null } | 'maws';
};

/** The session something is of, by the lane and the id it is listed under. */
export type Whose = { lane: 'A' | 'B'; address: string };

/**
 * Of a record the member holds, whether what is of the engine session `from` is theirs too, where the record has moved on
 * from that, or hasn't got to it: held on sminos's record of it, or where sminos dropped it, by its statement (earlier.ts).
 * A sminos that makes none can't say here whose it was, and it goes to whom it goes without asking.
 */
export function holdsEarlier(ranks: Ranks, named: NonNullable<Placement>, from: string | null, grade: SessionRank): boolean {
  if (from === null || named.target.session === from) return true;
  if (ranks.terminal?.(from)) return ranks.holds({ target: { lane: 'A', session: from } }, grade);
  if (ranks.recorded?.(from) === true) return ranks.holds({ ...named, target: { ...named.target, session: from } }, grade);
  return ranks.ended?.(from) ?? true;
}

/** The engine session `came` is of, where the record `seen` places last names another; none for a terminal's request, which ends with its process. */
export function earlierOf(seen: readonly Placement[], came: Came): string | null {
  const named = seen.at(-1) ?? null;
  return named === null || came.session === null || came.session === named.target.session || (came.by !== undefined && came.by !== 'maws') ? null : came.session;
}

/**
 * Whose `came` is, where the member holds `grade` on that; else null, without a reason: a session they don't, one that is
 * gone, a request of a process that isn't the one there now, a record that moved under the read. `seen`: every placement
 * the caller read or heard of the record it hangs on, the latest last; none may widen a right.
 */
export function whose(ranks: Ranks, seen: readonly Placement[], came: Came, grade: SessionRank): Whose | null {
  const named = seen.at(-1) ?? null;
  const from = came.session ?? named?.target.session;
  if (from === undefined) return null;
  const terminal = ranks.terminal?.(from) ?? null;
  if (terminal !== null) {
    if (came.session === null || came.by === 'maws') return null;
    if (came.by !== undefined && (came.by.launch === null || came.by.launch !== terminal.launch)) return null;
    const target: LaneASession['target'] = { lane: 'A', session: from };
    return ranks.holds({ target }, grade) ? { lane: 'A', address: from } : null;
  }
  if (named === null || (came.by !== undefined && came.by !== 'maws')) return null;
  if (!seen.every((placement) => ranks.holds(placement, grade))) return null;
  if (!holdsEarlier(ranks, named, from, grade)) return null;
  return { lane: 'B', address: named.target.appSessionId };
}

/** A terminal's request: its launch is what says whose it is, and a device that doesn't ask is told of none. */
const ofTerminal = (item: unknown): boolean => typeof (item as { id?: unknown } | null)?.id === 'string' && isLaneAItem((item as { id: string }).id);

/** The kinds of attention item read from a conversation; any other is a process's, asked or lost by it. */
const OF_THE_CONVERSATION: ReadonlySet<unknown> = new Set(['error', 'async_input', 'essential_unread']);

/** Where an attention item came from; `launch`, the one it was raised under, as the attention service says it (`launches`). */
export function cameOf(item: unknown, launch: string | undefined): Came {
  const { sessionId, kind } = (typeof item === 'object' && item !== null ? item : {}) as { sessionId?: unknown; kind?: unknown };
  const session = typeof sessionId === 'string' && sessionId !== '' ? sessionId : null;
  if (ofTerminal(item)) return { session, by: { launch: launch ?? null } };
  return OF_THE_CONVERSATION.has(kind) ? { session } : { session, by: 'maws' };
}

/** Whose an attention item is, where the member views that; a sheet's item is judged by the sheet's own check instead. */
export const whoseItem = (ranks: Ranks, seen: readonly Placement[], item: unknown, launch: string | undefined): Whose | null => whose(ranks, seen, cameOf(item, launch), 'view');

/**
 * Whether an attention item goes to a device that doesn't ask for terminal sessions, which is told what it was before one
 * could ask: what hangs on a record whose every placement seen is a session MAWS runs that the member views; and where it
 * lists `rl2.sheet` (`listed`), a blocking task's mark on a terminal session. The engine session it came from counts
 * where sminos can say whose one was that it dropped (`ended`).
 */
export const goesUnasked = (ranks: Ranks, seen: readonly Placement[], item: unknown, listed: boolean): boolean =>
  seen.length > 0 && seen.every((placement) => ranks.holds(placement, 'view') || (listed && isMark(item) && placement !== null && ranks.holds({ target: { lane: 'A', session: placement.target.session } }, 'view'))) &&
  (ranks.ended === undefined || (!ofTerminal(item) && holdsEarlier(ranks, seen.at(-1)!, cameOf(item, undefined).session, 'view')));
