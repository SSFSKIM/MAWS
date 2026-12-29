// A remote lane B session's checkout as the panel tools follow it (P5 O7 M4, docs/doperpowers/plans/
// 2026-10-28-p5-o7-remote-lane-b.md, "Changes cross as a feed, and a reconnect invalidates"; Interfaces §J, §R). The
// machine's `git.changed`, `files.changed` and `scm.remote.output` reach this app on the session's `checkout` feed, and
// are told to the renderer as a local machine's are (`emitFrom`), so its stores follow a remote checkout unchanged.
//
// - The feed. One per session whose stream main holds (M2's tabs rule), opened beside that stream and closed with it. Its
//   `ev`s are `{name, payload}`, emitted for the machine once they read as this build reads the event. A feed goes only
//   to a peer that listed `rl2.feeds`: none is asked of a peer known not to, and the link ends one `not-offered` that
//   would reach such a peer on its next channel; the next opening of the stream asks again.
// - The watches. The machine counts a `git.watch` or `files.watch` per asking client, and the endpoint makes every request
//   of one channel the same client (its `ClientRef`), which it ends with the channel. So main keeps what each page watches
//   on each remote session (its `ClientRef`, the session, the directory, how many times), gives a page's watches back to
//   the machine when the page ends (a reload, a closed window: the channel's ref outlives it), and puts them back when the
//   machine may have let them go (`src/main/sessions/watch-replay.ts`'s two rules).
// - A reopening. Every opening of a feed is a snapshot of nothing, so a `subbed` after the first is a new channel (the old
//   one's ref, and every watch it held, ended), and a feed the endpoint ended `behind` or `unavailable` (its channel
//   still up) is opened again: either way what changed meanwhile went untold. The machine counts a hold by the key its
//   service keeps, so the watches are given back by that key (fix waves 1 and 2): a git hold is the channel client's and
//   the directory's, with neither page nor session in it, so each git directory the session watches is released as many
//   times as every page of every session on the machine holds it, then made again as many times (each under its own
//   session, `call.session`), its status told once per repository as `git.changed` (`initial`); a files hold names its
//   session, so each of the session's files directories is released as many times as its pages hold it, forgotten, and
//   `files.changed {kind: 'invalidated'}` told once, on which the renderer's files store lists and watches again.
//   Releasing the whole count before making any is right either way: on a new channel every release is a no-op (its ref
//   holds nothing; an unwatch of nothing does nothing), on the same one it brings the count to none; so feeds that open
//   one after another on a new channel each leave the count whole. Every watch, unwatch, release and replay on one
//   machine goes one at a time, so a page's watch made meanwhile is counted after the replay rather than inside it. `removed`, `grade` and `closed` leave the feed closed until the stream opens
//   again; any other end (`not-offered` from a next channel's peer without feeds, an unknown reason) does too, and says
//   the session is no longer followed (`unfollowed`), so a stream that waited on the record falls back to its backoff.
// - A git watch the machine could not take (RW8): not reached, or refused by one whose MAWS just started and can't tell yet
//   whose its sessions are. Nothing would ask it again, and the window would name no branch until the session was opened
//   anew. So main asks again on the feeds' backoff, or at the next channel, and answers the page then. A timeout is
//   answered as it is: the machine may have taken the watch, and another would count beside it.
// - The record (O5's landing audit). The feed carries the session's `session.changed` too, handed to the session
//   (`recordChanged`) rather than told: it is how a stream that isn't live learns the session runs again, without a try
//   on the machine. While a feed is open (`follows`) the session waits for it; each opening is said (`following`), since
//   what changed before it went untold. A reopening reads the record too (`session.get`, under this device's member:
//   the endpoint answers each member their own reading): a feed the endpoint ended `behind` dropped the change it held
//   (P5 O8 M6a: an owner's whose head moved while it waited; or a backlog past its bound). Each read, and each record
//   the feed tells, takes the feed's next generation, and a read's answer is handed on only while its own is the
//   latest: a `session.changed` told meanwhile is the machine's later word, and so is a later reopening's read. A read
//   that fails is asked again on the feed's own schedule (`feedRetryMs`, doubling to its cap, or at the next channel)
//   while it is the latest and the feed stays open.
// - What the machine states of the session (RW6: `session.stated`), handed on as it came (`stated`), and null whenever what
//   it said last stands no more: at each opening, at a pause and at the feed's end. A device that lists `rl2.stated` alone
//   is sent it.
import type { ClientId, ClientRef } from '@shared/ipc/client';
import { REGISTRY } from '@shared/ipc/registry';
import type { CommandName, CommandResult, EventName, EventPayload } from '@shared/ipc/schema';
import type { GitStatus } from '@shared/ipc/schema/git';
import type { SessionRecord } from '@shared/graph/session';
import { codecOf } from '@shared/ipc/validate';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import type { MainContext } from '../ipc/router';
import { dispatchOverLink } from '../machines/remote/dispatch';
import type { RemoteLink, Subscription } from '../machines/remote/link';
import { ownerOf, type Retry } from '../machines/remote/owner';

/** The watches main keeps for a remote session: a page's call goes on to the machine, and is remembered once it answers. */
export const WATCH_COMMANDS: ReadonlySet<CommandName> = new Set<CommandName>(['git.watch', 'git.unwatch', 'files.watch', 'files.unwatch']);
/**
 * What a checkout feed carries that is told as the machine's own (§R); its `session.changed` goes to the session. P5 O7
 * M5a: the session's `session.capabilitiesChanged` (the Browser tool's reader and the pane's tools hear it as locally).
 */
// 2026-12-23: `fs.tasksChanged`, a terminal session's own task list (./remote-terminal.ts), sent on no other feed
export const FEED_EVENTS: ReadonlySet<string> = new Set(['files.changed', 'scm.remote.output', 'git.changed', 'session.capabilitiesChanged', 'fs.tasksChanged']);

export interface RemoteCheckoutTiming {
  /** A feed ended `unavailable` is opened again after this, doubling to the cap, or at the next channel; `behind` at once. */
  feedRetryMs: readonly [number, number];
}
export const REMOTE_CHECKOUT_TIMING: RemoteCheckoutTiming = { feedRetryMs: [1000, 30_000] };

export interface RemoteCheckoutDeps {
  /** Machines.remote: the link a page's watches are given back over when the page ends. */
  remote(machine: MachineRef): RemoteLink | null;
  emit<N extends EventName>(machine: MachineRef, name: N, payload: EventPayload<N>): void;
  timing?: Partial<RemoteCheckoutTiming>;
  /** The session's record as the machine changed it, from its feed. */
  recordChanged?(machine: MachineRef, app: string, record: SessionRecord): void;
  /** The session's feed opened (again): what changed before it went untold. */
  following?(machine: MachineRef, app: string): void;
  /** RW6: what the machine states of the session; null: nothing said before stands. */
  stated?(machine: MachineRef, app: string, payload: unknown): void;
  /** The session's feed ended without reopening, and not as a stop (`removed`, `grade`, `closed`): no record follows. */
  unfollowed?(machine: MachineRef, app: string): void;
  /** The session's feed ended as a stop (`removed`, `grade`): nothing follows for this member. `granted`: it had been given. */
  stopped?(machine: MachineRef, app: string, reason: 'removed' | 'grade', granted: boolean): void;
  log(line: string): void;
}

export interface RemoteCheckout {
  /** A page's watch or unwatch on a session of an RL2 machine: sent on, and kept. */
  dispatch(link: RemoteLink, name: CommandName, input: Record<string, unknown>, ctx: MainContext): Promise<CommandResult<CommandName>>;
  /** The session's feed, beside its stream; a no-op while one is open or about to open again. */
  open(link: RemoteLink, app: string): void;
  /** The session's stream was let go: its feed with it. */
  close(machine: MachineRef, app: string): void;
  /** Whether the session's feed is open now, carrying its record. */
  follows(machine: MachineRef, app: string): boolean;
  stop(): void;
}

type Watch = { kind: 'git' | 'files'; machine: MachineRef; app: string; target: string; input: Record<string, unknown>; count: number };
type Page = { watches: Map<string, Watch>; off(): void };
/**
 * `again`: its next opening, after an end that is not final. `reads`: the next read of the record, after one that failed.
 * `records`: the feed's record generation, taken by each record it tells and each read at a reopening (the latest wins).
 */
type Feed = { link: RemoteLink; app: string; sub: Subscription | null; opened: boolean; live: boolean; again: Retry; reads: Retry; refusal: string | null; records: number };
/** Ends of a feed that say nothing will follow for this caller: the stream says so too. */
const STOPS: ReadonlySet<string> = new Set(['removed', 'grade', 'closed']);

const events = codecOf(REGISTRY);
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const feedKey = (machine: MachineRef, app: string) => `${machine}\n${app}`;

export function createRemoteCheckout(deps: RemoteCheckoutDeps): RemoteCheckout {
  const timing: RemoteCheckoutTiming = { ...REMOTE_CHECKOUT_TIMING, ...deps.timing };
  const feeds = new Map<string, Feed>();
  const pages = new Map<ClientId, Page>();
  /** Each machine's watch calls, one at a time: its holds are the channel's, across sessions. */
  const queues = new Map<MachineRef, Promise<unknown>>();
  /** The waits of the git watches still to be asked again, each ended by its call. */
  const waits = new Set<() => void>();
  let stopped = false;

  function serial<T>(key: MachineRef, run: () => Promise<T>): Promise<T> {
    const next = (queues.get(key) ?? Promise.resolve()).then(run, run);
    const settled = next.then(
      () => {},
      () => {},
    );
    queues.set(key, settled);
    void settled.then(() => {
      if (queues.get(key) === settled) queues.delete(key);
    });
    return next;
  }

  // ---- The watches ---------------------------------------------------------------------------------------------------

  /** The session a watch is on: git's names it in the call (`call.session`), files' in its input. */
  const sessionOf = (name: CommandName, input: Record<string, unknown>, ctx: MainContext): string | undefined =>
    name.startsWith('git.') ? ctx.session : typeof input.appSessionId === 'string' ? input.appSessionId : undefined;

  function pageOf(client: ClientRef): Page | null {
    const held = pages.get(client.id);
    if (held !== undefined) return held;
    const page: Page = { watches: new Map(), off: () => {} };
    pages.set(client.id, page);
    page.off = client.onGone(() => gone(client.id, page));
    return pages.get(client.id) === page ? page : null; // a page already gone ended at once
  }

  /** A page that ended can no longer unwatch: what it held on each machine is given back there. */
  function gone(id: ClientId, page: Page): void {
    if (pages.get(id) !== page) return;
    pages.delete(id);
    for (const watch of page.watches.values()) {
      const link = deps.remote(watch.machine);
      if (link !== null) void serial(watch.machine, () => release(link, watch, watch.count));
    }
    page.watches.clear();
  }

  /** `count` unwatches of the watch on the machine, one at a time, so a watch made after them is counted after. */
  async function release(link: RemoteLink, watch: Watch, count: number): Promise<void> {
    const name = watch.kind === 'git' ? 'git.unwatch' : 'files.unwatch';
    for (let i = 0; i < count; i++) {
      const result = await dispatchOverLink(link, name, watch.input, watch.kind === 'git' ? (watch.app as AppSessionId) : undefined);
      if (!result.ok) deps.log(`lane B: ${name} of ${link.name}/${watch.app} ${watch.target} failed: ${result.error.message}`);
    }
  }

  function dispatch(link: RemoteLink, name: CommandName, input: Record<string, unknown>, ctx: MainContext): Promise<CommandResult<CommandName>> {
    // perf-under-load M19 (board 951; Design §7a): a git watch's `shown` never crosses a machine link. The endpoint holds a
    // call to its schema strictly and this app does not know the other machine's wire minor, so a remote root stays
    // shown, as it was. The kept watch is the same one either way: the remote counts it as shown.
    if (name === 'git.watch' || name === 'git.unwatch') {
      input = Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'shown'));
    }
    const app = sessionOf(name, input, ctx);
    if (app === undefined) return dispatchOverLink(link, name, input, ctx.session);
    const ask = () => serial(link.machine, () => watchOrUnwatch(link, name, input, ctx, app));
    return name === 'git.watch' ? untilTaken(link, ctx.client, ask) : ask();
  }

  /** `ask`'s answer once the machine could be asked, or its last where the page or the link ended first. */
  async function untilTaken(link: RemoteLink, page: ClientRef, ask: () => Promise<CommandResult<CommandName>>): Promise<CommandResult<CommandName>> {
    const again = ownerOf(link).retry({ backoffMs: timing.feedRetryMs, first: () => true });
    let over = false;
    let go = () => {};
    const end = () => {
      over = true;
      go();
    };
    const offs = [page.onGone(end), link.onState(() => void (link.ended() !== null && end()))];
    waits.add(end);
    try {
      for (;;) {
        const result = await ask();
        if (result.ok || result.error.code !== 'host_unavailable' || over || stopped || link.ended() !== null) return result;
        await new Promise<void>((resolve) => again.later((go = resolve)));
        if (over) return result;
      }
    } finally {
      again.stop();
      waits.delete(end);
      for (const off of offs) off();
    }
  }

  async function watchOrUnwatch(link: RemoteLink, name: CommandName, input: Record<string, unknown>, ctx: MainContext, app: string): Promise<CommandResult<CommandName>> {
    const result = await dispatchOverLink(link, name, input, ctx.session);
    if (stopped) return result;
    const kind = name.startsWith('git.') ? 'git' : 'files';
    const target = String(kind === 'git' ? input.directory : input.path);
    const key = `${kind}\n${link.machine}\n${app}\n${target}`;
    if (name === 'git.watch' || name === 'files.watch') {
      if (!result.ok) return result;
      const page = pageOf(ctx.client);
      if (page === null) {
        void release(link, { kind, machine: link.machine, app, target, input, count: 1 }, 1);
        return result;
      }
      const held = page.watches.get(key);
      if (held !== undefined) held.count += 1;
      else page.watches.set(key, { kind, machine: link.machine, app, target, input, count: 1 });
      return result;
    }
    const watches = pages.get(ctx.client.id)?.watches;
    const held = watches?.get(key);
    if (held !== undefined && --held.count <= 0) watches!.delete(key);
    return result;
  }

  /**
   * The session's watches given back to the machine by the key it holds them under: a git directory with every
   * session's holds on it (released, then made again, its status told), a files directory with the session's own
   * (released and invalidated).
   */
  async function replay(link: RemoteLink, app: string): Promise<void> {
    const machine = link.machine;
    const all = [...pages.values()].flatMap((page) => [...page.watches].map(([key, watch]) => ({ page, key, watch }))).filter(({ watch }) => watch.machine === machine);
    const mine = all.filter(({ watch }) => watch.app === app);
    const told = new Set<string>();
    for (const target of new Set(mine.filter(({ watch }) => watch.kind === 'git').map(({ watch }) => watch.target))) {
      const held = all.filter(({ watch }) => watch.kind === 'git' && watch.target === target).map(({ watch }) => watch);
      for (const watch of held) await release(link, watch, watch.count);
      let status: GitStatus | null = null;
      for (const watch of held) {
        for (let i = 0; i < watch.count; i++) {
          const result = await dispatchOverLink(link, 'git.watch', watch.input, watch.app as AppSessionId);
          if (result.ok) status = result.value as GitStatus;
          else deps.log(`lane B: git.watch of ${link.name}/${watch.app} ${target} again failed: ${result.error.message}`);
        }
      }
      if (status !== null && !told.has(status.repoRoot)) {
        told.add(status.repoRoot);
        deps.emit(machine, 'git.changed', { repoRoot: status.repoRoot, status, reason: 'initial' });
      }
    }
    for (const target of new Set(mine.filter(({ watch }) => watch.kind === 'files').map(({ watch }) => watch.target))) {
      const held = mine.filter(({ watch }) => watch.kind === 'files' && watch.target === target);
      for (const { watch } of held) await release(link, watch, watch.count);
      // The renderer's files store lists and watches again on the invalidation: that watch is what this opening counts.
      for (const { page, key } of held) page.watches.delete(key);
      deps.emit(machine, 'files.changed', { appSessionId: app as AppSessionId, path: target, kind: 'invalidated' });
    }
  }

  // ---- The feeds -----------------------------------------------------------------------------------------------------

  /**
   * The session's record read again at a reopening, under generation `generation` (taken as it begins): handed on while
   * that is the feed's latest, and asked again (`reads`) when the read fails.
   */
  async function reread(feed: Feed, mine: () => boolean, generation: number): Promise<void> {
    const { link, app } = feed;
    const current = () => mine() && feed.live && feed.records === generation;
    const result = await dispatchOverLink(link, 'session.get', { appSessionId: app });
    if (!current()) return;
    if (result.ok) {
      const record = result.value as SessionRecord | null;
      if (record !== null && record.appId === app) deps.recordChanged?.(link.machine, app, record);
      return;
    }
    deps.log(`lane B: the record of ${link.name}/${app} could not be read again at its feed's reopening (asked again): ${result.error.message}`);
    feed.reads.later(() => void (current() && reread(feed, mine, generation)));
  }

  function subscribe(feed: Feed): void {
    const { link, app } = feed;
    const mine = () => feeds.get(feedKey(link.machine, app)) === feed && !stopped;
    feed.sub = link.subscribe(
      { session: { lane: 'B', id: app }, feed: 'checkout' },
      {
        subbed: () => {
          if (!mine()) return;
          feed.again.reset();
          feed.refusal = null;
          feed.live = true;
          deps.stated?.(link.machine, app, null);
          deps.following?.(link.machine, app);
          if (!feed.opened) return void (feed.opened = true);
          // A new channel, or the feed opened again after the endpoint ended it: what changed meanwhile went untold.
          feed.reads.stop();
          feed.reads.reset();
          void reread(feed, mine, ++feed.records);
          serial(link.machine, () => replay(link, app)).catch((error: unknown) => deps.log(`lane B: the checkout of ${link.name}/${app} could not be given back: ${(error as Error).message}`));
        },
        snapshot: () => {},
        event: (_at, body) => {
          if (!mine() || !isObject(body) || typeof body.name !== 'string') return;
          if (body.name === 'session.changed') {
            const read = events.readEventPayload('session.changed', body.payload);
            if (!read.ok) return deps.log(`lane B: ${link.name}/${app}: a session.changed on the checkout feed doesn't read; left out`);
            if (read.value.record.appId !== app) return;
            feed.records += 1; // a read out meanwhile yields to it
            deps.recordChanged?.(link.machine, app, read.value.record);
            return;
          }
          if (body.name === 'session.stated') return deps.stated?.(link.machine, app, body.payload);
          if (!FEED_EVENTS.has(body.name)) return;
          const read = events.readEventPayload(body.name as EventName, body.payload);
          if (!read.ok) return deps.log(`lane B: ${link.name}/${app}: a ${body.name} on the checkout feed doesn't read; left out`);
          if (body.name === 'session.capabilitiesChanged' && (read.value as { appSessionId: string }).appSessionId !== app) return; // its own session's only
          deps.emit(link.machine, body.name as EventName, read.value as never);
        },
        paused: () => void (mine() && deps.stated?.(link.machine, app, null)),
        resumed: () => {},
        ended: (reason) => {
          if (!mine()) return;
          feed.sub = null;
          feed.live = false;
          deps.stated?.(link.machine, app, null);
          if (reason === 'behind' || reason === 'unavailable') {
            const reopen = () => subscribe(feed);
            return reason === 'behind' ? feed.again.after(0, reopen) : feed.again.later(reopen);
          }
          if (feed.refusal !== reason) deps.log(`lane B: the checkout feed of ${link.name}/${app} ended ${reason}`);
          feed.refusal = reason;
          if (!STOPS.has(reason)) deps.unfollowed?.(link.machine, app);
          else if (reason !== 'closed') deps.stopped?.(link.machine, app, reason === 'removed' ? 'removed' : 'grade', feed.opened);
        },
      },
    );
  }

  function close(machine: MachineRef, app: string): void {
    const key = feedKey(machine, app);
    const feed = feeds.get(key);
    if (feed === undefined) return;
    feeds.delete(key);
    feed.again.stop();
    feed.reads.stop();
    feed.sub?.close();
    deps.stated?.(machine, app, null);
  }

  return {
    dispatch,
    open(link, app) {
      if (stopped) return;
      // A peer known not to read feeds is asked for none (while no channel is current, the link holds the feed and asks
      // the next channel's peer itself).
      const peers = link.peerCapabilities();
      if (peers !== null && !peers.includes('rl2.feeds')) return;
      const key = feedKey(link.machine, app);
      const held = feeds.get(key);
      if (held !== undefined && held.link === link && (held.sub !== null || held.again.waiting)) return;
      if (held !== undefined && held.link !== link) close(link.machine, app);
      const retry = () => ownerOf(link).retry({ backoffMs: timing.feedRetryMs });
      const feed: Feed = held?.link === link ? held : { link, app, sub: null, opened: false, live: false, again: retry(), reads: retry(), refusal: null, records: 0 };
      feeds.set(key, feed);
      subscribe(feed);
    },
    close,
    follows: (machine, app) => feeds.get(feedKey(machine, app))?.live === true,
    stop() {
      stopped = true;
      for (const key of [...feeds.keys()]) {
        const [machine, app] = key.split('\n') as [MachineRef, string];
        close(machine, app);
      }
      for (const end of [...waits]) end();
      for (const page of pages.values()) page.off();
      pages.clear();
    },
  };
}
