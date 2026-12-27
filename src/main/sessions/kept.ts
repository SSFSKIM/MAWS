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
  put(link: RemoteLink, session: string, value: object, bytes: number): void;
  /** What was kept of the session as this link gave it, which is kept no more; null for nothing. */
  take(link: RemoteLink, session: string): object | null;
  /** Whether the session was let go before over this link: a window may still draw it from then, whatever is kept here. */
  seen(link: RemoteLink, session: string): boolean;
  /** `take`'s, left where it is. */
  look(link: RemoteLink, session: string): object | null;
  /** The machines' lists changed. */
  refresh(): void;
  size(): { sessions: number; bytes: number };
}

export interface KeptSessionsDeps {
  /** Machines.remote: what came over another link of the machine is nobody's here. */
  remote(machine: MachineRef): RemoteLink | null;
  /** Whose the session is, as the machines' lists say; undefined while they don't. */
  ownerOf?(machine: MachineRef, session: string): string | undefined;
  /** Whether they have the session on another machine, and not on this one. */
  movedFrom?(machine: MachineRef, session: string): boolean;
  sessions?: number;
  bytes?: number;
}

type Kept = { link: RemoteLink; session: string; value: object; bytes: number; owner: string | undefined };

export function createKeptSessions(deps: KeptSessionsDeps): KeptSessions {
  const most = { sessions: deps.sessions ?? KEPT_SESSIONS, bytes: deps.bytes ?? KEPT_BYTES };
  const kept = new Map<string, Kept>(); // the one let go longest ago first
  const seen = new WeakMap<RemoteLink, Set<string>>();
  let total = 0;
  const keyOf = (machine: MachineRef, session: string) => `${machine}/${session}`;

  function drop(key: string): void {
    total -= kept.get(key)?.bytes ?? 0;
    kept.delete(key);
  }

  function stands({ link, session, owner }: Kept): boolean {
    if (deps.remote(link.machine) !== link || ownerOf(link).barred(session) || deps.movedFrom?.(link.machine, session) === true) return false;
    const now = deps.ownerOf?.(link.machine, session);
    return owner === undefined || now === undefined || now === owner;
  }

  function look(link: RemoteLink, session: string): Kept | null {
    const entry = kept.get(keyOf(link.machine, session));
    return entry?.link === link && stands(entry) ? entry : null;
  }

  function refresh(): void {
    for (const [key, entry] of [...kept]) if (!stands(entry)) drop(key);
  }

  return {
    put(link, session, value, bytes) {
      const key = keyOf(link.machine, session);
      drop(key);
      let before = seen.get(link);
      if (before === undefined) {
        seen.set(link, (before = new Set()));
        ownerOf(link).onBarred(refresh);
        link.onState(refresh);
      }
      before.add(session);
      const entry: Kept = { link, session, value, bytes, owner: deps.ownerOf?.(link.machine, session) };
      if (bytes > most.bytes / 4 || !stands(entry)) return;
      kept.set(key, entry);
      total += bytes;
      for (const oldest of kept.keys()) {
        if (kept.size <= most.sessions && total <= most.bytes) break;
        drop(oldest);
      }
    },
    take(link, session) {
      const entry = look(link, session);
      drop(keyOf(link.machine, session));
      return entry?.value ?? null;
    },
    seen: (link, session) => seen.get(link)?.has(session) === true,
    look: (link, session) => look(link, session)?.value ?? null,
    refresh,
    size: () => ({ sessions: kept.size, bytes: total }),
  };
}
