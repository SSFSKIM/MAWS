// `set_page` through the planner and the writer (UX wave U10b, M2; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md
// §B.2, decision 2): the fields an op leaves as they were, and the page each op of a batch answers. The batch's one
// transaction and its all or none are src/engine-host/tool-server/documents-page.test.ts's, through the tool.
import { describe, expect, it } from 'vitest';
import type { Op } from './edit-ops';
import { planEdit } from './edit-plan';
import { docPage, setDocPage } from './meta';
import { applyEdit } from './patch-writer';
import { seedDoc } from './writer.fixture';

describe('set_page', () => {
  it('leaves a field it does not give as it was; system clears the size and standard the density', () => {
    const doc = seedDoc();
    setDocPage(doc, { size: 'letter', density: 'compact' });
    expect(applyEdit(doc, [{ op: 'set_page', size: 'a4' }]).results).toEqual([{ op: 'set_page', size: 'a4', density: 'compact' }]);
    expect(docPage(doc)).toEqual({ size: 'a4', density: 'compact' });
    expect(applyEdit(doc, [{ op: 'set_page', density: 'standard' }]).results).toEqual([{ op: 'set_page', size: 'a4', density: 'standard' }]);
    expect(docPage(doc)).toEqual({ size: 'a4' });
    expect(applyEdit(doc, [{ op: 'set_page', size: 'system' }]).results).toEqual([{ op: 'set_page', size: 'system', density: 'standard' }]);
    expect(docPage(doc)).toEqual({});
  });

  it('answers each of two in one batch with what is in force after it; the plan carries the page the batch leaves', () => {
    const doc = seedDoc();
    const ops: Op[] = [
      { op: 'set_page', size: 'a4' },
      { op: 'set_page', density: 'compact' },
    ];
    expect(planEdit(doc, ops).page).toEqual({ size: 'a4', density: 'compact' });
    expect(planEdit(doc, [{ op: 'delete', id: 'p4' }]).page).toBeUndefined();
    expect(applyEdit(doc, ops).results).toEqual([
      { op: 'set_page', size: 'a4', density: 'standard' },
      { op: 'set_page', size: 'a4', density: 'compact' },
    ]);
  });
});
