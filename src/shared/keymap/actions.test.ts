import { describe, expect, it } from 'vitest';
import { ACTIONS, effectiveChord, heldChords, idsOf, type ActionId, type ActionSpec, type ActionTable, type KeymapOverrides } from './actions';
import { parseChord } from './chord';
import { EXTENDED_TABLE, SAMPLE_ROWS, sample } from './sample-rows';

const normal = (chord: string) => JSON.stringify(parseChord(chord));
const over = (id: ActionId, chord: string | null) => ({ [id]: chord }) as KeymapOverrides;
const withRow = (id: ActionId, spec: ActionSpec, table: ActionTable = EXTENDED_TABLE) => ({ ...table, [id]: spec }) as ActionTable;

// Decision 8 (A13 as amended): two dispatched rows share a default chord only if both are `renderer` rows and at most one
// of them has scope `app`. Every chord a row holds counts, the nine of Select tab included.
function sharingBroken(table: ActionTable): string[] {
  const holders = new Map<string, ActionId[]>();
  for (const id of idsOf(table)) {
    const spec = table[id];
    if (spec.fixed || spec.chord === null) continue;
    for (const chord of heldChords(id, spec.chord)) holders.set(normal(chord), [...(holders.get(normal(chord)) ?? []), id]);
  }
  return [...holders.values()].flatMap((ids) => {
    if (ids.length < 2) return [];
    const allowed = ids.every((id) => table[id].sink === 'renderer') && ids.filter((id) => table[id].scope === 'app').length <= 1;
    return allowed ? [] : [ids.join(' and ')];
  });
}

describe('keymap: the table', () => {
  it('two dispatched rows share a default chord only as decision 8 lets them', () => {
    expect(sharingBroken(ACTIONS)).toEqual([]);
  });

  it('keeps the row rules', () => {
    const table: ActionTable = ACTIONS;
    for (const id of idsOf(table)) {
      const spec = table[id];
      if (spec.chord) expect(() => parseChord(spec.chord!), id).not.toThrow();
      if (spec.sink === 'menu') expect(spec.menu, id).not.toBeNull(); // a menu-sink row has a placement
      if (spec.scope !== 'app') expect(spec.sink, id).toBe('renderer'); // the menu cannot see DOM focus
      if (spec.submenu !== undefined) expect(spec.menu, id).not.toBeNull(); // a submenu sits in a menu
      if (spec.fixed) expect({ sink: spec.sink, menu: spec.menu, bound: spec.chord !== null, hold: spec.hold }, id).toEqual({ sink: 'renderer', menu: null, bound: true, hold: undefined });
    }
  });
});

describe('keymap: the effective chord', () => {
  it('a fixed row answers its default always: it takes no override and yields to none', () => {
    const fixed = sample('sample.fixed');
    expect(effectiveChord(fixed, {}, EXTENDED_TABLE)).toBe('Shift+Enter');
    expect(effectiveChord(fixed, over(fixed, 'Cmd+Y'), EXTENDED_TABLE)).toBe('Shift+Enter');
    expect(effectiveChord(fixed, over(fixed, null), EXTENDED_TABLE)).toBe('Shift+Enter');
    expect(effectiveChord(fixed, { 'composer.send': 'Shift+Enter' }, EXTENDED_TABLE)).toBe('Shift+Enter');
  });

  it('a stored rebinding wins over a default added later, which returns once the rebinding goes (decision 10)', () => {
    const later = sample('sample.menu');
    const keymap: KeymapOverrides = { 'palette.open': 'Ctrl+Alt+Shift+F12' };
    expect(effectiveChord(later, keymap, EXTENDED_TABLE)).toBeNull(); // a row that is not rebindable yields too
    expect(effectiveChord('palette.open', keymap, EXTENDED_TABLE)).toBe('Ctrl+Alt+Shift+F12');
    expect(effectiveChord(later, {}, EXTENDED_TABLE)).toBe('Ctrl+Alt+Shift+F12');
    expect(effectiveChord(later, { 'palette.open': null }, EXTENDED_TABLE)).toBe('Ctrl+Alt+Shift+F12'); // null holds nothing
    // a rebindable row yields its default the same way, and its own override comes first
    expect(effectiveChord('palette.open', { 'attention.next': 'Cmd+K' })).toBeNull();
    expect(effectiveChord('palette.open', { 'attention.next': 'Cmd+K', 'palette.open': 'Cmd+Alt+K' })).toBe('Cmd+Alt+K');
    expect(effectiveChord('palette.open', { 'attention.next': 'Cmd+Shift+K' })).toBe('Cmd+K');
    // only a rebindable row's override holds a chord: a stored value of another row is never read, so it takes nothing
    expect(effectiveChord('palette.open', over(sample('sample.shared'), 'Cmd+K'), EXTENDED_TABLE)).toBe('Cmd+K');
  });

  it('counts the nine chords of Select tab on either side', () => {
    expect(effectiveChord('tab.select', { 'attention.next': 'Cmd+5' })).toBeNull();
    const table = withRow(sample('sample.shared'), { ...SAMPLE_ROWS['sample.shared'], chord: 'Cmd+Shift+5' });
    expect(effectiveChord(sample('sample.shared'), { 'tab.select': 'Cmd+Shift+1' }, table)).toBeNull();
    expect(effectiveChord(sample('sample.shared'), { 'tab.select': 'Cmd+Alt+1' }, table)).toBe('Cmd+Shift+5');
  });
});
