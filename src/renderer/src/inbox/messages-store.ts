// The window's store of what this Mac's sessions told the person (docs/doperpowers/specs/2026-12-25-inbox-design.md), over
// `messages.*`: the counts, which the sidebar's row draws all the time, and one list for each place that shows one, of all
// that a project's sessions said or of a part of it, members of teams or the others (`Part`).
//
// The counts are read again when a message was marked, wherever it was marked, when a session on screen was looked at, and
// every so often besides, since a message that is told says nothing to a window; never while the window is hidden. The
// state is replaced only where an answer differs, so nothing draws for an answer that says the same.
//
// A list keeps what is on screen where it is: a message read, here or on the Messages page, stays among the unread ones it
// came with and shows itself read, until the list is opened anew. The marks go out together a moment after the reading,
// from this store and not from the list, so a list left at once loses none; those that did not arrive go again. Only a
// session that joins a team or leaves one moves: its messages go from the one part to the other, as far as either reached.
import { create, createStore, type StoreApi } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { bareOf, isAddress } from '@shared/machine/address';
import { markHere, READ_MAX, readHere, type ToldReply, type FiledMessage, type InboxOverview, type InboxPlace, type MessagesList, type MessagesMark, type MessagesWithin } from '@shared/messages/model';
import { createReplyDesk, withReply } from '../messages/reply-desk';
import { sameValue } from '../stores/same';
import { useShownHolds } from '../triage/shown';
import { idOf } from '../triage/store';

export const EVERY_MS = { listed: 5_000, counted: 10_000 } as const; // while a list is on screen, and else
export const SOON_MS = 400;
export const LOOKED_MS = 1_500;
export const MARK_AFTER_MS = 600;

export interface UnreadBy { id: AppSessionId; project: string; unread: number }
export interface InboxMessages {
  projects: readonly InboxPlace[] | null; // null until the first answer
  sessions: ReadonlyMap<AppSessionId, number>; // how many are unread of each that has one
  by: readonly UnreadBy[] | null; // the same by project too; null where the service does not tell, and then no list can be parted
  trouble: boolean; // the last read was not had; what is known stays
}
export const useInboxMessages = create<InboxMessages>()(() => ({ projects: null, sessions: new Map(), by: null, trouble: false }));
export const unreadIn = (projects: readonly InboxPlace[] | null): number => (projects ?? []).reduce((n, project) => n + project.unread, 0);

type Ids = readonly string[] | null; // the places asked for; null, every one

/** The messages of these sessions alone (`listed`), or of every other; null, everyone's. */
export type Part = { sessions: readonly AppSessionId[]; listed: boolean } | null;
const withinOf = (part: Part): MessagesWithin | undefined => (part === null || (part.sessions.length === 0 && !part.listed) ? undefined : { sessions: part.sessions.map((id) => bareOf(id)), listed: part.listed });
const isOf = (within: MessagesWithin | undefined): ((message: FiledMessage) => boolean) => {
  if (within === undefined) return () => true;
  const sessions = new Set(within.sessions);
  return ({ session: { app } }) => (app !== null && sessions.has(isAddress(app) ? bareOf(app) : app)) === within.listed;
};

export interface ListState {
  unread: readonly FiledMessage[] | null; // drawn whole: those not read when they came, newest first
  read: readonly FiledMessage[] | null; // the rest, once every unread one is here
  more: boolean; // older ones remain
  loading: boolean;
  trouble: boolean;
}
export interface MessageList extends StoreApi<ListState> {
  older(): void;
  seen(ids: readonly string[]): void;
  among(part: Part): void; // who is in it from now on
  hold(): () => void; // reads it until the returned function is called
}

interface Controller {
  client: MawsBridge;
  mark(mark: MessagesMark): void;
  owe(ids: readonly string[]): void;
}
let controller: Controller | null = null;
interface Listed { ids: Ids; refresh(): void; readThrough(through: ReadonlyMap<string, number>, within: MessagesWithin | undefined): void; replied(id: string, reply: ToldReply): void }
const lists = new Set<Listed>();
const marked = new Set<string>(); // read in this window, whatever an answer on its way says

/** The replies being written, by message, for as long as the window follows the service. */
export const inboxReplies = createReplyDesk(
  async (asked) => {
    const result = await controller?.client.invoke('messages.reply', asked).catch(() => null);
    return result?.ok === true ? result.value : 'unsure';
  },
  (id, reply) => {
    marked.add(id);
    for (const list of lists) list.replied(id, reply);
  },
);

const newestFirst = (a: FiledMessage, b: FiledMessage) => Date.parse(b.at) - Date.parse(a.at) || Number(b.id) - Number(a.id);
const stampOf = (ids: Ids): string => (useInboxMessages.getState().projects ?? []).flatMap((project) => (ids === null || ids.includes(project.id) ? [`${project.id} ${project.stamp}`] : [])).sort().join('\n');

/** The unread ones on screen with the newest page read over them: what is there keeps its place, and one read meanwhile says so. */
export function overUnread(held: readonly FiledMessage[], page: MessagesList): FiledMessage[] {
  const now = new Map(page.messages.map((message) => [message.id, message]));
  const oldest = page.messages.at(-1);
  const kept = held.filter((message) => !now.has(message.id)).map((message) => {
    const covered = !page.more || (oldest !== undefined && newestFirst(message, oldest) < 0); // in the page's reach and not in it: it was read
    return covered && message.unread ? { ...message, unread: false } : message;
  });
  return [...page.messages, ...kept].sort(newestFirst);
}

/** One place's list, read while it is held (`hold`): of the projects named and the part of them, the unread messages and then the read ones. */
export function openMessages(ids: Ids, part: Part = null): MessageList {
  const store = createStore<ListState>()(() => ({ unread: null, read: null, more: false, loading: false, trouble: false }));
  let live = false;
  let within = withinOf(part);
  let parted = false; // who is in it changed since it was read
  let stamp: string | null = null;
  let last: FiledMessage | null = null; // the oldest one the pages of the read ones reached, drawn among them or still among the unread
  let turn: Promise<void> = Promise.resolve(); // one read at a time
  const ask = async (of: 'unread' | 'read', before: string | null): Promise<MessagesList | null> => {
    if (within?.listed === true && within.sessions.length === 0) return { messages: [], more: false };
    const result = await controller?.client.invoke('messages.list', { projects: ids === null ? null : [...ids], of, before, ...(within !== undefined && { within }) }).catch(() => null);
    if (result == null || !result.ok) return null;
    inboxReplies.arrived(result.value.messages);
    const here = isOf(within); // as it is by now
    return { ...result.value, messages: result.value.messages.flatMap((message) => (!here(message) ? [] : [readHere(marked, message) ? { ...message, unread: false } : message])) };
  };
  /** The newest of them down to one the list had reached, or all of them, however many pages that is; with neither, the first page. */
  const reach = async (of: 'unread' | 'read', end: FiledMessage | 'all' | null): Promise<MessagesList | null> => {
    let all = await ask(of, null);
    while (all !== null && all.more && end !== null && all.messages.length > 0 && (end === 'all' || newestFirst(all.messages.at(-1)!, end) < 0)) {
      const page: MessagesList | null = await ask(of, all.messages.at(-1)!.id);
      if (page === null || page.messages.length === 0) return page === null ? null : { messages: all.messages, more: page.more };
      all = { messages: [...all.messages, ...page.messages], more: page.more };
    }
    return all;
  };
  const only = (messages: readonly FiledMessage[], not: readonly FiledMessage[]): FiledMessage[] => {
    const there = new Set(not.map((message) => message.id));
    return messages.filter((message) => !there.has(message.id));
  };
  const failed = () => {
    stamp = null; // asked again with the counts
    store.setState({ loading: false, trouble: true });
  };
  async function take(): Promise<void> {
    const at = stampOf(ids);
    if (!live || controller === null || useInboxMessages.getState().projects === null || (at === stamp && !parted)) return;
    const moved = parted;
    parted = false;
    const lost = () => {
      parted ||= moved;
      failed();
    };
    const had = store.getState();
    const page = await (moved ? reach('unread', had.read !== null ? 'all' : (had.unread?.at(-1) ?? null)) : ask('unread', null));
    if (!live) return void (parted ||= moved);
    if (page === null) return lost();
    const before = store.getState();
    const fresh = overUnread(before.unread ?? [], page);
    // more is unread than one page holds, with none on screen among it: those between are not known, so the list starts anew
    const anew = !moved && page.more && before.unread !== null && fresh.length === page.messages.length + before.unread.length;
    const unread = anew ? page.messages : fresh;
    const pages = anew || before.unread === null || before.read === null || moved;
    if (pages && page.more) {
      stamp = at;
      return store.setState({ unread, read: null, more: true, trouble: false });
    }
    const rest = await (moved && before.read !== null ? reach('read', last) : ask('read', null));
    if (!live) return void (parted ||= moved);
    if (rest === null) return lost();
    stamp = at;
    const held = store.getState();
    // the pages held go on from this one where it reaches one of the messages on screen; else those between are not known
    const there = new Set([...(held.read ?? []), ...(before.unread ?? [])].map((message) => message.id));
    const known = !anew && !moved && held.read !== null && rest.messages.some((message) => there.has(message.id)) ? held.read : null;
    const end = rest.messages.at(-1) ?? null;
    const further = known !== null && last !== null && (end === null || newestFirst(last, end) > 0);
    if (!further) last = end;
    const read = [...rest.messages, ...only(known ?? [], rest.messages)].sort(newestFirst);
    const answered = new Map(rest.messages.map((message) => [message.id, message.replies])); // one read that keeps its place, answered since
    store.setState({ unread: unread.map((message) => (answered.has(message.id) ? { ...message, replies: answered.get(message.id) } : message)), read: only(read, unread), more: further ? held.more : rest.more, trouble: false });
  }
  const refresh = () => void (turn = turn.then(take, take));
  const setRead = (which: (message: FiledMessage) => boolean) => {
    const now = (messages: readonly FiledMessage[] | null) => messages?.map((message) => (message.unread && which(message) ? { ...message, unread: false } : message)) ?? null;
    store.setState((state) => ({ unread: now(state.unread), read: state.read }));
  };
  const replied = (id: string, reply: ToldReply) => {
    const now = (messages: readonly FiledMessage[] | null) => messages?.map((message) => (message.id === id ? withReply(message, reply) : message)) ?? null;
    store.setState((state) => ({ unread: now(state.unread), read: now(state.read) }));
  };
  const entry: Listed = { ids, refresh, readThrough: (through, named) => setRead((message) => Date.parse(message.at) <= (through.get(message.project) ?? Number.NEGATIVE_INFINITY) && isOf(named)(message)), replied };
  return {
    ...store,
    older() {
      const { more, loading } = store.getState();
      if (!more || loading) return;
      store.setState({ loading: true });
      turn = turn.then(async () => {
        const { unread, read } = store.getState(); // as the reads before this one left it
        if (unread === null) return store.setState({ loading: false });
        if (read === null) {
          const page = await ask('unread', unread.at(-1)?.id ?? null);
          if (!live) return;
          if (page === null) return failed();
          const all = [...unread, ...only(page.messages, unread)].sort(newestFirst);
          if (page.more) return store.setState({ unread: all, loading: false, trouble: false });
          const rest = await ask('read', null);
          if (!live) return;
          if (rest === null) return failed();
          last = rest.messages.at(-1) ?? null;
          return store.setState({ unread: all, read: only(rest.messages, all), more: rest.more, loading: false, trouble: false });
        }
        const page = await ask('read', last?.id ?? null);
        if (!live) return;
        if (page === null) return failed();
        last = page.messages.at(-1) ?? last;
        store.setState((state) => ({ read: [...(state.read ?? []), ...only(page.messages, [...(state.read ?? []), ...(state.unread ?? [])])], more: page.more, loading: false, trouble: false }));
      });
    },
    seen(seen) {
      const now = new Set(seen);
      const { unread, read } = store.getState();
      for (const message of [...(unread ?? []), ...(read ?? [])]) if (now.has(message.id)) markHere(marked, message);
      setRead((message) => now.has(message.id));
      controller?.owe(seen);
    },
    among(next) {
      const now = withinOf(next);
      if (sameValue(within, now)) return;
      within = now;
      parted = true;
      const here = isOf(now);
      store.setState(({ unread, read }) => ({ unread: unread?.filter(here) ?? null, read: read?.filter(here) ?? null }));
      if (live) refresh();
    },
    hold() {
      live = true;
      store.setState({ loading: false });
      lists.add(entry);
      refresh();
      return () => {
        live = false;
        lists.delete(entry);
      };
    },
  };
}

/** Every message of these places, and of this part of them, that the person has been shown the count of; one that comes meanwhile is not among them. */
export function readAllMessages(ids: Ids, part: Part = null): void {
  const owing = (useInboxMessages.getState().projects ?? []).filter((project) => project.unread > 0 && (ids === null || ids.includes(project.id)));
  if (owing.length === 0) return;
  const through = new Map(owing.map(({ id, lastAt }) => [id, Date.parse(lastAt)]));
  const within = withinOf(part);
  for (const list of lists) list.readThrough(through, within);
  controller?.mark({ projects: owing.map(({ id, lastAt }) => ({ id, through: lastAt })), ...(within !== undefined && { within }) });
}

/** Follows the service for the window's life. */
export function connectInboxMessages(client: MawsBridge, visible: () => boolean = () => document.visibilityState === 'visible'): () => void {
  let live = true;
  let reading = false;
  let again = false;
  let soon: ReturnType<typeof setTimeout> | null = null;
  let readAt = Number.NEGATIVE_INFINITY;
  let owed = new Set<string>();
  let marking: ReturnType<typeof setTimeout> | null = null;
  let failed: MessagesMark[] = [];

  const took = (overview: InboxOverview) => {
    const held = useInboxMessages.getState();
    const same = sameValue(held.projects, overview.projects);
    const by = overview.sessions?.map(({ app, project, unread }): UnreadBy => ({ id: idOf(app, client.localMachine), project, unread })) ?? null;
    const sessions = new Map<AppSessionId, number>();
    for (const { id, unread } of by ?? []) sessions.set(id, (sessions.get(id) ?? 0) + unread); // one that moved has some in either project
    const counted = sessions.size === held.sessions.size && [...sessions].every(([id, unread]) => held.sessions.get(id) === unread);
    const told = sameValue(held.by, by);
    if (held.trouble || !same || !counted || !told) useInboxMessages.setState({ projects: same ? held.projects : overview.projects, sessions: counted ? held.sessions : sessions, by: told ? held.by : by, trouble: false });
    for (const list of [...lists]) list.refresh();
  };
  const trouble = () => void (live && !useInboxMessages.getState().trouble && useInboxMessages.setState({ trouble: true }));

  async function read(): Promise<void> {
    if (!live || !visible()) return;
    if (reading) return void (again = true);
    reading = true;
    do {
      again = false;
      readAt = Date.now();
      while (failed.length > 0 && (await send(failed[0]!))) failed = failed.slice(1);
      const result = await client.invoke('messages.overview', undefined).catch(() => null);
      if (!live) return;
      if (result?.ok === true) took(result.value);
      else trouble();
    } while (again);
    reading = false;
  }
  async function send(mark: MessagesMark): Promise<boolean> {
    const result = await client.invoke('messages.read', mark).catch(() => null);
    if (!live) return true;
    if (result?.ok === true) took(result.value);
    else trouble();
    return result?.ok === true;
  }
  const mark = (each: MessagesMark) => void send(each).then((arrived) => void (!arrived && failed.push(each)));
  function flush(): void {
    if (marking !== null) clearTimeout(marking);
    marking = null;
    const ids = [...owed];
    owed = new Set();
    for (let from = 0; from < ids.length; from += READ_MAX) mark({ ids: ids.slice(from, from + READ_MAX) });
  }
  const mine: Controller = {
    client,
    mark,
    owe(ids) {
      for (const id of ids) owed.add(id);
      marking ??= setTimeout(flush, MARK_AFTER_MS);
    },
  };
  controller = mine;
  const readSoon = () => void (soon ??= setTimeout(() => {
    soon = null;
    void read();
  }, SOON_MS));
  const timer = setInterval(() => {
    if (Date.now() - readAt >= (lists.size > 0 || useInboxMessages.getState().trouble ? EVERY_MS.listed : EVERY_MS.counted) - 100) void read();
  }, EVERY_MS.listed);
  const looked = () => (visible() ? void read() : flush());
  document.addEventListener('visibilitychange', looked);
  // a session opened or left in the app was looked at, which its record says a moment later
  let looks: ReturnType<typeof setTimeout> | null = null;
  const offs = [
    client.on('messages.changed', readSoon),
    useShownHolds.subscribe(() => void (looks ??= setTimeout(() => {
      looks = null;
      void read();
    }, LOOKED_MS))),
  ];
  void read();
  return () => {
    live = false;
    for (const off of offs) off();
    clearInterval(timer);
    for (const each of [soon, looks]) if (each !== null) clearTimeout(each);
    document.removeEventListener('visibilitychange', looked);
    flush();
    if (controller !== mine) return;
    controller = null;
    marked.clear();
    inboxReplies.clear();
    useInboxMessages.setState({ projects: null, sessions: new Map(), by: null, trouble: false });
  };
}
