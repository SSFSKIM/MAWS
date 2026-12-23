// What the question kind keeps of each sheet's session in MAWS's index (src/endpoint/question/archived.ts; the hosted
// store's H8, docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6): the orders in which a read's word
// and the index's own can come. The kind over it is in question-sync.test.ts.
import { describe, expect, it } from 'vitest';
import { SheetSessionWords } from '../../src/endpoint/question/archived';
import type { SheetSessions } from '../../src/endpoint/state/store';

function words(kept: SheetSessions | null = null) {
  const disk = { sheets: kept, writes: 0, fails: false };
  const lines: string[] = [];
  const made = new SheetSessionWords(
    {
      read: () => disk.sheets,
      write: (sheets) => {
        if (disk.fails) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
        disk.writes += 1;
        disk.sheets = sheets;
      },
    },
    (line) => void lines.push(line),
  );
  return { made, disk, lines };
}
const said = (engineSessionId: string, archived: boolean) => ({ appId: 'app', engineSessionId, archived });

describe('SheetSessionWords', () => {
  it('takes a word the index says during a read over what the read found, and a later read’s over that', () => {
    const { made } = words();
    const since = made.now();
    made.changed(said('one', true)); // after the read asked the index, before it is taken
    made.learn([{ storage: 'one', keeper: 'one', indexed: { session: 'one', archived: false } }], since);
    expect(made.archived()).toEqual(['one']);
    made.learn([{ storage: 'one', keeper: 'one', indexed: { session: 'one', archived: false } }], made.now());
    expect(made.archived()).toEqual([]);
  });

  it('goes by the keeper’s session before the storage session’s, which decides only where the keeper’s is not indexed', () => {
    const { made } = words();
    made.learn([{ storage: 'old', keeper: 'new', indexed: { session: 'old', archived: false } }], made.now());
    expect(made.changed(said('old', true))).toBe(true);
    expect(made.changed(said('new', false))).toBe(true); // the keeper's session is indexed now
    expect(made.changed(said('old', true))).toBe(false);
    expect(made.archived()).toEqual([]);
  });

  it('takes a record’s word for each engine session its conversation had: a sheet still kept by an earlier one follows it', () => {
    const { made } = words();
    // the index joined K1 to K2, and finds K1 at the row that went on; the sheet's step has not adopted it yet
    made.learn([{ storage: 'old', keeper: 'k1', indexed: { session: 'k1', archived: false } }], made.now());
    const row = (archived: boolean) => ({ appId: 'app', engineSessionId: 'k2', continuedFrom: ['k0', 'k1'], archived });
    expect(made.changed(row(true))).toBe(true);
    expect(made.archived()).toEqual(['old']);
    // heard during a read too, over what the read found; and the keeper's word stands before the storage session's
    const since = made.now();
    expect(made.changed(row(false))).toBe(true);
    made.changed(said('old', true));
    made.learn([{ storage: 'old', keeper: 'k1', indexed: { session: 'k1', archived: true } }], since);
    expect(made.archived()).toEqual([]);
    // no keeper in the index: the storage session's, by an earlier id likewise
    made.learn([{ storage: 'k1', keeper: 'unknown', indexed: { session: null, archived: false } }], made.now());
    expect(made.changed(row(true))).toBe(true);
    expect(made.archived()).toEqual(['k1']);
  });

  it('keeps the word of a read that could not ask the index while the keeper is the same, and drops a sheet the read did not name', () => {
    const { made } = words({ one: { keeper: 'one', session: 'one', archived: true }, two: { keeper: 'two', session: 'two', archived: true }, gone: { keeper: 'gone', session: 'gone', archived: true } });
    made.learn(
      [
        { storage: 'one', keeper: 'one', indexed: null },
        { storage: 'two', keeper: 'other', indexed: null },
      ],
      made.now(),
    );
    expect(made.archived()).toEqual(['one']);
  });

  it('writes a word that moved and no other, and says once that it could not', () => {
    const { made, disk, lines } = words();
    const learn = (archived: boolean) => made.learn([{ storage: 'one', keeper: 'one', indexed: { session: 'one', archived } }], made.now());
    learn(true);
    learn(true);
    expect(disk.writes).toBe(1);
    disk.fails = true;
    learn(false);
    learn(true);
    expect(lines).toHaveLength(1);
    expect(made.archived()).toEqual(['one']); // held whatever the disk says
    disk.fails = false;
    learn(true); // written though it is what is held: the disk is behind
    expect(disk.writes).toBe(2);
  });

  it('passes over a payload that names no session', () => {
    const { made } = words();
    for (const payload of [null, 'x', {}, { engineSessionId: '', archived: true }, { engineSessionId: 'one' }]) expect(made.changed(payload)).toBe(false);
  });
});
