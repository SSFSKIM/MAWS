import { describe, expect, it } from 'vitest';
import { parseDiff } from './diff';

describe('a mod’s diff (U1)', () => {
  it('numbers removed lines in the old text and the others in the new, and marks what changed in a pair', () => {
    expect(parseDiff('--- a.ts\n+++ a.ts\n@@ -1,2 +1,2 @@\n-const a = 1\n+const a = 2\n const b = 3\n')).toEqual([
      { kind: 'del', number: 1, text: 'const a = 1', changed: { from: 10, to: 11 } },
      { kind: 'add', number: 1, text: 'const a = 2', changed: { from: 10, to: 11 } },
      { kind: 'same', number: 2, text: 'const b = 3' },
    ]);
  });

  it('keeps a changed line that looks like a file header, and reads past what is none', () => {
    const lines = parseDiff('@@ -4,2 +4,1 @@\n--- a comment\n kept\n\\ No newline at end of file\n--- b.ts\n+++ b.ts\n@@ -9 +8 @@\n-x\n+y')!;
    expect(lines.map(({ kind, number, text }) => [kind, number, text])).toEqual([['del', 4, '-- a comment'], ['same', 4, 'kept'], ['gap', null, ''], ['del', 9, 'x'], ['add', 8, 'y']]);
    expect(lines.at(-1)!.changed).toBeUndefined();
  });

  it('is no diff without a hunk', () => {
    expect(parseDiff('+ just text\n- of a list')).toBeNull();
  });
});
