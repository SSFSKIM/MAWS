// The lists hold still while the pointer or the keyboard is in them
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar"): every session keeps the place and the
// rank it is shown with, and its mark, title and age stay live. What is held is always what was drawn last, never what
// stood when the person came in: the keyboard's focus can stay in the list for hours while rows arrive in it, and the
// pointer that then comes to one of them must find it where it is. What the person does themselves moves at once. A
// session that comes to need them is not kept from them: under the keyboard alone it is listed at once, since nothing is
// under a pointer to move, and under the pointer the list's heading counts it and says that it is new. Only lists already
// on screen are held: opening a project, or going to the other view, shows its lists as the sessions stand then.
import { useMemo, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { Listing } from '../triage/places';
import { triageOf, useTriage, type TriageState } from '../triage/store';

type Of = ReadonlyMap<AppSessionId, Listing>;
type Acts = Pick<TriageState, 'entries' | 'acting'>;
/** What the lists showed last. */
export interface Settled {
  of: Of;
  gone: Of; // sessions that went while the lists were held, as they were: one that comes back (an archive undone) takes its place again
  acts: Acts;
}
export interface Holding {
  pointer: boolean;
  focused: AppSessionId | null; // the session the keyboard is on, which never moves by itself
  own: ReadonlySet<AppSessionId>; // sessions the person started here
}
export interface Held { settled: Settled; unlisted: number } // `unlisted`: how many need the person and are not listed so yet

const NONE: Of = new Map();
const alike = (a: Of, b: Of): Of => (a.size === b.size && [...b].every(([id, listing]) => a.get(id) === listing) ? a : b);
/** `next`, or `was` itself where the two say the same. */
function settle(was: Settled, next: Settled): Settled {
  const [of, gone] = [alike(was.of, next.of), alike(was.gone, next.gone)];
  const same = of === was.of && gone === was.gone && was.acts.entries === next.acts.entries && was.acts.acting === next.acts.acting;
  return same ? was : { of, gone, acts: next.acts };
}

// Whether the session came to need the person since it was drawn: in Needs attention, or in the Attention view's own, which
// a program's session enters by a wait and not by the error it stood under
const calls = (then: Listing | undefined, live: Listing): boolean =>
  live.placed.place === 'attention' && (then?.placed.place !== 'attention' || (live.inAttention && !then.inAttention));

// Which project it is filed under is not held. The page can hear of a session in a new folder a moment before that folder's
// project, and of the project before the key its machine derives for it: held as it was filed first, it would be in no
// project's list for as long as someone is in the lists.
// Nor is whose team it is in: a team is counted and opened as it is, and one held under a lead that is gone would be out of sight.
const filed = (then: Listing, { group, inProject, lead }: Listing): Listing => (then.group === group && then.inProject === inProject && then.lead === lead ? then : { ...then, group, inProject, lead });

/** What the lists show next, from what they showed last. Asked again with its own answer, it answers the same one. */
export function heldPlaces(was: Settled, now: { of: Of; acts: Acts }, { pointer, focused, own }: Holding): Held {
  const of = new Map<AppSessionId, Listing>();
  let unlisted = 0;
  for (const [id, live] of now.of) {
    const then = was.of.get(id) ?? was.gone.get(id);
    const acted = triageOf(now.acts, id) !== triageOf(was.acts, id) || (then === undefined && own.has(id));
    if (acted || (!pointer && (then === undefined || (calls(then, live) && id !== focused)))) of.set(id, live);
    else {
      if (then !== undefined) of.set(id, filed(then, live));
      if (calls(then, live) && live.inAttention) unlisted += 1;
    }
  }
  const gone = new Map([...was.gone, ...was.of].filter(([id]) => !now.of.has(id)));
  return { settled: settle(was, { of, gone, acts: now.acts }), unlisted };
}

/** The places as the lists arrange them: `of`, held while `holding` and `shown`, which lists are on screen, stays the same. */
export function useHeldPlaces(of: Of, holding: boolean, shown: string, { pointer, focused, own }: Holding): { arranged: Of; unlisted: number } {
  const entries = useTriage((s) => s.entries);
  const acting = useTriage((s) => s.acting);
  const [settled, setSettled] = useState<Settled>({ of, gone: NONE, acts: { entries, acting } });
  const [drawn, setDrawn] = useState(shown);
  const held = useMemo((): Held => {
    const acts = { entries, acting };
    return holding && drawn === shown ? heldPlaces(settled, { of, acts }, { pointer, focused, own }) : { settled: settle(settled, { of, gone: NONE, acts }), unlisted: 0 };
  }, [holding, drawn, shown, settled, of, entries, acting, pointer, focused, own]);
  if (held.settled !== settled) setSettled(held.settled);
  if (drawn !== shown) setDrawn(shown);
  return { arranged: held.settled.of, unlisted: held.unlisted };
}

/** A set as the lists read it: while `holding` nothing leaves it, and while `still` nothing enters it either. */
export function useHeldSet<T>(now: ReadonlySet<T>, holding: boolean, still = false): ReadonlySet<T> {
  const [kept, setKept] = useState(now);
  const added = still ? [] : [...now].filter((item) => !kept.has(item));
  const next = !holding ? now : added.length === 0 ? kept : new Set([...kept, ...added]);
  if (next !== kept) setKept(next);
  return next;
}

/** `next` in `previous`'s order, what is new after it. */
export function holdOrder<T>(next: readonly T[], previous: readonly string[], key: (item: T) => string): T[] {
  const rank = new Map(previous.map((item, index) => [item, index]));
  return [...next].sort((a, b) => (rank.get(key(a)) ?? previous.length) - (rank.get(key(b)) ?? previous.length));
}

/** The keys of an order while it is held: what is new comes last and keeps that place. `by` is what the person orders by, whose change orders all again. */
export function useHeldOrder(keys: readonly string[], holding: boolean, by: string): readonly string[] {
  const [kept, setKept] = useState({ keys, by });
  const known = useMemo(() => new Set(kept.keys), [kept]);
  const added = keys.filter((key) => !known.has(key));
  const next = !holding || kept.by !== by ? keys : added.length === 0 ? kept.keys : [...kept.keys, ...added];
  if (next !== kept.keys || kept.by !== by) setKept({ keys: next, by });
  return next;
}
