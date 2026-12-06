// The hosted store's `message` kind (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS2 to MS8 and M3):
// the messages this machine's sessions sent the owner, one stream a writer in a project, from the endpoint's own journal
// (journal.ts), whose each stream is its writer's session's owners'. Made inside the endpoint, because whose a stream is
// needs what only the endpoint holds in the step that makes a read: each session's record as sminos reported it
// (`rl10.members`), and the machine's owners by the head.
//
// **A stream is sent only while the endpoint holds its session's record** (MS5): held and not private, its owners
// resolving to between one and `STORE_OWNERS_MAX`, it is sent; private, it is counted (MS7); not held, it is neither
// sent nor counted, since nothing says whose it is. The journal keeps every message all the same.
//
// **The stamp** (MS8) loads no spine and runs no command: whether the kind is on, the journal's mark, which messages
// carry a notice at that moment (MS6), the membership part (each stream's session as held now, its access and resolved
// owners, with the machine's owners), and the words door's set as `admit` last read it (MS12). It is null while
// sminos's link is not whole (`linked()`), while the hub's welcome on the present connection does not list
// `store-waits` (MS1), where the machine's owners cannot be read, and where the journal cannot be read or no enrollment
// is held: the hub's copy then stands. A stamp call drops what has lapsed before it digests.
//
// **A read** is bound to a stamp call of its own (H3's and H4's form): it takes the binding of the latest stamp call
// begun, awaits the owners, and in one synchronous step answers null where anything that call took has moved, or a
// message's thirty days or a notice's day ended since, else makes its records with the notices that call's moment gave
// them. It changes nothing: what lapsed is dropped by the next stamp call. More sent streams than a list may name give
// no list.
//
// **A kind that is off** (MS2's `0`) answers, to a hub whose welcome lists `store-waits`, a constant stamp and a read of
// no streams whose status says off, and to any other hub nothing (MS1); it journals nothing, hears only the welcome, and
// empties the journal once the endpoint's state is open (`start`), whatever the hub reads.
//
// **A press** is one reply (MS10, MS12), whose `admit` and door are press.ts': the press's shape, the words door's set,
// and a target, one who may converse with the session its line names; the door run once, with nothing started while
// the store may not carry that session. Only a press loads the spine: `admit` asks the door's set and `door` runs it.
// The status's `set` is the door's set as `admit` last read it, null before any and for a sminos with no door (MS8).
//
// **A reply applied is a stream of its own** (MS17): the door journals it before its receipt, on the stream of the
// session's writer (`<this machine's enrolled name>/<session>`, as the endpoint names its writers) for an audience of
// its replier, in the project sminos reports the session in. The read sends that stream under MS5 like any other, the
// replier its one owner, and never counts it in a private count or carries a notice on it.
//
// Nothing here logs content: a kind's name, a count, a fixed reason.
import { createHash } from 'node:crypto';
import { STORE_LIST_MAX_STREAMS, STORE_OWNERS_MAX, STORE_PRIVATE_MAX, type StorePrivate, type StoreRecord, type StoreWhose } from 'org-protocol';
import { MESSAGE_KIND, MESSAGE_NOTICE_MS, MessageBodySchema, messageId, messageRecord, messageStub, ReplyBodySchema, replyRecord, type JournaledMessage } from '@shared/message-store/records';
import { resolveOwners } from '../fleet/select';
import type { SeenWhat } from '../rl10/members';
import type { SessionRecord } from '../sources';
import type { WordsDoor } from '@shared/message-store/reply';
import type { KindRead, StoreKind } from '../store/kind';
import { MessageJournal, type HostMessage, type JournaledReplyStream, type JournaledStream } from './journal';
import { carriedBy, messagePresses } from './press';

/** What the kind reads of the endpoint's records (`rl10.members`), all of it synchronous and writing nothing. */
export type MessageRecords = {
  recordOf(session: string): SessionRecord | null;
  /** MS17: the project sminos reports `session` in, where it holds the session; else null. */
  projectOf(session: string): string | null;
  linked(): boolean;
  onSeen(listener: (what: SeenWhat) => void): () => void;
};

export type MessageKindDeps = {
  /** MS2: `1` on; `0` built and off. */
  on: boolean;
  /** MS12: the words door, through mawsd's seam; each call loads the spine, and only a press makes one. */
  door: WordsDoor;
  records: MessageRecords;
  /** The machine's owners as member ids under the head held now, and whether that head still stands (no spine). */
  machineOwners(): { owners: Promise<readonly string[]>; stands(): boolean };
  /** The journal's directory under the enrollment held now (`EndpointState.messageJournalDir`); null while none is held. */
  journalDir(): string | null;
  /** M2's `removeMessages()`, which a kind that is off calls once the state is open; it may throw. */
  removeJournal(): void;
  /** MS17: this machine's enrolled name, the machine part of its sessions' writers; null while no enrollment is held. */
  machineName(): string | null;
  /** How often the journal drops what lapsed on its own, whatever the hub link is; `PRUNE_EVERY_MS` unless given. */
  pruneEveryMs?: number;
  /** MS1: whether the hub's welcome on the present RL1 connection lists `store-waits`. */
  hubReads(): boolean;
  now(): number;
  log(line: string): void;
};

/** How often a kind that is on drops what lapsed from its journal, link or none: a message's thirty days end within it. */
export const PRUNE_EVERY_MS = 3_600_000;

const OFF_READ: KindRead = { form: 'streams', status: { on: false, set: null, private: [] }, streams: [] };

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** The ids of the messages that carry a notice at `now` (MS6: within a day of their journaling). */
const noticesAt = (streams: readonly JournaledStream[], now: number): string =>
  digest(streams.flatMap((s) => s.messages.filter((m) => m.notice !== null && now - Date.parse(m.journaled) < MESSAGE_NOTICE_MS).map((m) => messageId(m))));

/**
 * What a stamp call took, filled in its last synchronous step; `filled` false while that call has not got there (or
 * could not). A read answers only from a filled one, and only while each is as it took it.
 */
type Binding = { filled: false } | { filled: true; journal: MessageJournal; mark: string; notices: string; membership: string; set: number | null; now: number };

export class MessageKind {
  readonly kind: StoreKind;
  readonly #deps: MessageKindDeps;
  /** The latest stamp call's binding: a read takes it before its first await. */
  #bound: Binding | null = null;
  #calls = 0;
  /** The journal of the enrollment held, by its directory, and its telling's stop. */
  #journal: { dir: string; journal: MessageJournal; stop: () => void } | null = null;
  /** Each watch's `changed`, told of what moves the stamp with no telling of its own. */
  readonly #watchers = new Set<() => void>();
  readonly #said = new Set<string>();
  /** The words door's set as `admit` last read it (MS8, MS12): null before any read, and for a sminos with no door. */
  #set: number | null = null;
  /** The machine's owners as the kind last read them, with that read's standing: what `leaves` asks "carried" under. */
  #owners: { owners: readonly string[]; stands(): boolean } | null = null;
  /** The journal's own pruning, whatever the hub link is (`start`); null while it does not run. */
  #pruning: ReturnType<typeof setInterval> | null = null;

  constructor(deps: MessageKindDeps) {
    this.#deps = deps;
    const presses = messagePresses({
      on: deps.on,
      door: deps.door,
      records: deps.records,
      machineOwners: () => this.#ownersRead(),
      journalReply: (reply) => {
        const project = deps.records.projectOf(reply.session);
        const machine = deps.machineName();
        const journal = this.#journalNow();
        if (project === null || machine === null || journal === null) return false;
        const now = deps.now();
        journal.prune(now);
        return journal.takeReply({ ...reply, project, writer: `${machine}/${reply.session}` }, now);
      },
      setRead: (set) => {
        if (set === this.#set) return;
        this.#set = set;
        this.#tell(); // the stamp holds the set as read
      },
      now: deps.now,
      log: deps.log,
    });
    this.kind = {
      name: MESSAGE_KIND,
      form: 'streams',
      stamp: () => this.stamp(),
      watch: (changed) => this.watch(changed),
      read: () => this.read(),
      stub: (record) => messageStub(record),
      open: async () => null, // a message names no file
      admit: (press) => presses.admit(press),
      door: (press, ctx) => presses.run(press, ctx),
      leaves: (session) => this.#leaves(session),
    };
  }

  /** The machine's owners, read through `deps`, each read that answers kept for `leaves`. */
  #ownersRead(): { owners: Promise<readonly string[]>; stands(): boolean } {
    const read = this.#deps.machineOwners();
    read.owners.then(
      (owners) => void (this.#owners = { owners, stands: read.stands }),
      () => {},
    );
    return read;
  }

  /** A receipt about `session` may leave now: sminos's link whole, and the session carried under the owners last read. */
  #leaves(session: string): boolean {
    const read = this.#owners;
    return this.#deps.records.linked() && read !== null && read.stands() && carriedBy(this.#deps.records, session, read.owners);
  }

  /**
   * The endpoint's state is open and not refused: a kind that is off empties the journal (MS2); one that is on drops
   * what lapsed now and every `pruneEveryMs`, whether or not a hub is linked, so text past its thirty days leaves the
   * disk of a machine that is offline too.
   */
  start(): void {
    if (this.#deps.on) {
      this.#prune();
      if (this.#pruning === null) {
        this.#pruning = setInterval(() => this.#prune(), this.#deps.pruneEveryMs ?? PRUNE_EVERY_MS);
        this.#pruning.unref?.();
      }
      return;
    }
    try {
      this.#deps.removeJournal();
    } catch (error) {
      this.#deps.log(`endpoint: the message journal could not be removed (${codeOf(error)}); it is left as it is`);
    }
  }

  /** The journal's pruning ends with the endpoint. */
  stop(): void {
    if (this.#pruning !== null) clearInterval(this.#pruning);
    this.#pruning = null;
  }

  /** Drops what lapsed from the journal of the enrollment held, at the machine's clock. */
  #prune(): void {
    this.#journalNow()?.prune(this.#deps.now());
  }

  /** One `host` message from RL10, with MS6's two tests; the journal holds it to MS4 (a kind that is off takes nothing). */
  take(message: HostMessage, is: { news: boolean; private: boolean }): void {
    if (!this.#deps.on) return;
    const journal = this.#journalNow();
    if (journal === null) return;
    const now = this.#deps.now();
    journal.prune(now); // what lapsed goes at each take, the hub linked or not
    journal.take(message, is, now);
  }

  /** The org's head or its certificates moved: the machine's owners, which a session's `@machine` resolves to, may have. */
  headMoved(): void {
    this.#tell();
  }

  /** The hub link was welcomed or ended: what its welcome lists (`store-waits`) may have moved. */
  hubMoved(): void {
    this.#tell();
  }

  /** The enrollment changed: the journal held is another enrollment's, or was removed with the old one's files. */
  enrollmentChanged(): void {
    this.#journal?.stop();
    this.#journal = null;
    this.#tell();
  }

  #tell(): void {
    for (const changed of [...this.#watchers]) changed();
  }

  /** The journal of the enrollment held now, made when that enrollment is first asked for; null while none is held. */
  #journalNow(): MessageJournal | null {
    const dir = this.#deps.journalDir();
    if (dir === null) return null;
    if (this.#journal?.dir === dir) return this.#journal.journal;
    this.#journal?.stop();
    const journal = new MessageJournal({ dir, log: this.#deps.log });
    this.#journal = { dir, journal, stop: journal.onChange(() => this.#tell()) };
    return journal;
  }

  /** MS8's stamp; `off` for a kind that is off; null where a read could give no list now, and to a hub that does not read `store-waits` (MS1). */
  async stamp(): Promise<string | null> {
    if (!this.#deps.on) return this.#deps.hubReads() ? 'off' : null;
    const call = ++this.#calls;
    const bound: Binding = { filled: false };
    this.#bound = bound; // a read begun now is bound to this call, whatever it finds
    if (!this.#deps.records.linked() || !this.#deps.hubReads()) return null;
    const ownersRead = this.#ownersRead();
    const owners = await ownersRead.owners.catch(() => null);
    // a call that a newer one began after binds nothing: its pass is gone (the engine does not wait for an old link's)
    if (call !== this.#calls || owners === null || !ownersRead.stands() || !this.#deps.records.linked() || !this.#deps.hubReads()) return null;
    const journal = this.#journalNow();
    if (journal === null) return null;
    const now = this.#deps.now();
    journal.prune(now);
    const mark = journal.mark();
    if (mark === null) return null;
    const streams = journal.streams();
    const filled = { filled: true as const, journal, mark, notices: noticesAt(streams, now), membership: this.#membership(streams, journal.replyStreams(), owners), set: this.#set, now };
    this.#bound = filled;
    return digest([MESSAGE_KIND, true, filled.mark, filled.notices, filled.membership, filled.set]);
  }

  /** The journal's telling, every change of what sminos reported, a change of the head, and of the hub's welcome. */
  watch(changed: () => void): () => void {
    if (!this.#deps.on) {
      // off, only the hub's welcome moves what it sends
      this.#watchers.add(changed);
      return () => void this.#watchers.delete(changed);
    }
    const stopSeen = this.#deps.records.onSeen(() => changed());
    this.#watchers.add(changed);
    return () => {
      stopSeen();
      this.#watchers.delete(changed);
    };
  }

  /**
   * MS8's read: the sent streams and the private counts, from one moment, or null. It changes nothing: it reads the
   * journal as memory holds it (`held()`), and leaves loading the files and dropping what lapsed to the next stamp call.
   * Off, it sends nothing to a hub that does not read `store-waits` (MS1): the engine reads even after a null stamp.
   */
  async read(): Promise<KindRead | null> {
    if (!this.#deps.on) return this.#deps.hubReads() ? OFF_READ : null;
    const bound = this.#bound;
    if (bound === null || !bound.filled) return null;
    const ownersRead = this.#ownersRead();
    const owners = await ownersRead.owners.catch(() => null);
    if (owners === null) return null;
    // the synchronous step
    if (!this.#deps.records.linked() || !this.#deps.hubReads() || !ownersRead.stands()) return null;
    const kept = this.#journal;
    if (kept === null || kept.journal !== bound.journal || this.#deps.journalDir() !== kept.dir) return null;
    const held = kept.journal.held();
    if (held === null || held.mark !== bound.mark || this.#set !== bound.set) return null;
    const streams = kept.journal.streams();
    const replies = kept.journal.replyStreams();
    if (this.#membership(streams, replies, owners) !== bound.membership) return null;
    const now = this.#deps.now();
    if (held.nextLapse <= now || noticesAt(streams, now) !== bound.notices) {
      // a message's thirty days or a notice's day ended since that stamp: the next one drops or moves it, and nothing
      // else would ask for it before the slow pass
      queueMicrotask(() => this.#tell());
      return null;
    }
    return this.#streams(streams, replies, [...owners].sort(), bound.now, bound.set);
  }

  /** The sent streams and the private counts of one read, from the endpoint's records as they are in this step (MS5, MS7). */
  #streams(streams: readonly JournaledStream[], replies: readonly JournaledReplyStream[], machine: readonly string[], now: number, set: number | null): KindRead | null {
    const sent: Array<{ project: string; writer: string; whose: StoreWhose; records: StoreRecord[] }> = [];
    const privates = new Map<string, { owners: string[]; count: number }>();
    /** MS5's first case: the session's resolved owners and whether it is private, where the store may say anything of it. */
    const carriage = (session: string): { owners: string[]; private: boolean } | null => {
      const record = this.#deps.records.recordOf(session);
      if (record === null) return null; // nothing says whose it is or whether it is private: the store's rule is that it is
      const owners = resolveOwners(record.owners, machine);
      if (owners.length < 1 || owners.length > STORE_OWNERS_MAX) return null;
      return { owners, private: record.access === 'private' };
    };
    for (const stream of streams) {
      const carried = carriage(stream.session);
      if (carried === null) continue;
      const { owners } = carried;
      if (carried.private) {
        const key = owners.join(',');
        const counted = privates.get(key) ?? { owners, count: 0 };
        privates.set(key, counted);
        counted.count += stream.messages.length;
        continue;
      }
      const whose: StoreWhose = { of: 'session', session: stream.session, project: stream.project, owners };
      const records = stream.messages.map((m: JournaledMessage) => messageRecord(m, whose, now));
      if (!records.every((r) => MessageBodySchema.safeParse(r.body).success)) {
        this.#sayOnce('body', `endpoint: the store's ${MESSAGE_KIND} kind holds a message whose body is out of shape; it gives no list, said once`);
        return null;
      }
      sent.push({ project: stream.project, writer: stream.writer, whose, records });
    }
    for (const stream of replies) {
      // MS17: a reply's stream is sent while its session is carried and is not private, and is counted nowhere
      const carried = carriage(stream.session);
      if (carried === null || carried.private) continue;
      const records = stream.replies.map((r) => replyRecord(r));
      if (!records.every((r) => ReplyBodySchema.safeParse(r.body).success)) {
        this.#sayOnce('reply-body', `endpoint: the store's ${MESSAGE_KIND} kind holds a reply whose body is out of shape; it gives no list, said once`);
        return null;
      }
      sent.push({ project: stream.project, writer: stream.writer, whose: records[0]!.envelope.whose, records });
    }
    if (sent.length > STORE_LIST_MAX_STREAMS) {
      this.#sayOnce('streams', `endpoint: the store's ${MESSAGE_KIND} kind holds ${sent.length} streams to send, more than a list may name (${STORE_LIST_MAX_STREAMS}); it gives no list, said once`);
      return null;
    }
    const counted: StorePrivate[] = [...privates.values()]
      .map((set) => ({ owners: set.owners, count: set.count, notices: [] }))
      .sort((a, b) => b.count - a.count || (a.owners.join(',') < b.owners.join(',') ? -1 : 1))
      .slice(0, STORE_PRIVATE_MAX);
    return { form: 'streams', status: { on: true, set, private: counted }, streams: sent };
  }

  /** The membership part: each stream's session as held now, its access and resolved owners, with the machine's owners. */
  #membership(streams: readonly JournaledStream[], replies: readonly JournaledReplyStream[], owners: readonly string[]): string {
    const machine = [...owners].sort();
    const sessions = [...new Set([...streams, ...replies].map((s) => s.session))].sort().map((session) => {
      const record = this.#deps.records.recordOf(session);
      return record === null ? [session, null] : [session, record.access ?? null, resolveOwners(record.owners, machine)];
    });
    return digest([sessions, machine]);
  }

  #sayOnce(key: string, line: string): void {
    if (this.#said.has(key)) return;
    this.#said.add(key);
    this.#deps.log(line);
  }
}

/** What a log line may say of an error: its code, never its message, which can name a path. */
function codeOf(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? code : 'error';
}
