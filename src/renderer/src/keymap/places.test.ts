// UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, M3; Interfaces §D; B7): the record
// Back and Forward walk, as a table of cases over `seen`, `gone` and `target`, and the projection it reads. Since session
// tabs (2026-12-22) a place is a space, a page, or the Overview over one of these.
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { Destination } from '@shared/ipc/schema/layout';
import { HOME, type SpaceKey } from '@shared/layout/spaces';
import { createLayoutStore } from '../stores/layout';
import { EMPTY_RECORD, gone, PLACES_MAX, placeOf, projectionOf, samePlace, seen, target, type Place, type PlaceRecord } from './places';

const space = (key: string): Place => ({ kind: 'space', key: key as SpaceKey });
const keys = (...ids: string[]) => new Set(ids as SpaceKey[]);
const page = (destination: Destination): Place => ({ kind: 'page', destination });
const customize = (view: 'mine' | 'discover' = 'mine'): Destination => ({ kind: 'customize', view, show: 'all' });
const over = (place: Place): Place => {
  if (place.kind === 'overview') throw new Error('the Overview is over a space or a page');
  return { kind: 'overview', over: place };
};
const [A, B, C, D] = ['a', 'b', 'c', 'd'].map(space) as [Place, Place, Place, Place];
const P = page(customize());
const record = (entries: Place[], at = entries.length - 1): PlaceRecord => ({ entries, at });
const walk = (...places: Place[]) => places.reduce(seen, EMPTY_RECORD);
// A step as the window takes it: the position moves, then the reader sees the place it moved to.
const step = (from: PlaceRecord, delta: 1 | -1): PlaceRecord => {
  const to = target(from, delta)!;
  return seen({ ...from, at: to.at }, to.place);
};

describe('the record of places', () => {
  it('walks A11: A, B, Customize; back twice, forward once; nothing before the first or after the last', () => {
    const r = walk(A, B, P);
    expect(r).toEqual(record([A, B, P]));
    expect(target(r, -1)).toEqual({ place: B, at: 1 });
    const back = step(r, -1);
    expect(back).toEqual(record([A, B, P], 1));
    const twice = step(back, -1);
    expect(twice).toEqual(record([A, B, P], 0));
    expect(target(twice, -1)).toBeNull();
    const forward = step(twice, 1);
    expect(forward).toEqual(record([A, B, P], 1));
    expect(target(r, 1)).toBeNull();
    expect(target(EMPTY_RECORD, -1)).toBeNull();
    expect(target(EMPTY_RECORD, 1)).toBeNull();
  });

  it('drops what was ahead when a new place is seen after a step back', () => {
    expect(seen(record([A, B, C], 0), D)).toEqual(record([A, D]));
  });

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

  it('rule 2: a page closed onto the space before it is a step back; onto another space, a new visit', () => {
    expect(seen(record([A, P]), A)).toEqual(record([A, P], 0));
    expect(seen(record([A, P]), B)).toEqual(record([A, P, B]));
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

  it('gone: a merged group keeps the value of the entry the record is at, which is what the window shows, else the newer', () => {
    const plugins = page({ kind: 'customize', view: 'mine', show: 'plugins' });
    const connectors = page({ kind: 'customize', view: 'mine', show: 'connectors' });
    const pruned = gone(record([plugins, B, connectors, C], 0), keys('b'));
    expect(pruned).toEqual(record([plugins, C], 0));
    // the round trip: Forward to C, then Back, restores the page as it was shown
    const forward = step(pruned, 1);
    expect(forward).toEqual(record([plugins, C], 1));
    expect(target(forward, -1)).toEqual({ place: plugins, at: 0 });
    expect(gone(record([plugins, B, connectors, C], 3), keys('b'))).toEqual(record([connectors, C], 1)); // not at either: the newer
    expect(gone(record([plugins, B, connectors, C], 2), keys('b'))).toEqual(record([connectors, C], 0)); // at the later one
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

  it('samePlace: a space by its session, a page by its kind, the Overview by what it is over', () => {
    expect(samePlace(A, space('a'))).toBe(true);
    expect(samePlace(A, B)).toBe(false);
    expect(samePlace(P, page(customize('discover')))).toBe(true);
    expect(samePlace(P, page({ kind: 'library' }))).toBe(false);
    expect(samePlace(over(A), over(space('a')))).toBe(true);
    expect(samePlace(over(A), A)).toBe(false);
    expect(samePlace(over(A), over(P))).toBe(false);
  });
});

describe('the navigation projection', () => {
  const [M, N] = ['m/a', 'm/b'] as AppSessionId[];

  it('reads the page, the Overview, the space shown and every space kept, and nothing else: not what a space has in front, nor its focused pane', () => {
    const store = createLayoutStore();
    const s = () => store.getState();
    expect(projectionOf(s())).toEqual({ page: null, overview: false, shown: HOME, spaces: new Set([HOME]) });
    s().goTo(M);
    s().goTo(N);
    const before = projectionOf(s());
    expect(before).toEqual({ page: null, overview: false, shown: N, spaces: new Set([N, HOME, M]) });
    s().openTab({ kind: 'diagnostics' });
    s().openSession(M, { here: true });
    s().splitWithActive();
    s().focusPane(0);
    expect(projectionOf(s())).toEqual(before);
    s().openDestination(customize());
    s().setOverviewOpen(true);
    expect(projectionOf(s())).toEqual({ ...before, page: customize(), overview: true });
  });

  it('places the page, else the space shown, the home space among them, under the Overview when it is open', () => {
    const at = (layout: Partial<Parameters<typeof projectionOf>[0]>) => placeOf(projectionOf({ ...createLayoutStore().getState(), shown: 'b' as AppSessionId, ...layout }));
    expect(at({})).toEqual(B);
    expect(at({ overviewOpen: true })).toEqual(over(B));
    expect(at({ destination: customize() })).toEqual(P);
    expect(at({ destination: customize(), overviewOpen: true })).toEqual(over(P));
    expect(at({ shown: null })).toEqual(space(HOME));
  });
});
