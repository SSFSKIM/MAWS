// The window's Peers answers (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §3, §5, §6; M2's Decisions):
// one `peers.list` answer per key, a key being a shown session or the target of a peer whose own level is open.
//
// - Watching. A Peers tool in view for a session holds `peers.watch` for it (main reads the machine's listing only while
//   some window watches), and the first ask of that session waits for the watch to land. Two tools that show one session
//   share one watch; the last to stop showing it lets it go. A level holds no watch: it is drawn under a shown session.
// - Asking. A key is asked for when a tool starts to show it, and again at each raise while one does. One ask of a key
//   is in flight at a time; a raise heard meanwhile asks once more when it answers.
// - The revision. The store holds the highest revision it has heard, from `peers.changed` and from answers. An answer
//   stamped lower is never drawn: it is dropped and, while the key is shown, asked again. Every answer keeps its stamp,
//   and a raise is judged against each answer's own stamp, never against the highest heard: an event and a command's
//   answer travel apart, so one key's answer stamped with a raise can arrive before the event that says it, while
//   another key's answer is still older. A raise with `reader` set (what the reader may see could have shrunk) drops
//   at once every answer stamped below it, shown or not, before the new answers arrive; any other leaves them drawn
//   until they are replaced, so the list does not blink at each read. Either asks again each shown key whose answer is
//   older than it, or that has none.
// - Keeping. A shown session's answer is kept while no tool shows it, drawn when one shows it again until the next
//   answer; a level's answer is kept while its disclosure is open (`keepLevel`) and forgotten when it closes.
// - An answer that says no watch is held (main lost it) watches again and asks once more; a second one is drawn as the
//   failure it is. A route the client could not answer is drawn as a failed read, never as no peers.
// - Try again marks the machine's listing dirty with `peers.touch` (the one window command that does), then asks.
// - Marks (M3): every peer an answer shows that is a thread is marked for the tab's guard (sessions/thread-standing.ts).
//
// The subscription to `peers.changed` is made at the first use and held for the window's life, so a raise heard while
// no tool shows anything still empties what it must. Its client is the window's unless a test connects another.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { PeersRead } from '@shared/peers/model';
import { ipc } from '../../ipc/client';
import { markThread } from '../../sessions/thread-standing'; // M3
import { PEERS_COPY } from './copy';

export const PEERS_TOOL_ID = 'peers';

export interface PeersAnswers {
  answers: ReadonlyMap<AppSessionId, PeersRead>;
}

export const usePeers = create<PeersAnswers>()(() => ({ answers: new Map() }));

let client: MawsBridge | null = null;
let offChanged: (() => void) | null = null;
let heard = 0;
let purged = 0; // the highest `reader` raise whose older answers were dropped
const shown = new Map<AppSessionId, number>(); // the keys a tool shows now, by how many
const watched = new Map<AppSessionId, number>(); // the shown sessions, by how many tools hold their watch
const watching = new Map<AppSessionId, Promise<unknown>>(); // a watch on its way, which the first ask waits for
const kept = new Map<AppSessionId, number>(); // the levels whose disclosure is open
const sessions = new Set<AppSessionId>(); // every key shown as a session: its answer is kept when no tool shows it
const asking = new Set<AppSessionId>();
const again = new Set<AppSessionId>();
const rewatched = new Set<AppSessionId>(); // asked once more after a not-watching answer

const up = (counts: Map<AppSessionId, number>, key: AppSessionId) => counts.set(key, (counts.get(key) ?? 0) + 1).get(key)!;
const down = (counts: Map<AppSessionId, number>, key: AppSessionId) => {
  const left = (counts.get(key) ?? 0) - 1;
  if (left > 0) counts.set(key, left);
  else counts.delete(key);
  return Math.max(left, 0);
};
const once = (release: () => void) => {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    release();
  };
};

/** The client the store asks through, subscribed to `peers.changed` from then on. A test connects its own; off resets. */
export function connectPeers(given: MawsBridge = ipc): () => void {
  reset();
  attach(given);
  return reset;
}

function attach(given: MawsBridge): void {
  client = given;
  offChanged = given.on('peers.changed', ({ revision, reader }) => raised(revision, reader));
}

// The app connects none: the first use takes the window's own, and keeps what that use has registered (a reset here
// emptied the first show's registration, so its answer was dropped and the first Peers opened stayed blank).
const clientOf = (): MawsBridge => client ?? (attach(ipc), client!);

function reset(): void {
  offChanged?.();
  offChanged = null;
  client = null;
  heard = 0;
  purged = 0;
  for (const set of [shown, watched, watching, kept]) set.clear();
  for (const set of [sessions, asking, again, rewatched]) set.clear();
  usePeers.setState({ answers: new Map() });
}

function raised(revision: number, reader: boolean): void {
  if (reader && revision > purged) {
    purged = revision;
    const held = usePeers.getState().answers;
    const kept = new Map([...held].filter(([, read]) => read.revision >= revision));
    if (kept.size !== held.size) usePeers.setState({ answers: kept });
  }
  heard = Math.max(heard, revision);
  const answers = usePeers.getState().answers;
  for (const key of shown.keys()) if ((answers.get(key)?.revision ?? -1) < revision) void ask(key);
}

const watch = (key: AppSessionId, on: boolean) => {
  const sent = clientOf().invoke('peers.watch', { on, appSessionId: key });
  if (!on) return void watching.delete(key);
  const landed: Promise<unknown> = sent.then(() => {
    if (watching.get(key) === landed) watching.delete(key);
  });
  watching.set(key, landed);
};

// M3 (§9): each peer an answer shows that is a thread is marked for the tab's guard, with what the answer says of it
function markThreads(read: PeersRead): void {
  if (!read.ok) return;
  for (const peer of [...(read.spawner?.kind === 'peer' ? [read.spawner.peer] : []), ...read.spawned]) {
    if (peer.thread) markThread(peer.target, peer.state === 'ended' || peer.state === 'stopped' ? peer.state : 'live');
  }
}

function place(key: AppSessionId, read: PeersRead): void {
  if (!sessions.has(key) && !kept.has(key)) return; // a level closed while it was asked
  markThreads(read);
  usePeers.setState((state) => ({ answers: new Map(state.answers).set(key, read) }));
}

async function ask(key: AppSessionId): Promise<void> {
  if (asking.has(key)) {
    again.add(key);
    return;
  }
  asking.add(key);
  const landing = watching.get(key);
  if (landing !== undefined) await landing;
  const result = await clientOf().invoke('peers.list', { appSessionId: key });
  asking.delete(key);
  const more = again.delete(key);
  const read: PeersRead = result.ok ? result.value : { ok: false, revision: heard, why: 'failed', detail: PEERS_COPY.unreached };
  if (read.revision < heard) {
    if (shown.has(key)) void ask(key);
    return;
  }
  heard = read.revision;
  if (!read.ok && read.why === 'not-watching' && watched.size > 0 && !rewatched.has(key)) {
    rewatched.add(key);
    for (const session of watched.keys()) watch(session, true);
    void ask(key);
    return;
  }
  rewatched.delete(key);
  place(key, read);
  if (more && shown.has(key)) void ask(key);
}

/** A Peers tool shows `key` as its session: its watch is held and it is asked for, until the release. */
export function showPeers(key: AppSessionId): () => void {
  sessions.add(key);
  up(shown, key);
  if (up(watched, key) === 1) watch(key, true);
  void ask(key);
  return once(() => {
    down(shown, key);
    if (down(watched, key) === 0) watch(key, false);
  });
}

/** A tool shows the level of the peer `key` (its own spawned sessions): it is asked for, and at each raise, until the release. */
export function showLevel(key: AppSessionId): () => void {
  up(shown, key);
  void ask(key);
  return once(() => void down(shown, key));
}

/**
 * The level of the peer `key` is open: its answer is kept until the release, then forgotten. The forgetting waits for
 * the current task's effects (M3): a drill-in opened from a level keeps it as the list that held it unmounts.
 */
export function keepLevel(key: AppSessionId): () => void {
  up(kept, key);
  return once(() => {
    if (down(kept, key) > 0 || sessions.has(key)) return;
    queueMicrotask(() => {
      if (kept.has(key) || sessions.has(key)) return;
      const answers = new Map(usePeers.getState().answers);
      if (answers.delete(key)) usePeers.setState({ answers });
    });
  });
}

/** Try again: the machine's listing is marked dirty for the shown session, then `key` is asked for. */
export function retryPeers(session: AppSessionId, key: AppSessionId): void {
  void clientOf()
    .invoke('peers.touch', { appSessionId: session })
    .then(() => ask(key));
}

/** The shown session's turn ended: the machine's listing is read again (a spawn made in the turn). */
export function touchPeers(session: AppSessionId): void {
  void clientOf().invoke('peers.touch', { appSessionId: session });
}
