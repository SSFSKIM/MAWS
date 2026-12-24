// UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, M3; Interfaces §D; B7): the record
// Back and Forward walk, as a table of cases over `seen` and `gone` (steps over the layout are visits.test.ts's). Since session
// tabs (2026-12-22) a place is a space, a page, or the Overview over one of these.
import { describe, expect, it } from 'vitest';
import type { Destination } from '@shared/ipc/schema/layout';
import type { SpaceKey } from '@shared/layout/spaces';
import { EMPTY_RECORD, gone, PLACES_MAX, seen, type Place, type PlaceRecord } from './places';

const space = (key: string): Place => ({ kind: 'space', key: key as SpaceKey });
const keys = (...ids: string[]) => new Set(ids as SpaceKey[]);
const page = (destination: Destination): Place => ({ kind: 'page', destination });
const customize = (view: 'mine' | 'discover' = 'mine'): Destination => ({ kind: 'customize', view, show: 'all' });
const over = (place: Place): Place => {
  if (place.kind === 'overview') throw new Error('the Overview is over a space or a page');
  return { kind: 'overview', over: place };
};
const [A, B, C] = ['a', 'b', 'c'].map(space) as [Place, Place, Place];
const P = page(customize());
const record = (entries: Place[], at = entries.length - 1): PlaceRecord => ({ entries, at });
const walk = (...places: Place[]) => places.reduce(seen, EMPTY_RECORD);

describe('the record of places', () => {
  it('keeps fifty entries: the fifty-first drops the oldest', () => {
    const places = Array.from({ length: PLACES_MAX + 1 }, (_, i) => space(`t${i}`));
    const r = walk(...places);
    expect(r.entries).toHaveLength(PLACES_MAX);
    expect(r.entries[0]).toEqual(space('t1'));
    expect(r.entries.at(-1)).toEqual(space(`t${PLACES_MAX}`));
    expect(r.at).toBe(PLACES_MAX - 1);
  });

  it('rule 1: the place it is at again replaces the entry, so a page’s view follows, and nothing else changes', () => {
    const later = page(customize('discover'));
    expect(seen(record([A, P]), later)).toEqual(record([A, later]));
    expect(seen(record([A, B], 1), B)).toEqual(record([A, B]));
    expect(seen(record([A, B, C], 1), B)).toEqual(record([A, B, C], 1)); // what is ahead stays
  });

  it('rule 2: the Overview closed onto the place it was opened over is a step back, the entry kept ahead', () => {
    expect(seen(record([A, over(A)]), A)).toEqual(record([A, over(A)], 0));
    expect(seen(record([A, P, over(P)]), P)).toEqual(record([A, P, over(P)], 1));
  });

  it('a space gone to from a space is a new visit, never a step back', () => {
    expect(seen(record([A, B]), A)).toEqual(record([A, B, A]));
    expect(seen(record([A, over(B)]), A)).toEqual(record([A, over(B), A])); // the Overview over another place: no step back either
  });

  it('gone: a dropped space’s entries and the Overview entries over it leave, and neighbours that became the same are one', () => {
    expect(gone(record([A, B, over(B), C]), keys('b'))).toEqual(record([A, C]));
    expect(gone(record([A, B, A]), keys('b'))).toEqual(record([A], 0));
    expect(gone(record([A, B, over(A), A, C], 4), keys('b'))).toEqual(record([A, over(A), A, C], 3));
    expect(gone(record([P, A, P]), keys('a'))).toEqual(record([P], 0)); // a page by its kind
  });

  it('gone: the position stays on its entry when it survives, else moves to the nearest entry before it that does', () => {
    expect(gone(record([A, B, C], 0), keys('b'))).toEqual(record([A, C], 0));
    expect(gone(record([A, B, C], 2), keys('c'))).toEqual(record([A, B], 1));
    expect(gone(record([A, B, over(B), C], 2), keys('b'))).toEqual(record([A, C], 0));
    expect(gone(record([A, B, C], 0), keys('a'))).toEqual(record([B, C], -1)); // none before it
    expect(gone(record([A]), keys('a'))).toEqual(EMPTY_RECORD);
    const kept = record([A, B]);
    expect(gone(kept, keys('z'))).toEqual(kept); // the control: a space the record never held takes nothing out
  });
});
