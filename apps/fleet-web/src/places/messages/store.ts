// The hosted Messages page's store (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md, sections 2, 3 and 6),
// for one session: what the copy holds of the kind `inbox`, every Mac's as one list. It holds no rule of what is read. A
// head says how each of its messages stands, and what this owner's own `read` presses name counts as read while they
// wait, are handed or are applied, so that is so in every browser of theirs and after a reload; a press refused, cancelled
// or expired takes back its own word alone.
//
// Heads are read as the copy finds them; a text record is asked for only when a message of it is to be drawn, and until
// all its words are here the message holds its place: it is not seen, not marked by a look and takes no reply.
//
// What is on screen keeps its place, as on the local page (apps/sheet-page/src/messages/store.ts): a message read stays
// where it was until the project or its filter is chosen again.
import type { InboxHead, InboxMessage, InboxText } from '@shared/inbox-store/records';
import { INBOX_KIND, InboxHeadSchema, InboxTextSchema, inboxSort, wordsIn } from '@shared/inbox-store/records';
import { inboxActOf, readIn, readPresses, replyPress } from '@shared/inbox-store/press';
import { isReplyLine, REPLY_PATTERNS, REPLY_TEXT_MAX } from '@shared/message-store/reply';
import { replyStanding, type ReplyStanding } from '@shared/fleet/standing';
import { PAGE, undeliveredTo, type MessageReply, type ReplyAnswer, type ToldMessage } from '@shared/messages/model';
import { ownWords } from '@shared/messages/reply-words';
import type { CopiedPress, LiveCopy, MachineCopy } from '@shared/store-client/copy';
import { partCopyOf } from '@shared/store-client/parts';
import { refusalWords, type Pressing } from '@shared/store-client/press';
import type { StoreRead } from 'org-protocol';
import type { Filter, ListedProject, MessagesActs, ShownProject } from '../../../../../src/renderer/src/messages/MessagesView';
import { createReplyDesk, type ReplyDesk } from '../../../../../src/renderer/src/messages/reply-desk';
import * as z from 'zod';
import type { DraftStore } from '../../drafts';
import { HOSTED as W } from './words';

/** How long a look's marks wait for the next, so one press names what was read together. */
export const MARK_AFTER_MS = 2_000;

/** One of the owner's replies no head lists yet, as its press stands. */
export interface SentReply {
  press: string;
  at: string | null; // when the hub took it; null while its arrival is not known
  text: string | null; // null where the hub gives its words back no more
  standing: ReplyStanding;
}
export interface HostedMessage extends ToldMessage {
  mac: { ref: string; name: string };
  coming: boolean; // its words are not all here yet
  settled: boolean; // those here are as the hub has them now: a reply still without its words is one whose Mac keeps them back
  sheet: string | null; // the sheet an open question stands on, by the sheet's own session
  replyMax: number; // the longest reply it takes; 0: none, as for a question that still waits, which is answered as one
  writingTo: { title: string; moved: boolean } | null; // whom the reply being written goes to, and whether the message's session is another by now
  mine: ReadonlySet<string>; // the keys of this owner's own replies, as far as their presses are here
  sent: SentReply[];
}
export interface HostedState {
  projects: ListedProject[] | null; // null until a Mac's heads are read
  shown: ShownProject<HostedMessage> | null;
  older: string[]; // the Macs that hold older messages of the project shown, which the hub does not
  trouble: string | null;
}
export interface HostedMessages extends MessagesActs {
  replies: ReplyDesk;
  state(): HostedState;
  subscribe(listener: () => void): () => void;
  show(project: string | null): void;
  cancel(message: HostedMessage, reply: SentReply): void; // one still waiting; its words go back to the box
  again(reply: SentReply): void; // one of unknown arrival: the same signed press
  rewrite(message: HostedMessage, reply: SentReply): void; // the words of one that was not sent, back in the box; sent, they stand in its place
  dismiss(reply: SentReply): void; // one that came to nothing, or may have: it is not shown again
  left(id: string): void;
}
export interface HostedDeps {
  copy: Pick<LiveCopy, 'machines' | 'rostered' | 'records' | 'read' | 'pressed' | 'ask' | 'presses' | 'subscribe' | 'live' | 'feedDown'>;
  acts: Pick<Pressing, 'press' | 'again' | 'cancelPress'>;
  drafts?: DraftStore; // where a reply being written is kept over a reload; none: in this tab alone
}

/** What a reply being written is to, as its message stood when it was begun: it is signed for that session and no other,
 * whatever the head shows by the time it is sent. `from`: the press whose words it began with. */
interface Addressed { ref: string; name: string; session: string; title: string; from: string | null }

interface Entry { id: string; name: string; mac: { ref: string; name: string }; ms: number; told: InboxMessage; session: InboxHead['sessions'][number]; unread: boolean }
interface Project extends ListedProject { entries: Entry[]; older: string[] }

const EMPTY: HostedState = { projects: null, shown: null, older: [], trouble: null };

/** A record's body as a schema reads it, once: a record held is never another under the same object. */
function reader<T>(schema: { safeParse(body: unknown): { success: true; data: T } | { success: false } }): (read: StoreRead) => T | null {
  const held = new WeakMap<StoreRead, T | null>();
  return (read) => {
    let body = held.get(read);
    if (body === undefined) {
      const parsed = schema.safeParse(read.body);
      body = parsed.success ? parsed.data : null;
      held.set(read, body);
    }
    return body;
  };
}
function grouped<T>(items: readonly T[], keyOf: (item: T) => string): ReadonlyMap<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
}
/** Newest first, and of two at one time the one its Mac lists later. */
const newestFirst = (entries: readonly Entry[]): Entry[] => entries.toReversed().sort((a, b) => b.ms - a.ms);
const passing = (entries: Entry[], filter: Filter) => (filter === 'all' ? entries : entries.filter(({ unread }) => unread));
/** With each half of a broken pair replaced, which the words door does not take: a paste can be cut inside one. */
const wellFormed = (text: string) => text.replace(/\p{Surrogate}/gu, '\ufffd');

export const headOf = reader<InboxHead>(InboxHeadSchema);
const textOf = reader<InboxText>(InboxTextSchema);

/** What the hub's index says each record is now. */
function digestsOf({ kinds }: MachineCopy): ReadonlyMap<string, string> {
  const kind = kinds.find((each) => each.kind === INBOX_KIND);
  return new Map(kind?.form === 'whole' ? kind.records.map(({ id, digest }) => [id, digest]) : []);
}

const actOf = ({ record, lines }: CopiedPress) => (lines === null ? null : inboxActOf({ kind: INBOX_KIND, record, bound: null, lines, bytes: [] }));

/** The names this machine's `read` presses answer for. */
function pressedRead(presses: readonly CopiedPress[]): string[] {
  return presses.flatMap((press) => {
    const { standing } = press;
    if (standing.state === 'answered') return 'receipt' in standing ? readIn(standing.receipt) : [];
    if (standing.state !== 'waiting' && standing.state !== 'handed') return [];
    const asked = actOf(press);
    return asked?.act === 'read' ? asked.line.names : [];
  });
}

/** The replies pressed for one message: the keys of them all, and those its head does not list, one dismissed left out, and one cancelled unless its words found no box to go back to. */
function pressedReplies(presses: readonly CopiedPress[], { replies = [] }: InboxMessage, dismissed: ReadonlySet<string>, unreturned: ReadonlySet<string>): Pick<HostedMessage, 'mine' | 'sent'> {
  const listed = new Set(replies.map(({ key }) => key));
  const mine = new Set<string>();
  const sent = presses.flatMap((press): SentReply[] => {
    const standing = replyStanding(press);
    const asked = actOf(press);
    const line = asked?.act === 'reply' ? asked.line : null;
    const key = line?.key ?? (standing.is === 'answered' ? standing.verdict.key : null);
    if (key !== null) mine.add(key);
    if ((standing.is === 'cancelled' && !unreturned.has(press.key)) || dismissed.has(press.key) || (key !== null && listed.has(key))) return [];
    return [{ press: press.key, at: press.recorded, text: line === null ? null : ownWords(line.text), standing }];
  });
  return { mine, sent: sent.sort((a, b) => (a.at ?? '9').localeCompare(b.at ?? '9')) };
}

/** Whether a reply is known not to have gone, so its words may be sent again as another: it was cancelled, or the words door refused it. A
 * machine's own refusal does not say so, since it can answer a press the door took before (it was handed again). */
export const unsent = (standing: ReplyStanding): boolean => standing.is === 'cancelled' || (standing.is === 'answered' && standing.verdict.verdict === 'refused');
/** Whether nothing more comes of a reply that is not known to have been taken: it stands until it is dismissed. */
export const stands = (standing: ReplyStanding): boolean => unsent(standing) || standing.is === 'machine-refused' || standing.is === 'ended' || standing.is === 'unreadable';

const DISMISSED_MARK = 'fleet.replies-dismissed';
const DISMISSED_MAX = 200;
/** The presses of the replies dismissed, kept in this browser by their keys alone; one that keeps nothing shows them again. */
function readDismissed(): Set<string> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(DISMISSED_MARK) ?? '[]');
    return new Set(Array.isArray(kept) ? kept.filter((key) => typeof key === 'string') : []);
  } catch {
    return new Set();
  }
}

/** A reply as the browser keeps it: the owner's words and where they go, nothing the Macs sent. */
const ReplySchema = z.object({ text: z.string().min(1), ref: z.string(), name: z.string(), session: z.string(), from: z.string().nullable() });

export function createHostedMessages({ copy, acts, drafts }: HostedDeps): HostedMessages {
  const listeners = new Set<() => void>();
  let state = EMPTY;
  let place: string | null = null;
  let wanted: Filter | null = null; // the filter the person chose for the project shown
  let list: { filter: Filter; held: Set<string>; fresh: ReadonlySet<string> } | null = null; // the project shown's, by its messages' ids
  let projects = new Map<string, Project>();
  let trouble: string | null = null;
  const addressed = new Map<string, Addressed>(); // by message, for as long as its reply is being written
  const dismissed = readDismissed();
  const unreturned = new Set<string>(); // the presses cancelled here whose words could not go back to the box
  // Marks by machine and name: those no press the copy shows carries yet, of them those still to be sent; and by message
  // every one this look at it has sent, so that a Mac that refuses a mark is not asked again until the next look
  const marked = new Map<string, Set<string>>();
  const owed = new Map<string, Set<string>>();
  const looked = new Map<string, string>(); // by message, with the undelivered replies it had then
  const acknowledged = new Set<string>(); // the undelivered replies of the messages marked here: a mark made without one is of an earlier look
  let marking: ReturnType<typeof setTimeout> | null = null;

  // ---- What the copy says ------------------------------------------------------------------------------------------

  function readProjects(machines: readonly MachineCopy[]): Map<string, Project> {
    const read = new Map<string, Project>();
    for (const machine of machines) {
      const mac = { ref: machine.ref, name: machine.name };
      const seen = new Set([...pressedRead(copy.presses(mac.ref, INBOX_KIND)), ...(marked.get(mac.ref) ?? [])]);
      for (const record of copy.records(mac.ref, INBOX_KIND)) {
        const head = inboxSort(record.envelope.id) === 'head' ? headOf(record) : null;
        if (head === null) continue;
        const { id, name } = head.project;
        const project = read.get(id) ?? { id, name: null, unread: 0, lastAt: '', entries: [], older: [] };
        read.set(id, project);
        if (head.older === true && !project.older.includes(mac.name)) project.older.push(mac.name);
        for (const told of head.messages) {
          const unread = told.unread && !(seen.has(told.name) && undeliveredTo(told).every((key) => acknowledged.has(key)));
          if (unread) project.unread += 1;
          project.entries.push({ id: `${mac.ref}/${told.name}`, name: told.name, mac, ms: Date.parse(told.at), told, session: head.sessions[told.session] ?? { id: null, title: '' }, unread });
        }
        // The Macs may call it by two names: the newest word's
        const last = head.messages.at(-1)!.at;
        if (project.lastAt !== '' && Date.parse(last) <= Date.parse(project.lastAt)) project.name ??= name;
        else Object.assign(project, { lastAt: last, name: name ?? project.name });
      }
    }
    return read;
  }

  /** What the messages held call a session, for a reply found again after a reload; empty where none names it. */
  const titleOf = (session: string): string => [...projects.values()].flatMap((project) => project.entries).find((entry) => entry.session.id === session)?.session.title ?? '';

  function hosted(entries: readonly Entry[]): HostedMessage[] {
    const digests = new Map(copy.machines().map((machine) => [machine.ref, digestsOf(machine)]));
    const texts = new Map<string, ReadonlyMap<string, StoreRead>>();
    const replies = new Map<string, ReadonlyMap<string, CopiedPress[]>>();
    for (const { mac: { ref } } of entries) {
      if (texts.has(ref)) continue;
      texts.set(ref, new Map(copy.records(ref, INBOX_KIND).map((read) => [read.envelope.id, read])));
      replies.set(ref, grouped(copy.presses(ref, INBOX_KIND).filter(({ record }) => record !== null), ({ record }) => record!));
    }
    return entries.map(({ id, name, mac, told, session, unread }) => {
      const held = told.words.map((record) => texts.get(mac.ref)!.get(record));
      const said = held.includes(undefined) ? null : wordsIn(held.flatMap((read) => textOf(read!) ?? []), name);
      const { at, kind, open } = told;
      const to = addressed.get(id);
      const canReply = to !== undefined || (said !== null && open === null && session.id !== null && REPLY_PATTERNS.uuid.test(session.id));
      return {
        id, kind, at, unread, mac,
        session: { id: session.id ?? '', app: null, title: session.title },
        text: said?.text ?? '',
        choices: said?.choices ?? [],
        answer: said?.answer ?? null,
        open: open?.in ?? null,
        sheet: open?.in === 'sheet' ? open.sheet : null,
        coming: said === null,
        settled: held.every((read) => read !== undefined && read.digest === digests.get(mac.ref)?.get(read.envelope.id)),
        replyMax: canReply ? REPLY_TEXT_MAX : 0,
        writingTo: to === undefined ? null : { title: to.title || titleOf(to.session), moved: to.session !== session.id },
        ...(told.replies !== undefined && told.replies.length > 0 && { replies: told.replies.map((reply) => ({ ...reply, text: said?.replies.get(reply.key) ?? '' })) }),
        ...pressedReplies(replies.get(mac.ref)!.get(name) ?? [], told, dismissed, unreturned),
      };
    });
  }

  function readShown(id: string, settled: boolean): ShownProject<HostedMessage> {
    const project = projects.get(id);
    if (project === undefined) return { id, filter: wanted ?? 'all', messages: settled ? [] : null, more: false, loading: false, fresh: new Set() };
    const entries = newestFirst(project.entries);
    list ??= { filter: wanted ?? (project.unread > 0 ? 'unread' : 'all'), held: new Set(), fresh: new Set() };
    const { filter } = list;
    const all = passing(entries, filter);
    const page = all.slice(0, PAGE);
    // More came than one page holds, all of it newer than what is on screen: the list begins again at the newest
    const top = entries.find((entry) => list!.held.has(entry.id));
    if (all.length > PAGE && top !== undefined && page.at(-1)!.ms > top.ms) list.held = new Set();
    take(page);
    const { held, fresh } = list;
    const drawn = entries.filter((entry) => held.has(entry.id));
    for (const [ref, of] of grouped(drawn, ({ mac }) => mac.ref)) copy.ask(ref, INBOX_KIND, [...new Set(of.flatMap(({ told }) => told.words))]);
    return { id, filter, messages: hosted(drawn), more: all.some((entry) => !held.has(entry.id)), loading: false, fresh };
  }

  /** Puts messages on screen, those unread as they come drawn whole from then on. */
  function take(entries: readonly Entry[]): void {
    if (list === null) return;
    const added = entries.filter(({ id }) => !list!.held.has(id));
    for (const { id } of added) list.held.add(id);
    if (added.some(({ unread }) => unread)) list.fresh = new Set([...list.fresh, ...added.flatMap(({ id, unread }) => (unread ? [id] : []))]);
  }

  function read(): void {
    const machines = copy.machines().filter((machine) => machine.store);
    // Those whose heads the page waits for: a Mac not read yet may send them
    const sending = machines.filter((machine) => !machine.indexed || partCopyOf(machine, INBOX_KIND).on);
    // With what its open presses mark read, or a message read already would come on screen as an unread one
    const ready = sending.filter(({ ref }) => copy.read(ref, INBOX_KIND) && copy.pressed(ref, INBOX_KIND));
    if (!copy.rostered() || (ready.length === 0 && sending.length > 0)) state = { ...EMPTY, trouble };
    else {
      projects = readProjects(ready);
      const listed = [...projects.values()].sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt)).map(({ id, name, unread, lastAt }) => ({ id, name, unread, lastAt }));
      state = { projects: listed, shown: place === null ? null : readShown(place, ready.length === sending.length), older: (place === null ? undefined : projects.get(place)?.older) ?? [], trouble };
    }
    for (const listener of listeners) listener();
  }

  // ---- Marks -------------------------------------------------------------------------------------------------------

  function mark(entries: readonly Entry[]): void {
    for (const { told } of entries) for (const key of undeliveredTo(told)) acknowledged.add(key);
    for (const { mac: { ref }, name } of entries) for (const of of [marked, owed]) of.set(ref, (of.get(ref) ?? new Set()).add(name));
  }

  const later = () => void (marking ??= setTimeout(flush, MARK_AFTER_MS));

  function flush(): void {
    if (marking !== null) clearTimeout(marking);
    marking = null;
    if (copy.feedDown()) return; // sent once the hub is back
    for (const [ref, names] of owed) for (const press of readPresses([...names])) void send(ref, press);
    owed.clear();
  }

  async function send(ref: string, press: ReturnType<typeof readPresses>[number]): Promise<void> {
    const pressed = await acts.press({ machine: ref, ...press });
    if (!copy.live()) return;
    const { names } = press.lines[0] as unknown as { names: string[] };
    if (pressed.sent === 'unknown') {
      // A mark says one thing however often it is said, so what may not have arrived goes again as another press
      owed.set(ref, new Set([...(owed.get(ref) ?? []), ...names]));
      return later();
    }
    // Recorded, the copy's press says it from here on; refused, it is not said
    for (const name of names) if (owed.get(ref)?.has(name) !== true) marked.get(ref)?.delete(name);
    trouble = pressed.sent === 'no' ? W.notMarked(pressed.message) : null;
    read();
  }

  const entriesShown = (): Entry[] => (place === null ? undefined : projects.get(place)?.entries) ?? [];

  // ---- Replies -----------------------------------------------------------------------------------------------------

  async function post({ message, text }: MessageReply): Promise<ReplyAnswer> {
    const to = addressed.get(message);
    if (to === undefined) return { ok: false, why: W.unsendable };
    const press = replyPress(to.name, to.session, wellFormed(text.trim()));
    const [line] = press.lines as unknown[];
    if (!isReplyLine(line)) return { ok: false, why: W.unsendable };
    const pressed = await acts.press({ machine: to.ref, ...press });
    if (pressed.sent === 'no') return { ok: false, why: pressed.message };
    if (to.from !== null) dismiss(to.from);
    // From here on it is drawn from the copy, one of unknown arrival too
    return { ok: true, reply: { key: line.key, at: new Date().toISOString(), text, state: 'sent', why: null } };
  }
  const desk = createReplyDesk(post, () => {});
  const written = new Map<string, string>(); // each reply's words as the browser keeps them
  for (const [id, { text, ...to }] of drafts?.kept('reply', (value) => ReplySchema.safeParse(value).data ?? null) ?? []) {
    addressed.set(id, { ...to, title: '' });
    desk.begin(id);
    desk.write(id, text);
    written.set(id, text);
  }
  desk.subscribe(() => {
    for (const [id, { ref, name, session, from }] of addressed) {
      const text = desk.draft(id)?.text ?? '';
      if (text === (written.get(id) ?? '')) continue;
      written.set(id, text);
      drafts?.keep('reply', id, text === '' ? null : { text, ref, name, session, from });
    }
    const over = [...addressed.keys()].filter((id) => desk.draft(id) === null);
    for (const id of over) addressed.delete(id);
    if (over.length > 0) read();
  });

  /** Opens the box under a message as it is drawn, whose session is the one the reply will be signed for. Answers
   * whether it did: one being written already stands, and to one that takes no reply none is begun. */
  function begin({ id, mac, session, coming, replyMax }: HostedMessage): boolean {
    if (desk.draft(id) !== null || coming || replyMax === 0) return false;
    addressed.set(id, { ref: mac.ref, name: id.slice(mac.ref.length + 1), session: session.id, title: session.title, from: null });
    desk.begin(id);
    read(); // the message says from now on whom it goes to
    return true;
  }
  const replies: ReplyDesk = {
    ...desk,
    begin(id) {
      const message = state.shown?.messages?.find((each) => each.id === id);
      if (message !== undefined) begin(message);
    },
  };

  /** `message` as it was drawn at the press: by the time a cancel is answered its words may be on their way here again. */
  function rewrite(message: HostedMessage, { press, text }: SentReply): boolean {
    if (text === null || (desk.draft(message.id)?.text !== '' && !begin(message))) return false;
    addressed.get(message.id)!.from = press;
    desk.write(message.id, text);
    return true;
  }

  function dismiss(press: string): void {
    dismissed.add(press);
    const kept = readDismissed().add(press); // with what other tabs dismissed since
    try {
      localStorage.setItem(DISMISSED_MARK, JSON.stringify([...kept].slice(-DISMISSED_MAX)));
    } catch {
      // kept nowhere: the next start shows it again
    }
  }

  // ---- Its life ----------------------------------------------------------------------------------------------------

  copy.subscribe(() => {
    if (copy.live()) {
      if (owed.size > 0) later();
      return read();
    }
    if (marking !== null) clearTimeout(marking);
    marking = list = wanted = trouble = null;
    for (const held of [marked, owed, looked, acknowledged, addressed, unreturned, written]) held.clear(); // `addressed` before the desk: what the browser keeps stays, whoever ended this (fleet.ts)
    projects = new Map();
    desk.clear();
    state = EMPTY;
    for (const listener of listeners) listener();
  });
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => void (document.visibilityState === 'hidden' && flush()));

  return {
    replies,
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    show(project) {
      if (project === place) return;
      place = project;
      wanted = list = null;
      looked.clear();
      read();
    },
    choose(filter) {
      wanted = filter;
      list = null;
      looked.clear();
      read();
    },
    older() {
      if (list === null) return;
      const { filter, held } = list;
      take(passing(newestFirst(entriesShown()), filter).filter(({ id }) => !held.has(id)).slice(0, PAGE));
      read();
    },
    seen(ids) {
      const here = new Set(state.shown?.messages?.flatMap((message) => (message.coming || looked.get(message.id) === undeliveredTo(message).join() || !ids.includes(message.id) ? [] : [message.id])));
      const entries = entriesShown().filter(({ id, unread }) => unread && here.has(id));
      if (entries.length === 0) return;
      for (const { id, told } of entries) looked.set(id, undeliveredTo(told).join());
      mark(entries);
      later();
      read();
    },
    left: (id) => void looked.delete(id),
    readAll() {
      mark(entriesShown().filter(({ unread }) => unread)); // as the list on screen had them, whether drawn yet or not
      flush();
      read();
    },
    cancel(message, reply) {
      acts.cancelPress(message.mac.ref, reply.press).then(
        (fate) => {
          if (!('end' in fate) || fate.end !== 'cancelled' || !copy.live() || rewrite(message, reply)) return;
          unreturned.add(reply.press);
          read();
        },
        (error: unknown) => {
          trouble = W.notCancelled(refusalWords(error));
          read();
        },
      );
    },
    again: (reply) => acts.again(reply.press),
    rewrite: (message, reply) => void rewrite(message, reply),
    dismiss({ press }) {
      dismiss(press);
      read();
    },
  };
}
