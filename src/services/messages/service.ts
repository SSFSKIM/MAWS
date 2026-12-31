// The Messages page's service (docs/doperpowers/specs/2026-12-24-messages-page-design.md): what this Mac's sessions told
// the person, by project, from the project channel's journal, and the one read state the page shares with the app, the
// session record's. In process alone: the page server calls it as it calls the task board's.
//
// A mark names each message read and never moves the person's look at the session, which may hold words the page does not.
// A reply goes to the session as the person's own words, through sminos, whatever runs the session or does not; it reads
// the message it answers and no other ("Replying").
import { createHash } from 'node:crypto';
import type { StoreRecord } from 'org-protocol';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { summaryAnswers } from '@shared/owner/ask-summary';
import { clickTarget, linkPaths } from '@shared/files/named';
import { INBOX_KEPT_MS } from '@shared/inbox-store/records';
import type { DoorReply, MessageLinkedFound } from '@shared/inbox-store/source';
import { sheetOfSrc } from '@shared/ipc/schema/channel';
import { PAGE, putAway, spokeAt, takesReply, unreadOf, wordOf, type FiledMessage, type InboxOverview, type MessageReplied, type MessageReply, type MessagesList, type MessagesMark, type MessagesOverview, type MessagesPage, type MessagesRead, type MessagesWithin, type ToldMessage, type ToldReply } from '@shared/messages/model';
import { ownWords } from '@shared/messages/reply-words';
import { QUIET_MS } from '@shared/triage/place';
import { laneBQuestionOf } from '../channel/lane-b';
import type { SpokenEntry, ToldEntry } from '../channel/journal';
import type { Index } from '../index/index';
import { machineHome } from '@shared/machine/machine-home';
import type { SendOutcome } from '../peers/send';
import { findFile, type FileTrouble, type FoundFile } from './file';
import { createInboxRecords, inboxNow, nameOf, type InboxEntry } from './inbox';
import type { KeptReply, ReplyFate } from './replies';
import type { Undelivered } from './undelivered';

export interface MessagesService {
  overview(): MessagesOverview;
  filed(): InboxOverview; // the Inbox's: as the app files each session
  project(id: string, asked: { unread: boolean; before: string | null }): MessagesPage;
  /** The Inbox's list: of the places named (`InboxPlace.id`; null: all), the unread ones or the read ones, newest first. */
  list(asked: { projects: readonly string[] | null; of: 'unread' | 'read'; before: string | null; within?: MessagesWithin }): MessagesList;
  read(mark: MessagesRead | MessagesMark): void;
  /** Sends the person's words to the session the message is of. Asked again under one key, it answers what became of the first. */
  reply(asked: MessageReply): Promise<MessageReplied>;
  /** What sminos lists of the person's messages it gave up on: a reply among them is told as never delivered. */
  undelivered(listing: readonly Undelivered[]): void;
  open(session: string): boolean; // asks the app to show it; false where MAWS has no record of it
  // The file `path` names, where the message's own words link it by that path (as a press reads the link); 'gone' otherwise
  file(message: string, path: string): Promise<{ ok: true; file: FoundFile } | { ok: false; why: FileTrouble }>;
  inbox: MessagesInbox;
}

/** The hosted page's side (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md): messages go by name there, from the journal's `src`, since its numbers start again with a new index. */
export interface MessagesInbox {
  /** What the page shows, by a mark that moves with it, and when time alone may next move it. */
  now(): { mark: string; until: number; strangers: string[] };
  /** The same moment as the store's records. Of the person's replies, those made from `repliesFrom` on go with their words. */
  read(asked: { repliesFrom: number }): { mark: string; until: number; strangers: string[]; records: StoreRecord[] };
  /** The person saw these, `by` that time. Kept whatever the session's standing is now, so one put away does not show them unread again when it speaks. Answers those kept: not one of a message no longer here, or of a session with no record yet. */
  saw(names: readonly string[], by?: number): string[];
  /** Tells of what may move `now`: `soon` for a message, an answer, a mark or a reply. */
  onMoved(listener: (soon: boolean) => void): () => void;
  /** Keeps a reply under its message as one sent from here is kept, once a key, and marks the message read; also where the message is not here yet (a new index). */
  replied(reply: DoorReply): void;
  /** `MessagesService.file` for a message still shown, by its name. */
  file(name: string, path: string): Promise<MessageLinkedFound>;
}

export interface MessagesDeps {
  index: Pick<Index, 'channel' | 'sessions' | 'projects' | 'replies' | 'transaction' | 'revision'>;
  show(appSessionId: AppSessionId): void;
  marked?(): void; // messages were marked read, or answered
  send?(session: string, text: string): Promise<SendOutcome>; // to an engine session of this Mac, as the person
  onMoved?: MessagesInbox['onMoved'];
  now?(): number;
}

// The Messages page asks one project at a time, and its answers do not name it
const unfiled = ({ project, ...message }: FiledMessage): ToldMessage => (void project, message);

// `owed`: unread but for the session's having been put away. `failed`: the replies to it that never arrived, by
// key, of which the person was not shown yet: they make it unread again wherever its session stands
interface Counted { entry: ToldEntry; record: SessionRecord | null; unread: boolean; owed: boolean; failed: readonly (KeptReply & ReplyFate)[]; place: string }
const FOLDER = 'folder:';
// A message of no session MAWS has a record of is never among named ones
const isWithin = (within: MessagesWithin | undefined): ((counted: Counted) => boolean) => {
  if (within === undefined) return () => true;
  const sessions = new Set(within.sessions);
  return ({ record }) => (record !== null && sessions.has(record.appId)) === within.listed;
};

// What an answer names its question by: the sheet's own question, else the call that asked, else where lane B read it; null
// for one of lane A's kept before calls were
const questionOf = ({ src, call }: Pick<ToldEntry, 'src' | 'call'>): string | null => {
  const sheet = sheetOfSrc(src);
  return sheet === null ? (call ?? laneBQuestionOf(src)) : `sheet ${sheet.engineSessionId} ${sheet.id}`;
};
// What a message is marked read by
const keyOf = ({ src, call }: Pick<ToldEntry, 'src' | 'call'>): string => call ?? src;

// The person's own words out of an ask's result, which tells each question again; the entry as it stands where it is no such
// result. The journal keeps an ask's several questions as one text, a blank line between them.
function answerText(text: string, question: string): string {
  for (const asked of [[question], question.split('\n\n')]) {
    const answers = Object.values(summaryAnswers(asked.map((each) => ({ question: each })), text));
    if (answers.length === asked.length) return answers.join('\n');
  }
  return text;
}

const ENDED = /\b(?:has ended|was retired|is retired|is vacant|is gone)\b/;
const WORDS = {
  gone: 'This message is no longer kept.',
  waits: 'This question still waits for its answer.',
  nobody: 'MAWS does not know which session said this.',
  noWay: 'MAWS cannot reach sessions right now.',
  ended: 'This session has ended.',
  notRunning: 'This session is not running, and only opening it starts it.',
} as const;
const UNDELIVERED: Record<Undelivered['outcome'], string> = {
  failed: 'MAWS could not hand it to the session.',
  ended: 'The session ended first.',
  expired: 'The session did not run in time.',
  refused: 'This Mac refused it.',
};
const RELEASED = /^MAWS stopped the session\b/; // to save memory: words held for it start it again (../sessions/held-reader.ts)
const whyRefused = (words: string): string => (ENDED.test(words) ? WORDS.ended : / is not live \(/.test(words) ? WORDS.notRunning : words);

export function createMessagesService({ index, show, marked, send, onMoved, now = Date.now }: MessagesDeps): MessagesService {
  let kept: ({ key: string } & ReturnType<typeof count>) | null = null;
  let journal: { key: string; told: ToldEntry[] } | null = null;
  const going = new Map<string, Promise<MessageReplied>>(); // the replies on their way, by key

  // Each entry kept, with its session's record and whether it is unread, read again once the journal or the index moved, and
  // each minute, since time alone puts a silent session away. The index moves with every working session, so an open page
  // counts again at each poll; the journal's thousands of entries are read again only when it moved.
  function counted() {
    const at = now();
    const journalKey = `${index.channel.newest()} ${Math.floor(at / 60_000)}`;
    if (journal?.key !== journalKey) journal = { key: journalKey, told: index.channel.told(at) };
    const key = `${journalKey} ${index.revision} ${index.replies.revision}`;
    if (kept?.key !== key) kept = { key, ...count(journal.told, at) };
    return kept;
  }

  function count(told: readonly ToldEntry[], at: number) {
    const answered = new Map<string | null, number>(); // each question's first answer
    for (const entry of told) if (entry.kind === 'answered' && !answered.has(questionOf(entry))) answered.set(questionOf(entry), entry.id);
    const sessions = recordsBy();
    const replied = new Set(index.replies.all().flatMap(({ message, state }) => (state === 'sending' ? [] : [message]))); // answered, so read, wherever the session stands
    const unshown = index.replies.all().filter(({ undelivered, seen }) => undelivered !== null && !seen);
    const failedOf = (entry: Pick<ToldEntry, 'src' | 'call'>) => (unshown.length === 0 ? [] : unshown.filter(({ message }) => message === keyOf(entry) || message === nameOf(entry.src)));
    const moved = new Map<SessionRecord, number>(); // a session's last sign: its transcript's, or here where that was not read yet
    for (const entry of told) {
      const record = entry.kind === 'answered' ? null : sessions(entry);
      if (record !== null) moved.set(record, Math.max(entry.at, moved.get(record) ?? index.sessions.movedAt(record.appId) ?? 0));
    }
    const known = new Set(index.projects.list({ includeHidden: true }).flatMap((project) => project.org?.smnsId ?? []));
    const placeOf = (entry: ToldEntry, record: SessionRecord | null) => (known.has(entry.project) || record === null || record.projectId === null ? entry.project : `${FOLDER}${record.projectId}`);
    const rules = new Map([...moved].map(([record, movedAt]) => [record, { away: putAway(record, movedAt, at), owed: unreadOf({ ...record, archived: false, pinned: true }, movedAt, at, readTo(record)) }]));
    const entries = told.flatMap<Counted>((entry) => {
      if (entry.kind === 'answered') return [];
      const record = sessions(entry);
      const failed = failedOf(entry);
      const again = failed.length > 0;
      if (record === null) return [{ entry, record, unread: again, owed: again, failed, place: placeOf(entry, record) }]; // no record to keep a mark on yet: the next read has one
      const question = entry.kind === 'question' ? questionOf(entry) : null;
      const { away, owed: rule } = rules.get(record)!;
      const owed = again || (!replied.has(keyOf(entry)) && !replied.has(nameOf(entry.src)) && rule({ key: keyOf(entry), kind: entry.kind, at: entry.at, answered: question !== null && answered.has(question) }));
      return [{ entry, record, place: placeOf(entry, record), unread: again || (owed && !away), owed, failed }];
    });
    const turns = Math.min(...entries.flatMap(({ record, unread }) => (unread && record?.pinned === false ? [moved.get(record!)! + QUIET_MS] : [])));
    return { told, entries, answered, turns };
  }

  // What is known of when the person had the session in front of them from the replies to it, which its transcript may not say
  function readTo({ engineSessionId }: SessionRecord): number {
    return index.replies.all().reduce((known, reply) => (reply.session === engineSessionId ? Math.max(known, reply.readTo) : known), Number.NEGATIVE_INFINITY);
  }

  // As a list shows it; null for one on its way. One held was given to the session once that ran again
  const shown = ({ key, at, text, state, why, undelivered }: KeptReply & Pick<ReplyFate, 'undelivered'>, record: SessionRecord | null): ToldReply | null => {
    if (undelivered !== null) return { key, at: new Date(at).toISOString(), text, state: 'unsure', undelivered: true, why: UNDELIVERED[undelivered] };
    if (state === 'sending' && going.has(key)) return null;
    const now = state === 'sending' ? 'unsure' : state === 'held' && record !== null && (index.sessions.movedAt(record.appId) ?? 0) > at ? 'sent' : state;
    return { key, at: new Date(at).toISOString(), text, state: now, why: now === 'held' ? why : null };
  };
  function repliesBy(): (entry: Pick<ToldEntry, 'src' | 'call'>, record: SessionRecord | null) => ToldReply[] {
    const by = new Map<string, (KeptReply & ReplyFate)[]>();
    for (const reply of index.replies.all()) by.set(reply.message, [...(by.get(reply.message) ?? []), reply]);
    return (entry, record) => [...(by.get(keyOf(entry)) ?? []), ...(by.get(nameOf(entry.src)) ?? [])].sort((a, b) => a.at - b.at).flatMap((reply) => shown(reply, record) ?? []);
  }

  // A session goes by its engine id, which follows a `/clear` to the conversation the words were said in
  function recordsBy(): (entry: Pick<ToldEntry, 'engineSessionId' | 'appSessionId'>) => SessionRecord | null {
    const found = new Map<string, SessionRecord | null>();
    const byApp = new Map<AppSessionId, SessionRecord>(); // one record, one object, whichever of its engine ids asked
    return ({ engineSessionId, appSessionId }) => {
      const key = engineSessionId ?? appSessionId ?? '';
      if (!found.has(key)) {
        const read = (engineSessionId === null ? null : index.sessions.getByEngineId(engineSessionId)) ?? (appSessionId === null ? null : index.sessions.get(appSessionId));
        if (read !== null && !byApp.has(read.appId)) byApp.set(read.appId, read);
        found.set(key, read === null ? null : byApp.get(read.appId)!);
      }
      return found.get(key)!;
    };
  }

  // The app's name for each of sminos's projects: a listed folder's before a hidden one's, and where no folder is known to be
  // sminos's project (one that is no repository), the folder of the session that spoke last
  function names(last: ReadonlyMap<string, SessionRecord | null>): Map<string, string> {
    const found = new Map<string, string>();
    const projects = index.projects.list({ includeHidden: true });
    for (const listed of [true, false])
      for (const project of projects) {
        const id = project.org?.smnsId;
        if (id && (project.hidden !== true) === listed && !found.has(id)) found.set(id, project.org!.name);
      }
    for (const [id, record] of last) {
      const folder = found.has(id) ? undefined : projects.find((project) => project.id === record?.projectId);
      if (folder !== undefined) found.set(id, folder.name);
    }
    return found;
  }

  function messagesOf(spoken: readonly SpokenEntry[], unread: ReadonlySet<number>): FiledMessage[] {
    if (spoken.length === 0) return [];
    const sessions = recordsBy();
    const replies = repliesBy();
    const questions = spoken.filter((entry) => entry.kind === 'question');
    const answers = new Map<string, string>();
    for (const project of new Set(questions.map((entry) => entry.project)))
      for (const entry of index.channel.answersSince(project, Math.min(...questions.flatMap((asked) => (asked.project === project ? [asked.at] : []))))) {
        const question = questionOf(entry);
        if (question !== null && !answers.has(question)) answers.set(question, entry.text);
      }
    return spoken.map((entry) => {
      const record = sessions(entry);
      const question = entry.kind === 'question' ? questionOf(entry) : null;
      const told = question === null ? undefined : answers.get(question);
      const replied = replies(entry, record);
      const answer = told === undefined ? null : answerText(told, entry.text);
      return {
        id: String(entry.id),
        project: entry.project,
        kind: entry.kind === 'question' ? 'question' : 'message',
        session: { id: entry.engineSessionId ?? entry.appSessionId ?? '-', app: record?.appId ?? null, title: record?.title.text ?? '' },
        at: new Date(entry.at).toISOString(),
        text: entry.text,
        choices: entry.choices,
        unread: unread.has(entry.id),
        answer,
        open: question === null || answer !== null ? null : sheetOfSrc(entry.src) === null ? 'session' : 'sheet',
        ...(replied.length > 0 && { replies: replied }),
      };
    });
  }

  function overviewBy(under: (counted: Counted) => string): MessagesOverview {
    const { told, entries } = counted();
    const replies = repliesBy();
    const hashes = new Map<string, ReturnType<typeof createHash>>();
    const unread = new Map<string, number>();
    const last = new Map<string, Counted>(); // oldest first: the newest stays
    const within = new Map<string, Set<string>>(); // sminos's project to where its messages stand
    for (const each of entries) {
      const id = under(each);
      last.set(id, each);
      within.set(each.entry.project, (within.get(each.entry.project) ?? new Set()).add(id));
    }
    const say = (id: string, words: string) => {
      if (!hashes.has(id)) hashes.set(id, createHash('sha1'));
      hashes.get(id)!.update(`${words}\n`);
    };
    for (const { project, id, kind } of told) if (kind === 'answered') for (const place of within.get(project) ?? []) say(place, `${id}`);
    for (const each of entries) {
      const { entry, record, unread: owed } = each;
      const id = under(each);
      say(id, `${entry.id} ${owed ? 1 : 0} ${record?.appId ?? ''} ${record?.title.text ?? ''}${replies(entry, record).map(({ key, state, undelivered }) => ` ${key} ${state}${undelivered ? '!' : ''}`).join('')}`);
      if (owed) unread.set(id, (unread.get(id) ?? 0) + 1);
    }
    const named = names(new Map([...last].map(([id, { record }]) => [id, record])));
    return {
      projects: [...last].map(([id, { entry }]) => [id, entry.at] as const).sort(([, a], [, b]) => b - a).map(([id, at]) => ({ id, name: named.get(id) ?? null, unread: unread.get(id) ?? 0, lastAt: new Date(at).toISOString(), stamp: `${at} ${hashes.get(id)?.digest('base64url') ?? ''}` })),
    };
  }

  function unreadBySession(entries: readonly Counted[]): InboxOverview['sessions'] {
    const sessions = new Map<string, { app: string; project: string; unread: number; at: number }>();
    for (const { entry, record, unread, place } of entries) {
      if (!unread || record === null) continue;
      const key = `${record.appId} ${place}`;
      const kept = sessions.get(key);
      sessions.set(key, { app: record.appId, project: place, unread: (kept?.unread ?? 0) + 1, at: Math.max(entry.at, kept?.at ?? 0) });
    }
    return [...sessions.values()].map(({ at, ...session }) => ({ ...session, through: new Date(at).toISOString() }));
  }

  // What the person read: `rule` picks a message's word on whether it still was unread
  // `by`: when the mark was made, where it can come late: it is of no reply learned since not to have arrived
  function markRead(entries: readonly Counted[], wanted: (counted: Counted) => boolean, rule: 'unread' | 'owed', by = Number.POSITIVE_INFINITY): void {
    const read = new Map<SessionRecord, string[]>();
    const failed: string[] = [];
    for (const each of entries) {
      const { entry, record } = each;
      if (!each[rule] || !wanted(each)) continue;
      failed.push(...each.failed.flatMap(({ key, toldAt }) => (toldAt! <= by ? [key] : [])));
      if (record !== null) read.set(record, [...(read.get(record) ?? []), keyOf(entry)]);
    }
    if (read.size === 0 && failed.length === 0) return;
    const since = new Map([...read.keys()].map((record) => [record, new Set<string>()])); // said since the person's last prompt, which itself reads all before it
    const rest = new Map([...read.keys()].map((record) => [record, new Set<string>()])); // the replies of which a message is still unread
    for (const each of entries) {
      const { entry, record } = each;
      if (record === null || !read.has(record)) continue;
      const key = keyOf(entry);
      if (entry.at > spokeAt(record.person, readTo(record))) since.get(record)!.add(key).add(wordOf(key));
      if (each[rule] && !read.get(record)!.includes(key)) rest.get(record)!.add(wordOf(key));
    }
    // The app knows a reply whole: it is read there once each message in it is
    for (const [record, keys] of read) keys.push(...keys.map(wordOf).filter((word) => !rest.get(record)!.has(word)));
    index.transaction(() => {
      index.replies.saw(failed);
      for (const [record, ids] of read) index.sessions.readAhead(record.appId, ids, (id) => since.get(record)!.has(id));
    });
    marked?.();
  }

  let givenUp: readonly Undelivered[] = [];
  /** The replies kept that sminos lists, told so. Asked at each listing, and once a reply can be found in the last one. */
  function tellGivenUp(): void {
    const replies = index.replies.all().filter(({ state, undelivered }) => state !== 'sending' && undelivered === null);
    const found = givenUp.flatMap(({ key, id, session, outcome }) => {
      const reply = replies.find((each) => (key !== undefined ? each.key === key : id !== undefined && each.ref === id && each.session === session));
      return reply === undefined ? [] : [{ reply, outcome }];
    });
    if (found.length === 0) return;
    index.transaction(() => {
      for (const { reply, outcome } of found) index.replies.fail(reply.key, outcome, now());
    });
    marked?.();
  }

  // ---- the hosted page (./inbox.ts) --------------------------------------------------------------------------------------

  function inboxEntries() {
    const { entries, answered, turns } = counted();
    const replies = repliesBy();
    const named = names(new Map(entries.map(({ entry, record }) => [entry.project, record])));
    const told = entries.map(({ entry, record, unread }): InboxEntry => {
      const question = entry.kind === 'question' ? questionOf(entry) : null;
      const sheet = sheetOfSrc(entry.src);
      const answer = question === null ? null : (answered.get(question) ?? null);
      return {
        id: entry.id,
        name: nameOf(entry.src),
        project: { id: entry.project, name: named.get(entry.project) ?? null },
        said: entry.engineSessionId ?? entry.appSessionId ?? '-',
        session: { id: record?.engineSessionId ?? entry.engineSessionId, title: record?.title.text ?? '' },
        kind: entry.kind === 'question' ? 'question' : 'message',
        at: entry.at,
        unread,
        answer,
        open: entry.kind !== 'question' || answer !== null ? null : sheet === null ? { in: 'session' } : { in: 'sheet', sheet: sheet.engineSessionId },
        replies: replies(entry, record),
      };
    });
    const strangers = [...new Set(entries.flatMap(({ entry, record }) => (record === null ? (entry.engineSessionId ?? []) : [])))];
    return { ...inboxNow({ entries: told, turns }, now()), strangers };
  }

  const recordsOf = createInboxRecords((group) => {
    const answers = new Map(index.channel.spoken(group.flatMap(({ answer }) => answer ?? [])).map((entry) => [entry.id, entry.text]));
    const answerOf = new Map(group.map(({ id, answer }) => [id, answer === null ? undefined : answers.get(answer)]));
    return new Map(index.channel.spoken(group.map(({ id }) => id)).map((entry) => {
      const answer = answerOf.get(entry.id);
      return [entry.id, { text: entry.text, choices: entry.choices, answer: answer === undefined ? null : answerText(answer, entry.text) }];
    }));
  });

  /** The entries these names are of; none for one no longer kept. */
  function namedEntries(names: readonly string[], counts: readonly Counted[]): Map<string, Counted> {
    const wanted = new Set(names);
    const entries = new Map(counts.map((each) => [each.entry.id, each]));
    return new Map(index.channel.origins(now()).flatMap(({ src, id }) => {
      const [name, found] = [nameOf(src), entries.get(id)];
      return wanted.has(name) && found !== undefined ? [[name, found]] : [];
    }));
  }

  const inbox: MessagesInbox = {
    onMoved: (listener) => onMoved?.(listener) ?? (() => {}),
    now() {
      const { mark, until, strangers } = inboxEntries();
      return { mark, until, strangers };
    },
    read({ repliesFrom }) {
      const { entries, mark, until, strangers } = inboxEntries();
      return { mark, until, strangers, records: recordsOf(entries, repliesFrom) };
    },
    saw(names, by) {
      const { entries } = counted(); // the one count throughout: a minute later is another
      const found = [...namedEntries(names, entries)].filter(([, { record, failed }]) => record !== null || failed.length > 0);
      const seen = new Set(found.map(([, each]) => each));
      markRead(entries, (each) => seen.has(each), 'owed', by);
      return found.map(([name]) => name);
    },
    replied({ key, message, session, text, state, why }) {
      if (index.replies.has(key)) return; // handed again: the message was marked read before the reply was kept
      const { entries } = counted();
      const found = namedEntries([message], entries).get(message);
      const record = found?.record ?? null;
      const readBefore = record === null ? 0 : Math.max(0, spokeAt(record.person, readTo(record)));
      if (found !== undefined) markRead(entries, (each) => each === found, 'owed');
      index.replies.add({ key, message: found === undefined ? message : keyOf(found.entry), session, text: ownWords(text).trim(), at: now(), state, why, readTo: readBefore }); // now, not the press's time: what the session did since says whether a held one was given to it
      marked?.();
      tellGivenUp();
    },
    async file(name, path) {
      const entry = namedEntries([name], counted().entries).get(name)?.entry;
      const lapses = (entry?.at ?? 0) + INBOX_KEPT_MS;
      if (entry === undefined || lapses <= now()) return { ok: false, why: 'gone' };
      const found = await linked(index.channel.spoken([entry.id])[0]?.text, path);
      return found.ok ? { ...found, lapses } : found;
    },
  };

  // The file `path` names, where these words link it by that path
  async function linked(words: string | undefined, path: string): ReturnType<MessagesService['file']> {
    const link = clickTarget(path, null, null); // as `linkPaths` gives each: lexically normal, a `~` as it was written
    if (words === undefined || !linkPaths(words).includes(link)) return { ok: false, why: 'gone' };
    const target = clickTarget(link, null, machineHome());
    return target.startsWith('/') ? findFile(target) : { ok: false, why: 'gone' };
  }

  async function sent({ key, message, text }: MessageReply): Promise<MessageReplied> {
    const entry = index.channel.spoken([Number(message)])[0];
    if (entry === undefined || entry.kind === 'answered') return { ok: false, why: WORDS.gone };
    if (!takesReply(messagesOf([entry], new Set())[0]!)) return { ok: false, why: WORDS.waits };
    const record = recordsBy()(entry);
    const session = record?.engineSessionId ?? entry.engineSessionId;
    if (session === null) return { ok: false, why: WORDS.nobody };
    if (send === undefined) return { ok: false, why: WORDS.noWay };
    const reply: KeptReply = { key, message: keyOf(entry), session, text: text.trim(), at: now(), state: 'sending', why: null, readTo: record === null ? 0 : Math.max(0, spokeAt(record.person, readTo(record))) };
    index.replies.add(reply);
    const { outcome, words, id } = await send(session, reply.text).catch((): SendOutcome => ({ outcome: 'unknown', words: '', id: null }));
    if (outcome === 'refused') {
      index.replies.drop(key);
      return { ok: false, why: whyRefused(words) };
    }
    service.read({ ids: [message] });
    const held = outcome === 'held' && !RELEASED.test(words);
    const settled = { state: outcome === 'unknown' ? ('unsure' as const) : held ? ('held' as const) : ('sent' as const), why: held ? words : null };
    index.replies.settle(key, settled);
    if (id !== null) index.replies.refer(key, id);
    marked?.();
    tellGivenUp();
    return { ok: true, reply: shown(index.replies.all().find((each) => each.key === key)!, record)! };
  }

  const service: MessagesService = {
    inbox,

    overview: () => overviewBy(({ entry }) => entry.project),
    filed: () => ({
      projects: overviewBy(({ place }) => place).projects.map((project) => ({ ...project, folder: project.id.startsWith(FOLDER) ? (project.id.slice(FOLDER.length) as ProjectId) : null })),
      sessions: unreadBySession(counted().entries),
    }),

    project(id, { unread: only, before }) {
      const owed = counted().entries.filter(({ entry, unread }) => unread && entry.project === id);
      const unread = new Set(owed.map(({ entry }) => entry.id));
      const cursor = before === null ? null : Number(before);
      if (!only) {
        const spoken = index.channel.tellings(id, { before: cursor, limit: PAGE + 1 }, now());
        return { messages: messagesOf(spoken.slice(0, PAGE), unread).map(unfiled), more: spoken.length > PAGE };
      }
      const newest = owed.map(({ entry }) => entry).sort((a, b) => b.at - a.at || b.id - a.id);
      const from = cursor === null ? null : index.channel.spoken([cursor])[0];
      const rest = cursor === null ? newest : from === undefined ? [] : newest.filter((entry) => entry.at < from!.at || (entry.at === from!.at && entry.id < from!.id));
      return { messages: messagesOf(index.channel.spoken(rest.slice(0, PAGE).map((entry) => entry.id)), unread).map(unfiled), more: rest.length > PAGE };
    },

    list({ projects, of, before, within }) {
      const wanted = projects === null ? null : new Set(projects);
      const asked = counted().entries.filter(({ place }) => wanted === null || wanted.has(place)).reverse(); // newest first
      const from = before === null ? 0 : asked.findIndex(({ entry }) => entry.id === Number(before)) + 1;
      if (before !== null && from === 0) return { messages: [], more: false }; // let go since, with all before it
      const named = isWithin(within); // after the place in the list was found: a session may have joined a team since the page before
      const rest = asked.slice(from).filter((each) => each.unread === (of === 'unread') && named(each));
      const places = new Map(rest.slice(0, PAGE).map(({ entry, place }) => [entry.id, place]));
      const ids = [...places.keys()];
      return { messages: messagesOf(index.channel.spoken(ids), new Set(of === 'unread' ? ids : [])).map((message) => ({ ...message, project: places.get(Number(message.id)) ?? message.project })), more: rest.length > PAGE };
    },

    read(mark) {
      const named = 'ids' in mark ? new Set(mark.ids.map(Number)) : null;
      const through = 'projects' in mark ? new Map(mark.projects.map(({ id, through }) => [id, Date.parse(through)])) : null;
      const until = 'through' in mark ? Date.parse(mark.through) : 0;
      const inside = isWithin('within' in mark ? mark.within : undefined);
      const wanted = ({ entry, place }: Counted): boolean =>
        through !== null ? entry.at <= (through.get(place) ?? Number.NEGATIVE_INFINITY) : (!('project' in mark) || entry.project === mark.project) && (named === null ? entry.at <= until : named.has(entry.id));
      markRead(counted().entries, (each) => wanted(each) && inside(each), 'unread');
    },

    reply(asked) {
      const { key } = asked;
      const kept = index.replies.all().find((reply) => reply.key === key);
      const known = going.get(key) ?? (kept === undefined ? undefined : Promise.resolve({ ok: true as const, reply: shown(kept, null)! })); // not on its way, so shown
      if (known !== undefined) return known;
      const answer = sent(asked).finally(() => going.delete(key));
      going.set(key, answer);
      return answer;
    },

    undelivered(listing) {
      givenUp = listing;
      tellGivenUp();
    },

    open(session) {
      const record = index.sessions.get(session as AppSessionId);
      if (record === null) return false;
      show(record.appId);
      return true;
    },

    file: (message, path) => linked(index.channel.spoken([Number(message)])[0]?.text, path),
  };
  return service;
}
