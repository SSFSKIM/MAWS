// perf-under-load M18 (board 951; the spec's M18 gate, M6's question): a kept parse draws exactly what a fresh one does.
// Every assistant row's outerHTML, drawn with the parse cache on from its kept trees (each case is drawn twice, the
// second a hit), equals the row drawn with the cache off, across the synthetic transcript fixtures the transcript tests
// read, a 300-turn synthetic transcript, and texts that reach every path a kept tree feeds: a decoration's message
// marks (source recognition, then the cache), mermaid fences open and closed (the nested Streamdown), math, footnotes,
// tables, links and literal HTML. Each case draws with hits twice, so a kept tree that a draw's plugins edited in place
// would show in the next. A live row is never kept.
//
// Each comparison is of settled DOM: highlighting answers after the first draw, so every case is drawn once first (its
// tokens and the mermaid module are then in memory) and each draw waits until its HTML stops changing. React's `useId`
// values (`_r_<n>_`) come from a counter that grows across every mount, so two mounts differ in them whatever the cache
// does; each row's are renumbered in order of first appearance before rows are compared.
import { act, cleanup, render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { collectCounts } from '@shared/perf/counters';
import { listSyntheticJournals, loadSyntheticJournal } from '../../../../../../test/support/fixtures';
import { synthesise } from '../../../../../../test/support/synth-transcript';
import { useTranscriptStore } from '../../../stores/transcript';
import { journalToEvents } from '../../dev/journal';
import type { Row } from '../../model/rows';
import { api, builder } from '../../model/test-events';
import { Disclosures, NO_ACTIONS, TranscriptProvider } from '../context';
import { RowView } from '../rows/Row';
import { storeWith } from '../rows/test-support';
import { parseCacheSize, setParseCache } from './parse-cache';

// mermaid cannot lay out in happy-dom: a stand-in draws an SVG that carries its source, so a closed fence's diagram path runs
// (mermaid.test.tsx) and a diagram drawn from the wrong source shows
vi.mock('@streamdown/mermaid', () => ({
  createMermaidPlugin: () => ({
    name: 'mermaid',
    type: 'diagram',
    language: 'mermaid',
    // the drawing names its source, so a diagram drawn from the wrong fence would differ
    getMermaid: () => ({ initialize: () => {}, render: async (_id: string, source: string) => ({ svg: `<svg data-fake-diagram="${encodeURIComponent(source)}"></svg>` }) }),
  }),
}));
class InView {
  constructor(private readonly callback: (entries: { isIntersecting: boolean; target: Element }[], observer: InView) => void) {}
  observe(target: Element) {
    this.callback([{ isIntersecting: true, target }], this);
  }
  takeRecords = () => [];
  unobserve() {}
  disconnect() {}
}
beforeAll(() => vi.stubGlobal('IntersectionObserver', InView));
afterAll(() => vi.unstubAllGlobals());
afterEach(() => {
  cleanup();
  setParseCache(true);
});

const MARKED = [
  'Before.\n\n<message>The run passed: **12** of 12.\n\n- one\n- two</message>\n\nAfter, with `code`.',
  '<to-human>A fence glued to its tag:</to-human>\n<message>```ts\nconst glued = true;\n```</message>',
  'Inline <message>inside a line</message> and a stray </message> tag.',
];
const PATHS = [
  'A [file link](file:///tmp/notes.md), a [path](src/app.ts), <https://example.com>, and an image ![alt](https://example.com/x.png).',
  'Math inline $$a^2 + b^2$$ and a block:\n\n$$\n\\frac{1}{60}\\,\\mathrm{s}\n$$',
  'A footnote[^n] and a table:\n\n| a | b |\n| --- | :-: |\n| 1 | 2 |\n\n[^n]: The note.',
  'Closed:\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nOpen:\n\n```mermaid\nflowchart LR\n  C --> D',
  '<div onclick="x()">literal html</div>\n\n<img src="x" onerror="alert(1)">\n\n> quote\n> - [ ] task\n> - [x] done',
  '﻿A leading byte order mark, then ~~struck~~ text and a hard  \nbreak.',
];

function eventsOf(texts: string[]): SessionEvent[] {
  const b = builder();
  texts.forEach((text, i) => {
    b.turn(`u${i}`);
    b.text(`m${i}`, 0, text);
    b.end([`u${i}`]);
  });
  return b.events;
}

const CASES: [string, () => SessionEvent[]][] = [
  ...listSyntheticJournals().map((name) => [`fixture ${name}`, () => journalToEvents(loadSyntheticJournal(name))] as [string, () => SessionEvent[]]),
  ['marked texts (decorated)', () => eventsOf(MARKED)],
  ['every kept-tree path', () => eventsOf(PATHS)],
  ['synthetic 300 turns', () => synthesise({ turns: 300, seed: 7 })],
];

it('the cases hold assistant rows to compare', async () => {
  for (const [name, events] of CASES.filter(([n]) => !n.startsWith('fixture'))) expect(assistantRows((await storeWith(events())).key).length, name).toBeGreaterThan(0);
  let fixtureRows = 0;
  for (const [, events] of CASES.filter(([n]) => n.startsWith('fixture'))) fixtureRows += assistantRows((await storeWith(events())).key).length;
  expect(fixtureRows).toBeGreaterThan(10);
});

// Whether every closed mermaid fence in `root` has drawn its diagram (Streamdown lays a diagram out 300 ms after its
// block comes into view, so a quiet stretch of HTML alone can come before it).
const diagramsDrawn = (root: HTMLElement) => [...root.querySelectorAll('.transcript-mermaid')].every((fence) => !fence.querySelector('.transcript-mermaid-diagram') || fence.hasAttribute('data-drawn'));

// The HTML of `root` once it has stopped changing (highlight callbacks have answered) and every diagram has drawn.
async function settled(root: HTMLElement): Promise<void> {
  let last = '';
  for (let still = 0, i = 0; (still < 3 || !diagramsDrawn(root)) && i < 400; i += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 15)));
    const now = root.innerHTML;
    still = now === last ? still + 1 : 0;
    last = now;
  }
}

// A row's HTML with React's ids numbered by first appearance in it.
function stableIds(html: string): string {
  const ids = new Map<string, string>();
  return html.replace(/_r_[0-9a-z]+_/g, (id) => {
    if (!ids.has(id)) ids.set(id, `_id${ids.size}_`);
    return ids.get(id)!;
  });
}

const assistantRows = (key: string) => useTranscriptStore.getState().rows(key).filter((row): row is Extract<Row, { kind: 'assistant_text' }> => row.kind === 'assistant_text');

// Every assistant row of `key` drawn, settled: each row's outerHTML.
async function drawn(key: string): Promise<string[]> {
  const rows = assistantRows(key);
  const view = render(
    <TranscriptProvider value={{ storeKey: key, variant: 'session', actions: NO_ACTIONS, rewind: null, renderRequest: null, disclosures: new Disclosures(), idPrefix: 'p' }}>
      {rows.map((row) => <RowView key={row.id} row={row} />)}
    </TranscriptProvider>,
  );
  await settled(view.container);
  const html = [...view.container.querySelectorAll<HTMLElement>('.transcript-row[data-kind="assistant_text"]')].map((el) => stableIds(el.outerHTML));
  view.unmount();
  return html;
}

describe('a kept parse draws what a fresh parse draws', () => {
  it('the closed mermaid fence is drawn as its own diagram in every draw, cached or not', async () => {
    const { key } = await storeWith(eventsOf(PATHS));
    // each drawn diagram's source (Streamdown hands mermaid its fence's code with trailing newlines)
    const diagramIn = (rows: string[]) => [...rows.join('').matchAll(/data-fake-diagram="([^"]*)"/g)].map((m) => decodeURIComponent(m[1]!).trimEnd());
    const closed = 'flowchart LR\n  A --> B';
    setParseCache(false);
    await drawn(key);
    const uncached = await drawn(key);
    setParseCache(true);
    await drawn(key);
    const hit = await drawn(key);
    expect(diagramIn(uncached)).toEqual([closed]); // drawn, and from the closed fence's own source; the open fence stays code
    expect(diagramIn(hit)).toEqual([closed]);
  }, 60_000);

  it.each(CASES)('%s: every assistant row is identical, cached against uncached', async (_name, events) => {
    const { key } = await storeWith(events());
    setParseCache(false);
    await drawn(key); // tokens highlighted and the mermaid module loaded, so the draws below settle alike
    const uncached = await drawn(key);
    setParseCache(true);
    const first = await drawn(key); // misses: the trees are kept
    const kept = parseCacheSize().entries;
    const read = collectCounts();
    const second = await drawn(key); // hits
    const counts = read();
    expect(counts['markdown.cache.miss']).toBeUndefined();
    if (uncached.length > 0) expect(counts['markdown.cache.hit']?.n).toBeGreaterThan(0);
    expect(uncached).toHaveLength(assistantRows(key).length); // every row drawn (a fixture may have none: idle-drop)
    const third = await drawn(key); // hits again: a tree the second draw's plugins edited must not reach this one
    expect(first).toEqual(uncached);
    expect(second).toEqual(uncached);
    expect(third).toEqual(uncached);
    expect(parseCacheSize().entries).toBe(kept); // the second draw parsed nothing new
  }, 180_000);

  it('a live row keeps nothing; its text, once finished, is kept', async () => {
    const b = builder();
    b.turn('u');
    b.emit('assistant.block.delta', { apiMessageId: api('m'), blockIndex: 0, blockType: 'text', textDelta: 'Streaming **now**, with a table:\n\n| a |', thinkingDelta: null, inputJsonDelta: null, userMessageUuid: null });
    const store = await storeWith(b.events);
    setParseCache(true);
    expect(store.rows().some((row) => row.kind === 'assistant_text' && row.live)).toBe(true);
    await drawn(store.key);
    expect(parseCacheSize().entries).toBe(0);
    const done = builder();
    done.turn('u');
    done.text('m', 0, 'Streaming **now**, finished.');
    done.end(['u']);
    const finished = await storeWith(done.events);
    await drawn(finished.key);
    expect(parseCacheSize().entries).toBe(1);
  });
});
