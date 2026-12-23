// The dashboard kind's format reference against what it documents (P3-E2 M5; E's Decision Log 32): the content reads as the document dialect and
// every view spec in it is the grammar's without a warning, each drawing a figure or table over that file, never a
// state; the `artifact_dataset` call is a valid input; the structure's one view form reads back as the block it shows; and
// the grammar's words are all named.
import { describe, expect, it } from 'vitest';
import { ArtifactDatasetInputSchema } from '@shared/maws/dashboard-tools';
import { DatasetError, parseDataset } from '../../dashboard/parse';
import { renderView, themeFrom } from '../../dashboard/render';
import { parseSpec, VIEW_KINDS, AGGREGATES, FILTER_OPS, VALUE_FORMATS } from '../../dashboard/spec';
import { importMarkdown } from '../../document/import/markdown';
import { docMarkdown } from '../../document/markdown';
import { schemaFor } from '../../document/schema';
import { KIND_GUIDES } from '../guides';

const { format } = KIND_GUIDES.dashboard;
const fences = (language: string): string[] => [...format.matchAll(new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\\n\`\`\``, 'g'))].map((match) => match[1]);
const charts = (markdown: string) => {
  const out: { source: string; spec: unknown }[] = [];
  importMarkdown(markdown).descendants((node) => {
    if (node.type.name === 'chart') out.push({ source: String(node.attrs.source), spec: node.attrs.spec });
    return true;
  });
  return out;
};

describe('the dashboard format reference', () => {
  const [csv] = fences('csv');
  const [content] = fences('markdown');
  const [call] = fences('json');
  const [structure] = fences('text');
  const parsed = parseDataset(new TextEncoder().encode(`${csv}\n`), 'csv');

  it('its content is the dialect, each spec the grammar’s with no warning, each drawing over the file', () => {
    if (parsed instanceof DatasetError) throw new Error(parsed.reason);
    const views = charts(content);
    expect(views).toHaveLength(3);
    const md = docMarkdown();
    expect(md.serialize(schemaFor().node('doc', null, md.parse(content)), { ids: false })).toBe(content); // canonical: reads back as written
    for (const { source, spec } of views) {
      expect(source).toBe('sales');
      const read = parseSpec(spec);
      expect(read.ok && read.warnings).toEqual([]);
      const drawn = renderView(spec, parsed, themeFrom({}).theme, source);
      expect(drawn.svg ?? drawn.html).not.toContain('This view cannot be drawn');
      expect(drawn.warnings).toEqual([]);
    }
  });

  it('its structure example is one view block, and its binding a valid artifact_dataset call', () => {
    expect(charts(structure)).toEqual([{ source: 'sales', spec: { view: 'bar', x: 'region', y: 'total', title: 'Sales by region' } }]);
    const input = ArtifactDatasetInputSchema.parse(JSON.parse(call));
    expect(input).toMatchObject({ id: 'sales', path: 'sales.csv', baseRevision: 1 });
    expect(charts(content).every(({ source }) => source === input.id)).toBe(true);
  });

  it('names the grammar’s every view, aggregate, filter op and format', () => {
    const grammar = format.split('**View spec.**')[1].split('**States**')[0];
    for (const word of [...VIEW_KINDS, ...AGGREGATES, ...FILTER_OPS, ...VALUE_FORMATS]) expect(grammar).toContain(`\`${word}\``);
  });
});
