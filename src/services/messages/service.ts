// The Messages page's service (docs/doperpowers/specs/2026-12-24-messages-page-design.md): what this Mac's sessions told
// the person, by project, from the project channel's journal, and the one read state the page shares with the app, the
// session record's. In process alone: the page server calls it as it calls the task board's.
//
// A mark names each message read and never moves the person's look at the session, which may hold words the page does not.
import { createHash } from 'node:crypto';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { summaryAnswers } from '@shared/owner/ask-summary';
import { clickTarget, linkPaths } from '@shared/files/named';
import { sheetOfSrc } from '@shared/ipc/schema/channel';
import { PAGE, unreadOf, wordOf, type MessagesOverview, type MessagesPage, type MessagesRead, type ToldMessage } from '@shared/messages/model';
import { laneBQuestionOf } from '../channel/lane-b';
import type { SpokenEntry, ToldEntry } from '../channel/journal';
import type { Index } from '../index/index';
import { machineHome } from '@shared/machine/machine-home';
import { openFile, type FileTrouble, type OpenedFile } from './file';

export interface MessagesService {
  overview(): MessagesOverview;
  project(id: string, asked: { unread: boolean; before: string | null }): MessagesPage;
  read(mark: MessagesRead): void;
  open(session: string): boolean; // asks the app to show it; false where MAWS has no record of it
  // The file `path` names, where the message's own words link it by that path (as a press reads the link); 'gone' otherwise
  file(message: string, path: string): Promise<{ ok: true; file: OpenedFile } | { ok: false; why: FileTrouble }>;
}

export interface MessagesDeps {
  index: Pick<Index, 'channel' | 'sessions' | 'projects' | 'transaction' | 'revision'>;
  show(appSessionId: AppSessionId): void;
  now?(): number;
}

interface Counted { entry: ToldEntry; record: SessionRecord | null; unread: boolean }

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

export function createMessagesService({ index, show, now = Date.now }: MessagesDeps): MessagesService {
  let kept: ({ key: string } & ReturnType<typeof count>) | null = null;
  let journal: { key: string; told: ToldEntry[] } | null = null;

  // Each entry kept, with its session's record and whether it is unread, read again once the journal or the index moved, and
  // each minute, since time alone puts a silent session away. The index moves with every working session, so an open page
  // counts again at each poll; the journal's thousands of entries are read again only when it moved.
  function counted() {
    const at = now();
    const journalKey = `${index.channel.newest()} ${Math.floor(at / 60_000)}`;
    if (journal?.key !== journalKey) journal = { key: journalKey, told: index.channel.told(at) };
    const key = `${journalKey} ${index.revision}`;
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
    const rules = new Map([...moved].map(([record, movedAt]) => [record, unreadOf(record, movedAt, at)]));
    const entries = told.flatMap<Counted>((entry) => {
      if (entry.kind === 'answered') return [];
      const record = sessions(entry);
      if (record === null) return [{ entry, record, unread: false }]; // no record to keep a mark on yet: the next read has one
      const question = entry.kind === 'question' ? questionOf(entry) : null;
      return [{ entry, record, unread: rules.get(record)!({ key: keyOf(entry), kind: entry.kind, at: entry.at, answered: question !== null && answered.has(question) }) }];
    });
    return { told, entries };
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

  function messagesOf(spoken: readonly SpokenEntry[], unread: ReadonlySet<number>): ToldMessage[] {
    if (spoken.length === 0) return [];
    const sessions = recordsBy();
    const questions = spoken.filter((entry) => entry.kind === 'question');
    const answers = new Map<string, string>();
    if (questions.length > 0)
      for (const entry of index.channel.answersSince(spoken[0]!.project, Math.min(...questions.map(({ at }) => at)))) {
        const question = questionOf(entry);
        if (question !== null && !answers.has(question)) answers.set(question, entry.text);
      }
    return spoken.map((entry) => {
      const record = sessions(entry);
      const question = entry.kind === 'question' ? questionOf(entry) : null;
      const told = question === null ? undefined : answers.get(question);
      const answer = told === undefined ? null : answerText(told, entry.text);
      return {
        id: String(entry.id),
        kind: entry.kind === 'question' ? 'question' : 'message',
        session: { id: entry.engineSessionId ?? entry.appSessionId ?? '-', app: record?.appId ?? null, title: record?.title.text ?? '' },
        at: new Date(entry.at).toISOString(),
        text: entry.text,
        choices: entry.choices,
        unread: unread.has(entry.id),
        answer,
        open: question === null || answer !== null ? null : sheetOfSrc(entry.src) === null ? 'session' : 'sheet',
      };
    });
  }

  return {
    overview() {
      const { told, entries } = counted();
      const hashes = new Map<string, ReturnType<typeof createHash>>();
      const unread = new Map<string, number>();
      const say = (project: string, words: string) => {
        if (!hashes.has(project)) hashes.set(project, createHash('sha1'));
        hashes.get(project)!.update(`${words}\n`);
      };
      for (const { project, id, kind } of told) if (kind === 'answered') say(project, `${id}`);
      for (const { entry, record, unread: owed } of entries) {
        say(entry.project, `${entry.id} ${owed ? 1 : 0} ${record?.appId ?? ''} ${record?.title.text ?? ''}`);
        if (owed) unread.set(entry.project, (unread.get(entry.project) ?? 0) + 1);
      }
      const last = new Map(entries.map(({ entry }) => [entry.project, entry.at])); // oldest first: the newest stays
      const named = names(new Map(entries.map(({ entry, record }) => [entry.project, record])));
      return {
        projects: [...last].sort(([, a], [, b]) => b - a).map(([project, at]) => ({ id: project, name: named.get(project) ?? null, unread: unread.get(project) ?? 0, lastAt: new Date(at).toISOString(), stamp: `${at} ${hashes.get(project)?.digest('base64url') ?? ''}` })),
      };
    },

    project(id, { unread: only, before }) {
      const owed = counted().entries.filter(({ entry, unread }) => unread && entry.project === id);
      const unread = new Set(owed.map(({ entry }) => entry.id));
      const cursor = before === null ? null : Number(before);
      if (!only) {
        const spoken = index.channel.tellings(id, { before: cursor, limit: PAGE + 1 }, now());
        return { messages: messagesOf(spoken.slice(0, PAGE), unread), more: spoken.length > PAGE };
      }
      const newest = owed.map(({ entry }) => entry).sort((a, b) => b.at - a.at || b.id - a.id);
      const from = cursor === null ? null : index.channel.spoken([cursor])[0];
      const rest = cursor === null ? newest : from === undefined ? [] : newest.filter((entry) => entry.at < from!.at || (entry.at === from!.at && entry.id < from!.id));
      return { messages: messagesOf(index.channel.spoken(rest.slice(0, PAGE).map((entry) => entry.id)), unread), more: rest.length > PAGE };
    },

    read(mark) {
      const named = 'ids' in mark ? new Set(mark.ids.map(Number)) : null;
      const through = 'through' in mark ? Date.parse(mark.through) : 0;
      const { entries } = counted();
      const read = new Map<SessionRecord, string[]>();
      for (const { entry, record, unread } of entries)
        if (unread && record !== null && entry.project === mark.project && (named === null ? entry.at <= through : named.has(entry.id))) read.set(record, [...(read.get(record) ?? []), keyOf(entry)]);
      if (read.size === 0) return;
      const since = new Map([...read.keys()].map((record) => [record, new Set<string>()])); // said since the person's last prompt, which itself reads all before it
      const rest = new Map([...read.keys()].map((record) => [record, new Set<string>()])); // the replies of which a message is still unread
      for (const { entry, record, unread } of entries) {
        if (record === null || !read.has(record)) continue;
        const key = keyOf(entry);
        if (!(entry.at <= Date.parse(record.person?.promptAt ?? ''))) since.get(record)!.add(key).add(wordOf(key));
        if (unread && !read.get(record)!.includes(key)) rest.get(record)!.add(wordOf(key));
      }
      // The app knows a reply whole: it is read there once each message in it is
      for (const [record, keys] of read) keys.push(...keys.map(wordOf).filter((word) => !rest.get(record)!.has(word)));
      index.transaction(() => {
        for (const [record, ids] of read) index.sessions.readAhead(record.appId, ids, (id) => since.get(record)!.has(id));
      });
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
      return target.startsWith('/') ? openFile(target) : { ok: false, why: 'gone' };
    },
  };
}
