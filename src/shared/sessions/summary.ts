// RW10 G3: what a session's row says of it on a Mac that has not opened it, as its machine's `summaries` feed carries it
// (docs/protocol/session-summaries.md). Made at the machine from the same record and digest its own rows are drawn from,
// and read here by the same readers, so a row of another machine's session is told by the rules a local one is.
import * as z from 'zod';
import type { SessionRecord } from '../graph/session';
import { SESSION_PHASES, type SessionDigest } from '../ipc/schema/session';
import { HeldStateSchema, PersonFactsSchema, unreadWordAt, type PersonFacts } from '../triage/facts';
import { workingBranch } from './working-folder';

/** Both sides list it: a device may open the machine's `summaries` feed. */
export const SUMMARIES_CAPABILITY = 'rl2.summaries';
/** The most sessions a feed carries: those that last did something. */
export const SUMMARIES_MAX = 500;
/** What a session says of itself is cut to this, as its digest's last line is. */
const WORDS = 160;

const word = z.string().max(4 * WORDS);
const time = z.string().max(64);

/**
 * The parts of a summary, each told alone when it changes. Null is "not known", and never "none": a part from a newer
 * machine that doesn't read is not known either.
 */
export const SummaryPartsSchema = z.object({
  // where the session's turn is, by its digest; `foreign`: a terminal holds it and tells MAWS nothing of its turns
  turn: z.object({ phase: z.enum(SESSION_PHASES), startedAt: time.nullable(), endedAt: time.nullable() }).nullable(),
  says: z.object({ activity: word.nullable(), line: word.nullable() }).nullable(),
  // the agents of its own that run (null: a terminal's bridge gives no number), and what goes on in the background with how
  // many agents that wait on it; null background: none
  agents: z.object({ active: z.number().int().nonnegative().nullable(), background: z.object({ waiting: z.number().int().nonnegative() }).nullable() }).nullable(),
  context: z.number().nullable(), // how much of its context is used, in percent
  // without `words`, and with what the reader read on the Messages page already taken out
  person: z.object(PersonFactsSchema.omit({ words: true }).shape).nullable(),
  held: z.object(HeldStateSchema.shape).nullable(),
  reading: z.object({ unread: z.boolean(), seenAt: time.nullable() }).nullable(), // the reader's own
  branch: z.string().max(512).nullable(),
  holder: z.string().max(64).nullable(), // who runs it: `self`, `terminal`, `background_job`, `none`
  updatedAt: time.nullable(),
});
export type SummaryParts = z.infer<typeof SummaryPartsSchema>;
export type SummaryPart = keyof SummaryParts;
export const SUMMARY_PARTS = Object.keys(SummaryPartsSchema.shape) as SummaryPart[];
/** What moves with every step of a turn and asks nothing of the person: told now and then. Any other part is told at once. */
export const SLOW_PARTS: ReadonlySet<SummaryPart> = new Set(['says', 'context', 'updatedAt']);

const cut = (text: string | null, max = WORDS): string | null => (text === null || text.length <= max ? text : `${text.slice(0, max - 1)}…`);

function personAsRead(person: PersonFacts, readAhead: readonly string[] | undefined): SummaryParts['person'] {
  const { words: _words, addressed, answered, ...rest } = person;
  void _words;
  const at = unreadWordAt(person, readAhead);
  const last = addressed ?? person.answered ?? null;
  return {
    ...rest,
    addressed: at === null || last === null ? null : { uuid: last.uuid, at },
    ...(answered !== undefined && { answered: answered !== null && readAhead?.includes(answered.uuid) === true ? null : answered }),
  };
}

/** A session's summary, from its record as the reader reads it and its digest. */
export function summaryOf(record: SessionRecord, digest: SessionDigest | null): SummaryParts {
  const elsewhere = record.holder.kind === 'terminal' || record.holder.kind === 'background_job';
  const told = digest !== null && digest.phase !== 'foreign';
  return {
    turn: digest === null ? null : { phase: digest.phase, startedAt: digest.turnStartedAt, endedAt: digest.lastTurnEndedAt },
    says: digest === null ? null : { activity: cut(digest.activity), line: cut(digest.lastAssistantLine) },
    agents: told ? { active: elsewhere ? null : digest.childAgents.active, background: digest.background === undefined ? null : { waiting: digest.background.waiting } } : null,
    context: digest?.context?.percent ?? null,
    person: record.person === undefined ? null : personAsRead(record.person, record.readAhead),
    held: record.held === undefined ? null : { ...record.held, what: cut(record.held.what) },
    reading: { unread: record.unread, seenAt: record.lastSeen.at },
    branch: cut(workingBranch(record), 512),
    holder: record.holder.kind,
    updatedAt: record.updatedAt,
  };
}

/** One session's row in the feed: its parts that changed, or all of them, by the lane and the id it is listed under. */
export type SummaryRow = { session: string; lane?: 'A' } & Partial<SummaryParts>;
/** What the feed's snapshot and each `ev` say: `at`, by the machine's clock. */
export type SummariesBody = { at: string; sessions: SummaryRow[]; gone?: string[] };

const BodySchema = z.object({ at: time, sessions: z.array(z.record(z.string(), z.unknown())), gone: z.array(z.string()).optional() });

/** What the feed said, as far as it reads; null where nothing does. */
export function readSummaries(value: unknown): SummariesBody | null {
  const body = BodySchema.safeParse(value);
  if (!body.success) return null;
  const sessions = body.data.sessions.flatMap((row): SummaryRow[] => {
    if (typeof row.session !== 'string' || row.session === '' || row.session.length > 512) return [];
    const parts: Record<string, unknown> = {};
    for (const part of SUMMARY_PARTS) if (Object.hasOwn(row, part)) parts[part] = SummaryPartsSchema.shape[part].safeParse(row[part]).data ?? null;
    return [{ session: row.session, ...(row.lane === 'A' && { lane: 'A' as const }), ...(parts as Partial<SummaryParts>) }];
  });
  return { at: body.data.at, sessions, ...(body.data.gone !== undefined && { gone: body.data.gone }) };
}

export const UNSAID: Readonly<SummaryParts> = Object.freeze(Object.fromEntries(SUMMARY_PARTS.map((part) => [part, null])) as SummaryParts);
