// A comment's line in Review (UX wave U5b, M5; §G, decision 11): the lines a diff shows on each side, and the place an
// unsent comment is drawn at after a refresh. What Review draws for each answer is LineComments.test.tsx's.
import { describe, expect, it } from 'vitest';
import { diffLines, placementOf, placeOf, reviewLineAnchor } from './comment-place';

// Line 12 was `return value;` and is `return quoted(value);`.
const HUNK = ['@@ -10,5 +10,5 @@', ' function cell(value) {', " if (value === '') return value;", '-return value;', '+return quoted(value);', ' }', ' const end = 1;'].join('\n');
// The same after the agent wrote two lines above it: its new line is 14, its old one still 12.
const MOVED = ['@@ -10,5 +10,7 @@', '+// one', '+// two', ' function cell(value) {', " if (value === '') return value;", '-return value;', '+return quoted(value);', ' }', ' const end = 1;'].join('\n');

describe('a comment’s line', () => {
  it('reads every line of a block on its side with its text: a removed line old, an added one new, a context line both', () => {
    expect(diffLines([HUNK]).filter((line) => line.line === 12)).toEqual([
      { side: 'old', line: 12, text: 'return value;' },
      { side: 'new', line: 12, text: 'return quoted(value);' },
    ]);
    expect(diffLines([HUNK]).filter((line) => line.line === 10)).toEqual([
      { side: 'old', line: 10, text: 'function cell(value) {' },
      { side: 'new', line: 10, text: 'function cell(value) {' },
    ]);
    expect(diffLines(['@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b'])).toEqual([
      { side: 'old', line: 1, text: 'a' },
      { side: 'new', line: 1, text: 'b' },
    ]);
  });
});

describe('an unsent comment placed again at a refresh', () => {
  const added = { anchor: reviewLineAnchor('/repo/src/report.ts', 12, 'new'), quote: 'return quoted(value);' };
  const removed = { anchor: reviewLineAnchor('/repo/src/report.ts', 12, 'old'), quote: 'return value;' };

  it('finds the line whose text is the quote on the comment’s side, after lines above it moved it', () => {
    expect(placeOf(added, [[HUNK]])).toEqual({ block: 0, side: 'new', line: 12 });
    expect(placeOf(added, [[MOVED]])).toEqual({ block: 0, side: 'new', line: 14 });
    expect(placeOf(removed, [[MOVED]])).toEqual({ block: 0, side: 'old', line: 12 });
  });

  it('takes the nearest of two lines with the quote’s text to the line the anchor names', () => {
    const twice = ['@@ -1,0 +1,30 @@', ...Array.from({ length: 30 }, (_, i) => (i === 2 || i === 25 ? '+return quoted(value);' : `+line ${i}`))].join('\n');
    expect(placeOf(added, [[twice]])).toEqual({ block: 0, side: 'new', line: 3 });
    expect(placeOf({ ...added, anchor: reviewLineAnchor('/repo/src/report.ts', 20, 'new') }, [[twice]])).toEqual({ block: 0, side: 'new', line: 26 });
  });
});

describe('a comment whose diff is still being read (Decision Log 21)', () => {
  const added = { anchor: reviewLineAnchor('/repo/src/report.ts', 12, 'new'), quote: 'return quoted(value);' };

  it('is pending, and listed nowhere: the scope still being read, or its file’s own read still running', () => {
    expect(placementOf(added, { state: 'reading', files: [] })).toEqual({ kind: 'pending', path: null });
    expect(placementOf(added, { state: 'ready', files: [{ path: 'src/report.ts', absolute: '/repo/src/report.ts', blocks: [], state: 'reading' }] })).toEqual({ kind: 'pending', path: 'src/report.ts' });
  });
});
