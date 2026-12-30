import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { at } from '../../../../../test/support/machine';
import { resetShellStores } from '../../test-support/shell-stores';
import type { Listing } from '../../triage/places';
import { useTriage } from '../../triage/store';
import { useHeldPlacement, type Hold } from './order';

const id = (name: string) => at(name as AppSessionId);
const row = (name: string, place: 'attention' | 'working' | 'completed', activeAt: number): Listing => ({
  id: id(name), placed: { place, quiet: false, why: place === 'attention' ? 'addressed' : null, since: activeAt, wakesAt: null, changesAt: null },
  running: false, activeAt, askedAt: 0, group: 'g' as Listing['group'], home: 'g' as Listing['group'], lead: null, inAttention: true, inProject: true, mine: true, unknown: false,
});
const map = (...rows: Listing[]) => new Map(rows.map((r) => [r.id, r]));
const away: Hold = { pointer: false, keyboard: false, focused: null, staying: null };
const pointer: Hold = { ...away, pointer: true };
const names = (rows: Listing[]) => rows.map((r) => r.id.split('/').at(-1));

beforeEach(resetShellStores);
afterEach(cleanup);

describe('the order while the person is in the list', () => {
  const hook = () => renderHook(({ of, holding }) => useHeldPlacement(of, holding ? pointer : away), { initialProps: { of: map(row('a', 'working', 3), row('b', 'working', 2)), holding: true } });

  it('moves no row, puts what is new after them, and settles when the person leaves', () => {
    const { result, rerender } = hook();
    const next = map(row('a', 'working', 3), row('b', 'working', 9), row('c', 'working', 10));
    rerender({ of: next, holding: true });
    expect(names(result.current.placed.working)).toEqual(['a', 'b', 'c'].map((n) => id(n).split('/').at(-1)));
    rerender({ of: next, holding: false });
    expect(names(result.current.placed.working)).toEqual(['c', 'b', 'a'].map((n) => id(n).split('/').at(-1)));
  });

  it('keeps a row where it is when its session comes to need the person, and draws it as it is now', () => {
    const { result, rerender } = hook();
    const asks = row('b', 'attention', 9);
    rerender({ of: map(row('a', 'working', 3), asks), holding: true });
    expect(result.current.placed.attention).toEqual([]);
    expect(result.current.placed.working[1]).toBe(asks);
    expect(result.current.unlisted).toBe(1);
  });

  it('moves a row the person acted on at once', () => {
    const { result, rerender } = hook();
    act(() => useTriage.setState({ acting: new Map([[id('a'), { state: 'completed', until: null, at: '2026-12-22T10:00:00Z', covers: { waits: [], addressedAt: null, errorAt: null } }]]) }));
    rerender({ of: map(row('a', 'completed', 3), row('b', 'working', 2)), holding: true });
    expect(names(result.current.placed.working)).toHaveLength(1);
    expect(names(result.current.placed.completed)).toHaveLength(1);
  });

  it('lists what comes to need the person at once under the keyboard alone, and leaves it there for the pointer that comes', () => {
    const before = map(row('a', 'working', 3), row('b', 'working', 2), row('c', 'working', 1));
    const keyboard: Hold = { ...away, keyboard: true, focused: id('a') };
    const { result, rerender } = renderHook(({ of, hold }) => useHeldPlacement(of, hold), { initialProps: { of: before, hold: keyboard } });
    const next = map(row('a', 'attention', 9), row('b', 'attention', 8), row('c', 'working', 1));
    rerender({ of: next, hold: keyboard });
    expect([result.current.placed.attention.map((r) => r.id), result.current.placed.working.map((r) => r.id), result.current.unlisted]).toEqual([[id('b')], [id('a'), id('c')], 1]);
    rerender({ of: next, hold: { ...keyboard, pointer: true } });
    expect(result.current.placed.attention.map((r) => r.id)).toEqual([id('b')]);
  });

  it('keeps a row acted on by key where it is, and moves it once it is left', () => {
    const before = map(row('a', 'working', 3), row('b', 'working', 2));
    const at = (staying: AppSessionId | null): Hold => ({ pointer: true, keyboard: true, focused: id('a'), staying });
    const { result, rerender } = renderHook(({ of, hold }) => useHeldPlacement(of, hold), { initialProps: { of: before, hold: at(null) } });
    act(() => useTriage.setState({ acting: new Map([[id('a'), { state: 'completed', until: null, at: '2026-12-22T10:00:00Z', covers: { waits: [], addressedAt: null, errorAt: null } }]]) }));
    rerender({ of: before, hold: at(id('a')) }); // as `useStay` hands it on: with the place it had
    expect(result.current.placed.working.map((r) => r.id)).toEqual([id('a'), id('b')]);
    rerender({ of: map(row('a', 'completed', 3), row('b', 'working', 2)), hold: at(null) });
    expect([result.current.placed.working.map((r) => r.id), result.current.placed.completed.map((r) => r.id)]).toEqual([[id('b')], [id('a')]]);
  });
});
