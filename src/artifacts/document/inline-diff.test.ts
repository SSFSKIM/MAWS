// The writer's word diff (S4's `inline-diff.ts`, D1): embeds compared by their key, each one token. Words, text outside the
// BMP and the whitespace merge are proven through the writer (patch-writer.batch.test.ts, patch-writer.marks.test.ts).
import { describe, expect, it } from 'vitest';
import { diffCells, EMBED, type DiffCell } from './inline-diff';

const cells = (text: string, keys: Record<number, string> = {}): DiffCell[] => [...Array(text.length).keys()].map((i) => (keys[i] ? { ch: EMBED, key: keys[i] } : { ch: text[i] }));

describe('diffCells', () => {
  it('compares embeds by their key, each one token', () => {
    const a = cells('a X b', { 2: 'date:2026-10-12' });
    expect(diffCells(a, cells('a X b', { 2: 'date:2026-10-12' }))).toEqual([]);
    expect(diffCells(a, cells('a X b', { 2: 'date:2026-10-13' }))).toEqual([{ from: 2, to: 3, nFrom: 2, nTo: 3 }]);
  });
});
