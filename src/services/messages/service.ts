// The Messages page's service (docs/doperpowers/specs/2026-12-24-messages-page-design.md): what this Mac's sessions told
// the person, by project, from the project channel's journal, and the one read state the page shares with the app, the
// session record's. In process alone: the page server calls it as it calls the task board's.
//
// A mark moves the person's look (`lastSeen`) only once nothing the page holds of the session is left unread, and then to
// that newest message's time, never to now; until then what was read is kept beside it (`readAhead`).
import { createHash } from 'node:crypto';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { sheetOfSrc } from '@shared/ipc/schema/channel';
import { PAGE, UNREAD_MS, unreadOf, type MessagesOverview, type MessagesPage, type MessagesRead, type ToldMessage } from '@shared/messages/model';
import { lastWord } from '@shared/triage/facts';
import type { SpokenEntry, ToldEntry } from '../channel/journal';
import type { Index } from '../index/index';

export interface MessagesService {
  overview(): MessagesOverview;
  project(id: string, asked: { unread: boolean; before: string | null }): MessagesPage;
  read(mark: MessagesRead): void;
  open(session: string): boolean; // asks the app to show it; false where MAWS has no record of it
}

export interface MessagesDeps {
  index: Pick<Index, 'channel' | 'sessions' | 'projects' | 'transaction'>;
  show(appSessionId: AppSessionId): void;
  now?(): number;
}

// What an answer names its question by: the sheet's own question, else the call that asked; null for one kept before calls were
const questionOf = ({ src, call }: Pick<ToldEntry, 'src' | 'call'>): string | null => {
  const sheet = sheetOfSrc(src);
  return sheet === null ? call : `sheet ${sheet.engineSessionId} ${sheet.id}`;
};
const keyOf = ({ src, call }: Pick<ToldEntry, 'src' | 'call'>): string => call ?? src;

// The ask tool's result around the person's answer: `The user answered: "<question>"="<answer>", …. Read the answers …`
const FRAMED = /^The user answered: ([\s\S]*?)\.? Read the answers carefully[\s\S]*$/;
const answerText = (text: string): string => FRAMED.exec(text)?.[1] ?? text;

export function createMessagesService({ index, show, now = Date.now }: MessagesDeps): MessagesService {
  // One pass over the days a message can be unread in: each entry with its session's record and whether it is unread
  function counted() {
    const at = now();
    const told = index.channel.toldSince(at - UNREAD_MS);
    const answered = new Set(told.flatMap((entry) => (entry.kind === 'answered' ? [questionOf(entry)] : [])));
    const sessions = recordsBy();
    const rules = new Map<SessionRecord, ReturnType<typeof unreadOf>>();
    const entries = told.flatMap((entry) => {
      if (entry.kind === 'answered') return [];
      const record = sessions(entry);
      if (record === null) return [{ entry, record, unread: false }]; // no record to keep a mark on yet: the next read has one
      const rule = rules.get(record) ?? unreadOf(record, at);
      rules.set(record, rule);
      const question = entry.kind === 'question' ? questionOf(entry) : null;
      return [{ entry, record, unread: rule({ key: keyOf(entry), kind: entry.kind, at: entry.at, answered: question !== null && answered.has(question) }) }];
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

  // The app's name for each of sminos's projects: a listed folder's before a hidden one's
  function names(): Map<string, string> {
    const found = new Map<string, string>();
    for (const listed of [true, false])
      for (const project of index.projects.list({ includeHidden: true })) {
        const id = project.org?.smnsId;
        if (id && (project.hidden !== true) === listed && !found.has(id)) found.set(id, project.org!.name);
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
        if (question !== null && !answers.has(question)) answers.set(question, answerText(entry.text));
      }
    return spoken.map((entry) => {
      const record = sessions(entry);
      const question = entry.kind === 'question' ? questionOf(entry) : null;
      const answer = question === null ? null : (answers.get(question) ?? null);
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
      const named = names();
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
      const projects = index.channel.lastTold(now()).sort((a, b) => b.at - a.at);
      return {
        projects: projects.map(({ project, at }) => ({ id: project, name: named.get(project) ?? null, unread: unread.get(project) ?? 0, lastAt: new Date(at).toISOString(), stamp: `${at} ${hashes.get(project)?.digest('base64url') ?? ''}` })),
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
      index.transaction(() => {
        const { entries } = counted();
        const named = 'ids' in mark ? new Set(mark.ids.map(Number)) : null;
        const through = 'through' in mark ? Date.parse(mark.through) : 0;
        const isRead = ({ entry }: (typeof entries)[number]) => entry.project === mark.project && (named === null ? entry.at <= through : named.has(entry.id));
        const bySession = new Map<SessionRecord, typeof entries>();
        for (const each of entries) if (each.unread && each.record !== null) bySession.set(each.record, [...(bySession.get(each.record) ?? []), each]);
        for (const [record, owed] of bySession) {
          const read = owed.filter(isRead);
          if (read.length === 0) continue;
          if (read.length < owed.length) {
            index.sessions.readAhead(record.appId, read.map(({ entry }) => keyOf(entry)));
            continue;
          }
          // all the page holds of it: the look goes to the newest of it, and the session stays unread in the app where it
          // said something since that is not here (a turn's own last words)
          const at = Math.max(...entries.filter((each) => each.record === record).map(({ entry }) => entry.at));
          const word = lastWord(record.person)?.at;
          index.sessions.seenUpTo(record.appId, new Date(at).toISOString(), record.unread && word !== undefined && Date.parse(word) > at);
        }
      });
    },

    open(session) {
      const record = index.sessions.get(session as AppSessionId);
      if (record === null) return false;
      show(record.appId);
      return true;
    },
  };
}
