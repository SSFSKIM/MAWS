// The message kind's journal (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS3, MS4 and MS6; M2): the
// endpoint's own record of the `host` messages sminos sends it, kept by stream (one writer in one project) for thirty
// days, from which the kind's stamp and reads are made with no spine. It is not the channel's journal, which is the
// spine's and holds lane B's entries too (MS3, "Why").
//
// Files: one a project (`p-<digest of the project>.jsonl`) in the enrollment's own directory, which the state layer names
// (`EndpointState.messageJournalDir`), destroys (`removeMessages`), and which this module makes 0700 at its first write.
// Each line is one message as `JournaledMessage` holds it, with `v: 1`: the message, the moment it was journaled and its
// notice, decided once. A message is appended and fsynced before it is counted in the mark, so a stamp never names what
// a restart would lose; a drop (the thirty days, the bound a project) writes the project's file again whole.
//
// A message never changes (MS4): the first message journaled at a number is the message, the same one again changes
// nothing, and another at that number is passed by. So the mark is a digest of the numbers alone.
//
// Three states of the files, told apart (M2): no directory is a new, empty journal; files that read are the journal;
// anything else (a line out of shape, a file not private, an entry that is no journal file, a directory that is a link)
// is unreadable, which takes nothing and gives no mark, so the kind's stamp is null and the hub's copy stands. It is
// never emptied for that: the hub would take the empty list that followed as the machine's word. It is read again at
// each ask, so the owner removing the directory starts a new one. A torn last line, which a crash between a write and
// its fsync leaves and nothing counted, is no line.
//
// Memory and the files never disagree where a mark is given (M2's review). An append that fails is cut back to what
// was there before it; where that fails too, or a whole file's write or removal fails at a point that cannot be told
// (its rename done and the directory's fsync not), what is held is dropped and read again from the files at the next
// ask, which fsyncs each before it counts. A prune that fails is owed: no mark is given until it is done.
//
// MS17: it also keeps each reply the words door applied, once by the press's key, on a stream of its own (the session's
// writer for an audience of one, the replier: `streamWriter(base, [member])`), numbered by the press's recorded time in
// milliseconds, or next above the stream's high-water where that is higher, in the project's file beside the messages,
// under the same thirty days and removal. The project's bound counts and drops messages alone: a reply is dropped only
// by its thirty days. A lapse can still drop a stream's highest number while a lower one stays (a retried press,
// recorded earlier, numbered above a later one), and the hub keeps an expired record's row until a list omits it, so
// the high-water, the highest number the stream ever took, is kept durably: a marker line of its own shape, written
// with every rewrite of the project's file while the stream holds no reply that high. It is never sent and is not in
// the mark, which digests what is sent. It goes once the stream holds no reply and `HIGH_KEPT_MS` (thirty-one days)
// has passed since that number's moment: a press lives at most `STORE_PRESS_MAX_AGE_MS` (thirty days), so every press
// still live was recorded more than a day after it, and numbers above it by its time alone.
// A reply's line holds `member` and `key` where a message's holds `from`, `src` and `notice`, each closed, so neither is
// ever read as the other. A reply never changes once journaled.
//
// Nothing logged here carries a message's text, alias or line, nor any string sminos sent that MS4 did not admit: a
// stream's project and writer once they are store names, a number, a fixed reason and an error's code.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { dirname, join } from 'node:path';
import * as z from 'zod';
import { isMemberId, isStoreId, isStoreKey, isStoreName, isStreamName, STORE_PRESS_MAX_AGE_MS, streamOf, streamWriter, writerSession, type MemberId } from 'org-protocol';
import { assertPrivateDirectory, PrivatePathError } from '@shared/host/private-path';
import { cutUnits, messageNotice } from '@shared/message-store/notice';
import { MESSAGE_FROM_MAX, MESSAGE_KEPT_MAX, MESSAGE_KEPT_MS, messageId, type JournaledMessage, type JournaledReply } from '@shared/message-store/records';
import { REPLY_TEXT_MAX } from '@shared/message-store/reply';
import { hasLoneSurrogate } from '@shared/sheet/text';
import { appendLines, checkPrivateFile, removeFile, StateFileError, sweepTemporaries, syncDirectory, syncFile, writeAtomic } from '../state/files';

/** One stream as the journal holds it. */
export type JournaledStream = { project: string; writer: string; session: string; messages: readonly JournaledMessage[] };
/** MS17: one replier's stream of a session's kept replies, in rising number. */
export type JournaledReplyStream = { project: string; writer: string; session: string; member: MemberId; replies: readonly JournaledReply[] };
/** A reply the door applied, as the kind hands it over: `writer` is the session's own (`<machine>/<session>`), whose stream for the replier it is kept on. */
export type ReplyTaken = { project: string; session: string; writer: string; member: MemberId; key: string; at: string; text: string };
/** What a project's file holds: messages and kept replies. */
type Entry = JournaledMessage | JournaledReply;
/** MS17: a reply stream's high-water, the highest number it ever took. */
type High = { project: string; writer: string; high: number };
/** How long a high-water outlives its stream's last reply, past its own moment: a press's longest life and a day. */
export const HIGH_KEPT_MS = STORE_PRESS_MAX_AGE_MS + 86_400_000;
const highKey = (at: { project: string; writer: string }) => `${at.project}\n${at.writer}`;
const isReply = (entry: Entry): entry is JournaledReply => 'member' in entry;
/** A `host` message as the link hands it over, not yet held to MS4. */
export type HostMessage = { project: string; session: unknown; event: Record<string, unknown> };

/** The file operations the journal's writes go through (state/files.ts's; a suite's faults). */
export type JournalFiles = {
  sync(path: string): void;
  syncDirectory(path: string): void;
  writeAtomic(dir: string, name: string, text: string): void;
  removeFile(dir: string, name: string): void;
};

export type MessageJournalOptions = {
  /** The enrollment's journal directory (`EndpointState.messageJournalDir`). */
  dir: string;
  log(line: string): void;
  files?: Partial<JournalFiles>;
};

/** A file or directory of the journal's that cannot be read; its message is a fixed reason, never a name it found. */
class Unreadable extends Error {}

/** What a log line may say of an error: its code or reason, never its message, which can name what was found. */
function codeOf(error: unknown): string {
  if (error instanceof Unreadable) return error.message;
  if (error instanceof StateFileError || error instanceof PrivatePathError) return error.reason;
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? code : 'error';
}

const FILE = /^p-[0-9a-f]{32}\.jsonl$/;

/** A project's file in the journal's directory: named by a digest, since a store's project name may hold a `/`. */
export function journalFileName(project: string): string {
  return `p-${createHash('sha256').update(project).digest('hex').slice(0, 32)}.jsonl`;
}

const Time = z.iso.datetime({ offset: false, precision: 3 });
const LineSchema = z.strictObject({
  v: z.literal(1),
  project: z.string(),
  writer: z.string(),
  seq: z.number().int().min(1),
  session: z.string(),
  from: z.string().max(MESSAGE_FROM_MAX),
  text: z.string().min(1),
  at: Time,
  src: z.string().nullable(),
  journaled: Time,
  notice: z.strictObject({ line: z.string().min(1).max(240), alias: z.string().min(1).max(MESSAGE_FROM_MAX).optional() }).nullable(),
});
/** MS17: a reply stream's high-water marker line, closed: `high` where an entry has `seq`. */
const HighLineSchema = z.strictObject({ v: z.literal(1), project: z.string(), writer: z.string(), high: z.number().int().min(1) });

/** A marker line read back, held to its shape: a reply stream's name, a number; else null. */
function highOf(parsed: unknown): High | null {
  const line = HighLineSchema.safeParse(parsed);
  if (!line.success) return null;
  const { project, writer, high } = line.data;
  if (!isStreamName({ project, writer }) || streamOf(writer).digest === null || writerSession(writer) === null || !Number.isSafeInteger(high)) return null;
  return { project, writer, high };
}

/** MS17: a kept reply's line, closed: `member` and `key` where a message's line has `from`, `src` and `notice`. */
const ReplyLineSchema = z.strictObject({
  v: z.literal(1),
  project: z.string(),
  writer: z.string(),
  seq: z.number().int().min(1),
  session: z.string(),
  member: z.string(),
  key: z.string(),
  at: Time,
  text: z.string().min(1),
  journaled: Time,
});

/** MS4's tests a message's place and strings must pass, as it is taken and as it is read back; the reason it fails, or null. */
function placeError(m: Pick<JournaledMessage, 'project' | 'writer' | 'seq' | 'session' | 'text' | 'from' | 'src'>): string | null {
  if (!isStreamName(m)) return 'a stream that is no store name';
  if (!Number.isSafeInteger(m.seq) || m.seq < 1) return 'a number that is no positive integer';
  if (!isStoreName(m.session, 128) || writerSession(m.writer) !== m.session) return 'a session that is not its writer’s';
  if (streamOf(m.writer).digest !== null) return 'a stream for an audience'; // MS17: those are the replies' alone
  if (m.text === '') return 'an empty text';
  if (!isStoreId(messageId(m))) return 'an id past the bound';
  if (hasLoneSurrogate(m.text) || hasLoneSurrogate(m.from) || (m.src !== null && hasLoneSurrogate(m.src))) return 'a lone surrogate';
  return null;
}

/** MS17, and MS4's tests of a reply's strings: the reason a kept reply fails, or null. */
function replyError(r: Pick<JournaledReply, 'project' | 'writer' | 'seq' | 'session' | 'member' | 'key' | 'text'>): string | null {
  if (!isStreamName(r)) return 'a stream that is no store name';
  if (!Number.isSafeInteger(r.seq) || r.seq < 1) return 'a number that is no positive integer';
  if (!isStoreName(r.session, 128) || writerSession(r.writer) !== r.session) return 'a session that is not its writer’s';
  if (!isMemberId(r.member) || r.writer !== streamWriter(streamOf(r.writer).base, [r.member])) return 'a stream that is not its replier’s';
  if (!isStoreKey(r.key)) return 'a key that is no store key';
  if (hasLoneSurrogate(r.text)) return 'a lone surrogate';
  const length = [...r.text].length;
  if (length < 1 || length > REPLY_TEXT_MAX) return 'a text out of the set’s bound';
  if (!isStoreId(messageId(r))) return 'an id past the bound';
  return null;
}

const position = (m: { project: string; writer: string; seq: number }) => `${m.project}\n${m.writer}\n${m.seq}`;
const lapsesAt = (m: Entry) => Date.parse(m.at) + MESSAGE_KEPT_MS;
/** Oldest first: by the entry's time, then the moment it was journaled, then its place. */
const older = (a: Entry, b: Entry) => Date.parse(a.at) - Date.parse(b.at) || Date.parse(a.journaled) - Date.parse(b.journaled) || position(a).localeCompare(position(b));
/** One line of a project's file read back: a message or a kept reply, each held to its own closed shape; else null. */
function entryOf(parsed: unknown): Entry | null {
  const message = LineSchema.safeParse(parsed);
  if (message.success) {
    if (placeError(message.data) !== null) return null;
    const { project, writer, seq, session, from, text, at, src, journaled, notice } = message.data;
    return { project, writer, seq, session, from, text, at, src, journaled, notice: notice === null ? null : { line: notice.line, ...(notice.alias !== undefined && { alias: notice.alias }) } };
  }
  const reply = ReplyLineSchema.safeParse(parsed);
  if (!reply.success || replyError(reply.data) !== null) return null;
  const { project, writer, seq, session, member, key, at, text, journaled } = reply.data;
  return { project, writer, seq, session, member, key, at, text, journaled };
}
const lineOf = (m: Entry) => JSON.stringify({ v: 1, ...m });

/** Raises the high-water of `project`'s stream `writer` to `seq`, where that is higher. */
function raise(highs: Map<string, High>, project: string, writer: string, seq: number): void {
  const key = highKey({ project, writer });
  if ((highs.get(key)?.high ?? 0) < seq) highs.set(key, { project, writer, high: seq });
}
/** The high-waters of `project` whose stream holds no reply among `entries`. */
function standing(highs: Map<string, High>, project: string, entries: readonly Entry[]): High[] {
  const held = new Set(entries.filter(isReply).map((r) => r.writer));
  return [...highs.values()].filter((h) => h.project === project && !held.has(h.writer));
}
/** Those of them whose time has passed at `now`: they go. */
const expired = (highs: Map<string, High>, project: string, entries: readonly Entry[], now: number): High[] => standing(highs, project, entries).filter((h) => h.high + HIGH_KEPT_MS <= now);

/** What the files hold: each project's entries, each entry by its place, and each kept reply by its press's key. */
type Held = { projects: Map<string, Entry[]>; at: Map<string, Entry>; keys: Map<string, JournaledReply>; highs: Map<string, High> };

export class MessageJournal {
  readonly #dir: string;
  readonly #log: (line: string) => void;
  readonly #files: JournalFiles;
  readonly #said = new Set<string>();
  readonly #listeners = new Set<() => void>();
  /** What the files hold; null while they cannot be read, or must be read again to agree with memory. */
  #held: Held | null = null;
  /**
   * Directories whose fsync is owed: one an entry was made in (the journal's directories, a project's file) and whose
   * fsync has not yet answered. A take finishes them before it appends, so no message is counted while a crash could
   * still lose its file's entry.
   */
  readonly #dirsOwed = new Set<string>();
  /** The latest moment a prune was asked for: a message that lapsed by then is owed a drop, and no mark is given until it is done. */
  #prunedTo = -Infinity;
  #streams: readonly JournaledStream[] | null = null;
  #replyStreams: readonly JournaledReplyStream[] | null = null;
  #mark: string | null = null;
  /** The earliest moment a message held lapses (Infinity: none held), so a prune with nothing due reads nothing. */
  #nextLapse = Infinity;

  constructor(options: MessageJournalOptions) {
    this.#dir = options.dir;
    this.#log = options.log;
    this.#files = { sync: syncFile, syncDirectory, writeAtomic, removeFile, ...options.files };
    this.#load();
  }

  /**
   * False while the files are there and cannot be read (M2), or a drop of what lapsed is owed and cannot be made: nothing
   * is taken and no mark is given. What must be read again is read here, and an owed drop is tried here.
   */
  readable(): boolean {
    if (this.#held === null) this.#load();
    // a drop that fails drops what is held, so nothing lapsed is ever held where this answers true
    if (this.#held !== null && this.#nextLapse <= this.#prunedTo) this.#drop();
    return this.#held !== null;
  }

  /** A digest of every message kept, by project, writer and number; null while not readable. The same for the same content. */
  mark(): string | null {
    if (!this.readable()) return null;
    return this.#markHeld();
  }

  /**
   * What memory holds now, with nothing read, dropped or tried: the mark, and the earliest moment something held lapses
   * (Infinity: none). Null where nothing readable is held, or a drop of what lapsed is owed. For a reader that must
   * change nothing (the kind's read, MS8), which leaves loading and dropping to the next `mark()` or `prune()`.
   */
  held(): { mark: string; nextLapse: number } | null {
    if (this.#held === null || this.#nextLapse <= this.#prunedTo) return null;
    return { mark: this.#markHeld(), nextLapse: this.#nextLapse };
  }

  #markHeld(): string {
    this.#mark ??= createHash('sha256')
      .update(JSON.stringify([this.streams().map((s) => [s.project, s.writer, s.messages.map((m) => m.seq)]), this.replyStreams().map((s) => [s.project, s.writer, s.replies.map((r) => r.seq)])]))
      .digest('hex');
    return this.#mark;
  }

  /**
   * Takes one `host` message where MS4 admits it. `news` and `private`: MS6's two tests, the caller's; with either against
   * it the message is kept with no notice. False where it was passed by, held already, not kept, or could not be written.
   */
  take(message: HostMessage, is: { news: boolean; private: boolean }, now: number): boolean {
    if (!this.readable()) return false;
    const held = this.#held!;
    const { event } = message;
    const writer = event.writer;
    // A stream is named in the log only once its names are the store's; another is said under an opaque key of its own
    const named = isStreamName({ project: message.project, writer });
    const stream = named ? `${message.project} ${writer as string}` : 'a stream that is no store name';
    const key = named ? stream : createHash('sha256').update(JSON.stringify([message.project, writer])).digest('hex').slice(0, 16);
    const pass = (reason: string) => {
      this.#sayOnce(`passes:${key}`, `endpoint: the message journal passes by a message of ${stream} (${reason}), said once a stream`);
      return false;
    };
    if (event.kind !== 'message') return pass('an event that is no message');
    if (typeof writer !== 'string' || typeof message.session !== 'string' || typeof event.text !== 'string') return pass('a field that is no string');
    if (typeof event.seq !== 'number') return pass('a number that is no positive integer');
    const fromRaw = typeof event.from === 'string' ? event.from : '';
    const src = typeof event.src === 'string' ? event.src : null;
    const place = { project: message.project, writer, seq: event.seq, session: message.session, text: event.text, from: fromRaw, src };
    const error = placeError(place);
    if (error !== null) return pass(error);

    const first = held.at.get(position(place));
    if (first !== undefined) {
      if (isReply(first) || first.session !== place.session || first.text !== place.text || first.from !== cutUnits(fromRaw, MESSAGE_FROM_MAX) || first.src !== src) {
        this.#sayOnce(`another:${stream}`, `endpoint: the message journal holds number ${place.seq} of ${stream} already and passes by another message there, said once a stream`);
      }
      return false;
    }

    const said = typeof event.ts === 'string' ? Date.parse(event.ts) : NaN;
    const at = new Date(Number.isFinite(said) && said <= now ? said : now).toISOString();
    const from = cutUnits(fromRaw, MESSAGE_FROM_MAX);
    const found = is.news && !is.private ? this.#notice(place.text) : null;
    const journaled: JournaledMessage = {
      project: place.project,
      writer,
      seq: place.seq,
      session: place.session,
      from,
      text: place.text,
      at,
      src,
      journaled: new Date(now).toISOString(),
      notice: found === null ? null : { line: found.line, ...(from !== '' && { alias: from }) },
    };
    return this.#keep(journaled, now);
  }

  /**
   * Writes `journaled` into its project's file, dropping the oldest messages past the project's bound (which counts
   * messages alone, MS17), and holds it, a reply raising its stream's high-water: true once written. False where it
   * lapsed already, would itself be the oldest message dropped, or was not written.
   */
  #keep(journaled: Entry, now: number): boolean {
    if (lapsesAt(journaled) <= now) return false;
    const held = this.#held!;
    const kept = [...(held.projects.get(journaled.project) ?? []), journaled];
    const messages = kept.filter((e) => !isReply(e));
    const dropped = messages.length > MESSAGE_KEPT_MAX ? messages.sort(older).slice(0, messages.length - MESSAGE_KEPT_MAX) : [];
    if (dropped.includes(journaled)) return false;
    const after = dropped.length === 0 ? kept : kept.filter((m) => !dropped.includes(m));
    const name = journalFileName(journaled.project);
    if (dropped.length === 0) {
      if (!this.#append(name, lineOf(journaled))) return false;
    } else {
      try {
        this.#rewrite(journaled.project, after, now, isReply(journaled) ? journaled : null);
      } catch (error) {
        this.#sayOnce('write', `endpoint: the message journal could not be written (${codeOf(error)}); a message is not taken, and the journal is read again, said once`);
        this.#reread();
        return false;
      }
    }
    held.projects.set(journaled.project, after);
    held.at.set(position(journaled), journaled);
    if (isReply(journaled)) {
      held.keys.set(journaled.key, journaled);
      raise(held.highs, journaled.project, journaled.writer, journaled.seq);
    }
    this.#forget(dropped);
    this.#changed();
    return true;
  }

  /**
   * MS17: keeps a reply the words door applied, once by its press's key, on the session's stream for its replier,
   * numbered by its recorded time in milliseconds or next above that stream's high-water, whichever is higher. True where it is kept now or was already; false where it could not be
   * (not readable, out of MS4's shape, past its thirty days, or not written): the caller waits.
   */
  takeReply(reply: ReplyTaken, now: number): boolean {
    if (!this.readable()) return false;
    const held = this.#held!;
    if (held.keys.has(reply.key)) return true; // a kept reply never changes
    const recorded = Date.parse(reply.at);
    if (!Number.isFinite(recorded)) {
      this.#sayOnce('reply:time', 'endpoint: the message journal does not keep a reply (a time it cannot read), said once');
      return false;
    }
    const writer = streamWriter(reply.writer, [reply.member]);
    // numbered by the press's recorded time, or above the stream's high-water: a number the hub may still hold (a reply
    // lapsed, its row erased and kept until a list omits it) is never given again
    const highest = held.highs.get(highKey({ project: reply.project, writer }))?.high ?? 0; // every number it took, kept or not
    const journaled: JournaledReply = { project: reply.project, writer, seq: Math.max(recorded, highest + 1), session: reply.session, member: reply.member, key: reply.key, at: reply.at, text: reply.text, journaled: new Date(now).toISOString() };
    const error = replyError(journaled);
    if (error !== null) {
      this.#sayOnce(`reply:${error}`, `endpoint: the message journal does not keep a reply (${error}), said once`);
      return false;
    }
    return this.#keep(journaled, now);
  }

  /** Drops `entries` from what is held by place and by key. */
  #forget(entries: readonly Entry[]): void {
    const held = this.#held!;
    for (const e of entries) {
      held.at.delete(position(e));
      if (isReply(e)) held.keys.delete(e.key);
    }
  }

  /** MS17: every replier's stream of kept replies, each in rising number, as they are now. */
  replyStreams(): readonly JournaledReplyStream[] {
    if (this.#held === null) return [];
    if (this.#replyStreams !== null) return this.#replyStreams;
    const streams = new Map<string, { project: string; writer: string; session: string; member: MemberId; replies: JournaledReply[] }>();
    for (const entries of this.#held.projects.values()) {
      for (const r of entries) {
        if (!isReply(r)) continue;
        const key = `${r.project}\n${r.writer}`;
        let stream = streams.get(key);
        if (stream === undefined) streams.set(key, (stream = { project: r.project, writer: r.writer, session: r.session, member: r.member, replies: [] }));
        stream.replies.push(r);
      }
    }
    const sorted = [...streams.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, s]) => s);
    for (const stream of sorted) stream.replies.sort((a, b) => a.seq - b.seq);
    this.#replyStreams = sorted;
    return sorted;
  }

  /** Every stream, each with its messages in rising number, as they are now. */
  streams(): readonly JournaledStream[] {
    if (this.#held === null) return [];
    if (this.#streams !== null) return this.#streams;
    const streams = new Map<string, { project: string; writer: string; session: string; messages: JournaledMessage[] }>();
    for (const messages of this.#held.projects.values()) {
      for (const m of messages) {
        if (isReply(m)) continue;
        const key = `${m.project}\n${m.writer}`;
        let stream = streams.get(key);
        if (stream === undefined) streams.set(key, (stream = { project: m.project, writer: m.writer, session: m.session, messages: [] }));
        stream.messages.push(m);
      }
    }
    const sorted = [...streams.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, s]) => s);
    for (const stream of sorted) stream.messages.sort((a, b) => a.seq - b.seq);
    this.#streams = sorted;
    return sorted;
  }

  /**
   * Drops what is past its thirty days at `now`, reading no text. Where a drop cannot be made it is owed: no mark is
   * given, and it is tried again at each ask, until it is made.
   */
  prune(now: number): void {
    this.#prunedTo = Math.max(this.#prunedTo, now);
    this.readable();
  }

  /** Makes the drop `#prunedTo` owes, project by project; a failure reads the files again and leaves the rest owed. */
  #drop(): void {
    const held = this.#held!;
    const now = this.#prunedTo;
    let changed = false;
    for (const [project, messages] of held.projects) {
      const kept = messages.filter((m) => lapsesAt(m) > now);
      if (kept.length === messages.length && expired(held.highs, project, kept, now).length === 0) continue;
      try {
        this.#rewrite(project, kept, now, null);
      } catch (error) {
        this.#sayOnce('prune', `endpoint: the message journal could not drop what lapsed (${codeOf(error)}); it gives no list until it can, said once`);
        this.#reread();
        return;
      }
      this.#forget(messages.filter((m) => lapsesAt(m) <= now));
      for (const high of expired(held.highs, project, kept, now)) held.highs.delete(highKey(high));
      if (kept.length === 0 && ![...held.highs.values()].some((h) => h.project === project)) held.projects.delete(project);
      else held.projects.set(project, kept);
      changed = true;
    }
    if (changed) this.#changed();
  }

  /** Tells `listener` each time the mark moved; answers its removal. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed(): void {
    this.#streams = null;
    this.#replyStreams = null;
    this.#mark = null;
    this.#nextLapse = Infinity;
    if (this.#held !== null) {
      for (const messages of this.#held.projects.values()) for (const m of messages) this.#nextLapse = Math.min(this.#nextLapse, lapsesAt(m));
      // a high-water whose stream holds no reply goes at its time
      for (const [project, messages] of this.#held.projects) for (const high of standing(this.#held.highs, project, messages)) this.#nextLapse = Math.min(this.#nextLapse, high.high + HIGH_KEPT_MS);
    }
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (error) {
        this.#log(`endpoint: a message journal listener failed (${codeOf(error)})`);
      }
    }
  }

  /** Drops what is held, so the next ask reads the files again: memory may no longer be what they hold. */
  #reread(): void {
    this.#held = null;
    this.#changed();
  }

  /**
   * Appends one line to a project's file and fsyncs it. Where that fails, the file is cut back to what it held before,
   * so nothing of the line is left to be counted at the next read; where the cut fails too, the files are read again.
   */
  /**
   * Writes `project`'s file whole: `entries`, and a marker for each of its reply streams whose high-water (with
   * `adding`'s number, a reply about to be held) is above every reply of it kept and has not gone; removed where that
   * is nothing. Throws where it cannot.
   */
  #rewrite(project: string, entries: readonly Entry[], now: number, adding: JournaledReply | null): void {
    const tops = new Map<string, number>();
    for (const r of entries) if (isReply(r)) tops.set(r.writer, Math.max(tops.get(r.writer) ?? 0, r.seq));
    const markers: string[] = [];
    for (const h of this.#held!.highs.values()) {
      if (h.project !== project) continue;
      const high = adding?.writer === h.writer ? Math.max(h.high, adding.seq) : h.high;
      const top = tops.get(h.writer) ?? 0;
      if (high > top && (top > 0 || now < high + HIGH_KEPT_MS)) markers.push(JSON.stringify({ v: 1, project, writer: h.writer, high }));
    }
    const lines = [...entries.map(lineOf), ...markers];
    const name = journalFileName(project);
    if (lines.length === 0) this.#files.removeFile(this.#dir, name);
    else this.#files.writeAtomic(this.#dir, name, lines.map((line) => `${line}\n`).join(''));
  }

  #append(name: string, line: string): boolean {
    const path = join(this.#dir, name);
    let before: number;
    try {
      this.#makeDirectory();
      if (fs.lstatSync(path, { throwIfNoEntry: false }) === undefined) this.#dirsOwed.add(this.#dir);
      appendLines(this.#dir, name, [], { sync: false }); // settles a torn tail first, so what is cut back to is whole lines
      this.#syncOwed();
      before = fs.lstatSync(path, { throwIfNoEntry: false })?.size ?? 0;
    } catch (error) {
      this.#sayOnce('write', `endpoint: the message journal could not be written (${codeOf(error)}); a message is not taken, said once`);
      return false;
    }
    try {
      appendLines(this.#dir, name, [line], { sync: false });
      this.#files.sync(path);
      return true;
    } catch (error) {
      this.#sayOnce('write', `endpoint: the message journal could not be written (${codeOf(error)}); a message is not taken, said once`);
    }
    try {
      if (fs.lstatSync(path, { throwIfNoEntry: false }) !== undefined) {
        fs.truncateSync(path, before);
        this.#files.sync(path);
      }
    } catch (error) {
      this.#sayOnce('rollback', `endpoint: the message journal could not cut back a failed write (${codeOf(error)}); it is read again, said once`);
      this.#reread();
    }
    return false;
  }

  /** MS6's notice of a text, or none where the text cannot be read: the message is kept all the same. */
  #notice(text: string): { line: string } | null {
    try {
      return messageNotice(text);
    } catch (error) {
      this.#sayOnce('notice', `endpoint: the message journal could not read a text for its notice (${codeOf(error)}); it is kept with none, said once`);
      return null;
    }
  }

  /** Reads the files whole into `#held`, or leaves it null where they cannot be read (said once). */
  #load(): void {
    try {
      const held: Held = { projects: new Map(), at: new Map(), keys: new Map(), highs: new Map() };
      if (this.#present()) {
        sweepTemporaries(this.#dir);
        // a made entry, a rename or a removal whose directory fsync failed is counted only once it is on disk
        for (const path of [dirname(dirname(this.#dir)), dirname(this.#dir), this.#dir]) this.#files.syncDirectory(path);
        for (const entry of fs.readdirSync(this.#dir)) {
          if (!FILE.test(entry)) throw new Unreadable('an entry that is no journal file');
          const path = join(this.#dir, entry);
          if (!checkPrivateFile(path)) continue; // gone since the listing
          this.#files.sync(path); // what a crashed endpoint wrote and never synced is counted only once it is on disk
          const messages: Entry[] = [];
          let project: string | null = null;
          const lines = fs.readFileSync(path, 'utf8').split('\n');
          const tail = lines.pop()!; // '' after a whole last line
          for (const [index, text] of [...lines, tail].entries()) {
            if (text === '') continue;
            let parsed: unknown;
            try {
              parsed = JSON.parse(text);
            } catch {
              if (index === lines.length) continue; // a torn last write: no line
              throw new Unreadable('a line that is no JSON');
            }
            const high = highOf(parsed);
            if (high !== null) {
              if (journalFileName(high.project) !== entry) throw new Unreadable('a line out of shape');
              raise(held.highs, high.project, high.writer, high.high);
              project = high.project;
              continue;
            }
            const m = entryOf(parsed);
            if (m === null || journalFileName(m.project) !== entry) throw new Unreadable('a line out of shape');
            project = m.project;
            if (held.at.has(position(m)) || (isReply(m) && held.keys.has(m.key))) continue; // a line written again after a failed fsync: the first is the entry
            held.at.set(position(m), m);
            if (isReply(m)) {
              held.keys.set(m.key, m);
              raise(held.highs, m.project, m.writer, m.seq);
            }
            messages.push(m);
          }
          if (project !== null) held.projects.set(project, messages); // a file of markers alone holds its project's high-waters
        }
      }
      this.#held = held;
      this.#said.delete('unreadable');
      this.#changed();
    } catch (error) {
      this.#held = null;
      this.#streams = null;
      this.#replyStreams = null;
      this.#mark = null;
      this.#sayOnce('unreadable', `endpoint: the message journal cannot be read (${codeOf(error)}); it takes nothing and gives no list until it reads, said once`);
    }
  }

  /** Whether the journal's directory is there, its parent and itself each a private directory of its own (thrown otherwise). */
  #present(): boolean {
    for (const path of [dirname(this.#dir), this.#dir]) {
      if (fs.lstatSync(path, { throwIfNoEntry: false }) === undefined) return false;
      assertPrivateDirectory(path);
    }
    return true;
  }

  /**
   * Makes the journal's directory and its parent, 0700, where absent, each one's parent then owed an fsync (`#syncOwed`);
   * throws where either is there and not private.
   */
  #makeDirectory(): void {
    for (const path of [dirname(this.#dir), this.#dir]) {
      if (fs.lstatSync(path, { throwIfNoEntry: false }) === undefined) {
        this.#dirsOwed.add(dirname(path));
        fs.mkdirSync(path, { mode: 0o700 });
      }
      assertPrivateDirectory(path);
    }
  }

  /** Fsyncs each directory owed one, outermost first; one that fails stays owed, and throws. */
  #syncOwed(): void {
    for (const path of [dirname(dirname(this.#dir)), dirname(this.#dir), this.#dir]) {
      if (!this.#dirsOwed.has(path)) continue;
      this.#files.syncDirectory(path);
      this.#dirsOwed.delete(path);
    }
  }

  #sayOnce(key: string, line: string): void {
    if (this.#said.has(key)) return;
    this.#said.add(key);
    this.#log(line);
  }
}
