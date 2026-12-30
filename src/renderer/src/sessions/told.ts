// What another machine's session says of itself, as this window holds it from its machine's summaries feed
// (`remote.summaries`; docs/protocol/session-summaries.md), opened here or not (RW10 G3). The lists read it through the two
// functions here, `digestOf` and `recordAsTold`, by the rules they read this Mac's own by; what an open session's pane does
// goes by its own stream and never by this. A part that is null isn't known, and is drawn so.
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { EventPayload, SessionDigest } from '@shared/ipc/schema';
import { UNSAID, type SummaryParts } from '@shared/sessions/summary';
import { sameValue } from '../stores/same';
import type { ListedSession, SessionsState } from '../stores/sessions';

export interface Told {
  parts: SummaryParts;
  digest: SessionDigest | null; // its turn and words as a digest; null where the machine knows neither
  current: boolean; // the machine's word as it changes; else as of `at`
  at: number; // by the machine's clock
}
export type ToldSessions = ReadonlyMap<AppSessionId, Told>;

function asDigest(appSessionId: AppSessionId, { turn, says, agents }: SummaryParts): SessionDigest | null {
  if (turn === null) return null;
  return {
    appSessionId, phase: turn.phase, activity: says?.activity ?? null, lastAssistantLine: says?.line ?? null, turnStartedAt: turn.startedAt, lastTurnEndedAt: turn.endedAt,
    context: null, cost: null, childAgents: { active: agents?.active ?? 0, done: 0 }, pendingRequests: 0, revision: 0,
    ...(agents?.background != null && { background: agents.background }), availability: 'resumable',
  };
}

/** The sessions as told after the event; the same map where it says nothing new. `of`: whether a session is that machine's. */
export function toldAfter(held: ToldSessions, { current, at, whole, sessions, gone }: EventPayload<'remote.summaries'>, of: (id: AppSessionId) => boolean): ToldSessions {
  const next = new Map(held);
  const time = at === null ? Number.NEGATIVE_INFINITY : Date.parse(at);
  let changed = false;
  if (whole === true) {
    const said = new Set(sessions.map(({ appSessionId }) => appSessionId));
    for (const id of held.keys()) if (of(id) && !said.has(id)) changed = next.delete(id) || changed;
  }
  for (const id of gone) changed = next.delete(id) || changed;
  for (const { appSessionId, ...some } of sessions) {
    const parts = { ...(whole === true ? UNSAID : (next.get(appSessionId)?.parts ?? UNSAID)), ...some };
    next.set(appSessionId, { parts, digest: asDigest(appSessionId, parts), current, at: time });
    changed = true;
  }
  // Word that a machine's no longer stands is of every session of it
  if (!current) for (const [id, told] of next) if (told.current && of(id)) {
    next.set(id, { ...told, current, at: time });
    changed = true;
  }
  return changed ? next : held;
}

const issued = (listed: ListedSession | undefined): number => (listed === undefined ? Number.NEGATIVE_INFINITY : Date.parse(listed.issued));

/** Whether what was told says how the session stands: not where its machine is out of hearing and the org heard a newer word of it. */
const stands = (told: Told, listed: ListedSession | undefined): boolean => told.current || !(issued(listed) > told.at);

type Maps = Pick<SessionsState, 'digests' | 'listed'> & { told?: ToldSessions };

/** What was told of the session, while it stands. */
export function toldOf({ told, listed }: Pick<Maps, 'told' | 'listed'>, id: AppSessionId): Told | undefined {
  const held = told?.get(id);
  return held === undefined || !stands(held, listed.get(id)) ? undefined : held;
}

/** The digest a list draws the session by: its own, or for another machine's what was told of it. */
export const digestOf = (state: Maps, id: AppSessionId): SessionDigest | undefined => state.digests.get(id) ?? toldOf(state, id)?.digest ?? undefined;

/** The last thing it said, for a list; null where that isn't known. */
export const lastLineOf = (state: Maps, id: AppSessionId): string | null => {
  const own = state.digests.get(id);
  return (own === undefined ? state.told?.get(id)?.parts.says?.line : own.lastAssistantLine) ?? null; // also where the turn is one this app can't read
};

/**
 * How many agents of its own run, those that wait on work of theirs among them; null where nobody said: a session whose
 * terminal or bridge gives no number, or one of another machine's that told nothing.
 */
export function agentsIn(state: Maps & Partial<Pick<SessionsState, 'records'>>, id: AppSessionId): number | null {
  const own = state.digests.get(id);
  const count = (active: number, waiting: number | undefined) => active + (waiting ?? 0);
  if (own !== undefined) {
    const holder = state.records?.get(id)?.holder.kind;
    const counted = count(own.childAgents.active, own.background?.waiting);
    return counted === 0 && (own.phase === 'foreign' || holder === 'terminal' || holder === 'background_job') ? null : counted;
  }
  const agents = toldOf(state, id)?.parts.agents ?? null;
  if (agents === null) return null;
  const waiting = agents.background?.waiting ?? 0;
  return agents.active === null ? (waiting > 0 ? waiting : null) : count(agents.active, waiting);
}

const merged = new WeakMap<object, { listed: unknown; digests: unknown; out: ReadonlyMap<AppSessionId, SessionDigest> }>();
/** Every session's `digestOf`, the same map until one of what it is read from changes; the digests themselves with none told. */
export function rowDigests(state: Maps): ReadonlyMap<AppSessionId, SessionDigest> {
  const { digests, listed, told } = state;
  if (told === undefined || told.size === 0) return digests;
  const had = merged.get(told);
  if (had?.digests === digests && had.listed === listed) return had.out;
  const out = new Map(digests);
  for (const id of told.keys()) {
    const digest = digestOf(state, id);
    if (digest !== undefined) out.set(id, digest);
  }
  merged.set(told, { digests, listed, out });
  return out;
}

const steadyOf = ({ parts: { turn, branch, updatedAt }, current, at }: Told) => ({ turn: (turn?.startedAt ?? turn?.endedAt ?? null) !== null ? turn : [turn?.phase, updatedAt], branch, current, at: current ? 0 : at });
const steadied = new WeakMap<object, { from: ToldSessions; out: ToldSessions }>();
/** What was told, for a list that ranks and finds sessions by it: the same map while only what a session says or fills as it works moves. `memo`: the store's own (`listMemo`). */
export function listTold({ told, listMemo }: Pick<SessionsState, 'told' | 'listMemo'>): ToldSessions {
  const had = steadied.get(listMemo);
  if (had?.from === told) return had.out;
  const same = had !== undefined && had.out.size === told.size && [...told].every(([id, now]) => {
    const was = had.out.get(id);
    return was !== undefined && (was === now || sameValue(steadyOf(was), steadyOf(now)));
  });
  const out = same ? had.out : told;
  steadied.set(listMemo, { from: told, out });
  return out;
}

/**
 * A record this window holds of another machine's session, with what its machine told since: one whose tab is closed is
 * otherwise as it was then. The words read on the Messages page are out of what is told, so the record's own list of them
 * stays only while it is of the same last word.
 */
export function recordAsTold(record: SessionRecord, told: Partial<SummaryParts>): SessionRecord {
  const next = { ...record };
  if (told.person != null) {
    const { words } = record.person ?? {};
    const same = words !== undefined && told.person.addressed?.uuid === record.person?.addressed?.uuid && told.person.addressed?.at === record.person?.addressed?.at; // an earlier `at`: some of them were read since
    next.person = { ...told.person, ...(same && { words }) };
  }
  if ('held' in told) {
    if (told.held === null) delete next.held;
    else if (told.held !== undefined) next.held = told.held;
  }
  if (told.reading != null) {
    next.unread = told.reading.unread;
    next.lastSeen = { ...record.lastSeen, at: told.reading.seenAt };
  }
  if (told.updatedAt != null) next.updatedAt = told.updatedAt;
  if (told.holder != null && told.holder !== record.holder.kind) {
    if (told.holder === 'self' || told.holder === 'none') next.holder = { kind: told.holder };
    else if (told.holder === 'background_job') next.holder = { kind: 'background_job', pid: null, jobId: null };
  }
  return next;
}

/** Such a record once its machine tells of the session no more: what stood in it from what was told goes, so that none of it is said of a session this person may only list. */
export function recordUntold({ person: _person, held: _held, ...record }: SessionRecord): SessionRecord {
  void [_person, _held];
  return { ...record, unread: false };
}
