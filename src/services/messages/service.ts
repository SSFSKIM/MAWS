// The Messages page's service (docs/doperpowers/specs/2026-12-24-messages-page-design.md): what this Mac's sessions told
// the person, by project, from the project channel's journal, and the one read state the page shares with the app, the
// session record's. In process alone: the page server calls it as it calls the task board's.
//
// A mark names each message read and never moves the person's look at the session, which may hold words the page does not.
// A reply goes to the session as the person's own words, through sminos, whatever runs the session or does not; it reads
// the message it answers and no other ("Replying").
import { createHash } from 'node:crypto';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { summaryAnswers } from '@shared/owner/ask-summary';
import { clickTarget, linkPaths } from '@shared/files/named';
import { plainLine } from '@shared/owner/plain-line';
import { previewLine } from '@shared/owner/preview';
import { sheetOfSrc } from '@shared/ipc/schema/channel';
import { PAGE, spokeAt, unreadOf, wordOf, type FiledMessage, type InboxOverview, type MessageReplied, type MessageReply, type MessagesList, type MessagesMark, type MessagesOverview, type MessagesPage, type MessagesRead, type ToldMessage, type ToldReply } from '@shared/messages/model';
import { laneBQuestionOf } from '../channel/lane-b';
import type { SpokenEntry, ToldEntry } from '../channel/journal';
import type { Index } from '../index/index';
import { machineHome } from '@shared/machine/machine-home';
import type { SendOutcome } from '../peers/send';
import { findFile, type FileTrouble, type FoundFile } from './file';
import type { KeptReply } from './replies';

export interface MessagesService {
  overview(): MessagesOverview;
  filed(): InboxOverview; // the Inbox's: as the app files each session
  project(id: string, asked: { unread: boolean; before: string | null }): MessagesPage;
  /** The Inbox's list: of the places named (`InboxPlace.id`; null: all), the unread ones or the read ones, newest first. */
  list(asked: { projects: readonly string[] | null; of: 'unread' | 'read'; before: string | null }): MessagesList;
  read(mark: MessagesRead | MessagesMark): void;
  /** Sends the person's words to the session the message is of. Asked again under one key, it answers what became of the first. */
  reply(asked: MessageReply): Promise<MessageReplied>;
  open(session: string): boolean; // asks the app to show it; false where MAWS has no record of it
  // The file `path` names, where the message's own words link it by that path (as a press reads the link); 'gone' otherwise
  file(message: string, path: string): Promise<{ ok: true; file: FoundFile } | { ok: false; why: FileTrouble }>;
}

export interface MessagesDeps {
  index: Pick<Index, 'channel' | 'sessions' | 'projects' | 'replies' | 'transaction' | 'revision'>;
  show(appSessionId: AppSessionId): void;
  marked?(): void; // messages were marked read, or answered
  send?(session: string, text: string): Promise<SendOutcome>; // to an engine session of this Mac, as the person
  now?(): number;
}

// The Messages page asks one project at a time, and its answers do not name it
const unfiled = ({ project, ...message }: FiledMessage): ToldMessage => (void project, message);

interface Counted { entry: ToldEntry; record: SessionRecord | null; unread: boolean; place: string }
const FOLDER = 'folder:';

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
  nobody: 'MAWS does not know which session said this.',
  noWay: 'MAWS cannot reach sessions right now.',
  ended: 'This session has ended.',
  notRunning: 'This session is not running, and only opening it starts it.',
} as const;
const whyRefused = (words: string): string => (ENDED.test(words) ? WORDS.ended : / is not live \(/.test(words) ? WORDS.notRunning : words);

// What the session is given: which message is answered, by its time and its first words, and the person's own under it
const QUOTE_MAX = 240;
const two = (n: number) => String(n).padStart(2, '0');
export function replyWords({ at, kind, text }: Pick<SpokenEntry, 'at' | 'kind' | 'text'>, words: string): string {
  const said = new Date(at);
  const line = previewLine(text, QUOTE_MAX + 1) ?? '';
  const quote = plainLine(line.length > QUOTE_MAX ? `${line.slice(0, QUOTE_MAX)}…` : line);
  return `Reply to your ${kind === 'question' ? 'question' : 'message'} of ${said.getFullYear()}-${two(said.getMonth() + 1)}-${two(said.getDate())} ${two(said.getHours())}:${two(said.getMinutes())}:\n> ${quote}\n\n${words.trim()}`;
}

export function createMessagesService({ index, show, marked, send, now = Date.now }: MessagesDeps): MessagesService {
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
    const answered = new Set(told.flatMap((entry) => (entry.kind === 'answered' ? [questionOf(entry)] : [])));
    const sessions = recordsBy();
    const moved = new Map<SessionRecord, number>(); // a session's last sign: its transcript's, or here where that was not read yet
    for (const entry of told) {
      const record = entry.kind === 'answered' ? null : sessions(entry);
      if (record !== null) moved.set(record, Math.max(entry.at, moved.get(record) ?? index.sessions.movedAt(record.appId) ?? 0));
    }
    const known = new Set(index.projects.list({ includeHidden: true }).flatMap((project) => project.org?.smnsId ?? []));
    const placeOf = (entry: ToldEntry, record: SessionRecord | null) => (known.has(entry.project) || record === null || record.projectId === null ? entry.project : `${FOLDER}${record.projectId}`);
    const rules = new Map([...moved].map(([record, movedAt]) => [record, unreadOf(record, movedAt, at, beforeReply(record))]));
    const entries = told.flatMap<Counted>((entry) => {
      if (entry.kind === 'answered') return [];
      const record = sessions(entry);
      if (record === null) return [{ entry, record, unread: false, place: placeOf(entry, record) }]; // no record to keep a mark on yet: the next read has one
      const question = entry.kind === 'question' ? questionOf(entry) : null;
      return [{ entry, record, place: placeOf(entry, record), unread: rules.get(record)!({ key: keyOf(entry), kind: entry.kind, at: entry.at, answered: question !== null && answered.has(question) }) }];
    });
    return { told, entries };
  }

  // When the person had spoken to the session before the reply that is its newest prompt; null where that prompt is no
  // reply. One whose id is not known, on its way or never answered for, is taken for the first prompt that follows it.
  function beforeReply({ person, engineSessionId }: SessionRecord): number | null {
    if (person?.promptSent === undefined) return null;
    const { promptSent, promptAt } = person;
    const replies = index.replies.all();
    const reply = replies.find(({ sentId }) => sentId === promptSent) ?? replies.findLast(({ sentId, session, at }) => sentId === null && session === engineSessionId && at <= Date.parse(promptAt ?? ''));
    return reply?.metBefore ?? null;
  }

  // As a list shows it. One held was given to the session once that ran again
  const shown = ({ key, at, text, state, why }: KeptReply, record: SessionRecord | null): ToldReply => {
    const now = state === 'sending' && !going.has(key) ? 'unsure' : state === 'held' && record !== null && (index.sessions.movedAt(record.appId) ?? 0) > at ? 'sent' : state;
    return { key, at: new Date(at).toISOString(), text, state: now, why: now === 'held' ? why : null };
  };
  function repliesBy(): (entry: Pick<ToldEntry, 'src' | 'call'>, record: SessionRecord | null) => ToldReply[] {
    const by = new Map<string, KeptReply[]>();
    for (const reply of index.replies.all()) by.set(reply.message, [...(by.get(reply.message) ?? []), reply]);
    return (entry, record) => (by.get(keyOf(entry)) ?? []).map((reply) => shown(reply, record));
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
      say(id, `${entry.id} ${owed ? 1 : 0} ${record?.appId ?? ''} ${record?.title.text ?? ''}${replies(entry, record).map(({ key, state }) => ` ${key} ${state}`).join('')}`);
      if (owed) unread.set(id, (unread.get(id) ?? 0) + 1);
    }
    const named = names(new Map([...last].map(([id, { record }]) => [id, record])));
    return {
      projects: [...last].map(([id, { entry }]) => [id, entry.at] as const).sort(([, a], [, b]) => b - a).map(([id, at]) => ({ id, name: named.get(id) ?? null, unread: unread.get(id) ?? 0, lastAt: new Date(at).toISOString(), stamp: `${at} ${hashes.get(id)?.digest('base64url') ?? ''}` })),
    };
  }

  async function sent({ key, message, text }: MessageReply): Promise<MessageReplied> {
    const entry = index.channel.spoken([Number(message)])[0];
    if (entry === undefined) return { ok: false, why: WORDS.gone };
    const record = recordsBy()(entry);
    const session = record?.engineSessionId ?? entry.engineSessionId;
    if (session === null) return { ok: false, why: WORDS.nobody };
    if (send === undefined) return { ok: false, why: WORDS.noWay };
    const reply: KeptReply = { key, message: keyOf(entry), session, text: text.trim(), at: now(), state: 'sending', why: null, sentId: null, metBefore: Math.max(0, record === null ? 0 : spokeAt(record.person, beforeReply(record))) };
    index.replies.add(reply);
    const { outcome, words, id } = await send(session, replyWords(entry, text)).catch((): SendOutcome => ({ outcome: 'unknown', words: '', id: null }));
    if (outcome === 'refused') {
      index.replies.drop(key);
      return { ok: false, why: whyRefused(words) };
    }
    const settled = { state: outcome === 'pending' ? ('sent' as const) : outcome === 'held' ? ('held' as const) : ('unsure' as const), why: outcome === 'held' ? words : null, sentId: id };
    index.replies.settle(key, settled);
    service.read({ ids: [message] });
    marked?.();
    return { ok: true, reply: shown({ ...reply, ...settled }, record) };
  }

  const service: MessagesService = {
    overview: () => overviewBy(({ entry }) => entry.project),
    filed: () => ({ projects: overviewBy(({ place }) => place).projects.map((project) => ({ ...project, folder: project.id.startsWith(FOLDER) ? (project.id.slice(FOLDER.length) as ProjectId) : null })) }),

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

    list({ projects, of, before }) {
      const wanted = projects === null ? null : new Set(projects);
      const asked = counted().entries.filter(({ place }) => wanted === null || wanted.has(place)).reverse(); // newest first
      const from = before === null ? 0 : asked.findIndex(({ entry }) => entry.id === Number(before)) + 1;
      if (before !== null && from === 0) return { messages: [], more: false }; // let go since, with all before it
      const rest = asked.slice(from).filter(({ unread }) => unread === (of === 'unread'));
      const places = new Map(rest.slice(0, PAGE).map(({ entry, place }) => [entry.id, place]));
      const ids = [...places.keys()];
      return { messages: messagesOf(index.channel.spoken(ids), new Set(of === 'unread' ? ids : [])).map((message) => ({ ...message, project: places.get(Number(message.id)) ?? message.project })), more: rest.length > PAGE };
    },

    read(mark) {
      const named = 'ids' in mark ? new Set(mark.ids.map(Number)) : null;
      const through = 'projects' in mark ? new Map(mark.projects.map(({ id, through }) => [id, Date.parse(through)])) : null;
      const until = 'through' in mark ? Date.parse(mark.through) : 0;
      const wanted = ({ entry, place }: Counted): boolean =>
        through !== null ? entry.at <= (through.get(place) ?? Number.NEGATIVE_INFINITY) : (!('project' in mark) || entry.project === mark.project) && (named === null ? entry.at <= until : named.has(entry.id));
      const { entries } = counted();
      const read = new Map<SessionRecord, string[]>();
      for (const each of entries) {
        const { entry, record, unread } = each;
        if (unread && record !== null && wanted(each)) read.set(record, [...(read.get(record) ?? []), keyOf(entry)]);
      }
      if (read.size === 0) return;
      const since = new Map([...read.keys()].map((record) => [record, new Set<string>()])); // said since the person's last prompt, which itself reads all before it
      const rest = new Map([...read.keys()].map((record) => [record, new Set<string>()])); // the replies of which a message is still unread
      for (const { entry, record, unread } of entries) {
        if (record === null || !read.has(record)) continue;
        const key = keyOf(entry);
        if (entry.at > spokeAt(record.person, beforeReply(record))) since.get(record)!.add(key).add(wordOf(key));
        if (unread && !read.get(record)!.includes(key)) rest.get(record)!.add(wordOf(key));
      }
      // The app knows a reply whole: it is read there once each message in it is
      for (const [record, keys] of read) keys.push(...keys.map(wordOf).filter((word) => !rest.get(record)!.has(word)));
      index.transaction(() => {
        for (const [record, ids] of read) index.sessions.readAhead(record.appId, ids, (id) => since.get(record)!.has(id));
      });
      marked?.();
    },

    reply(asked) {
      const { key } = asked;
      const kept = index.replies.all().find((reply) => reply.key === key);
      const known = going.get(key) ?? (kept === undefined ? undefined : Promise.resolve({ ok: true as const, reply: shown(kept, null) }));
      if (known !== undefined) return known;
      const answer = sent(asked).finally(() => going.delete(key));
      going.set(key, answer);
      return answer;
    },

    open(session) {
      const record = index.sessions.get(session as AppSessionId);
      if (record === null) return false;
      show(record.appId);
      return true;
    },

    async file(message, path) {
      const words = index.channel.spoken([Number(message)])[0]?.text;
      const linked = clickTarget(path, null, null); // as `linkPaths` gives each: lexically normal, a `~` as it was written
      if (words === undefined || !linkPaths(words).includes(linked)) return { ok: false, why: 'gone' };
      const target = clickTarget(linked, null, machineHome());
      return target.startsWith('/') ? findFile(target) : { ok: false, why: 'gone' };
    },
  };
  return service;
}
