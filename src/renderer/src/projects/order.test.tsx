import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { at } from '../../../../test/support/machine';
import { resetShellStores } from '../test-support/shell-stores';
import type { Listing } from '../triage/places';
import { useTriage } from '../triage/store';
import { useHeldPlacement } from './order';

const id = (name: string) => at(name as AppSessionId);
const row = (name: string, place: 'attention' | 'working' | 'completed', activeAt: number): Listing => ({
  id: id(name), placed: { place, quiet: false, why: place === 'attention' ? 'addressed' : null, since: activeAt, wakesAt: null, changesAt: null },
  running: false, activeAt, group: 'g' as Listing['group'], inAttention: true, inProject: true, mine: true,
});
const map = (...rows: Listing[]) => new Map(rows.map((r) => [r.id, r]));
const names = (rows: Listing[]) => rows.map((r) => r.id.split('/').at(-1));

beforeEach(resetShellStores);
afterEach(cleanup);

describe('the order while the person is in the list', () => {
  const hook = () => renderHook(({ of, holding }) => useHeldPlacement(of, holding), { initialProps: { of: map(row('a', 'working', 3), row('b', 'working', 2)), holding: true } });

  it('moves no row, puts what is new after them, and settles when the person leaves', () => {
    const { result, rerender } = hook();
    const next = map(row('a', 'working', 3), row('b', 'working', 9), row('c', 'working', 10));
    rerender({ of: next, holding: true });
    expect(names(result.current.working)).toEqual(['a', 'b', 'c'].map((n) => id(n).split('/').at(-1)));
    rerender({ of: next, holding: false });
    expect(names(result.current.working)).toEqual(['c', 'b', 'a'].map((n) => id(n).split('/').at(-1)));
  });

  it('keeps a row where it is when its session comes to need the person, and draws it as it is now', () => {
    const { result, rerender } = hook();
    const asks = row('b', 'attention', 9);
    rerender({ of: map(row('a', 'working', 3), asks), holding: true });
    expect(result.current.attention).toEqual([]);
    expect(result.current.working[1]).toBe(asks);
  });

  it('moves a row the person acted on at once', () => {
    const { result, rerender } = hook();
    act(() => useTriage.setState({ acting: new Map([[id('a'), { state: 'completed', until: null, at: '2026-12-22T10:00:00Z', covers: { waits: [], addressedAt: null, errorAt: null } }]]) }));
    rerender({ of: map(row('a', 'completed', 3), row('b', 'working', 2)), holding: true });
    expect(names(result.current.working)).toHaveLength(1);
    expect(names(result.current.completed)).toHaveLength(1);
  });
});
