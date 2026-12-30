// A folder on another machine before any chat runs in it, as main asks for it (RW9 F1, contract X7;
// docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md, "The wire").
//
// - The calls. `folder.*` go to a machine whose endpoint lists `rl2.folders`, on the channel that was read from, and never
//   to another one's peer. One that doesn't list it is asked nothing (`not-offered`, whose words say to update it). That
//   the caller isn't one of the machine's owners is a fact about the folder to the window, so it is answered as the
//   machine's other refusals are. A read past what the channel carries goes in pages (./remote-files-read.ts), and pages
//   of two versions of a file are never put together.
// - A save (RW9 F3) is an act, under the machine's own ledger: ./remote.ts makes it and asks about it.
// - The watches. The machine counts them for this Mac's channel and drops them with it, and says a change once on the
//   folder's feed. So main keeps which page watches what, opens the folder's feed before its first watch and waits until
//   it is open (a change between the two would go unsaid), and closes it after the last. A feed that opened again, or
//   ended for good, may have missed changes: each watched directory is told `invalidated`, on which the window lists and
//   watches it again, and hears then what became of the folder. The watch of its checkout (RW9 F4) is one more on the
//   same feed: `folder.git.changed`, and `status: null` where a directory hears `invalidated`.
// - No path, binding or id goes to the log.
import type { ClientId, ClientRef } from '@shared/ipc/client';
import { ipcError } from '@shared/ipc/errors';
import { REGISTRY } from '@shared/ipc/registry';
import { folderNeeds, FOLDER_WRITES_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { CommandName, CommandResult, EventName, EventPayload } from '@shared/ipc/schema';
import { FOLDER_ACTS, FOLDER_ASKS } from '@shared/ipc/schema/folder';
import type { GitStatus } from '@shared/ipc/schema/git';
import { codecOf } from '@shared/ipc/validate';
import type { MachineRef } from '@shared/machine/ref';
import { callOverLink } from '../machines/remote/dispatch';
import type { RemoteLink, Subscription } from '../machines/remote/link';
import { ownerOf, type Retry } from '../machines/remote/owner';
import { readPages, REMOTE_READ_PAGE_BYTES } from './remote-files-read';
import { refusalResult } from './remote-outcomes';

type Result = CommandResult<CommandName>;
type Fields = Record<string, unknown>;

export interface RemoteFoldersDeps {
  /** RW9 F3: `folder.write` as the act it is: one operation, asked about until its end is known (./remote.ts). */
  save(link: RemoteLink, fields: Fields): Promise<Result>;
  /** The link a page's watches are given back over when it ends. */
  remote(machine: MachineRef): RemoteLink | null;
  emit<N extends EventName>(machine: MachineRef, name: N, payload: EventPayload<N>): void;
  /** A feed ended `unavailable` is opened again after this, doubling to the cap. */
  feedRetryMs?: readonly [number, number];
  /** How long a watch waits for its folder's feed. */
  feedWithinMs?: number;
  log(line: string): void;
}
export interface RemoteFolders {
  handles(name: CommandName): boolean;
  dispatch(link: RemoteLink, name: CommandName, input: Fields, client: ClientRef): Promise<Result>;
  /** RW9 F3: `folder.read` as a read that answers or fails, for a file frame's copy: the folder's refusal is the failure's `issues.folder`. */
  readFile(link: RemoteLink, input: Fields): Promise<Result>;
  stop(): void;
}

type Hold = { client: ClientId; path: string | null /* the checkout */; id: string; count: number };
type Feed = { link: RemoteLink; binding: string; sub: Subscription | null; open: boolean; again: Retry; holds: Hold[]; meanwhile: EventPayload<'folder.git.changed'> | null /* the last its checkout was told while a watch of it was asked */; waiting: ((opened: true | string) => void)[]; queue: Promise<unknown> };

const HANDLED: ReadonlySet<string> = new Set([...FOLDER_ASKS, ...FOLDER_ACTS]);
const events = codecOf(REGISTRY);
const isObject = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value);
const pathOf = (name: CommandName, input: Fields) => (name.startsWith('folder.git.') ? null : String(input.path));
const refused = (reason: string): Result => ({ ok: true, value: { status: 'refused', reason } }) as Result;
const refusalOf = (result: Result) => (result.ok ? undefined : (result.error.issues as { refusal?: unknown } | undefined)?.refusal);
const statusOf = (result: Result) => (result.ok ? (result.value as { status?: unknown } | null | undefined)?.status : undefined);

export function createRemoteFolders(deps: RemoteFoldersDeps): RemoteFolders {
  const feeds = new Map<string, Feed>();
  const followed = new Map<ClientId, () => void>();
  let stopped = false;

  /** One call, on the channel current now. */
  async function ask(link: RemoteLink, name: CommandName, fields: Fields): Promise<Result> {
    const peers = link.peerCapabilities();
    if (peers === null) return { ok: false, error: ipcError('host_unavailable', `${name}: machine ${link.name} is not reachable`) };
    if (!peers.includes(folderNeeds(name))) return refusalResult(name, link.name, 'not-offered');
    const result = await callOverLink(link, name, fields, { oneChannel: true });
    return refusalOf(result) === 'owners-only' ? refused('owners-only') : result;
  }

  /** RW9 F3. A build that opens folders and doesn't save in them yet says so; nothing goes to it. */
  async function save(link: RemoteLink, fields: Fields): Promise<Result> {
    const peers = link.peerCapabilities();
    if (peers !== null && !peers.includes(FOLDER_WRITES_CAPABILITY)) return refusalResult('folder.write', link.name, 'not-offered');
    const result = await deps.save(link, fields);
    return refusalOf(result) === 'owners-only' ? refused('owners-only') : result;
  }

  async function read(link: RemoteLink, fields: Fields): Promise<Result> {
    const whole = await ask(link, 'folder.read', fields);
    if (refusalOf(whole) !== 'too-large') return whole;
    let said: Result | null = null; // a page refused for the folder ends the read as that answer
    const page = async (part: Fields): Promise<Result> => {
      const answer = await ask(link, 'folder.read', part);
      if (statusOf(answer) !== 'refused') return answer;
      said = answer;
      return { ok: false, error: ipcError('internal', 'refused') };
    };
    const all = await readPages(link, 'folder.read', fields, deps.log, { page, pageBytes: REMOTE_READ_PAGE_BYTES, label: 'a file' });
    return said ?? all;
  }

  async function readFile(link: RemoteLink, fields: Fields): Promise<Result> {
    const answer = await read(link, fields);
    if (statusOf(answer) !== 'refused') return answer;
    const { reason } = (answer as { value: { reason: string } }).value;
    return { ok: false, error: { ...ipcError('internal', `the folder: ${reason}`), issues: { folder: reason } } };
  }

  // ---- The watches ---------------------------------------------------------------------------------------------------

  const keyOf = (machine: MachineRef, binding: string) => `${machine}\n${binding}`;
  function serial<T>(feed: Feed, run: () => Promise<T>): Promise<T> {
    const next = feed.queue.then(run, run);
    feed.queue = next.catch(() => {});
    return next;
  }

  function feedOf(link: RemoteLink, binding: string): Feed {
    const key = keyOf(link.machine, binding);
    const held = feeds.get(key);
    if (held !== undefined && held.link === link) return held;
    if (held !== undefined) close(held);
    const feed: Feed = { link, binding, sub: null, open: false, again: ownerOf(link).retry({ backoffMs: deps.feedRetryMs ?? [1000, 30_000] }), holds: [], meanwhile: null, waiting: [], queue: Promise.resolve() };
    feeds.set(key, feed);
    subscribe(feed);
    return feed;
  }

  const current = (feed: Feed) => !stopped && feeds.get(keyOf(feed.link.machine, feed.binding)) === feed;

  function subscribe(feed: Feed): void {
    const { link, binding } = feed;
    feed.sub = link.subscribe(
      { feed: 'folder', folder: binding },
      {
        subbed: () => {
          if (!current(feed)) return;
          feed.again.reset();
          feed.open = true;
          for (const go of feed.waiting.splice(0)) go(true);
          invalidate(feed); // nothing is held at the first opening
        },
        snapshot: () => {},
        event: (_at, body) => {
          if (!current(feed) || !isObject(body)) return;
          if ('omitted' in body) return invalidate(feed); // a status larger than the channel carries: what is shown isn't so any more, and asked again says why
          if (body.name === 'folder.git.changed') {
            const read = events.readEventPayload('folder.git.changed', body.payload);
            if (!read.ok) return;
            feed.meanwhile = read.value;
            if (read.value.status === null) feed.holds = feed.holds.filter((hold) => hold.id !== read.value.id || hold.path !== null);
            deps.emit(link.machine, 'folder.git.changed', read.value);
            if (read.value.status === null) closeUnused(feed);
            return;
          }
          if (body.name !== 'folder.changed') return;
          const change = events.readEventPayload('folder.changed', body.payload);
          if (!change.ok) return;
          const { id, path, kind } = change.value;
          // the machine holds that watch no more: nothing is left to give back, and a window that watches again begins anew
          if (kind === 'invalidated') feed.holds = feed.holds.filter((hold) => hold.id !== id || hold.path !== path);
          deps.emit(link.machine, 'folder.changed', change.value);
          if (kind === 'invalidated') closeUnused(feed);
        },
        paused: () => {},
        resumed: () => {},
        ended: (reason) => {
          if (!current(feed)) return;
          feed.sub = null;
          feed.open = false;
          if (reason === 'behind') return feed.again.after(0, () => subscribe(feed));
          if (reason === 'unavailable') return feed.again.later(() => subscribe(feed));
          for (const go of feed.waiting.splice(0)) go(reason);
          invalidate(feed);
          close(feed);
        },
      },
    );
  }

  /** What this app holds is let go, and each directory's window told to list and watch it again. */
  function invalidate(feed: Feed): void {
    const holds = feed.holds.splice(0);
    if (holds.length === 0) return;
    const { link } = feed;
    void serial(feed, async () => {
      // on a new channel the machine holds nothing of these, and an unwatch of nothing does nothing
      for (const hold of holds) await release(feed, hold);
      const told = new Map(holds.map(({ id, path }) => [`${id}\n${path}`, { id, path }]));
      for (const { id, path } of told.values()) {
        if (path === null) deps.emit(link.machine, 'folder.git.changed', { id, status: null, reason: 'initial' });
        else deps.emit(link.machine, 'folder.changed', { id, path, kind: 'invalidated' });
      }
    }).then(() => closeUnused(feed));
  }

  async function release(feed: Feed, { path, count }: Hold): Promise<void> {
    for (let i = 0; i < count; i += 1) await (path === null ? ask(feed.link, 'folder.git.unwatch', { binding: feed.binding }) : ask(feed.link, 'folder.unwatch', { binding: feed.binding, path }));
  }

  /** `true` once the feed is open, or why it ended. */
  function opened(feed: Feed): Promise<true | string> {
    if (feed.open) return Promise.resolve(true);
    return new Promise((resolve) => {
      const go = (went: true | string) => {
        clearTimeout(timer);
        resolve(went);
      };
      const timer = setTimeout(() => {
        feed.waiting = feed.waiting.filter((one) => one !== go); // a feed nobody waits for is closed
        resolve('unavailable');
      }, deps.feedWithinMs ?? 10_000);
      feed.waiting.push(go);
    });
  }

  /** The checkout's watch, its answer as the feed has it: a change told while the answer was on its way was told before anyone here held it. */
  async function watchCheckout(feed: Feed, input: Fields): Promise<Result> {
    for (let asked = 0; asked < 3; asked += 1) {
      feed.meanwhile = null;
      const result = await ask(feed.link, 'folder.git.watch', input);
      const told = feed.meanwhile as EventPayload<'folder.git.changed'> | null; // set by the feed meanwhile
      if (statusOf(result) !== 'watching' || !result.ok) return result;
      const answer = result.value as unknown as { id: string; value: GitStatus };
      if (told === null || told.id !== answer.id || (told.status !== null && told.status.checkedAt <= answer.value.checkedAt)) return result;
      if (told.status !== null) return { ok: true, value: { ...answer, value: told.status } } as unknown as Result;
      await ask(feed.link, 'folder.git.unwatch', { binding: feed.binding }); // it ended: held there no more, or by this ask alone
    }
    return { ok: false, error: ipcError('host_unavailable', `folder.git.watch: what is at the folder on machine ${feed.link.name} keeps changing`) };
  }

  function watch(link: RemoteLink, name: CommandName, input: Fields, client: ClientRef): Promise<Result> {
    const feed = feedOf(link, String(input.binding));
    return serial(feed, async () => {
      const went = await opened(feed);
      if (went === 'owners-only') return refused(went);
      if (went === 'removed') return refused('enrollment');
      if (went !== true) return went === 'not-offered' ? refusalResult(name, link.name, went) : ({ ok: false, error: ipcError('host_unavailable', `${name}: machine ${link.name} is not reachable`) } as Result);
      const result = name === 'folder.git.watch' ? await watchCheckout(feed, input) : await ask(link, name, input);
      if (statusOf(result) !== 'watching' || !result.ok) return result;
      const hold: Hold = { client: client.id, path: pathOf(name, input), id: (result.value as { id: string }).id, count: 1 };
      if (!current(feed) || !follow(client)) {
        await release(feed, hold);
        return result;
      }
      const held = feed.holds.find((one) => one.client === hold.client && one.path === hold.path);
      if (held === undefined) feed.holds.push(hold);
      else held.count += 1;
      return result;
    }).finally(() => closeUnused(feed));
  }

  function unwatch(link: RemoteLink, name: CommandName, input: Fields, client: ClientRef): Promise<Result> {
    const feed = feeds.get(keyOf(link.machine, String(input.binding)));
    const nothing = { ok: true, value: undefined } as Result;
    if (feed === undefined) return Promise.resolve(nothing);
    return serial(feed, async () => {
      const held = feed.holds.find((one) => one.client === client.id && one.path === pathOf(name, input));
      if (held === undefined) return nothing;
      held.count -= 1;
      if (held.count === 0) feed.holds.splice(feed.holds.indexOf(held), 1);
      return ask(link, name, input);
    }).finally(() => closeUnused(feed));
  }

  /** Whether the page still lives: from now on, what it holds is given back when it ends. */
  function follow(client: ClientRef): boolean {
    if (followed.has(client.id)) return true;
    let gone = false;
    const off = client.onGone(() => {
      gone = true;
      followed.delete(client.id);
      for (const feed of feeds.values()) {
        void serial(feed, async () => {
          const mine = feed.holds.filter((hold) => hold.client === client.id);
          feed.holds = feed.holds.filter((hold) => hold.client !== client.id);
          for (const hold of mine) if (deps.remote(feed.link.machine) === feed.link) await release(feed, hold);
        }).then(() => closeUnused(feed));
      }
    });
    if (!gone) followed.set(client.id, off);
    return !gone;
  }

  /** Runs behind whatever is under way on the feed, so a watch about to be made keeps it open. */
  function closeUnused(feed: Feed): void {
    void serial(feed, () => {
      if (current(feed) && feed.holds.length === 0 && feed.waiting.length === 0) close(feed);
      return Promise.resolve();
    });
  }

  function close(feed: Feed): void {
    const key = keyOf(feed.link.machine, feed.binding);
    if (feeds.get(key) === feed) feeds.delete(key);
    feed.again.stop();
    feed.sub?.close();
    feed.sub = null;
    feed.open = false;
    for (const go of feed.waiting.splice(0)) go('unavailable');
  }

  return {
    handles: (name) => HANDLED.has(name),
    readFile,
    dispatch(link, name, input, client) {
      if (name === 'folder.watch' || name === 'folder.git.watch') {
        const peers = link.peerCapabilities();
        return peers === null || !peers.includes(folderNeeds(name)) ? ask(link, name, input) : watch(link, name, input, client);
      }
      if (name === 'folder.unwatch' || name === 'folder.git.unwatch') return unwatch(link, name, input, client);
      if (name === 'folder.write') return save(link, input);
      return name === 'folder.read' ? read(link, input) : ask(link, name, input);
    },
    stop() {
      stopped = true;
      for (const feed of [...feeds.values()]) close(feed);
      for (const off of followed.values()) off();
      followed.clear();
    },
  };
}
