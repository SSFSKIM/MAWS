// What the hosted store is sent of the Messages page (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md,
// sections 2 and 4): the records of the `inbox` kind (@shared/inbox-store/records), made from what the service counted, and
// the mark by which the kind knows, reading no word of a message, that they would differ.
//
// A record is of one day, and a head apart from the words, so a mark sends a head alone, and a new message its own
// day's records alone. A message leaves its day's records an hour or so before its thirty days end, on the hour, so that the
// day is at the hub again without it before the hub drops what is there.
import { createHash } from 'node:crypto';
import type { StoreRecord } from 'org-protocol';
import { INBOX_KEPT_MS, INBOX_KIND, type InboxHead, type InboxMessage, type InboxText, type InboxWords } from '@shared/inbox-store/records';
import type { ToldReply } from '@shared/messages/model';

/** One message as the service counts it, with its words' places in the journal. */
export interface InboxEntry {
  id: number; // the journal's own number
  name: string;
  project: { id: string; name: string | null };
  said: string; // the session that said it, as the journal has it: its words' record
  session: { id: string | null; title: string }; // as the app knows it now
  kind: 'message' | 'question';
  at: number;
  unread: boolean;
  answer: number | null; // the entry of a question's answer
  open: InboxMessage['open'];
  replies: ToldReply[];
}
export interface EntryWords { text: string; choices: string[]; answer: string | null }

const HOUR = 3_600_000;
const EARLY = 75 * 60_000; // longer than the hour between two reads, with time to send the second
/** The store takes 2,500 records of a kind. */
const RECORDS_MAX = 2_400;
/** What one record holds, of the store's half a mebibyte; one text of a message is at most 384 KiB as JSON (the journal's bound, escaped). */
const PART_BYTES = 256 * 1024;

const digest = (text: string, length: number): string => createHash('sha256').update(text).digest('base64url').slice(0, length);
/** A message's name (`isMessageName`), from its origin in the journal. */
export const nameOf = (src: string): string => {
  let name = names.get(src);
  if (name === undefined) {
    if (names.size >= NAMES_MAX) names.clear();
    names.set(src, (name = `m${digest(src, 21)}`));
  }
  return name;
};
const names = new Map<string, string>(); // asked of every entry at each count
const NAMES_MAX = 50_000;
const idOf = (...parts: string[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);
const sizeOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));
/** With no lone surrogate, which the store's canonical text cannot hold. */
const whole = (text: string): string => Buffer.from(text).toString();

const goesAfter = (now: number): number => Math.floor(now / HOUR) * HOUR + EARLY - INBOX_KEPT_MS;

function grouped<T>(items: readonly T[], by: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = by(item);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [item]);
    else group.push(item);
  }
  return [...groups.values()];
}
function parted<T>(items: readonly T[]): T[][] {
  const parts: T[][] = [];
  let bytes = 0;
  for (const item of items) {
    const size = sizeOf(item);
    if (parts.length === 0 || bytes + size > PART_BYTES) {
      parts.push([]);
      bytes = 0;
    }
    parts.at(-1)!.push(item);
    bytes += size;
  }
  return parts;
}

const recordOf = (id: string, from: number, body: InboxHead | InboxText): StoreRecord => ({
  envelope: { v: 1, kind: INBOX_KIND, id, whose: { of: 'machine' }, lapses: new Date(from + INBOX_KEPT_MS).toISOString(), bytes: [] },
  body,
});

/** What the records are made of now. `entries`: every one kept, oldest first. `turns`: when time alone next changes one. */
export function inboxNow({ entries, turns }: { entries: readonly InboxEntry[]; turns: number }, now: number): { entries: InboxEntry[]; mark: string; until: number } {
  const after = goesAfter(now);
  const kept = entries.filter(({ at }) => at > after);
  const next = Math.min(turns, (kept[0]?.at ?? now) + INBOX_KEPT_MS - EARLY);
  return {
    entries: kept,
    mark: digest(JSON.stringify(kept.map(({ replies, ...entry }) => [entry, replies.map(({ key, state, why, undelivered }) => [key, state, why, undelivered])])), 32),
    until: Math.max(Math.floor(now / HOUR) + 1, Math.ceil(next / HOUR)) * HOUR,
  };
}

/**
 * The records of `entries`. The words of a session's day are asked for only where the day differs from the one made
 * last, and a record that would say the same is the same object, which the store's engine then need not measure again.
 */
export function createInboxRecords(wordsOf: (entries: readonly InboxEntry[]) => ReadonlyMap<number, EntryWords>) {
  type Texts = { said: string; records: StoreRecord[]; holds: Map<string, string[]> };
  let texts = new Map<string, Texts>();
  let heads = new Map<string, { said: string; record: StoreRecord }>();

  function textsOf(group: readonly InboxEntry[], repliesFrom: number): Texts & { id: string } {
    const told = ({ at }: ToldReply) => Date.parse(at) >= repliesFrom;
    const [first] = group;
    const day = dayOf(first!.at);
    const id = `text/${day}/${idOf(first!.said, first!.project.id)}`;
    const said = JSON.stringify(group.map(({ id: entry, name, answer, replies }) => [entry, name, answer, replies.filter(told).map(({ key }) => key)]));
    const last = texts.get(id);
    if (last?.said === said) return { id, ...last };
    const words = wordsOf(group);
    const pieces = group.flatMap<InboxWords>(({ id: entry, name, replies }) => {
      const { text, choices, answer } = words.get(entry)!;
      return [
        { name, text: whole(text) },
        ...(choices.length === 0 ? [] : [{ name, choices: choices.map(whole) }]),
        ...(answer === null ? [] : [{ name, answer: whole(answer) }]),
        ...replies.filter(told).map((reply) => ({ name, replies: [{ key: reply.key, text: whole(reply.text) }] })),
      ];
    });
    const at = new Map(group.map((entry) => [entry.name, entry.at]));
    const holds = new Map<string, string[]>();
    const records = parted(pieces).map((part, number) => {
      const record = `${id}/${number}`;
      for (const { name } of part) if (holds.get(name)?.at(-1) !== record) holds.set(name, [...(holds.get(name) ?? []), record]);
      return recordOf(record, Math.min(...part.map(({ name }) => at.get(name)!)), { v: 1, is: 'text', day, words: part });
    });
    return { id, said, records, holds };
  }

  function headsOf(group: readonly InboxEntry[], holds: ReadonlyMap<string, string[]>): { id: string; from: number; body: InboxHead }[] {
    const [first] = group;
    const day = dayOf(first!.at);
    const messages = group.map(({ name, session, kind, at, unread, answer, open, replies }) => ({
      session,
      told: { name, kind, at: new Date(at).toISOString(), unread, answered: answer !== null, open, ...(replies.length > 0 && { replies: replies.map(({ text, ...reply }) => (void text, reply)) }), words: holds.get(name)! },
    }));
    return parted(messages).map((part, number) => {
      const sessions = grouped(part, ({ session }) => JSON.stringify(session)).map(([{ session }]) => session);
      return {
        id: `head/${day}/${idOf(first!.project.id)}/${number}`,
        from: Date.parse(part[0]!.told.at),
        body: { v: 1, is: 'head', day, project: first!.project, sessions, messages: part.map(({ session, told }) => ({ ...told, session: sessions.findIndex((each) => each.id === session.id && each.title === session.title) })) },
      };
    });
  }

  return (entries: readonly InboxEntry[], repliesFrom: number): StoreRecord[] => {
    const made = { texts: new Map<string, Texts>(), heads: new Map<string, { said: string; record: StoreRecord }>() };
    const oldest = new Map<string, InboxHead>(); // of each project, the head told last
    const records: StoreRecord[] = [];
    const days = grouped(entries, ({ at }) => dayOf(at)).reverse();
    for (const [index, day] of days.entries()) {
      const told = grouped(day, ({ said, project }) => JSON.stringify([said, project.id])).map((group) => textsOf(group, repliesFrom));
      const holds = new Map(told.flatMap((each) => [...each.holds]));
      const of = grouped(day, ({ project }) => project.id).flatMap((group) => headsOf(group, holds));
      if (index > 0 && records.length + told.reduce((sum, each) => sum + each.records.length, 0) + of.length > RECORDS_MAX) {
        // whole days are left out, the oldest: what is there of their projects says so
        for (const { project } of days.slice(index).flat()) {
          const head = oldest.get(project.id);
          if (head !== undefined) head.older = true;
        }
        break;
      }
      for (const { id, ...each } of told) {
        made.texts.set(id, each);
        records.push(...each.records);
      }
      for (const { id, from, body } of of.toReversed()) {
        oldest.set(body.project.id, body);
        records.push(recordOf(id, from, body));
      }
    }
    const kept = records.map((record) => {
      if ((record.body as InboxHead | InboxText).is === 'text') return record;
      const { id } = record.envelope;
      const said = JSON.stringify(record);
      const last = heads.get(id);
      const same = last?.said === said ? last : { said, record };
      made.heads.set(id, same);
      return same.record;
    });
    ({ texts, heads } = made);
    return kept.sort((a, b) => Number((b.body as InboxHead | InboxText).is === 'head') - Number((a.body as InboxHead | InboxText).is === 'head')); // the heads reach the hub first
  };
}
