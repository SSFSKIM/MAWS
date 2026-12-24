// P3-E (E2 M4 of docs/doperpowers/plans/2026-10-16-p3-e2-dashboard.md; E's Decision Log 28 (5)): a dashboard comment's
// lead, a fixed persisted wording for prose and chart blocks alike, `content "<locator>" in dashboard <id>`; the block's
// locator is the dashboard's `<view>: <caption or dataset id>`, so the agent reads the kind.
import { describe, expect, it } from 'vitest';
import type { Anchor } from './anchor';
import { anchorLead } from './message';

const block: Anchor = { kind: 'artifact-comment', label: 'Growth board, Main', locator: 'chart: Sales by region', artifactId: 'art-d1', threadId: 'k2m9x0qa', artifactKind: 'dashboard' };
const prose: Anchor = { ...block, locator: 'rose in every region' };

describe('a dashboard comment’s lead (P3-E)', () => {
  it('names the content and the dashboard, for a chart block and for prose alike', () => {
    expect(anchorLead(block, false)).toBe('Comment on "Growth board, Main" (content "chart: Sales by region" in dashboard art-d1, thread k2m9x0qa):');
    expect(anchorLead(prose, false)).toBe('Comment on "Growth board, Main" (content "rose in every region" in dashboard art-d1, thread k2m9x0qa):');
    expect(anchorLead(block, true)).toBe('Comment on "Growth board, Main" (content "chart: Sales by region" in dashboard art-d1, thread k2m9x0qa). A screenshot of it is attached:');
  });
});
