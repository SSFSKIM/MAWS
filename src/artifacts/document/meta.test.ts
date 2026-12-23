// A document's page (UX wave U10b, M2; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md §B.1): one
// attribute of the settings node beside `dsOverrides`, set as one value, absent when the document follows its system.
import { describe, expect, it } from 'vitest';
import { newDoc } from '../yjs';
import { docPage, META } from './meta';

describe('the document’s page (the settings node’s `page`)', () => {
  it('reads an unknown value of a field as absent, and anything but an object as no page', () => {
    const doc = newDoc();
    doc.get(META).setAttr('page', { size: 'legal', density: 'compact' });
    expect(docPage(doc)).toEqual({ density: 'compact' });
    doc.get(META).setAttr('page', { size: 'a4', density: 'airy', margins: 'wide' });
    expect(docPage(doc)).toEqual({ size: 'a4' });
    for (const value of ['a4', 7, null, ['a4']]) {
      doc.get(META).setAttr('page', value);
      expect(docPage(doc), JSON.stringify(value)).toEqual({});
    }
  });
});
