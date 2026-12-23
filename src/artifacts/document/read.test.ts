// The agent's read (D7 of docs/doperpowers/plans/2026-10-12-p3-b-documents.md; S5's `s5-read.mjs` checks that need no
// writer or tool): one tab as the dialect, ranged by a block id and a count, open comments as milestones that overlap
// without nesting, resolved ones unmarked, and a footer of open threads and orphans. `sinceRevision` is the host's (M7).
import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { newDoc, type Doc, type Node } from '../yjs';
import { readDocument, ReadError } from './read';
import { schemaFor } from './schema';
import { addTab, createDocument, tabBody } from './tabs';
import { addThread, anchorOfMark, resolve } from './threads';
import type { Actor } from '@shared/artifacts/actor';

const schema = schemaFor();
const owner: Actor = { kind: 'human' };
let clock = 1_760_000_000_000;
const now = () => (clock += 1000);
const comment = (threadId: string) => ({ type: 'comment', attrs: { threadId } });
const text = (value: string, marks?: JSONContent['marks']): JSONContent => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });

/** S5's read world: bold inside a comment, t1 and t2 overlapping, t3 to be resolved, t4 to be orphaned. */
function world(): { doc: Doc; tab: string } {
  const doc = newDoc();
  const tab = createDocument(doc, {
    title: 'Plan',
    body: schema.nodeFromJSON({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { id: 'h1', level: 1 }, content: [text('Plan')] },
        {
          type: 'paragraph',
          attrs: { id: 'p1' },
          content: [
            text('The plan '),
            text('ships ', [comment('t1')]),
            text('quarterly', [{ type: 'bold' }, comment('t1')]),
            text(' with ', [comment('t1')]),
            text('design review', [comment('t1'), comment('t2')]),
            text(' notes', [comment('t2')]),
            text('. Owners track the budget.'),
          ],
        },
        { type: 'paragraph', attrs: { id: 'p2' }, content: [text('Second paragraph '), text('keeps going', [comment('t3')]), text(' here.')] },
        { type: 'paragraph', attrs: { id: 'p3' }, content: [text('Third', [comment('t4')]), text(' paragraph.')] },
      ],
    }),
  });
  const body = tabBody(doc, tab)!;
  const quote: Record<string, string> = { t1: 'ships quarterly with design review', t2: 'design review notes', t3: 'keeps going' };
  quote.t4 = 'Third';
  for (const id of ['t1', 't2', 't3', 't4']) addThread(doc, { threadId: id, tabId: tab, blockId: ({ t3: 'p2', t4: 'p3' } as Record<string, string>)[id] ?? 'p1', quote: quote[id], anchor: anchorOfMark(body, id)!, by: owner, at: now(), body: `On ${id}` });
  // t4's text deleted: orphaned
  (body.toArray()[3] as Node).delete(0, 'Third '.length);
  return { doc, tab };
}

describe('the read with comments (S5’s read checks)', () => {
  it('writes open comments as milestones, the overlap by named closing tags', () => {
    const { doc } = world();
    const { markdown } = readDocument(doc);
    expect(markdown).toContain('The plan <c:t1>ships **quarterly** with <c:t2>design review</c:t1> notes</c:t2>. Owners track the budget. ^p1');
  });

  it('leaves a resolved thread unmarked', () => {
    const { doc } = world();
    resolve(doc, 't3', owner, now());
    const { markdown } = readDocument(doc);
    expect(markdown).not.toContain('c:t3>');
    expect(markdown).toContain('Second paragraph keeps going here. ^p2');
  });

  it('lists open threads and orphans in a footer, the orphan with its quote and nearest block, and counts the resolved', () => {
    const { doc } = world();
    resolve(doc, 't3', owner, now());
    const { markdown } = readDocument(doc);
    const footer = markdown.split('\n---\n')[1];
    expect(footer).toBe(
      [
        'Comments: 3 open (1 orphaned), 1 resolved (not shown; artifact_comments {status: "all"})',
        '- c:t1 on ^p1 · "ships quarterly with design review" · 1 message',
        '- c:t2 on ^p1 · "design review notes" · 1 message',
        '- c:t4 orphaned, near ^p3 · "Third" · 1 message',
        '',
      ].join('\n'),
    );
  });

  it('marks a comment inside code with milestones too, and names the code block in the footer', () => {
    const doc = newDoc();
    const tab = createDocument(doc, {
      title: 'Code',
      body: schema.nodeFromJSON({
        type: 'doc',
        content: [
          { type: 'codeBlock', attrs: { id: 'k1', language: 'ts' }, content: [text('const total = 1\n'), text('total += 2', [comment('t5')]), text('\nexport { total }')] },
          { type: 'codeBlock', attrs: { id: 'k2', language: 'ts' }, content: [text('total += 2', [comment('t6')])] },
        ],
      }),
    });
    const body = tabBody(doc, tab)!;
    for (const id of ['t5', 't6']) addThread(doc, { threadId: id, tabId: tab, blockId: id === 't5' ? 'k1' : 'k2', quote: 'total += 2', anchor: anchorOfMark(body, id)!, by: owner, at: now() });
    const { markdown } = readDocument(doc);
    // the same quote twice: only the milestones tell the agent which passage each thread is on
    expect(markdown).toContain('```ts\nconst total = 1\n<c:t5>total += 2</c:t5>\nexport { total }\n```\n^k1');
    expect(markdown).toContain('```ts\n<c:t6>total += 2</c:t6>\n```\n^k2');
    expect(markdown.split('\n---\n')[1]).toBe(['Comments: 2 open', '- c:t5 on ^k1 · "total += 2" · 0 messages', '- c:t6 on ^k2 · "total += 2" · 0 messages', ''].join('\n'));
  });
});

describe('ranges and tabs', () => {
  function long(): { doc: Doc } {
    const doc = newDoc();
    const content = Array.from({ length: 12 }, (_, i) => ({ type: 'paragraph', attrs: { id: `b${i}` }, content: [text(`Block ${i}.`)] }));
    content.splice(3, 0, { type: 'bulletList', attrs: { id: 'ul' }, content: [{ type: 'listItem', attrs: { id: 'li' }, content: [{ type: 'paragraph', attrs: { id: 'lip' }, content: [text('Item')] }] }] } as never);
    createDocument(doc, { title: 'One', body: schema.nodeFromJSON({ type: 'doc', content }) });
    addTab(doc, { title: 'Two', body: schema.nodeFromJSON({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'z1' }, content: [text('Other tab.')] }] }) });
    return { doc };
  }

  it('reads from a block, inclusive, for a count, and names where the next range starts', () => {
    const { doc } = long();
    const read = readDocument(doc, { from: 'b2', count: 3 });
    expect(read.markdown).toBe('Block 2. ^b2\n\n- Item ^li\n^ul\n\nBlock 3. ^b3\n');
    expect(read.next).toBe('b4');
    expect(readDocument(doc, { from: 'b10', count: 5 }).next).toBeNull();
  });

  it('starts a range at the top-level block that holds a nested id', () => {
    const { doc } = long();
    expect(readDocument(doc, { from: 'li', count: 1 }).markdown).toBe('- Item ^li\n^ul\n');
  });

  it('refuses an unknown tab or block, and a count outside 1 to 1,000', () => {
    const { doc } = long();
    expect(() => readDocument(doc, { tab: 'nope' })).toThrow(ReadError);
    expect(() => readDocument(doc, { from: 'nope' })).toThrow(/nope/);
    expect(() => readDocument(doc, { count: 0 })).toThrow(ReadError);
    expect(() => readDocument(doc, { count: 1001 })).toThrow(ReadError);
    try {
      readDocument(doc, { from: 'nope' });
    } catch (error) {
      expect(error).toMatchObject({ reason: 'notFound', target: 'nope' });
    }
  });

  it('lists in the footer only the threads of the range, and counts the rest', () => {
    const { doc } = world();
    const read = readDocument(doc, { from: 'p2', count: 2 });
    expect(read.markdown.split('\n---\n')[1]).toBe(
      ['Comments: 4 open (1 orphaned); 2 outside this range', '- c:t3 on ^p2 · "keeps going" · 1 message', '- c:t4 orphaned, near ^p3 · "Third" · 1 message', ''].join('\n'),
    );
  });

  // P3-F document-model scalpel-3#4: a comment spanning into the range is listed with the range that shows its milestones
  it('lists a comment that starts before the range and runs into it', () => {
    const doc = newDoc();
    const tab = createDocument(doc, {
      title: 'Span',
      body: schema.nodeFromJSON({
        type: 'doc',
        content: [
          { type: 'paragraph', attrs: { id: 'p1' }, content: [text('Before. '), text('first half', [comment('t9')])] },
          { type: 'paragraph', attrs: { id: 'p2' }, content: [text('second half', [comment('t9')]), text(' after.')] },
          { type: 'paragraph', attrs: { id: 'p3' }, content: [text('Unrelated.')] },
        ],
      }),
    });
    addThread(doc, { threadId: 't9', tabId: tab, blockId: 'p1', quote: 'first halfsecond half', anchor: anchorOfMark(tabBody(doc, tab)!, 't9')!, by: owner, at: now(), body: 'Across two.' });
    const read = readDocument(doc, { from: 'p2', count: 1 });
    expect(read.markdown).toContain('<c:t9>second half</c:t9> after. ^p2');
    expect(read.markdown.split('\n---\n')[1]).toBe(['Comments: 1 open', '- c:t9 on ^p1 · "first halfsecond half" · 1 message', ''].join('\n'));
    expect(readDocument(doc, { from: 'p3' }).markdown.split('\n---\n')[1]).toBe(['Comments: 1 open; 1 outside this range', ''].join('\n'));
  });
});
