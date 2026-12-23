// A dashboard's views as its exports draw them (P3-E2 M5; E's Decision Logs 15, 24, 32 and 35): a block's dataset id read
// as the editor reads it; the Markdown of a view: the bounded preview as escaped GFM, its notes, its label and its
// warnings; and the figure bytes the editor draws, under a system with uploaded faces and an override.
import { describe, expect, it } from 'vitest';
import { officeThemeXml } from '../design-system/office';
import { resolveDsVars } from '../design-system/resolve-vars';
import { snapshotCss, type SystemSnapshot } from '../design-system/view';
import { parseTokens } from '../design-system/tokens';
import { defaultSystem } from '../types/design_system/defaults';
import { substituteVars, type DesignSystemExport } from '../document/export/design-system';
import { exportSource, defaultAuthorName } from '../document/export/source';
import { newDoc } from '../yjs';
import { schemaFor } from '../document/schema';
import { createDocument } from '../document/tabs';
import { setDataset } from './datasets';
import { exportTheme, exportView, prepareViews, viewKey } from './export';
import { BAR, BOUND_AT, descriptor, OLD_REF, SNAPSHOTS } from './fixtures/export';
import { renderView, THEME_PROPERTIES, themeFrom, type ViewTable } from './render';

const theme = exportTheme();

describe('prepareViews', () => {
  it('reads a block’s dataset id from its fence body as the editor does: an imported padded body draws the bound view (E2 panel)', async () => {
    const doc = newDoc();
    createDocument(doc, { title: 'Imported', body: schemaFor().nodeFromJSON({ type: 'doc', content: [{ type: 'chart', attrs: { id: 'c9', source: '\n  sales  \n\n', spec: BAR } }] }) });
    setDataset(doc, 'sales', descriptor(OLD_REF, BOUND_AT));
    const views = await prepareViews(doc, { read: async ({ ref }) => SNAPSHOTS[ref], theme, authorName: defaultAuthorName });
    const node = exportSource(doc, 'Board').tabs[0]!.body.firstChild!;
    expect(views(node)!.svg).toBe(renderView(BAR, SNAPSHOTS[OLD_REF], theme, 'sales').svg);
    expect(views(node)!.sourceLabel).toBe('Sales · from sales.csv · updated 2026-10-01 09:00 UTC by Claude');
    // the same view as a block naming `sales` exactly: one key
    expect(viewKey(node)).toBe(viewKey({ attrs: { source: 'sales', spec: BAR } }));
  });
});

describe('exportView', () => {
  const many: ViewTable = { columns: [{ name: 'k', type: 'string' }, { name: 'v', type: 'number' }], rows: Array.from({ length: 40 }, (_, i) => [`k${i}`, i]) };
  const sales = descriptor(OLD_REF, BOUND_AT);

  it('escapes what would read as markup in a cell, the caption and the label', () => {
    const hostile: ViewTable = { columns: [{ name: 'na|me', type: 'string' }, { name: 'v', type: 'number' }], rows: [['a|b *c* <script> `d` [e](f) \\ _g_\nh', 1]] };
    const view = exportView({ spec: { view: 'table', title: '# *Not* a heading' }, datasetId: 'sales', descriptor: { ...sales, title: '<b>Sales</b>' }, table: hostile, theme, by: 'Owner' });
    expect(view.markdown).toContain('**\\# \\*Not\\* a heading**');
    expect(view.markdown).toContain('| na\\|me | v |');
    expect(view.markdown).toContain('| a\\|b \\*c\\* \\<script\\> \\`d\\` \\[e\\](f) \\\\ \\_g\\_<br>h | 1 |');
    expect(view.markdown).toContain('*\\<b\\>Sales\\</b\\> · from sales.csv');
  });

  it('writes the warnings below the label in Markdown as the other formats place them, the preview’s notes above it, each once (E2 M6)', () => {
    const mixed = { ...sales, columns: [{ name: 'k', type: 'string' as const }, { name: 'v', type: 'number' as const, mismatches: 2 }] };
    const view = exportView({ spec: { view: 'line', x: 'k', y: 'v', colour: 'red' }, datasetId: 'sales', descriptor: mixed, table: many, theme, by: 'Owner' });
    const blocks = view.markdown.split('\n\n');
    const label = blocks.indexOf('*Sales · from sales.csv · updated 2026-10-01 09:00 UTC by Owner*');
    expect(label).toBeGreaterThan(0);
    expect(blocks.slice(0, label).some((block) => block.includes('first 25 of 40 rows'))).toBe(true);
    expect(blocks.slice(label + 1)).toEqual([`*${view.warnings!.join(' · ').replace(/"/g, '"')}*`]);
    for (const warning of view.warnings!) expect(view.markdown.split(warning).length - 1, warning).toBe(1);
  });
});

describe('exportTheme', () => {
  // the values a scope's stylesheet sets, as the editor's computed style reads them: the declarations in order, the
  // last one winning, every var() substituted
  const scopeProps = (css: string): Record<string, string> => {
    const declared = new Map<string, string>();
    for (const [, name, value] of css.matchAll(/(--ds-[\w-]+):\s*([^;]+);/g)) declared.set(name, value.trim());
    const resolve = (value: string, depth = 0): string => (depth > 8 ? value : substituteVars(value, (name) => (declared.has(name) ? resolve(declared.get(name)!, depth + 1) : undefined), 'take'));
    return Object.fromEntries(THEME_PROPERTIES.map((name) => [name, declared.has(name) ? resolve(declared.get(name)!) : '']));
  };

  // P3-E Decision Log 37: a system with uploaded faces (the bundled Official's Noto Serif KR). The editor's scope is D's
  // own stylesheet (`snapshotCss`), its faces under private names placed before their authored ones; the export resolves
  // the authored stack. The figure is one figure: the editor's bytes are the export's, naming the authored families.
  describe('a system with uploaded faces', () => {
    const source = defaultSystem('official')!;
    const tokens = parseTokens(source.files['tokens.tokens.json']!).tokens!;
    const snapshot: SystemSnapshot = { tokens, law: '', name: source.name, files: source.files, origin: null };
    const system: DesignSystemExport = { name: source.name, tokens, resolveDsVars: resolveDsVars as DesignSystemExport['resolveDsVars'], officeThemeXml: officeThemeXml as DesignSystemExport['officeThemeXml'] };
    const overrides = { '--ds-font-body': "'Noto Serif KR', serif" };

    it('a single-quoted override naming the face: the editor’s figure bytes are the export’s, naming the authored family', () => {
      const scope = scopeProps(snapshotCss(snapshot, (ref) => `maws-artifact://sys/3/${ref}`, '.s', 'document', overrides));
      expect(scope['--ds-font-body']).toMatch(/ds-face-[0-9a-z]+, "Noto Serif KR"/); // the editor's own face, aliased
      const editor = renderView(BAR, SNAPSHOTS[OLD_REF], themeFrom(scope).theme, 'sales').svg!;
      const exported = renderView(BAR, SNAPSHOTS[OLD_REF], exportTheme(system, overrides), 'sales').svg!;
      expect(editor).toBe(exported);
      expect(exported).toMatch(/^<svg [^>]* font-family="[^"]*&quot;Noto Serif KR&quot;/);
      expect(exported).not.toContain('ds-face-');
    });
  });
});
