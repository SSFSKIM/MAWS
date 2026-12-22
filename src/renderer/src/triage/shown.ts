// The sessions the person is looking at keep their place
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "One rule decides the place"): reading a message must
// not move its row away under the eyes. A session is held from when it comes on screen until another is shown. A page or
// another app over it does not end that: the person comes back to the same session. What the session says while it is
// out of sight is news as anyone's, and it is then held anew, as it was found.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { PlaceInput } from '@shared/triage/place';

export interface Hold {
  at: number; // since when it is on screen
  lookAt: string | null; // the person's look before that
  addressedAt: string | null; // the session's last word to them then
  leftAt: number | null; // since when it is out of sight with nothing shown in its place
}

/** What a session's record says of it now. */
export interface Seen { lookAt: string | null; addressedAt: string | null }

export interface ShownState {
  holds: ReadonlyMap<AppSessionId, Hold>;
  left: ReadonlyMap<AppSessionId, string>; // when the person left each session in this run, ahead of its record saying so
}

export const useShownHolds = create<ShownState>(() => ({ holds: new Map(), left: new Map() }));

const time = (at: string | null): number => (at === null ? Number.NEGATIVE_INFINITY : Date.parse(at));
const saidSince = (hold: Hold, addressedAt: string | null): boolean => hold.leftAt !== null && time(addressedAt) > hold.leftAt;

/** The sessions on screen are now `shown`, the window's own focus counted. */
export function show(shown: ReadonlySet<AppSessionId>, seen: (id: AppSessionId) => Seen, now = Date.now()): void {
  const { holds, left } = useShownHolds.getState();
  const next = new Map<AppSessionId, Hold>();
  const gone = new Map(left);
  let changed = false;
  for (const [id, hold] of holds) {
    if (shown.has(id)) continue;
    if (shown.size > 0) {
      gone.set(id, new Date(hold.leftAt ?? now).toISOString());
      changed = true;
      continue;
    }
    next.set(id, hold.leftAt === null ? { ...hold, leftAt: now } : hold);
    changed ||= hold.leftAt === null;
  }
  for (const id of shown) {
    const hold = holds.get(id);
    const { lookAt, addressedAt } = seen(id);
    if (hold === undefined) next.set(id, { at: now, lookAt, addressedAt, leftAt: null });
    else if (hold.leftAt === null) next.set(id, hold);
    else next.set(id, saidSince(hold, addressedAt) ? { at: now, lookAt: new Date(hold.leftAt).toISOString(), addressedAt, leftAt: null } : { ...hold, leftAt: null });
    changed ||= next.get(id) !== hold;
  }
  if (changed) useShownHolds.setState({ holds: next, left: gone });
}

/** How the placing rule reads a hold: not at all once the session has said something new out of sight. */
export const heldAs = (hold: Hold | undefined, addressedAt: string | null): PlaceInput['shown'] =>
  hold === undefined || saidSince(hold, addressedAt) ? undefined : { at: hold.at, lookAt: hold.lookAt, addressedAt: hold.addressedAt };
