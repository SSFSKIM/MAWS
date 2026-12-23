// The HTML export (M6 of docs/doperpowers/plans/2026-10-12-p3-b-documents.md, D12): one standalone file (no resource
// from outside it but `maws-artifact:` and `data:`), the editor's theme inlined with every `--ds-*` resolved, math and
// code pre-rendered, the page Letter by default. Runs under Node, as A's export service in main runs it.
import { describe, expect, it } from 'vitest';
import { everyKindSource } from '../convert.fixture';
import { houseSystem, type DesignSystemExport, type LocalTokens } from './design-system';
import { exportHtml } from './html';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const loadImage = async () => ({ bytes: PNG, mime: 'image/png' });

/** Every address the page would load: src, srcset, poster, a stylesheet or icon link, CSS url() and @import. */
function loads(html: string): string[] {
  return [
    ...[...html.matchAll(/\s(?:src|srcset|poster|data|background)="([^"]*)"/g)].map(([, url]) => url),
    ...[...html.matchAll(/<link\b[^>]*href="([^"]*)"/g)].map(([, url]) => url),
    ...[...html.matchAll(/url\(\s*['"]?([^'")]*)/g)].map(([, url]) => url),
    ...[...html.matchAll(/@import\s+['"]?([^'";\s]+)/g)].map(([, url]) => url),
  ];
}

describe('exportHtml', () => {
  it('is standalone: nothing loads from outside but maws-artifact: and data:', async () => {
    for (const options of [{}, { loadImage }]) {
      const html = await exportHtml(everyKindSource(), options);
      expect(html.startsWith('<!doctype html>')).toBe(true);
      expect(html).not.toMatch(/<script\b/i);
      expect(html).toMatch(/<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: maws-artifact:; style-src 'unsafe-inline'; font-src data: maws-artifact:">/);
      for (const url of loads(html)) expect(url).toMatch(/^(?:data:|maws-artifact:)/);
    }
  });

  it('inlines the theme with every --ds-* resolved to the system and the document overrides', async () => {
    const source = everyKindSource();
    source.overrides = { '--ds-color-accent': '#0b5fff' };
    const html = await exportHtml(source);
    expect(html).not.toContain('--ds-');
    expect(html).not.toContain('var(');
    expect(html).toMatch(/\.ds-doc h1 \{[^}]*font-size: 26px;/); // the house system's h1
    expect(html).toMatch(/\.ds-doc \{[^}]*color: #1f1e1b;/);
    expect(html).toMatch(/\.ds-doc mark[^{]*\{[^}]*background: color-mix\(in srgb, #0b5fff 25%, #faf9f6\);[^}]*color: inherit;/); // full background, the override wins, text keeps its ink
    // P3-F (sitting candidate 11, F18): an exported link is its text's colour too, the accent's override not on it
    expect(html).toMatch(/\.ds-doc a \{[^}]*color: inherit;/);
    expect(html).not.toMatch(/\.ds-doc a \{[^}]*color: #0b5fff/);
  });

  it('renders math as MathML and code pre-highlighted', async () => {
    const html = await exportHtml(everyKindSource(), { tab: 'tab-1' });
    expect(html).toMatch(/<span class="doc-math" data-math="" data-latex="E = mc\^2"><span class="katex"><math[^>]*>/);
    expect(html).toMatch(/<div class="doc-mathBlock" data-math-block="" data-latex="[^"]*"><span class="katex"><math[^>]*display="block"/);
    expect(html).toMatch(/<pre><code class="language-ts">(?:<span style="color:#[0-9A-F]{6}">[^<]*<\/span>)+/);
    expect(html).toMatch(/<span style="color:#[0-9A-F]{6}">log<\/span>/);
  });

  it('colours code by the system’s ground, not the app’s theme', async () => {
    const light = await exportHtml(everyKindSource(), { tab: 'tab-1' });
    const darkSystem = { ...houseSystem, tokens: { properties: { ...houseSystem.tokens.properties, '--ds-color-bg': '#1f1e1b' } } };
    const dark = await exportHtml(everyKindSource(), { tab: 'tab-1', system: darkSystem });
    expect(light).toContain('<span style="color:#D73A49">const</span>'); // github-light
    expect(dark).toContain('<span style="color:#F97583">const</span>'); // github-dark
  });

  // P4 W1-B (tracker L308): the page's native controls (a checklist's boxes) draw in its ground's scheme, as the editor's
  // do, the PDF's too (it prints this page)
  it('writes a dark ground’s colour scheme', async () => {
    const darkSystem = { ...houseSystem, tokens: { properties: { ...houseSystem.tokens.properties, '--ds-color-bg': '#1f1e1b' } } };
    const dark = await exportHtml(everyKindSource(), { tab: 'tab-1', system: darkSystem });
    const light = await exportHtml(everyKindSource(), { tab: 'tab-1' });
    expect(dark).toMatch(/\.ds-doc \{ color-scheme: dark; \}/);
    expect(light).not.toContain('color-scheme: dark');
  });

  it('writes every tab in order under its title, and escapes what it is given', async () => {
    const source = everyKindSource();
    source.title = 'Q4 <plan> & "notes"';
    const html = await exportHtml(source);
    expect(html).toContain('<title>Q4 &lt;plan&gt; &amp; "notes"</title>');
    const titles = [...html.matchAll(/<h1 class="doc-tab-title">([^<]*)<\/h1>/g)].map(([, title]) => title);
    expect(titles).toEqual(['Overview', 'Notes']);
    expect(html).toContain('<h2>회의 메모</h2>');
  });
});

// UX wave U10b (l6-artifacts-07 (b), M2 decisions 7 and 8; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md §B.4):
// the page and its density are the document's unless the call names a size
describe('the exported page', () => {
  it('prints on the call’s size, else the document’s, else the system’s, else Letter', async () => {
    const a4System: DesignSystemExport<LocalTokens> = { ...houseSystem, tokens: { properties: { ...houseSystem.tokens.properties, '--ds-page-width': '210mm', '--ds-page-height': '297mm' } } };
    const source = everyKindSource();
    expect(await exportHtml(source)).toContain('@page { size: 8.5in 11in; margin: 72px; }');
    expect(await exportHtml(source, { system: a4System })).toContain('@page { size: 210mm 297mm; margin: 72px; }');
    source.page = { size: 'a4' };
    expect(await exportHtml(source)).toContain('@page { size: 210mm 297mm; margin: 72px; }');
    expect(await exportHtml(source, { pageSize: 'letter' })).toContain('@page { size: 8.5in 11in; margin: 72px; }');
    source.page = { size: 'letter' };
    expect(await exportHtml(source, { system: a4System })).toContain('@page { size: 8.5in 11in; margin: 72px; }');
  });

  it('draws a compact document at compact density, the document’s own override of a size still winning', async () => {
    const source = everyKindSource();
    expect(await exportHtml(source)).toMatch(/\.ds-doc h1 \{[^}]*font-size: 26px;/);
    source.page = { density: 'compact' };
    const compact = await exportHtml(source);
    expect(compact).toMatch(/\.ds-doc h1 \{[^}]*font-size: 23\.4px;/);
    expect(compact).toMatch(/\.ds-doc \.doc-content > \* \+ \* \{\s*margin-top: 9px;/);
    expect(compact).not.toContain('var(');
    source.overrides = { '--ds-type-h1-size': '30px' };
    expect(await exportHtml(source)).toMatch(/\.ds-doc h1 \{[^}]*font-size: 30px;/);
  });
});
