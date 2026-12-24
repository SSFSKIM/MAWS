// P3-E1 M2 (the parent's Decision Log 11 (1) and 13 (3)): the portable half of the legacy migration. A design made before
// E1 holds its files in the generic `files` root; `migrateDesign` builds the model from them in one transaction and
// empties the root, and refuses a design holding both; the read-only projection throws for a legacy state it cannot
// migrate, which a restore's check and the mirror rely on. That the migration runs once is
// src/engine-host/designs/migration.test.ts's; that an unreadable manifest is refused with nothing logged, and a retained
// version stays the files it was, access.test.ts's beside it.
import { describe, expect, it } from 'vitest';
import { FilesError, publishFiles, readFiles } from '../files';
import { slideOrder } from '../slides/model';
import { newDoc, onUpdate, type Doc } from '../yjs';
import { boardPath, CANVAS_PATH } from './canvas';
import { boardFrame, designFiles, readCanvas } from './model';
import { isLegacyDesign, migrateDesign, withDesignModel } from './migrate';
import { design } from './fixtures/support';

const PHONE = '<section id="phone" style="background:#fff"><h1 id="t" style="font-size:32px">Sign in</h1></section>';
const POSTER = '<section id="poster"><h1 id="t" style="font-size:96px">Poster</h1></section>';
const LEGACY = {
  [CANVAS_PATH]: JSON.stringify({ v: 1, title: 'Launch', boards: { phone: { x: 0, y: 0, w: 390, h: 844, title: 'Phone' }, poster: { x: 500, y: 0, w: 1080, h: 10_000 } }, order: ['phone', 'poster'], brand: { tone: 'calm' } }),
  [boardPath('phone')]: PHONE,
  [boardPath('poster')]: POSTER,
};

/** A design as a build before E1 stored it: its files under the generic root, nothing else. */
function legacy(files: Record<string, string> = LEGACY): Doc {
  const doc = newDoc();
  publishFiles(doc, {}, files, false);
  return doc;
}
function updatesOf(doc: Doc, run: () => void): number {
  let n = 0;
  const off = onUpdate(doc, () => n++);
  try {
    run();
  } finally {
    off();
  }
  return n;
}

describe('the legacy migration (Decision Log 11 (1))', () => {
  it('builds the model from a generic-file design in one transaction and empties the generic root', () => {
    const doc = legacy();
    expect(isLegacyDesign(doc)).toBe(true);
    let wrote = false;
    expect(updatesOf(doc, () => (wrote = migrateDesign(doc)))).toBe(1);
    expect(wrote).toBe(true);
    expect(isLegacyDesign(doc)).toBe(false);
    expect(readFiles(doc)).toEqual({});
    expect(slideOrder(doc)).toEqual(['phone', 'poster']);
    expect(boardFrame(doc, 'poster')).toEqual({ x: 500, y: 0, w: 1080, h: 10_000 });
    expect(readCanvas(doc)).toMatchObject({ title: 'Launch', brand: { tone: 'calm' }, boards: { phone: { title: 'Phone' } } });
    expect(designFiles(doc)[boardPath('phone')]).toMatch(/<h1 id="t"/);
  });

  it('refuses a design holding both generic files and boards rather than choosing one', () => {
    const doc = design();
    publishFiles(doc, {}, { [boardPath('b1')]: PHONE.replace('phone', 'b1') }, false);
    expect(() => migrateDesign(doc)).toThrow(/b1/);
    expect(isLegacyDesign(doc)).toBe(true);
  });
});

describe('a legacy state read without migrating it', () => {
  it('hands a model doc through as it is, and throws for malformed legacy input before using it', () => {
    const model = design();
    expect(withDesignModel(model, (d) => d)).toBe(model);
    let used = false;
    expect(() => withDesignModel(legacy({ [CANVAS_PATH]: 'nope' }), () => (used = true))).toThrow(FilesError);
    expect(used).toBe(false);
  });
});
