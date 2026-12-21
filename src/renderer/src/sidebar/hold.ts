// The lists hold still while the pointer or the keyboard is in them
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar"): every session keeps the place and the
// rank it had when the person came in, and its mark, title and age stay live. What the person does themselves moves at
// once. A session that comes to need them is not kept from them: under the keyboard alone it is listed at once, since
// nothing is under a pointer to move, and under the pointer the list's heading counts it and says that it is new.
import { useMemo, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { Listing } from '../triage/places';
import { triageOf, useTriage, type TriageState } from '../triage/store';

type Of = ReadonlyMap<AppSessionId, Listing>;
type Acts = Pick<TriageState, 'entries' | 'acting'>;
export interface Settled { of: Of; acts: Acts }
export interface Holding {
  pointer: boolean;
  focused: AppSessionId | null; // the session the keyboard is on, which never moves by itself
  own: ReadonlySet<AppSessionId>; // sessions the person started here
}
export interface Held { arranged: Of; unlisted: number } // `unlisted`: how many need the person and are not listed so yet

export function heldPlaces(was: Settled, now: Settled, { pointer, focused, own }: Holding): Held {
  const arranged = new Map<AppSessionId, Listing>();
  let unlisted = 0;
  for (const [id, live] of now.of) {
    const then = was.of.get(id);
    const acted = triageOf(now.acts, id) !== triageOf(was.acts, id) || (then === undefined && own.has(id));
    const calls = live.placed.place === 'attention' && then?.placed.place !== 'attention';
    if (acted || (!pointer && (then === undefined || (calls && id !== focused)))) arranged.set(id, live);
    else {
      if (then !== undefined) arranged.set(id, then);
      if (calls && live.inAttention) unlisted += 1;
    }
  }
  return { arranged, unlisted };
}

/** The places as the lists arrange them: `of`, held while `holding`. */
export function useHeldPlaces(of: Of, holding: boolean, { pointer, focused, own }: Holding): Held {
  const entries = useTriage((s) => s.entries);
  const acting = useTriage((s) => s.acting);
  const [settled, setSettled] = useState<Settled>({ of, acts: { entries, acting } });
  if (!holding && (settled.of !== of || settled.acts.entries !== entries || settled.acts.acting !== acting)) setSettled({ of, acts: { entries, acting } });
  return useMemo(
    () => (holding ? heldPlaces(settled, { of, acts: { entries, acting } }, { pointer, focused, own }) : { arranged: of, unlisted: 0 }),
    [holding, settled, of, entries, acting, pointer, focused, own],
  );
}

/** `next` in `previous`'s order, what is new after it. */
export function holdOrder<T>(next: T[], previous: readonly T[], key: (item: T) => string): T[] {
  const rank = new Map(previous.map((item, index) => [key(item), index]));
  return [...next].sort((a, b) => (rank.get(key(a)) ?? previous.length) - (rank.get(key(b)) ?? previous.length));
}
