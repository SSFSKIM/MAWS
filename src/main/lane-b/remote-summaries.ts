// What the sessions of every other machine say of themselves (RW10 G3; docs/protocol/session-summaries.md): one
// machine-wide feed per link (`sub {feed: 'summaries'}`), open while the link is up and its peer lists `rl2.summaries`,
// said to the windows as `remote.summaries` and to the notifier (`onChange`).
//
// What a machine said stands when its link goes, as no longer current, until its next snapshot replaces it; a machine
// taken off the roster, access taken away, or a peer without the feed takes all of it. Nothing of a session closed to this
// person is said while it is. A feed that ended `behind` is opened again at once and one the machine couldn't serve on the
// link's backoff, after what is on screen.
import type { AppSessionId } from '@shared/graph/ids';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import { readSummaries, SUMMARIES_CAPABILITY, UNSAID, type SummariesBody, type SummaryParts, type SummaryRow } from '@shared/sessions/summary';
import type { RemoteLink, Subscription } from '../machines/remote/link';
import { ownerOf, type MachineOwner, type Retry } from '../machines/remote/owner';

/** One session's summary before a word of its machine's and after it; `was` null for one that is new here. */
export interface SummaryMove { app: string; was: SummaryParts | null; is: SummaryParts }
/** `opening`: they came with a feed's snapshot, so how long ago anything of it happened isn't told by its coming now. */
export interface SummariesChange { machine: MachineRef; opening: boolean; moved: readonly SummaryMove[] }

export interface RemoteSummaries {
  of(machine: MachineRef, app: string): SummaryParts | null;
  /** Every machine's said again, for a page that just announced itself. */
  sayAgain(): void;
  onChange(listener: (change: SummariesChange) => void): () => void;
  stop(): void;
}

export interface RemoteSummariesDeps {
  remote(machine: MachineRef): RemoteLink | null;
  onRemote(listener: (machines: readonly MachineRef[]) => void): () => void;
  emit<N extends EventName>(machine: MachineRef, name: N, payload: EventPayload<N>): void;
  timing?: { feedRetryMs?: readonly [number, number] };
  log(line: string): void;
}

type Feed = {
  link: RemoteLink;
  owner: MachineOwner;
  sub: Subscription | null;
  again: Retry;
  /** The `h2` list of the channel that has no feed: not asked again while it is current. */
  refusedOn: readonly string[] | null;
  /** What each session said, whoever may see it here. */
  sessions: Map<string, SummaryParts>;
  /** As of when, by the machine's clock; null before its first word. */
  at: string | null;
  got: number; // when that came, by this Mac's
  current: boolean;
  off(): void;
};

const REOPENS: ReadonlySet<string> = new Set(['behind', 'unavailable']);
const partsOf = ({ session: _session, lane: _lane, ...parts }: SummaryRow): Partial<SummaryParts> => (void _session, void _lane, parts);

export function createRemoteSummaries(deps: RemoteSummariesDeps): RemoteSummaries {
  const retryMs = deps.timing?.feedRetryMs ?? [1000, 30_000];
  const feeds = new Map<MachineRef, Feed>();
  const listeners = new Set<(change: SummariesChange) => void>();
  let stopped = false;

  const live = (machine: MachineRef, feed: Feed) => !stopped && feeds.get(machine) === feed;
  const say = (machine: MachineRef, feed: Feed) => {
    const sessions = [...feed.sessions].filter(([app]) => !feed.owner.barred(app)).map(([app, parts]) => ({ appSessionId: app as AppSessionId, ...parts }));
    deps.emit(machine, 'remote.summaries', { machine, current: feed.current, at: feed.at, whole: true, sessions, gone: [] });
  };
  const drop = (machine: MachineRef, feed: Feed) => {
    const had = feed.at !== null;
    Object.assign(feed, { sessions: new Map(), at: null, current: false });
    if (had) say(machine, feed);
  };
  const tell = (machine: MachineRef, feed: Feed, opening: boolean, moved: SummaryMove[]) => {
    const open = moved.filter(({ app }) => !feed.owner.barred(app));
    if (open.length > 0) for (const listener of [...listeners]) listener({ machine, opening, moved: open });
  };

  function snapshot(machine: MachineRef, feed: Feed, body: SummariesBody): void {
    const was = feed.sessions;
    feed.sessions = new Map(body.sessions.map((row) => [row.session, { ...UNSAID, ...partsOf(row) }]));
    Object.assign(feed, { at: body.at, got: Date.now(), current: true });
    say(machine, feed);
    tell(machine, feed, true, [...feed.sessions].map(([app, is]) => ({ app, was: was.get(app) ?? null, is })));
  }

  function change(machine: MachineRef, feed: Feed, body: SummariesBody): void {
    const moved: SummaryMove[] = [];
    for (const app of body.gone ?? []) feed.sessions.delete(app);
    for (const row of body.sessions) {
      const was = feed.sessions.get(row.session) ?? null;
      const is = { ...(was ?? UNSAID), ...partsOf(row) };
      feed.sessions.set(row.session, is);
      moved.push({ app: row.session, was, is });
    }
    Object.assign(feed, { at: body.at, got: Date.now() });
    const open = body.sessions.filter(({ session }) => !feed.owner.barred(session));
    deps.emit(machine, 'remote.summaries', { machine, current: true, at: feed.at, sessions: open.map((row) => ({ appSessionId: row.session as AppSessionId, ...partsOf(row) })), gone: (body.gone ?? []) as AppSessionId[] });
    tell(machine, feed, false, moved);
  }

  /** What was said is of before: said once, as its time stands. */
  function stale(machine: MachineRef, feed: Feed): void {
    if (!feed.current) return;
    feed.current = false;
    // A machine that has nothing new to say says nothing: its word stood until it was last heard
    const heard = feed.link.heardAt?.() ?? feed.got;
    if (feed.at !== null && heard > feed.got) feed.at = new Date(Date.parse(feed.at) + heard - feed.got).toISOString();
    deps.emit(machine, 'remote.summaries', { machine, current: false, at: feed.at, sessions: [], gone: [] });
  }

  function subscribe(machine: MachineRef, feed: Feed): void {
    const { link } = feed;
    const mine = () => live(machine, feed) && feed.sub === sub;
    const lost = (what: string) => {
      deps.log(`lane B: the summaries of ${link.name} ${what}: asked for again`);
      feed.sub = null;
      sub.close();
      stale(machine, feed);
      feed.again.later(() => ensure(machine, feed));
    };
    const sub: Subscription = link.subscribe(
      { feed: 'summaries' },
      {
        subbed: () => {
          if (mine()) feed.again.reset();
        },
        snapshot: (_at, value) => {
          if (!mine()) return;
          const body = readSummaries(value);
          if (body === null) return lost('don’t read');
          snapshot(machine, feed, body);
        },
        event: (_at, value) => {
          if (!mine()) return;
          const body = readSummaries(value);
          if (body === null) return lost('don’t read'); // or too large to carry: what they are now isn't known
          change(machine, feed, body);
        },
        paused: () => {},
        resumed: () => {},
        ended: (reason) => {
          if (!mine()) return;
          feed.sub = null;
          if (link.ended() !== null) return;
          stale(machine, feed);
          const reopen = () => ensure(machine, feed);
          if (reason === 'behind') return feed.again.after(0, reopen);
          if (REOPENS.has(reason)) return feed.again.later(reopen);
          deps.log(`lane B: the summaries of ${link.name} ended ${reason}: none on this channel`);
          feed.refusedOn = link.peerCapabilities();
          drop(machine, feed);
        },
      },
    );
    feed.sub = sub;
  }

  function ensure(machine: MachineRef, feed: Feed): void {
    if (!live(machine, feed) || feed.sub !== null || feed.again.waiting) return;
    const peers = feed.link.peerCapabilities();
    if (feed.link.state() !== 'up' || peers === null || peers === feed.refusedOn) return;
    if (peers.includes(SUMMARIES_CAPABILITY)) return subscribe(machine, feed);
    feed.refusedOn = peers;
    drop(machine, feed);
  }

  function moved(machine: MachineRef, feed: Feed): void {
    if (!live(machine, feed)) return;
    if (feed.link.ended() === 'removed') return drop(machine, feed);
    if (feed.link.peerCapabilities() === null) feed.refusedOn = null;
    if (feed.link.state() !== 'up') stale(machine, feed);
    ensure(machine, feed);
  }

  function close(feed: Feed): void {
    feed.off();
    feed.again.stop();
    const { sub } = feed;
    feed.sub = null;
    sub?.close();
  }

  function attach(machine: MachineRef, link: RemoteLink, was: Feed | undefined): void {
    const owner = ownerOf(link);
    const feed: Feed = { link, owner, sub: null, again: owner.retry({ backoffMs: retryMs }), refusedOn: null, sessions: was?.sessions ?? new Map(), at: was?.at ?? null, got: 0, current: false, off: () => {} };
    feeds.set(machine, feed);
    const offs = [
      owner.onPhase(() => moved(machine, feed)),
      link.onState(() => moved(machine, feed)),
      link.onCaps(() => moved(machine, feed)),
      link.onChannel(() => live(machine, feed) && stale(machine, feed)), // the snapshot on this one makes it current again
      // said after the session's own word (`remote.view`), as its attention is
      owner.onBarred(() => queueMicrotask(() => live(machine, feed) && feed.at !== null && say(machine, feed))),
    ];
    feed.off = () => offs.forEach((off) => off());
    if (was?.current === true) say(machine, feed);
    moved(machine, feed);
  }

  const offRemote = deps.onRemote((machines) => {
    if (stopped) return;
    for (const [machine, feed] of [...feeds]) {
      const link = machines.includes(machine) ? deps.remote(machine) : null;
      if (link === feed.link) continue;
      close(feed);
      if (link !== null) {
        attach(machine, link, feed);
        continue;
      }
      drop(machine, feed);
      feeds.delete(machine);
    }
    for (const machine of machines) {
      const link = deps.remote(machine);
      if (link !== null && !feeds.has(machine)) attach(machine, link, undefined);
    }
  });

  return {
    of(machine, app) {
      const feed = feeds.get(machine);
      return feed === undefined || feed.owner.barred(app) ? null : (feed.sessions.get(app) ?? null);
    },
    sayAgain() {
      for (const [machine, feed] of feeds) if (feed.at !== null) say(machine, feed);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    stop() {
      stopped = true;
      offRemote();
      for (const feed of feeds.values()) close(feed);
      feeds.clear();
      listeners.clear();
    },
  };
}
