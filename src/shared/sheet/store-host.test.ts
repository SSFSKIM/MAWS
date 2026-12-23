// S14 for the sheet (the hosted store's H7, M2: docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md):
// whether a sheet on a store's part takes a press, read from the part's copy alone.
import { describe, expect, it } from 'vitest';
import type { PartCopy } from '@shared/store-host/host';
import { sheetTakes } from './store-host';

const copy = (extra: Partial<PartCopy> = {}): PartCopy => ({ listed: null, heard: null, gone: false, on: true, readOnly: false, set: 4, ...extra });

describe('sheetTakes (S14)', () => {
  it('takes a press from a door of set 4, and from one whose set is not known', () => {
    expect(sheetTakes(copy({ set: 4 }))).toEqual({ takes: true });
    expect(sheetTakes(copy({ set: 5 }))).toEqual({ takes: true });
    expect(sheetTakes(copy({ set: null }))).toEqual({ takes: true });
  });
});
