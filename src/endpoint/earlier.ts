// RW10 X8, "When sminos has dropped the earlier one" (docs/protocol/whose-session.md): sminos's statements of whose the
// engine sessions were that a record has moved on from and sminos holds no longer, asked before anything of one is sent.
import type { SessionRank } from '@shared/ipc/grades';
import type { SessionRanks } from './authorize';
import type { OwnershipRead } from './rl10/ownership';
import { recordedPlacement, type Placement } from './targets';
import { earlierOf, holdsEarlier, mayReadEnded, type Came } from './whose-session';

export type EndedReads = {
  /** Whether this machine's sminos makes such statements, by its last hello: while its link is down it still does. */
  given(): boolean;
  ask(session: string): Promise<OwnershipRead | null>;
};

/** The machine's: a statement stands no longer than sminos's record of its session is untouched here, whoever holds it. */
export class Statements implements EndedReads {
  readonly #asked = new Map<string, { moved: boolean }>();

  constructor(private readonly reads: EndedReads) {}

  given(): boolean {
    return this.reads.given();
  }

  async ask(session: string): Promise<OwnershipRead | null> {
    const since = this.#asked.get(session) ?? { moved: false };
    this.#asked.set(session, since);
    const read = await this.reads.ask(session);
    return read === null ? null : { statement: read.statement, current: () => !since.moved && read.current() };
  }

  /** sminos's record of it came, changed or left. */
  moved(session: string): void {
    const since = this.#asked.get(session);
    if (since === undefined) return;
    since.moved = true;
    this.#asked.delete(session);
  }
}

/** How long one is judged on: what sminos knows of a session that has ended can change with no word of it here. */
export const GOOD_MS = 10_000;
/** And how long an ask that got none counts as a no. */
export const REFUSED_MS = 1_000;

export class Earlier {
  readonly #held = new Map<string, { read: OwnershipRead | null; until: number }>();

  constructor(private readonly reads: EndedReads | undefined, private readonly now: () => number = Date.now) {}

  /** The dropped session `came` turns on, of the record `seen` places; null where nothing goes to the member whatever is said of it. */
  of(ranks: SessionRanks, seen: readonly Placement[], came: Came, grade: SessionRank): string | null {
    const session = earlierOf(seen, came);
    return session !== null && this.#dropped(ranks, session) && seen.every((placement) => ranks.holds(placement, grade)) ? session : null;
  }

  /** Whether sminos has yet to be asked of `session`, or asked again. */
  lacks(ranks: SessionRanks, session: string): boolean {
    return this.#dropped(ranks, session) && !this.#good(session);
  }

  /** Whether the last ask settled nothing: worth another in a while. */
  refused(session: string): boolean {
    return this.#held.get(session)?.read === null;
  }

  async ask(session: string): Promise<void> {
    const said = (await this.reads?.ask(session).catch(() => null)) ?? null;
    const read = said !== null && said.current() && !unsettled(said.statement) ? said : null;
    const now = this.now();
    for (const [old, { until }] of this.#held) if (until <= now) this.#held.delete(old);
    this.#held.set(session, { read, until: now + (read === null ? REFUSED_MS : GOOD_MS) });
  }

  /** Asks at once for each that is lacking. */
  async gather(ranks: SessionRanks, sessions: Iterable<string | null>): Promise<void> {
    await Promise.all([...new Set(sessions)].map((session) => (session !== null && this.lacks(ranks, session) ? this.ask(session) : undefined)));
  }

  /** `member`'s ranks with what the statements in hand say laid beside them; what none in hand speaks for is not theirs. */
  over(ranks: SessionRanks, member: string): SessionRanks {
    if (this.reads?.given() !== true) return ranks;
    return {
      ...ranks,
      ended: (session) => {
        const read = this.#good(session) ? this.#held.get(session)!.read : null;
        return read !== null && mayReadEnded(read.statement, member, (machine) => ranks.theirsAlone?.(machine) === true);
      },
    };
  }

  #dropped(ranks: SessionRanks, session: string): boolean {
    if (this.reads?.given() !== true || !ranks.current()) return false;
    return ranks.recorded?.(session) === false;
  }

  #good(session: string): boolean {
    const held = this.#held.get(session);
    return held !== undefined && held.until > this.now() && held.read?.current() !== false;
  }
}

/** One that says no more than that it isn't known yet, or that sminos has the session still, which it has just taken off its list here. */
const unsettled = ({ standing, record }: OwnershipRead['statement']): boolean => record === 'unread' || standing === 'unknown' || standing === 'running' || standing === 'member';

type Fields = Record<string, unknown>;
/** The conversation a record's title and facts are of, where that isn't the one it names. */
export const describedBy = (record: Fields): string | null => (typeof record.describes === 'string' && record.describes !== record.engineSessionId ? record.describes : null);

/** A record as it goes to a member with these ranks (`over`'s): without what it still says of the conversation before, where that isn't theirs to view. */
export function withoutEarlier(record: Fields, ranks: SessionRanks): Fields {
  const session = describedBy(record);
  if (session === null) return record;
  const placed = typeof record.appId === 'string' ? recordedPlacement(record.appId, record) : null;
  if (placed !== null && ranks.current() && holdsEarlier(ranks, placed, session, 'view')) return record;
  const rest: Fields = { ...record, title: { text: '', source: 'none' } };
  for (const said of ['person', 'pullRequests', 'readAhead']) delete rest[said];
  return rest;
}

export type RecordContext = { ranks(member: string, earlier: boolean): Promise<SessionRanks>; ended?: EndedReads };

/** The same for a record that is about to go: what must be read for it is, and the step that answers it is taken as it goes. */
export async function recordStep(record: Fields, member: string, ctx: RecordContext): Promise<() => Fields> {
  const session = describedBy(record);
  if (session === null) return () => record;
  for (let again = true; ; again = false) {
    const [ranks, earlier] = [await ctx.ranks(member, true), new Earlier(ctx.ended)];
    await earlier.gather(ranks, [session]);
    if (ranks.current() || !again) return () => withoutEarlier(record, earlier.over(ranks, member));
  }
}
