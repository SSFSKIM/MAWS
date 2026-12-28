// What main keeps of the sessions of other machines that no window has open any more (RW5, docs/doperpowers/specs/
// 2026-12-24-rw5-current-view-design.md, "Coming back to a session"): the last this Mac saw of each, so that coming back
// to one draws at once, as last known, while its machine is asked. The subscription is not kept: the session's host parks
// on its own time.
//
// - In memory, in main alone. A lane puts a session here as its last tab lets it go and takes it out as one opens it, so
//   a session is either followed or kept, never both. What was put is not changed here, nor read by anything else.
// - Bounded by how many and by their bytes together; the one let go longest ago goes first, and one that alone passes a
//   quarter of the bytes is not kept.
// - It is this person's sight of the session, and goes with it: with the link it came over (signed out, another member
//   signed in, the machine gone from the roster, this Mac's access there ended: each ends the link's object), with access
//   to the session (`ownerOf(link).onBarred`), and with what the machines' lists say of it, asked at each `look`: another
//   owner, or another machine that has the session now.
//
// A copy that outlives the app would fill this at its start and be told of each `put` and each end; what it needs of a
// value is that it be plain data, which each lane's says of itself.
import type { MachineRef } from '@shared/machine/ref';
import type { RemoteLink } from '../machines/remote/link';
import { ownerOf } from '../machines/remote/owner';

/** Real sessions weigh 10 KB to 1 MB here, most under a half (the spec's report): the bytes bound a few large ones. */
export const KEPT_SESSIONS = 30;
export const KEPT_BYTES = 32 * 1024 * 1024;

export interface KeptSessions {
  /** One lane's: each keeps values of its own shape, and a listing can change the lane a tab's session is taken for. */
  of(lane: 'A' | 'B'): KeptLane;
  /** The machines' lists changed. */
  refresh(): void;
  size(): { sessions: number; bytes: number };
}
export interface KeptLane {
  put(link: RemoteLink, session: string, value: object, bytes: number): void;
  /** What was kept of the session as this link gave it, which is kept no more; null for nothing. */
  take(link: RemoteLink, session: string): object | null;
  /** Whether the session was let go before over this link: a window may still draw it from then, whatever is kept here. */
  seen(link: RemoteLink, session: string): boolean;
  /** `take`'s, left where it is. */
  look(link: RemoteLink, session: string): object | null;
}

export interface KeptLists {
  /** Whose the session is; undefined where they don't say. */
  ownerOf(machine: MachineRef, session: string): string | undefined;
  /** Whether they have the session on another machine, and not on this one. */
  movedFrom(machine: MachineRef, session: string): boolean;
}

export interface KeptSessionsDeps {
  /** Machines.remote: what came over another link of the machine is nobody's here. */
  remote(machine: MachineRef): RemoteLink | null;
  /** The machines' lists as they are now, read once for each look at what is kept. */
  lists?(): KeptLists;
  sessions?: number;
  bytes?: number;
}

type Kept = { link: RemoteLink; session: string; value: object; bytes: number; owner: string | undefined };

export function createKeptSessions(deps: KeptSessionsDeps): KeptSessions {
  const most = { sessions: deps.sessions ?? KEPT_SESSIONS, bytes: deps.bytes ?? KEPT_BYTES };
  const kept = new Map<string, Kept>(); // the one let go longest ago first
  const seen = new WeakMap<RemoteLink, Set<string>>();
  let total = 0;

  function drop(key: string): void {
    total -= kept.get(key)?.bytes ?? 0;
    kept.delete(key);
  }

  function stands(entry: Kept, lists = deps.lists?.()): boolean {
    const { link, session } = entry;
    if (deps.remote(link.machine) !== link || ownerOf(link).barred(session) || lists?.movedFrom(link.machine, session) === true) return false;
    const now = lists?.ownerOf(link.machine, session);
    entry.owner ??= now; // the lists can lack a session for a while, and say it is another's after
    return now === undefined || now === entry.owner;
  }

  function look(key: string, link: RemoteLink): Kept | null {
    const entry = kept.get(key);
    return entry?.link === link && stands(entry) ? entry : null;
  }

  function refresh(): void {
    if (kept.size === 0) return;
    const lists = deps.lists?.();
    for (const [key, entry] of [...kept]) if (!stands(entry, lists)) drop(key);
  }

  const lane = (name: 'A' | 'B'): KeptLane => {
    const keyOf = (link: RemoteLink, session: string) => `${name}/${link.machine}/${session}`;
    return {
      put(link, session, value, bytes) {
        const key = keyOf(link, session);
        drop(key);
        let before = seen.get(link);
        if (before === undefined) {
          seen.set(link, (before = new Set()));
          ownerOf(link).onBarred(refresh);
          link.onState(refresh);
        }
        before.add(key);
        const entry: Kept = { link, session, value, bytes, owner: undefined }; // `stands` fills it in
        if (bytes > most.bytes / 4 || !stands(entry)) return;
        kept.set(key, entry);
        total += bytes;
        for (const oldest of kept.keys()) {
          if (kept.size <= most.sessions && total <= most.bytes) break;
          drop(oldest);
        }
      },
      take(link, session) {
        const key = keyOf(link, session);
        const entry = look(key, link);
        drop(key);
        return entry?.value ?? null;
      },
      seen: (link, session) => seen.get(link)?.has(keyOf(link, session)) === true,
      look: (link, session) => look(keyOf(link, session), link)?.value ?? null,
    };
  };
  return { of: lane, refresh, size: () => ({ sessions: kept.size, bytes: total }) };
}
