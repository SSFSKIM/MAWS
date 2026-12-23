// R2: the surface's own guard over a plugin's tree (tree.ts), over the trees 2.1.287 answered in pass3/mods-surface-*.
import { describe, expect, it } from 'vitest';
import { loadJournal } from '../../../../test/support/fixtures';
import { aroundCard, drawsEngine, fieldValue, firstEngineRef, hasInk, isPlain, parseTree, textOf, undrawnIn } from './tree';

// Every tree a fixture's render answers carried, by component.
function trees(name: string, component: string): unknown[] {
  const rows = loadJournal('pass3', name);
  const asked = new Map<string, string>();
  for (const row of rows) {
    const f = row.frame as { type?: string; request_id?: string; request?: { subtype?: string; component?: string } };
    if (row.direction === 'out' && f.type === 'control_request' && f.request?.subtype === 'ui_render') asked.set(f.request_id!, f.request.component!);
  }
  return rows.flatMap((row) => {
    const f = row.frame as { type?: string; response?: { request_id?: string; response?: { tree?: unknown } } };
    return row.direction === 'in' && f.type === 'control_response' && asked.get(f.response?.request_id ?? '') === component ? [f.response!.response!.tree] : [];
  });
}

describe('parseTree (R2)', () => {
  it('keeps every element the probe drew: the band, the hint, the pane', () => {
    const band = parseTree(trees('mods-surface-render-sites', 'AbovePrompt')[0]);
    expect(band).toMatchObject({ type: 'Box', props: { flexDirection: 'column' } });
    expect(textOf(band)).toContain('MODS_PROBE_BAND presses=0');
    const row = (band as { children: { type: string; children: unknown[] }[] }).children[1]!;
    expect(row.children.map((c) => (c as { type: string }).type)).toEqual(['Button', 'Input', 'Button', 'Button', 'Button']);
    expect(row.children[0]).toEqual({ type: 'Button', props: { key: 'press', label: 'Press', variant: 'primary' }, press: { plugin: 'mods-probe', handle: 1 } });
    expect(row.children[1]).toEqual({ type: 'Input', props: { key: 'reply', label: 'Reply', placeholder: 'Type here', value: '', submitLabel: 'Send' }, press: { plugin: 'mods-probe', handle: 2 } });
    expect(parseTree(trees('mods-surface-render-sites', 'PromptHint')[0])).toEqual({ type: 'Text', props: { dimColor: true }, children: ['MODS_PROBE_HINT draft=false working=false'] });
    const pane = parseTree(trees('mods-surface-render-sites', 'Pane')[0]) as { children: { type: string }[] };
    expect(pane.children.map((c) => c.type).slice(0, 7)).toEqual(['Text', 'Select', 'Link', 'Markdown', 'Code', 'Svg', 'Box']);
    expect(pane.children[2]).toEqual({ type: 'Link', props: { href: 'https://example.com/mods-probe', label: 'Probe link' }, children: [] });
  });

  it('draws a node that fails its shape as its children alone, never failing the siblings', () => {
    const tree = parseTree({
      type: 'Box',
      children: [
        { type: 'Link', props: { href: 'javascript:alert(1)' }, children: ['text kept'] },
        { type: 'Button', props: { label: 'no key' }, press: { plugin: 'p', handle: 1 } },
        { type: 'Select', props: { key: 's', options: [{ value: 'a' }, { value: 'a' }] }, press: { plugin: 'p', handle: 2 } },
        { type: 'Raster', props: {} },
        { type: 'Text', props: { color: { not: 'a primitive' } }, children: ['plain'] },
        'after',
      ],
    }) as { children: unknown[] };
    expect(tree.children).toEqual([
      { type: 'fragment', children: ['text kept'] },
      { type: 'fragment', children: [] },
      { type: 'fragment', children: [] },
      { type: 'fragment', children: [] },
      { type: 'fragment', children: ['plain'] },
      'after',
    ]);
  });

  it('draws nothing for a tree past the bounds, and reads the engine node as MAWS’s own', () => {
    const deep = Array.from({ length: 40 }).reduce<unknown>((inner) => ({ type: 'Box', children: [inner] }), 'leaf');
    expect(parseTree(deep)).toBeNull();
    const wide = { type: 'Box', children: Array.from({ length: 2500 }, (_, i) => String(i)) };
    expect(parseTree(wide)).toBeNull();
    expect(drawsEngine(parseTree({ type: 'engine', ref: 0 }))).toBe(true);
    expect(drawsEngine(null)).toBe(true);
    expect(drawsEngine(parseTree({ type: 'Text', children: ['x'] }))).toBe(false);
  });
});

describe('row tree classification', () => {
  it('native slots and whitespace do not count as mod ink, while decoration and controls do', () => {
    expect(hasInk(parseTree({ type: 'Box', children: ['  ', { type: 'engine', ref: 7 }] }))).toBe(false);
    expect(hasInk(parseTree({ type: 'Box', props: { borderStyle: 'round' }, children: [] }))).toBe(true);
    expect(hasInk(parseTree({ type: 'Text', props: { inverse: true }, children: [] }))).toBe(true);
    expect(hasInk(parseTree({ type: 'Markdown', props: { text: '  ' } }))).toBe(false);
    expect(hasInk(parseTree({ type: 'Input', props: { key: 'reply' }, press: { plugin: 'p', handle: 1 } }))).toBe(true);
  });
  it('finds the first native reference in a nested tree, not only at its root', () => {
    expect(firstEngineRef(parseTree({ type: 'Box', children: ['before', { type: 'Box', children: [{ type: 'engine', ref: 7 }] }, { type: 'engine', ref: 8 }] }))).toBe(7);
    expect(firstEngineRef(parseTree({ type: 'Text', children: ['replacement'] }))).toBeNull();
  });
});

describe('the elements of the mod client repair (U1)', () => {
  const press = { plugin: 'p', handle: 1 };
  it('keeps what a Client asks for the unit that draws it, and costs a bad one only itself', () => {
    const client = { type: 'Client', props: { key: 'c', module: './c.tsx', props: { start: 3 }, width: 40, height: 'tall', flexGrow: 1 }, client: { plugin: 'p' } };
    expect(parseTree({ type: 'Box', children: [client, { ...client, client: {} }, 'after'] })).toMatchObject({
      children: [{ type: 'Client', props: { key: 'c', module: './c.tsx', props: { start: 3 }, width: 40, flexGrow: 1 }, client: { plugin: 'p' } }, { type: 'fragment', children: [] }, 'after'],
    });
  });
  it('refuses a field’s impossible rows and bounds a tall one', () => {
    const field = (rows: unknown) => (parseTree({ type: 'Input', props: { key: 'f', rows }, press }) as { props: { rows?: number } }).props.rows;
    expect([field(4), field(0), field(1.5), field(9999)]).toEqual([4, undefined, undefined, 200]);
  });
  it('bounds a tree’s pictures together, apart from its text', () => {
    const png = `iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAA${'A'.repeat(1_600_000)}`;
    const tree = parseTree({ type: 'Box', children: [1, 2].map((id) => ({ type: 'Image', props: { source: { png }, columns: 4, rows: 2, alt: `picture ${id}` } })) }) as { children: { props: { png: string } }[] };
    expect(tree.children.map((image) => image.props.png.length > 0)).toEqual([true, false]);
    const huge = `iVBORw0KGgoAAAANSUhEUgAAw1AAAMNQCAIAAAD91JpzAAAA`; // 50,000 by 50,000
    expect(parseTree({ type: 'Image', props: { source: { png: huge }, columns: 4, rows: 2, alt: 'x' } })).toMatchObject({ props: { png: '' } });
  });
  it('reads a field’s value by its mod and key', () => {
    const tree = parseTree({ type: 'Box', children: [{ type: 'Input', props: { key: 'f', value: 'theirs' }, press: { plugin: 'q', handle: 2 } }, { type: 'Box', children: [{ type: 'Input', props: { key: 'f', value: 'ours' }, press }] }] });
    expect([fieldValue(tree, 'p', 'f'), fieldValue(tree, 'p', 'g'), fieldValue(null, 'p', 'f')]).toEqual(['ours', undefined, undefined]);
  });
  it('names what it does not draw, and nothing of what it does', () => {
    expect(undrawnIn(parseTree({ type: 'Box', props: { gap: 'sm', overflowY: 'scroll', borderColor: 'claude' }, children: [{ type: 'span', props: { color: 'ansi256(40)' }, children: ['x'] }] })!)).toEqual(['Box.overflowY']);
  });
  it('says what it refused, whatever a node calls itself, and keeps the siblings', () => {
    const tree = parseTree({ type: 'Box', children: [
      { type: 'constructor' }, { type: 'toString', props: {} },
      { type: 'Select', props: { key: 's', options: [{ value: 'a' }, { value: 'a' }] }, press },
      { type: 'Button', props: { key: 'b', label: 'B', variant: 'loud' }, press }, 'kept',
    ] })!;
    expect((tree as { children: unknown[] }).children.at(-1)).toBe('kept');
    expect([...undrawnIn(tree)].sort()).toEqual(['Button.variant (value refused)', 'Select (refused)', 'constructor', 'toString']);
  });
  it('knows words in a line from what its place has to bound', () => {
    expect(isPlain(parseTree({ type: 'Text', children: [{ type: 'Box', props: { position: 'absolute' }, children: ['x'] }] })!)).toBe(false);
    expect(isPlain(parseTree({ type: 'Input', props: { key: 'f', label: 'long' }, press })!)).toBe(false);
    expect(isPlain(parseTree({ type: 'Text', children: ['x'] })!)).toBe(true);
  });
  it('around the question card leaves no Box, Text or hover that narrows, cuts or moves it', () => {
    const own = { type: 'engine', ref: 0 };
    const wrap = (inner: unknown, props = {}) => ({ type: 'Box', props: { paddingX: 'xl', marginLeft: 3, borderStyle: 'round', ...props }, hover: { flexDirection: 'row', paddingX: 40, backgroundColor: 'claude' }, children: ['beside', inner] });
    const card = aroundCard(parseTree(wrap(wrap({ type: 'Text', props: { maxLines: 1 }, children: [own] })))!) as { props: object; hover: object; children: { props: object; children: { type: string }[] }[] };
    expect(card.props).toEqual({ borderStyle: 'round', flexDirection: 'column', padding: 'sm' });
    expect(card.hover).toEqual({ backgroundColor: 'claude' });
    expect(card.children[1]!.props).toEqual({ borderStyle: 'round', flexDirection: 'column', padding: 0 });
    expect(card.children[1]!.children[1]!.type).toBe('fragment');
    const apart = { type: 'Box', props: { gap: 500, rowGap: 500, columnGap: 'xl' } };
    const spaced = aroundCard(parseTree({ ...apart, children: [own, { ...apart, children: ['x'] }] })!) as typeof card;
    expect([spaced.props, spaced.children[1]!.props]).toEqual([{ gap: 4, rowGap: 4, columnGap: 'xl', flexDirection: 'column', padding: 0 }, { gap: 4, rowGap: 4, columnGap: 'xl', overflow: 'hidden' }]);
  });
});
