// A part's presses in the unit's line, as the components take them (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-
// fleet-web.md, M7a; the hosted store's H7, Z7's "What Z7 asks of Fleet Web's store layer").
import { describe, expect, it } from 'vitest';
import type { CopiedPress } from './copy';
import { unitPresses } from './parts';

describe('a part’s presses in a unit’s line', () => {
  const press = (key: string, lines: CopiedPress['lines']): CopiedPress => ({ key, record: 't1', recorded: null, lines, standing: { state: 'unknown' } });
  const read = unitPresses((lines) => (lines.every((l) => typeof l.n === 'number') ? lines.map((l) => l.n as number) : null));

  it('leaves out a press that names no record: it is no unit’s', () => {
    expect(read([{ ...press('p-1', [{ key: 'a', n: 1 }]), record: null }, press('p-2', null)]).map((p) => p.key)).toEqual(['p-2']);
  });

  it('answers the same list for the same copy’s list, and a new one when the copy’s moved', () => {
    const presses = [press('p-1', [{ key: 'a', n: 1 }])];
    expect(read(presses)).toBe(read(presses));
    expect(read([...presses])).not.toBe(read(presses));
  });
});
