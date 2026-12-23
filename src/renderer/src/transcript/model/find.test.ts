// UX wave U3b, landing 2 (M8; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 27,
// Interfaces §J, acceptance 16's unit half about what counts): find's pure matching. The minimum a query needs, the one
// fold (case and Unicode form, nothing else) and the matches of a folded query in a part's words as offsets of those
// words. Which words of a row are searched is the contract test's (`view/find/contract.test.tsx`).
import { describe, expect, it } from 'vitest';
import { BREAK, fold, matchesIn, matchesInSlices, searchable } from './find';

const matches = (words: string, query: string) => matchesIn(words, fold(query).folded).map(({ start, end }) => words.slice(start, end));

describe('the minimum a query needs (decision 27)', () => {
  it('searches past two characters, or at once for a Han, Hiragana, Katakana or Hangul character', () => {
    expect(['', 'a', 'ab', '  '].map(searchable)).toEqual([false, false, false, false]);
    expect(['abc', 'a b', 'ab '].map(searchable)).toEqual([true, true, true]);
    expect(['漢', 'あ', 'カ', '한', 'a한'].map(searchable)).toEqual([true, true, true, true, true]);
    expect(['é', 'ß', 'ии'].map(searchable)).toEqual([false, false, false]);
  });
});

describe('the fold: case and Unicode form, and nothing else', () => {
  it('folds no diacritic and no width: é is not e, Ａ is not a', () => {
    expect(matches('resume résumé', 'resume')).toEqual(['resume']);
    expect(matches('ＡＢＣ abc', 'abc')).toEqual(['abc']);
  });

  it('folds case fully, in every script: a final sigma is a sigma, ß is ss, a ligature its letters', () => {
    expect(matches('κόσμος', 'ΚΌΣΜΟΣ')).toEqual(['κόσμος']);
    expect(matches('ΚΌΣΜΟΣ κόσμοσ', 'κόσμος')).toEqual(['ΚΌΣΜΟΣ', 'κόσμοσ']);
    expect(matches('Straße STRASSE', 'strasse')).toEqual(['Straße', 'STRASSE']);
    expect(matches('Straße', 'STRAẞE')).toEqual(['Straße']);
    expect(matches('ﬁle', 'FILE')).toEqual(['ﬁle']);
    expect(matches('Москва', 'МОСКВА')).toEqual(['Москва']);
  });
});

describe('the matches of a folded query (Interfaces §J)', () => {
  it('finds a query whatever the case, left to right, never overlapping', () => {
    expect(matches('Gauge gauge GAUGE', 'gauge')).toEqual(['Gauge', 'gauge', 'GAUGE']);
    expect(matchesIn('aaaa', 'aa')).toEqual([{ start: 0, end: 2 }, { start: 2, end: 4 }]);
  });

  it('matches a composed query in decomposed words and the reverse, as offsets of the words given', () => {
    const decomposed = 'un café noir';
    expect(matches(decomposed, 'café')).toEqual(['café']);
    expect(matches('un café noir', 'café')).toEqual(['café']);
  });

  it('never splits a character: a query that is part of one folded character finds nothing there', () => {
    expect(matches('İstanbul', 'i')).toEqual([]); // İ folds to two code units, i and a combining dot
    expect(matches('İstanbul', 'stan')).toEqual(['stan']);
  });

  it('never matches the break a walk puts between blocks, while a text’s own line end matches', () => {
    expect(matchesIn(`first${BREAK}second`, fold(`${BREAK}second`).folded)).toEqual([]);
    expect(matchesIn(`one${BREAK}two`, fold(`one${BREAK}two`).folded)).toEqual([]);
    expect(matches(`first${BREAK}second`, 'second')).toEqual(['second']);
    expect(matches('one\ntwo', 'one\ntwo')).toEqual(['one\ntwo']);
    expect(BREAK).not.toBe('\n');
  });
});

describe('the matches of a folded query, in slices (decision 29; the panel’s scalpel-4#1)', () => {
  // Runs the slices to their end, counting them
  function sliced(words: string, query: string, slice: number): { found: { start: number; end: number }[]; slices: number } {
    const steps = matchesInSlices(words, fold(query).folded, slice);
    let slices = 1;
    for (let step = steps.next(); ; step = steps.next()) {
      if (step.done) return { found: step.value, slices };
      slices += 1;
    }
  }

  it('finds what one scan finds, whatever the slice, a match across a slice’s edge included', () => {
    const texts = [
      'Gauge gauge GAUGE gauge',
      'aaaaaaaaa',
      'un café noir, un café noir — café',
      'Straße STRASSE strasse ß',
      'İstanbul istanbul stan',
      `one${BREAK}gauge two gauge\r\ngauge`,
      'flag 🇫🇷🇩🇪 and 👩‍👩‍👧 gauge 👩‍👩‍👧 gauge',
    ];
    for (const words of texts)
      for (const query of ['gauge', 'aa', 'café', 'strasse', 'stan', 'ss', '🇩🇪', '👩‍👩‍👧 gauge', 'gauge\r\ngauge'])
        for (const slice of [1, 2, 3, 5, 8, 1000]) expect(sliced(words, query, slice).found, `${words} / ${query} / ${slice}`).toEqual(matchesIn(words, fold(query).folded));
  });
});
