// The Messages page's store (docs/doperpowers/specs/2026-12-24-messages-page-design.md). The tab is the reader's clock:
// while Messages is on screen, the connection open and the document visible it reads the overview every few seconds, and
// the project on screen again only when the overview says it moved (`stamp`).
//
// What is on screen keeps its place: a message read, here or in the app, stays where it was and shows itself read, until
// the project or its filter is chosen again. Marks go out together a moment after the reading, and those that did
// not arrive go again before the overview is next read.
import type { MessageFile, MessagesOverview, MessagesPage, MessagesProject, MessagesRead, ToldMessage } from '@shared/messages/model';
import { markHere, READ_MAX, readHere } from '@shared/messages/model';
import type { Filter, MessagesActs, ShownProject } from '../../../../src/renderer/src/messages/MessagesView';
import { createReplyDesk, withReply, type ReplyDesk } from '../../../../src/renderer/src/messages/reply-desk';
import type { MessagesAnswer, MessagesApi } from '../api';

export const MESSAGES_EVERY_MS = 5_000;
export const MARK_AFTER_MS = 600;
export const AGAIN_MS = 1_000; // a read that did not arrive is made again after this, and said only if that one does not either

export interface MessagesState {
  projects: MessagesProject[] | null;
  trouble: 'unavailable' | 'failed' | null; // the last read was not had; what is on screen stays
  shown: ShownProject | null;
  closedApp: string | null; // the message whose session could not be shown, MAWS not being open
}

export interface MessagesStore extends MessagesActs {
  replies: ReplyDesk; // the replies being written, kept whatever is on screen
  state(): MessagesState;
  subscribe(listener: () => void): () => void;
  opened(): void; // the connection is open: a first one, or back from a loss
  ended(): void;
  reset(): void; // the pairing ended or changed
  show(place: { project: string | null } | null): void;
  openSession(message: ToldMessage): void;
  openFile(message: string, path: string): Promise<MessageFile>; // a file the message links
}

const newestFirst = (a: ToldMessage, b: ToldMessage) => Date.parse(b.at) - Date.parse(a.at) || Number(b.id) - Number(a.id);

/** The messages on screen with the newest page read over them: what is there keeps its place, and one no longer unread says so. */
export function merged(held: readonly ToldMessage[], page: MessagesPage, filter: Filter): ToldMessage[] {
  const read = new Map(page.messages.map((message) => [message.id, message]));
  const oldest = page.messages.at(-1);
  const top = held[0]; // held as they are drawn, the newest first
  if (page.more && top !== undefined && oldest !== undefined && newestFirst(oldest, top) < 0) return page.messages; // more came than one page holds: those between are not known
  const kept = held.filter((message) => !read.has(message.id)).map((message) => {
    // in the page's reach and not in it, of the unread ones: it was read
    const covered = !page.more || (oldest !== undefined && newestFirst(message, oldest) < 0);
    return filter === 'unread' && covered && message.unread ? { ...message, unread: false } : message;
  });
  return [...page.messages, ...kept].sort(newestFirst);
}

export function createMessagesStore({ api, visible = () => document.visibilityState === 'visible' }: { api: MessagesApi; visible?(): boolean }): MessagesStore {
  const listeners = new Set<() => void>();
  const EMPTY: MessagesState = { projects: null, trouble: null, shown: null, closedApp: null };
  let state = EMPTY;
  let live = false;
  let place: { project: string | null } | null = null;
  let era = 0; // moved by a reset and by each project or filter shown: an answer asked for before it is dropped
  let stamp: string | null = null; // what the project on screen was last read at
  let wanted: Filter | null = null; // the filter the person chose for the project on screen
  let timer: ReturnType<typeof setInterval> | null = null;
  let reading = false;
  let again: ReturnType<typeof setTimeout> | null = null; // set by the first miss, until a read arrives
  const marked = new Set<string>(); // read in this tab, whatever an answer on its way says
  let owed: { project: string; ids: Set<string> } | null = null;
  let marking: ReturnType<typeof setTimeout> | null = null;
  const replies = createReplyDesk(api.reply, (id, reply) => {
    marked.add(id);
    const { shown } = state;
    if (shown?.messages == null) return;
    set({ shown: { ...shown, messages: shown.messages.map((message) => (message.id === id ? withReply(message, reply) : message)) } });
  });
  let failed: MessagesRead[] = []; // marks that did not arrive: sent again, one after another, at each read of the overview

  const set = (next: Partial<MessagesState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const asRead = (page: MessagesPage): MessagesPage => ({ ...page, messages: page.messages.map((message) => (readHere(marked, message) ? { ...message, unread: false } : message)) });
  const trouble = (answer: Extract<MessagesAnswer<unknown>, { ok: false }>) => void (answer.why !== 'unproven' && set({ trouble: answer.why }));
  // One miss is no trouble: a request cut off as the tab came back, or as the daemon was restarted
  function missed(answer: Extract<MessagesAnswer<unknown>, { ok: false }>): void {
    if (again !== null) return trouble(answer);
    again = setTimeout(() => void read(), AGAIN_MS);
  }
  function arrived(): void {
    if (again !== null) clearTimeout(again);
    again = null;
  }
  const on = () => live && place !== null;

  function tick(): void {
    if (on() && timer === null) timer = setInterval(() => void read(), MESSAGES_EVERY_MS);
    else if (!on() && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  async function read(): Promise<void> {
    if (!on() || !visible() || reading) return;
    reading = true;
    const at = era;
    try {
      while (failed.length > 0 && (await mark(failed[0]!))) failed = failed.slice(1);
      const answer = await api.messages();
      if (at !== era) return;
      if (!answer.ok) return missed(answer);
      await took(answer.read);
    } finally {
      reading = false;
      if (at !== era) void read(); // another place was shown meanwhile
    }
  }

  async function took(overview: MessagesOverview): Promise<void> {
    set({ projects: overview.projects, trouble: null });
    const id = place?.project;
    const project = overview.projects.find((each) => each.id === id);
    if (!id) return arrived();
    if (project === undefined) return arrived(), set({ shown: { id, filter: 'all', messages: [], more: false, loading: false, fresh: new Set() } });
    if (project.stamp === stamp && state.shown?.id === id) return arrived();
    const at = era;
    const filter = state.shown?.id === id ? state.shown.filter : (wanted ?? (project.unread > 0 ? 'unread' : 'all'));
    if (state.shown?.id !== id) set({ shown: { id, filter, messages: null, more: false, loading: false, fresh: new Set() } });
    const answer = await api.project(id, { unread: filter === 'unread', before: null });
    if (at !== era || state.shown?.id !== id) return;
    if (!answer.ok) return missed(answer);
    arrived();
    stamp = project.stamp;
    const { shown } = state;
    const page = asRead(answer.read);
    replies.arrived(page.messages);
    const messages = merged(shown.messages ?? [], page, filter);
    // the older ones on screen keep the word of the page that read them, unless they were let go
    const more = shown.messages === null || shown.messages.length === 0 || messages.length === page.messages.length ? page.more : shown.more;
    set({ shown: { ...shown, messages, more, fresh: new Set([...shown.fresh, ...page.messages.filter((message) => message.unread).map((message) => message.id)]) } });
  }

  function fresh(): void {
    era += 1;
    stamp = null;
    marked.clear();
    set({ shown: null, closedApp: null });
    void read();
  }

  // The marks waiting go out as one
  async function flush(): Promise<void> {
    if (marking !== null) clearTimeout(marking);
    marking = null;
    if (owed === null || !live) return;
    const { project, ids } = owed;
    owed = null;
    const all = [...ids];
    for (let from = 0; from < all.length; from += READ_MAX) await send({ project, ids: all.slice(from, from + READ_MAX) });
  }

  async function send(read: MessagesRead): Promise<void> {
    if (!(await mark(read))) failed = [...failed, read];
  }

  async function mark(read: MessagesRead): Promise<boolean> {
    const at = era;
    const answer = await api.read(read);
    if (answer.ok && at === era) set({ projects: answer.read.projects }); // its stamp is not taken: the project is read again at the next tick
    return answer.ok;
  }

  function owe(project: string, ids: readonly string[]): void {
    if (owed !== null && owed.project !== project) void flush();
    owed = { project, ids: new Set([...(owed?.project === project ? owed.ids : []), ...ids]) };
    marking ??= setTimeout(() => void flush(), MARK_AFTER_MS);
  }

  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => void (visible() ? read() : flush()));

  return {
    replies,
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    opened() {
      live = true;
      tick();
      if (owed !== null) void flush();
      void read();
    },
    ended() {
      live = false;
      arrived();
      tick();
    },
    reset() {
      era += 1;
      stamp = null;
      wanted = null;
      owed = null;
      failed = [];
      marked.clear();
      replies.clear();
      set(EMPTY);
      void read();
    },
    show(next) {
      const before = place;
      place = next;
      tick();
      if (before?.project !== next?.project) {
        void flush();
        wanted = null;
        fresh();
      } else if (before === null) void read();
    },
    choose(filter) {
      wanted = filter;
      void flush().then(fresh); // the marks first, so what was just read is not among the unread again
    },
    older() {
      const { shown } = state;
      const last = shown?.messages?.at(-1);
      if (!shown || shown.loading || !shown.more || last === undefined) return;
      const at = era;
      set({ shown: { ...shown, loading: true } });
      void api.project(shown.id, { unread: shown.filter === 'unread', before: last.id }).then((answer) => {
        if (at !== era || state.shown === null) return;
        const now = state.shown;
        if (!answer.ok) {
          set({ shown: { ...now, loading: false } });
          return trouble(answer);
        }
        const page = asRead(answer.read);
        const held = new Set(now.messages?.map((message) => message.id));
        const messages = [...(now.messages ?? []), ...page.messages.filter((message) => !held.has(message.id))].sort(newestFirst);
        set({ shown: { ...now, messages, more: page.more, loading: false, fresh: new Set([...now.fresh, ...page.messages.filter((message) => message.unread).map((message) => message.id)]) } });
      });
    },
    seen(ids) {
      const { shown } = state;
      if (shown?.messages == null || ids.length === 0) return;
      const now = new Set(ids);
      for (const message of shown.messages) if (now.has(message.id)) markHere(marked, message);
      set({ shown: { ...shown, messages: shown.messages.map((message) => (now.has(message.id) ? { ...message, unread: false } : message)) } });
      owe(shown.id, ids);
    },
    readAll() {
      const { shown, projects } = state;
      const project = projects?.find((each) => each.id === shown?.id);
      if (!shown || project === undefined) return;
      const messages = shown.messages?.map((message) => {
        if (Date.parse(message.at) > Date.parse(project.lastAt)) return message; // came since the list was read
        markHere(marked, message);
        return { ...message, unread: false };
      });
      set({ shown: { ...shown, messages: messages ?? null } });
      void send({ project: shown.id, through: project.lastAt });
    },
    openFile: (message, path) => api.file(message, path),
    openSession(message) {
      const { app } = message.session;
      if (app === null) return set({ closedApp: message.id });
      set({ closedApp: null });
      const at = era;
      void api.open(app).then((opened) => at === era && !opened && set({ closedApp: message.id }));
    },
  };
}
