// The exporters' view of the design system at compact density (X28); the page's size, the overrides and what an export
// draws of them are html.test.ts's and docx.test.ts's, the Office theme src/artifacts/design-system/office.test.ts's.
import { describe, expect, it } from 'vitest';
import { HOUSE_TOKENS, dsValue, exportDesign, houseSystem, pageOf, type DesignSystemExport, type DsName, type LocalTokens } from './design-system';

// UX wave U10b (l6-artifacts-07 (b), M2 decision 4; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md §B.4): Compact
// is computed from the governing system's own values, beneath the document's overrides, each number in its own unit
describe('the export design at compact density', () => {
  const sizes = (design: ReturnType<typeof exportDesign>, names: DsName[]) => names.map((name) => dsValue(design, name));
  const systemOf = (properties: Record<DsName, string>): DesignSystemExport<LocalTokens> => ({ ...houseSystem, tokens: { properties: { ...HOUSE_TOKENS.properties, ...properties } } });

  it('keeps each value’s unit: a rem token is scaled in rem, a value it cannot read is left as the system wrote it', () => {
    const compact = exportDesign(systemOf({ '--ds-type-body-size': '1.125rem', '--ds-space-2': '0.5rem', '--ds-space-4': '1.5em', '--ds-type-title-size': 'clamp(28px, 4vw, 40px)' }), {}, 'compact');
    expect(sizes(compact, ['--ds-type-body-size', '--ds-space-2', '--ds-space-4', '--ds-type-title-size'])).toEqual(['1.01rem', '0.38rem', '1.13em', 'clamp(28px, 4vw, 40px)']);
  });

  it('sets the page margin to 0.75 in only where the system’s is larger (a system that names none prints at 1in)', () => {
    const margin = (properties: Record<DsName, string>) => pageOf(exportDesign(systemOf(properties), {}, 'compact')).margin;
    expect(margin({ '--ds-page-margin': '1in' })).toBe('0.75in');
    expect(margin({ '--ds-page-margin': '30mm' })).toBe('0.75in');
    expect(margin({ '--ds-page-margin': '72px' })).toBe('72px');
    expect(margin({ '--ds-page-margin': '0.5in' })).toBe('0.5in');
    expect(pageOf(exportDesign({ ...houseSystem, tokens: { properties: {} } }, {}, 'compact')).margin).toBe('0.75in');
    expect(pageOf(exportDesign(systemOf({ '--ds-page-margin': '1in' }), { '--ds-page-margin': '2in' }, 'compact')).margin).toBe('2in');
  });
});
