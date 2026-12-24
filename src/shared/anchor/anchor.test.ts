// X10's schema: the security caps and the one-line rule hold.
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { lineageAnchor, withoutScreenshot } from './content'; // UX wave U5b-2
import { anchorField, AnchorSchema, AnchorScreenshotSchema, type Anchor, type FileLineAnchor } from './anchor';

const fileLine: FileLineAnchor = { kind: 'file-line', locator: '/r/src/app.ts#L7', label: 'app.ts:7', path: '/r/src/app.ts', line: 7 }; // E5's fileLineAnchor('/r/src/app.ts', 7)

describe('AnchorSchema (X10)', () => {
  it('refuses an unknown kind, an unknown field and a control character in an embedded field', () => {
    expect(AnchorSchema.safeParse({ ...fileLine, kind: 'x' }).success).toBe(false);
    expect(AnchorSchema.safeParse({ ...fileLine, extra: 1 }).success).toBe(false);
    for (const field of ['locator', 'label', 'pageUrl', 'path'] as const) {
      expect(AnchorSchema.safeParse({ ...fileLine, [field]: 'a\nb' }).success, field).toBe(false);
      expect(AnchorSchema.safeParse({ ...fileLine, [field]: 'a\u007fb' }).success, field).toBe(false);
    }
  });

  it('caps each text field at the security bound', () => {
    expect(AnchorSchema.safeParse({ ...fileLine, label: 'x'.repeat(200) }).success).toBe(true);
    expect(AnchorSchema.safeParse({ ...fileLine, label: 'x'.repeat(201) }).success).toBe(false);
    expect(AnchorSchema.safeParse({ ...fileLine, locator: 'x'.repeat(2001) }).success).toBe(false);
    expect(AnchorSchema.safeParse({ ...fileLine, pageUrl: 'x'.repeat(2001) }).success).toBe(false);
    expect(AnchorSchema.safeParse({ ...fileLine, path: 'x'.repeat(1001) }).success).toBe(false);
    expect(AnchorSchema.safeParse({ ...fileLine, line: 0 }).success).toBe(false);
    // the screenshot's path is the one path main opens: the anchor's path cap (M1's review)
    expect(AnchorScreenshotSchema.safeParse({ path: `/${'x'.repeat(999)}`, width: 1, height: 1 }).success).toBe(true);
    expect(AnchorScreenshotSchema.safeParse({ path: `/${'x'.repeat(1000)}`, width: 1, height: 1 }).success).toBe(false);
  });
});

// E11 (W-C): the producers' one strip-and-fit helper; every result passes the schema's one-line rule and its cap.
describe('anchorField', () => {
  const passes = (text: string) => AnchorSchema.safeParse({ ...fileLine, label: text }).success;

  it('makes a field one line: a control character becomes a space, whitespace runs collapse, the ends trim', () => {
    expect(anchorField('  Save\n\tdraft\u007f now ', 200)).toBe('Save draft now');
    expect(passes(anchorField('a\u0000b\u001bc', 200))).toBe(true);
  });

  it('marks a control character as U+FFFD, or drops it, keeping the rest exact', () => {
    expect(anchorField('odd\nname  .ts', 200, { control: 'mark' })).toBe('odd\uFFFDname  .ts');
    expect(anchorField('div > a\n[x]', 200, { control: 'drop' })).toBe('div > a[x]');
  });

  it('cuts to the cap in UTF-16 units with an ellipsis, never half a surrogate pair', () => {
    expect(anchorField('x'.repeat(200), 200)).toBe('x'.repeat(200));
    expect(anchorField('abcdef', 4)).toBe('abc…');
    expect(anchorField('ab\u{1F600}cd', 4)).toBe('ab…'); // the pair straddles the cut: dropped whole
    expect(passes(anchorField('y'.repeat(500), 200))).toBe(true);
  });
});

// UX wave U5b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, §A and §K; decision 25): what a
// side thread's lineage keeps of its first comment's anchor. Both builds that bind hold an anchor to a strict schema
// with no `commit`, so a commit's anchor goes there without it, and without its repository-relative `path`; every other
// anchor goes as `withoutScreenshot` makes it.
describe('lineageAnchor (UX wave U5b-2)', () => {
  // The anchor schema's keys as build 2c7044231 has them (`git show 2c7044231:src/shared/anchor/anchor.ts`), held here
  const KEYS_2C7044231 = ['kind', 'locator', 'label', 'pageUrl', 'path', 'line', 'screenshot', 'side', 'prNumber', 'css', 'role', 'name', 'a11y', 'box', 'artifactId', 'threadId', 'artifactKind', 'artifactTarget'] as const;
  const Older = z.strictObject(AnchorSchema.pick(Object.fromEntries(KEYS_2C7044231.map((key) => [key, true])) as Record<(typeof KEYS_2C7044231)[number], true>).shape);
  const SHA = '3f9a1c27b84e5d60a1f2c3b4d5e6f708192a3b4c';
  const onCommit: Anchor = { kind: 'file-line', locator: `src/berth-csv.ts#L32@${SHA}`, label: 'berth-csv.ts:32 · 3f9a1c2', path: 'src/berth-csv.ts', line: 32, side: 'old', commit: SHA, screenshot: { path: '/u/shot.png', width: 2, height: 2 } };

  it('drops `commit`, `path` and the screenshot of a commit’s anchor; what is left parses under 2c7044231’s keys', () => {
    expect(Older.safeParse(withoutScreenshot(onCommit)).success).toBe(false); // the first message's form keeps the commit
    const kept = lineageAnchor(onCommit);
    expect(kept).toEqual({ kind: 'file-line', locator: `src/berth-csv.ts#L32@${SHA}`, label: 'berth-csv.ts:32 · 3f9a1c2', line: 32, side: 'old' });
    expect(Older.parse(kept)).toEqual(kept);
  });
});
