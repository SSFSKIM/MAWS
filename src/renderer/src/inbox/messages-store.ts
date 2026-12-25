// The window's store of what this Mac's sessions told the person (docs/doperpowers/specs/2026-12-25-inbox-design.md), over
// `messages.*`: the counts, which the sidebar's row draws all the time, and one list for each place that shows one.
//
// The counts are read again when a message was recorded or marked, wherever it was marked, and every so often besides,
// since a session opened in the app reads its messages too and says nothing here; never while the window is hidden. The
// state is replaced only where an answer differs, so nothing draws for an answer that says the same.
//
// A list keeps what is on screen where it is: a message read, here or on the Messages page, stays among the unread ones it
// came with and shows itself read, until the list is opened anew. The marks go out together a moment after the reading,
// from this store and not from the list, so a list left at once loses none; those that did not arrive go again.
import { create, createStore, type StoreApi } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import { READ_MAX, type FiledMessage, type MessagesList, type MessagesMark, type MessagesOverview, type MessagesProject } from '@shared/messages/model';
import { sameValue } from '../stores/same';
import { useShownHolds } from '../triage/shown';

export const EVERY_MS = { listed: 5_000, counted: 20_000 } as const; // while a list is on screen, and else
export const SOON_MS = 400;
export const LOOKED_MS = 1_500;
export const MARK_AFTER_MS = 600;

export interface InboxMessages {
  projects: readonly MessagesProject[] | null; // null until the first answer
  trouble: boolean; // the last read was not had; what is known stays
}
export const useInboxMessages = create<InboxMessages>()(() => ({ projects: null, trouble: false }));
export const unreadIn = (projects: readonly MessagesProject[] | null): number => (projects ?? []).reduce((n, project) => n + project.unread, 0);

type Ids = readonly string[] | null; // sminos's projects; null, every one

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
  hold(): () => void; // reads it until the returned function is called
}

interface Controller {
  client: MawsBridge;
  mark(mark: MessagesMark): void;
  owe(ids: readonly string[]): void;
}
let controller: Controller | null = null;
const lists = new Set<{ ids: Ids; refresh(): void; readThrough(ids: Ids, at: number): void }>();
const marked = new Set<string>(); // read in this window, whatever an answer on its way says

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

/** One place's list, read while it is held (`hold`): of the projects named, the unread messages and then the read ones. */
export function openMessages(ids: Ids): MessageList {
  const store = createStore<ListState>()(() => ({ unread: null, read: null, more: false, loading: false, trouble: false }));
  let live = false;
  let stamp: string | null = null;
  let turn: Promise<void> = Promise.resolve(); // one read at a time
  const ask = async (of: 'unread' | 'read', before: string | null): Promise<MessagesList | null> => {
    const result = await controller?.client.invoke('messages.list', { projects: ids === null ? null : [...ids], of, before }).catch(() => null);
    if (result == null || !result.ok) return null;
    return { ...result.value, messages: result.value.messages.map((message) => (marked.has(message.id) ? { ...message, unread: false } : message)) };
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
    if (!live || controller === null || useInboxMessages.getState().projects === null || at === stamp) return;
    const page = await ask('unread', null);
    if (!live) return;
    if (page === null) return failed();
    const before = store.getState();
    const fresh = overUnread(before.unread ?? [], page);
    // more came than one page holds, with none on screen among it: those between are not known, so the list starts anew
    const anew = page.more && before.unread !== null && before.unread.length > 0 && fresh.length === page.messages.length + before.unread.length;
    const unread = anew ? page.messages : fresh;
    const pages = anew || before.unread === null || before.read === null;
    if (pages && page.more) {
      stamp = at;
      return store.setState({ unread, read: null, more: true, trouble: false });
    }
    const rest = await ask('read', null);
    if (!live) return;
    if (rest === null) return failed();
    stamp = at;
    const held = store.getState();
    const known = held.read !== null && rest.messages.some((message) => held.read!.some((other) => other.id === message.id)) ? held.read : [];
    const read = [...rest.messages, ...only(known, rest.messages)].sort(newestFirst);
    store.setState({ unread, read: only(read, unread), more: known.length > rest.messages.length ? held.more : rest.more, trouble: false });
  }
  const refresh = () => void (turn = turn.then(take, take));
  const setRead = (which: (message: FiledMessage) => boolean) => {
    const now = (messages: readonly FiledMessage[] | null) => messages?.map((message) => (message.unread && which(message) ? { ...message, unread: false } : message)) ?? null;
    store.setState((state) => ({ unread: now(state.unread), read: state.read }));
  };
  const entry = { ids, refresh, readThrough: (of: Ids, at: number) => setRead((message) => (of === null || of.includes(message.project)) && Date.parse(message.at) <= at) };
  return {
    ...store,
    older() {
      const { unread, read, more, loading } = store.getState();
      if (!more || loading || unread === null) return;
      store.setState({ loading: true });
      turn = turn.then(async () => {
        if (read === null) {
          const page = await ask('unread', unread.at(-1)?.id ?? null);
          if (!live) return;
          if (page === null) return failed();
          const all = [...unread, ...only(page.messages, unread)].sort(newestFirst);
          if (page.more) return store.setState({ unread: all, loading: false, trouble: false });
          const rest = await ask('read', null);
          if (!live) return;
          if (rest === null) return failed();
          return store.setState({ unread: all, read: only(rest.messages, all), more: rest.more, loading: false, trouble: false });
        }
        const page = await ask('read', read.at(-1)?.id ?? null);
        if (!live) return;
        if (page === null) return failed();
        store.setState((state) => ({ read: [...(state.read ?? []), ...only(page.messages, [...(state.read ?? []), ...(state.unread ?? [])])], more: page.more, loading: false, trouble: false }));
      });
    },
    seen(seen) {
      const now = new Set(seen);
      for (const id of seen) marked.add(id);
      setRead((message) => now.has(message.id));
      controller?.owe(seen);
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

/** Every message of the projects that the person has been shown the count of; one that comes meanwhile is not among them. */
export function readAllMessages(ids: Ids): void {
  const last = (useInboxMessages.getState().projects ?? []).flatMap((project) => (ids === null || ids.includes(project.id) ? [Date.parse(project.lastAt)] : []));
  if (last.length === 0) return;
  const through = Math.max(...last);
  for (const list of lists) list.readThrough(ids, through);
  controller?.mark({ projects: ids === null ? null : [...ids], through: new Date(through).toISOString() });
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

  const took = (overview: MessagesOverview) => {
    const held = useInboxMessages.getState();
    const same = sameValue(held.projects, overview.projects);
    if (held.trouble || !same) useInboxMessages.setState({ projects: same ? held.projects : overview.projects, trouble: false });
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
    client.on('channel.changed', readSoon),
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
    useInboxMessages.setState({ projects: null, trouble: false });
  };
}
