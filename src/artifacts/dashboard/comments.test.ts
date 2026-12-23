// P3-E2 M4 (E's Decision Log 28 (2), (5)): the quote a dashboard's chart block is commented under, which is also the
// comment's locator: `<view>: <caption or dataset id>`, `table` for a table view and `chart` for every drawn one (a spec
// the grammar refuses included); any other block gives none, so prose is commented as B's passage.
import { describe, expect, it } from 'vitest';
import { schemaFor } from '../document/schema';
import { blockCommentQuote } from './comments';

const schema = schemaFor();
const chart = (source: string, spec: unknown) => schema.nodeFromJSON({ type: 'chart', attrs: { id: 'c1', source, spec } });

describe('a dashboard block’s comment quote (P3-E2 M4)', () => {
  it('names the dataset when there is no caption, and a spec the grammar refuses as a chart', () => {
    expect(blockCommentQuote(chart('sales', { view: 'scatter', x: 'a', y: 'b' }))).toBe('chart: sales');
    expect(blockCommentQuote(chart('sales', { view: 'table', title: '   ' }))).toBe('table: sales');
    expect(blockCommentQuote(chart('sales', { view: 'radar', title: 'Old view' }))).toBe('chart: Old view');
    expect(blockCommentQuote(chart('sales', 'not a spec'))).toBe('chart: sales');
    expect(blockCommentQuote(chart('', null))).toBe('chart: (no dataset)');
  });
});
