// What the transcript index's report prices a string at (docs/doperpowers/specs/2026-12-12-transcript-index-design.md,
// B-16): V8 holds a string with any character past Latin-1 at two bytes a character, however long it is.
import { describe, expect, it } from 'vitest';
import { roughBytes, stringBytes, WORD } from './index-footprint';

const priced = (characters: number, width: number) => Math.ceil((WORD + 8 + characters * width) / 8) * 8;

describe('a string priced by its width (B-16)', () => {
  it('prices a one-byte string at a byte a character and a two-byte one at two, short or long', () => {
    for (const length of [10, 4_095, 4_096, 100_000]) {
      expect(stringBytes('a'.repeat(length))).toBe(priced(length, 1));
      expect(stringBytes('é'.repeat(length))).toBe(priced(length, 1)); // Latin-1 is one byte
      // the panel's scalpel-4#5: a long text of Korean words, held two bytes a character, was priced at one
      expect(stringBytes(`${'a'.repeat(length - 1)}한`)).toBe(priced(length, 2));
      expect(stringBytes(`한${'a'.repeat(length - 1)}`)).toBe(priced(length, 2));
    }
  });

  it('prices a structure holding a long two-byte string (a peer message waiting for its turn) at its width', () => {
    const words = '안녕하세요 '.repeat(2_000);
    expect(roughBytes({ text: words })).toBeGreaterThanOrEqual(2 * words.length);
  });
});
