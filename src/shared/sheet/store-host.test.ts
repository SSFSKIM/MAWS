// S14 for the sheet (the hosted store's H7, M2: docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md):
// whether a sheet on a store's part takes a press, read from the part's copy alone.
import { describe, expect, it } from 'vitest';
import type { PartCopy } from '@shared/store-host/host';
import { QUESTION_DOOR_SET as EXPORTED_ON } from './store';
import { QUESTION_DOOR_SET, sheetTakes } from './store-host';

const copy = (extra: Partial<PartCopy> = {}): PartCopy => ({ listed: null, heard: null, gone: false, on: true, readOnly: false, set: 4, private: 0, ...extra });

describe('sheetTakes (S14)', () => {
  it('takes a press from a door of set 4, and from one whose set is not known', () => {
    expect(sheetTakes(copy({ set: 4 }))).toEqual({ takes: true });
    expect(sheetTakes(copy({ set: 5 }))).toEqual({ takes: true });
    expect(sheetTakes(copy({ set: null }))).toEqual({ takes: true });
  });

  it('takes none from a door of set 3', () => {
    expect(sheetTakes(copy({ set: 3 }))).toEqual({ takes: false, why: 'old-door' });
  });

  it('takes none from a part that is off, read-only or gone, the hub’s drop first', () => {
    expect(sheetTakes(copy({ on: false }))).toEqual({ takes: false, why: 'off' });
    expect(sheetTakes(copy({ readOnly: true }))).toEqual({ takes: false, why: 'read-only' });
    expect(sheetTakes(copy({ gone: true }))).toEqual({ takes: false, why: 'gone' });
    expect(sheetTakes(copy({ gone: true, on: false, readOnly: true, set: 3 }))).toEqual({ takes: false, why: 'gone' });
  });

  it('is the set H4 refuses a press below, which store.ts still exports', () => {
    expect(QUESTION_DOOR_SET).toBe(4);
    expect(EXPORTED_ON).toBe(QUESTION_DOOR_SET);
  });
});
