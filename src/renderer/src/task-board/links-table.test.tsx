// The table of the writer's reading held one way (the Task Board's B9, docs/doperpowers/plans/2026-12-06-task-board-b9-
// linked-files.md N6, Q.e): the pin's `examples/links.json` is what sminos reads as a link in each text, and the card
// finds a link's copy by the path the writer recorded, so every link the writer reads must be one MAWS draws. M2 holds
// the first half: each path the writer gave, as the window's click reads it (`clickTarget`, with no folder and no home
// known, the order the window's own test reads it in), is among MAWS's own scan of the text (`linkPaths`). Where the
// writer gives none, nothing is asked: the card may draw a link the writer passed over. M3 adds the second half, the
// board's own drawing of each text finding the record by its path.
import { describe, expect, it } from 'vitest';
import { clickTarget, linkPaths } from '@shared/files/named';

type Case = { text: string; links: { path: string; written: string; image: boolean }[]; why: string };
// read through Vite's glob, as test-support/pin.ts reads the pin's list: the board's half takes no Node builtin
const TABLE = import.meta.glob<string>('../../../../test/fixtures/task-board/set/examples/links.json', { query: '?raw', import: 'default', eager: true });
const CASES = JSON.parse(Object.values(TABLE)[0]!) as Case[];

describe('the table of the writer’s reading, against MAWS’s own scan', () => {
  it('is the pin’s, with cases the writer reads links in and cases it reads none in', () => {
    expect(CASES.filter((entry) => entry.links.length > 0).length).toBeGreaterThan(20);
    expect(CASES.filter((entry) => entry.links.length === 0).length).toBeGreaterThan(20);
  });

  it.each(CASES.filter((entry) => entry.links.length > 0).map((entry) => [entry.why, entry] as const))('%s: every path the writer gives is one MAWS’s scan names', (_why, entry) => {
    const named = linkPaths(entry.text);
    for (const { path } of entry.links) expect(named, `${JSON.stringify(path)} in ${JSON.stringify(entry.text)}`).toContain(clickTarget(path, null, null));
  });
});
