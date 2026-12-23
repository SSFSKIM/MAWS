// S4's writer suite (`spikes/p3-store/s4/test/writer.ts`) on the ported writer: the ops, type changes, and marks through
// rewrites, a type change, a move and a deletion. The refusals and the stale targets are the tool's suite's
// (src/engine-host/tool-server/documents.test.ts) and patch-writer.batch.test.ts's.
// Where the schema module differs from S4's, the expectation follows the schema: `comment` is allowed on a code block
// (D2, parent Decision Log 31), so retyping a commented passage to code keeps its comment.
import type { JSONContent } from '@tiptap/core';
import { describe, expect, it, vi } from 'vitest';
import { contentIdsOf, idAt, onUpdate, type Node } from '../yjs';
import { DocIndex } from './block-index';
import { EditError, type BlockOp, type EditRefusal } from './edit-ops';
import { applyEdit } from './patch-writer';
import { getThread } from './threads';
import { coveredIn, ids, liveThreads, marksOf, nodeOf, order, pmOf, seedDoc, sequence, textOf } from './writer.fixture';

const slotsOf = (node: Node) => [...Array(node.length).keys()].map((i) => idAt(node, i)!);
const refusal = (run: () => unknown): EditRefusal => {
  try {
    run();
  } catch (error) {
    if (error instanceof EditError) return error.refusal;
    throw error;
  }
  throw new Error('the batch was not refused');
};

describe('the ops (S4 1)', () => {
  // M9 (the scale gate's Korean case): the person's text is theirs whatever the markdown round trip makes of it. A
  // paragraph the person is typing in ends in a space between two words; an agent's quoted edit elsewhere in the
  // paragraph must not take it (the markdown drops a block's trailing and doubled whitespace).
  it('replace_text keeps whitespace the markdown does not carry: a trailing space, a doubled one, a leading one', () => {
    const doc = seedDoc({ type: 'doc', content: [
      { type: 'paragraph', attrs: { id: 'a1' }, content: [{ type: 'text', text: 'Anchor alpha0 here. 안녕하세요 입력 ' }] },
      { type: 'paragraph', attrs: { id: 'a2' }, content: [{ type: 'text', text: ' Lead  and double alpha0.' }] },
      { type: 'bulletList', attrs: { id: 'l1' }, content: [{ type: 'listItem', attrs: { id: 'li1' }, content: [{ type: 'paragraph', attrs: { id: 'lp1' }, content: [{ type: 'text', text: 'An item alpha0 typed ' }] }] }] },
    ] }, {});
    applyEdit(doc, [{ op: 'replace_text', block: 'a1', old: 'alpha0', new: 'alpha1' }]);
    expect(textOf(doc, 'a1')).toBe('Anchor alpha1 here. 안녕하세요 입력 ');
    applyEdit(doc, [{ op: 'replace_text', block: 'a2', old: 'alpha0', new: 'alpha1' }]);
    expect(textOf(doc, 'a2')).toBe(' Lead  and double alpha1.');
    applyEdit(doc, [{ op: 'replace_text', block: 'lp1', old: 'alpha0', new: 'alpha1' }]);
    expect(textOf(doc, 'lp1')).toBe('An item alpha1 typed ');
  });

  // M9's review: the whitespace is kept whatever the scope (unscoped, a list, a list item, a cell) and when the replaced
  // word is the last one before it.
  it('replace_text keeps the person’s whitespace in every scope and next to a replaced word', () => {
    const list = (id: string) => ({ type: 'bulletList', attrs: { id }, content: [{ type: 'listItem', attrs: { id: `${id}i` }, content: [{ type: 'paragraph', attrs: { id: `${id}p` }, content: [{ type: 'text', text: `An item ${id}zero typed ` }] }] }] });
    const cell = (id: string, text: string) => ({ type: 'tableCell', attrs: { id }, content: [{ type: 'paragraph', attrs: { id: `${id}p` }, content: [{ type: 'text', text }] }] });
    const doc = seedDoc({ type: 'doc', content: [
      list('la'), list('lb'), list('lc'),
      { type: 'table', attrs: { id: 'tb' }, content: [{ type: 'tableRow', attrs: { id: 'tr0' }, content: [cell('c0', 'Head'), cell('c1', 'Head two')] }, { type: 'tableRow', attrs: { id: 'tr1' }, content: [cell('c2', 'cell tdzero typed '), cell('c3', 'x')] }] },
      { type: 'paragraph', attrs: { id: 'w1' }, content: [{ type: 'text', text: 'The word is wzero ' }] },
    ] }, {});
    applyEdit(doc, [{ op: 'replace_text', old: 'lazero', new: 'laone' }]); // unscoped
    expect(textOf(doc, 'lap')).toBe('An item laone typed ');
    applyEdit(doc, [{ op: 'replace_text', block: 'lb', old: 'lbzero', new: 'lbone' }]); // scoped to the list
    expect(textOf(doc, 'lbp')).toBe('An item lbone typed ');
    applyEdit(doc, [{ op: 'replace_text', block: 'lci', old: 'lczero', new: 'lcone' }]); // scoped to the list item
    expect(textOf(doc, 'lcp')).toBe('An item lcone typed ');
    applyEdit(doc, [{ op: 'replace_text', block: 'c2', old: 'tdzero', new: 'tdone' }]); // scoped to the cell
    expect(textOf(doc, 'c2p')).toBe('cell tdone typed ');
    applyEdit(doc, [{ op: 'replace_text', block: 'w1', old: 'wzero', new: 'wone' }]); // the last word, before the space
    expect(textOf(doc, 'w1')).toBe('The word is wone ');
  });

  // M9 addendum fix wave: a block an earlier op of the same batch created or changed is searched on its markdown too
  // (its plain text lacks a pending block's intent, a link's address), so the batch's own blocks count toward
  // uniqueness and `all`, and the refusal leaves the document untouched.
  describe('the prefilter keeps the batch’s own blocks', () => {
    const seed = () => seedDoc({ type: 'doc', content: [
      { type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'The alphazed plan.' }] },
      { type: 'paragraph', attrs: { id: 'p2' }, content: [{ type: 'text', text: 'Another paragraph.' }] },
    ] }, {});
    const earlier: Array<{ name: string; op: BlockOp; twice: RegExp }> = [
      { name: 'a pending block inserted', op: { op: 'insert', after: 'p1', markdown: ':::pending {intent="alphazed"} :::' }, twice: /^replaced 2 occurrence\(s\) in \^p1, \^pd\d+$/ },
    ];
    for (const { name, op, twice } of earlier) {
      it(`${name}, then an unscoped quote it holds: not unique and nothing written, both with all`, () => {
        const doc = seed();
        const snapshot = () => JSON.stringify(order(doc).map((id) => pmOf(doc, id).toJSON()));
        const before = snapshot();
        const r = refusal(() => applyEdit(doc, [op, { op: 'replace_text', old: 'alphazed', new: 'betazed' }], { generateID: sequence('pd') }));
        expect(r.reason).toBe('notUnique');
        expect(snapshot()).toBe(before);
        const res = applyEdit(seed(), [op, { op: 'replace_text', old: 'alphazed', new: 'betazed', all: true }], { generateID: sequence('pd') });
        expect(res.results[1].line).toMatch(twice);
      });
    }
  });

  // M9 addendum (wave 2's re-review): the raw text filters only plain prose; every other block is checked on its
  // markdown, whose generated text (entities, chip and attribute names, a mark's address) the raw text lacks.
  describe('the prefilter keeps every block whose markdown could hold the quote', () => {
    const para = (id: string, content: JSONContent[]): JSONContent => ({ type: 'paragraph', attrs: { id }, content });
    const text = (value: string, marks?: JSONContent['marks']): JSONContent => ({ type: 'text', text: value, ...(marks && { marks }) });
    const cases: Array<{ name: string; blocks: JSONContent[]; quote: string; twice: string }> = [
      {
        name: 'a link’s address',
        blocks: [para('p1', [text('Visit example.com today.')]), para('p2', [text('Read more', [{ type: 'link', attrs: { href: 'https://example.com', title: null } }])])],
        quote: 'example.com',
        twice: '^p1, ^p2',
      },
    ];
    for (const { name, blocks, quote, twice } of cases) {
      it(`${name}: an unscoped quote is not unique, and all replaces both`, () => {
        const seed = () => seedDoc({ type: 'doc', content: blocks }, {});
        expect(refusal(() => applyEdit(seed(), [{ op: 'replace_text', old: quote, new: 'zeta' }])).reason).toBe('notUnique');
        expect(applyEdit(seed(), [{ op: 'replace_text', old: quote, new: 'zeta', all: true }]).results[0].line).toBe(`replaced 2 occurrence(s) in ${twice}`);
      });
    }

    it('a plain-prose document still converts only the block holding the quote', () => {
      const prose = (k: number): JSONContent[] => [
        { type: 'heading', attrs: { id: `h${k}`, level: 2 }, content: [text(`Section ${k} heading`)] },
        para(`p${k}`, [text(`Plain words of part ${k}, with `), text('bold', [{ type: 'bold' }]), text(' and '), text('code', [{ type: 'code' }]), text(` (and parentheses) #${k}.`)]),
        { type: 'bulletList', attrs: { id: `l${k}` }, content: [{ type: 'listItem', attrs: { id: `li${k}` }, content: [para(`lp${k}`, [text(`an item of part ${k}`)])] }] },
        { type: 'orderedList', attrs: { id: `o${k}`, start: 1, type: null }, content: [{ type: 'listItem', attrs: { id: `oi${k}` }, content: [para(`op${k}`, [text(`a step of part ${k}`)])] }] },
      ];
      const doc = seedDoc({ type: 'doc', content: [0, 1, 2, 3].flatMap(prose).concat([para('target', [text('the needle sentence')])]) }, {});
      DocIndex.of(doc).warm();
      const pm = vi.spyOn(DocIndex.prototype, 'pm');
      applyEdit(doc, [{ op: 'replace_text', old: 'needle sentence', new: 'thread sentence' }]);
      const converted = new Set(pm.mock.calls.map(([top]) => top));
      pm.mockRestore();
      expect(textOf(doc, 'target')).toBe('the thread sentence');
      expect(converted.size, 'top-level blocks converted').toBeLessThanOrEqual(1);
    });
  });

  it('replace_text finds a quote in a diagram’s source and one the markdown numbers (a list item’s marker)', () => {
    const doc = seedDoc({ type: 'doc', content: [
      { type: 'diagram', attrs: { id: 'd1', source: 'graph TD; Gammaray-->Delta' } },
      { type: 'orderedList', attrs: { id: 'ol1', start: 1 }, content: ['first item', 'second item'].map((text, k) => ({ type: 'listItem', attrs: { id: `oli${k}` }, content: [{ type: 'paragraph', attrs: { id: `olp${k}` }, content: [{ type: 'text', text }] }] })) },
    ] }, {});
    expect(applyEdit(doc, [{ op: 'replace_text', old: 'Gammaray', new: 'Epsilon' }]).results[0].line).toBe('replaced 1 occurrence(s) in ^d1');
    expect(applyEdit(doc, [{ op: 'replace_text', old: '2. second item', new: '2. second entry' }]).results[0].line).toBe('replaced 1 occurrence(s) in ^ol1');
  });

  // The whole-branch review's P1: the quoted edit goes through the block's markdown, whose ` ^id` must not change how the
  // emphasis before it parses, so formatting outside the replacement is kept.
  describe('formatting at a block’s end survives a quoted edit', () => {
    const bold = [{ type: 'bold' }];
    const cases: Array<[string, JSONContent, string, string, string, JSONContent[]]> = [
      ['bold closing on punctuation', { type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Hello.', marks: bold }] }, 'p1', 'Hello', 'Hi', [{ type: 'text', text: 'Hi.', marks: bold }]],
      ['a list item’s bold (the nested path)', { type: 'bulletList', attrs: { id: 'l1' }, content: [{ type: 'listItem', attrs: { id: 'li1' }, content: [{ type: 'paragraph', attrs: { id: 'lp1' }, content: [{ type: 'text', text: 'Ship it. ' }, { type: 'text', text: 'Done!', marks: bold }] }] }] }, 'li1', 'Ship', 'Send', [{ type: 'text', text: 'Send it. ' }, { type: 'text', text: 'Done!', marks: bold }]],
    ];
    it.each(cases)('%s', (_name, block, target, old, replacement, want) => {
      const doc = seedDoc({ type: 'doc', content: [block] }, {});
      applyEdit(doc, [{ op: 'replace_text', block: target, old, new: replacement }]);
      const json = pmOf(doc, String(block.attrs!.id)).toJSON() as JSONContent;
      let textblock = json;
      while (textblock.type !== 'paragraph') textblock = textblock.content![0];
      expect(textblock.content).toEqual(want);
    });
  });

  // The whole-branch review's P5: a quote is unique only when it starts once, overlapping starts counted (§4.4, D14);
  // `all: true` replaces left to right, a match overlapping one already replaced skipped.
  describe('overlapping matches', () => {
    const seed = () => seedDoc({ type: 'doc', content: [
      { type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'ha ha ha' }] },
      { type: 'bulletList', attrs: { id: 'l1' }, content: [{ type: 'listItem', attrs: { id: 'li1' }, content: [{ type: 'paragraph', attrs: { id: 'lp1' }, content: [{ type: 'text', text: 'na na na' }] }] }] },
    ] }, {});
    it.each([
      ['unscoped', { old: 'ha ha' }, 'p1'],
      ['scoped to a nested node', { block: 'li1', old: 'na na' }, 'li1'],
    ] as const)('refuses a quote that starts twice, its starts overlapping: %s', (_name, quote, id) => {
      const doc = seed();
      const r = refusal(() => applyEdit(doc, [{ op: 'replace_text', ...quote, new: 'X' }]));
      expect(r.reason).toBe('notUnique');
      if (r.reason === 'notUnique') expect(r.candidates.map((candidate) => `${candidate.id}×${candidate.matches}`)).toEqual([`${id}×2`]);
      expect(textOf(doc, 'p1')).toBe('ha ha ha');
    });
    it('replaces left to right with all, skipping a match that overlaps one replaced', () => {
      const doc = seed();
      const res = applyEdit(doc, [{ op: 'replace_text', block: 'p1', old: 'ha ha', new: 'X', all: true }, { op: 'replace_text', block: 'li1', old: 'na na', new: 'Y', all: true }]);
      expect(textOf(doc, 'p1')).toBe('X ha');
      expect(textOf(doc, 'lp1')).toBe('Y na');
      expect(res.results.map((result) => result.line)).toEqual(['replaced 1 occurrence(s) in ^p1', 'replaced 1 occurrence(s) in ^li1']);
    });
  });

  it('replace_text not found: refused, listing blocks that share its words', () => {
    const doc = seedDoc();
    const r = refusal(() => applyEdit(doc, [{ op: 'replace_text', old: 'review is planned', new: 'x' }]));
    expect(r.reason).toBe('notFound');
    if (r.reason === 'notFound') expect(r.candidates.map((candidate) => candidate.id)).toContain('p2');
  });

  it('replace_text all: every occurrence, list item ids kept', () => {
    const doc = seedDoc();
    applyEdit(doc, [{ op: 'replace_text', old: 'item', new: 'entry', all: true }]);
    expect(textOf(doc, 'li1')).toBe('first entry');
    expect(marksOf(doc, 'li2')).toBe('second entry with |bold[bold]');
    expect(ids(doc)).toEqual(expect.arrayContaining(['li1', 'lp1', 'li2', 'lp2']));
  });

  it('insert after: ids minted for every block written, nested ones included', () => {
    const doc = seedDoc();
    const res = applyEdit(doc, [{ op: 'insert', after: 'h1', markdown: 'An inserted **intro** paragraph.\n\n- with a list' }], { generateID: sequence() });
    expect(res.results[0].newIds).toHaveLength(4);
    expect(ids(doc)).toEqual(expect.arrayContaining(res.results[0].newIds));
    expect(order(doc).slice(0, 3)).toEqual(['h1', res.results[0].newIds[0], res.results[0].newIds[1]]);
  });

  it('insert before', () => {
    const doc = seedDoc();
    const res = applyEdit(doc, [{ op: 'insert', before: 'p4', markdown: '## Before closing' }]);
    const [id] = res.results[0].newIds;
    expect(order(doc).slice(-2)).toEqual([id, 'p4']);
    expect(pmOf(doc, id).type.name).toBe('heading');
  });

  it('set_cell: the cell takes the markdown, its ids kept', () => {
    const doc = seedDoc();
    applyEdit(doc, [{ op: 'set_cell', table: 'tb1', row: 2, col: 1, markdown: '**42**' }]);
    expect(marksOf(doc, 'td2b')).toBe('42[bold]');
    expect(ids(doc)).toEqual(expect.arrayContaining(['td2b', 'td2bp']));
  });

  it('delete: the block goes, its comment is reported orphaned (derived), the thread and its stored quote untouched', () => {
    const doc = seedDoc();
    const res = applyEdit(doc, [{ op: 'delete', id: 'p2' }]);
    expect(ids(doc)).not.toContain('p2');
    expect(res.orphaned).toEqual(['t3']);
    expect(liveThreads(doc).has('t3')).toBe(false);
    expect(getThread(doc, 't3')?.quote).toBe('scheduled for Friday');
  });
});

describe('type changes (S4 1b)', () => {
  it('paragraph → heading keeps the id and re-maps the comments onto the unchanged words', () => {
    const doc = seedDoc();
    applyEdit(doc, [{ op: 'replace_block', id: 'p1', markdown: '## The quick brown fox jumps over the lazy [dog](https://example.com).' }]);
    expect(nodeOf(doc, 'p1').name).toBe('heading');
    expect(nodeOf(doc, 'p1').getAttr('level')).toBe(2);
    expect(marksOf(doc, 'p1')).toBe('The |quick [c:t1]|brown[c:t1,c:t2]| fox[c:t2]| jumps over the lazy |dog[link]|.');
  });

  it('paragraph → list item: the list takes the id, the comment moves into the item’s paragraph, nothing orphaned', () => {
    const doc = seedDoc();
    const res = applyEdit(doc, [{ op: 'replace_block', id: 'p2', markdown: '- The review is scheduled for Friday.' }]);
    expect(nodeOf(doc, 'p2').name).toBe('bulletList');
    expect(marksOf(doc, 'p2')).toBe('The review is |scheduled for Friday[c:t3]|.');
    expect(res.orphaned).toEqual([]);
    expect(liveThreads(doc).has('t3')).toBe(true);
  });

  it('into a code block: the comment is kept, `comment` being allowed on code (D2)', () => {
    const doc = seedDoc();
    const res = applyEdit(doc, [{ op: 'replace_block', id: 'p3', markdown: '```\nA plain paragraph the human types into. Words to keep.\n```' }]);
    expect(nodeOf(doc, 'p3').name).toBe('codeBlock');
    expect(coveredIn(doc, 'p3')).toEqual({ t4: 'Words' });
    expect(res.orphaned).toEqual([]);
  });

  it('a heading level change is an attribute write: the text keeps its items', () => {
    const doc = seedDoc();
    const textItems = slotsOf(nodeOf(doc, 'h1'));
    const updates: Uint8Array[] = [];
    const off = onUpdate(doc, (update) => updates.push(update));
    applyEdit(doc, [{ op: 'replace_block', id: 'h1', markdown: '### Section 1 plan' }]);
    off();
    expect(nodeOf(doc, 'h1').getAttr('level')).toBe(3);
    expect(slotsOf(nodeOf(doc, 'h1'))).toEqual(textItems);
    expect(updates).toHaveLength(1);
    let inserted = 0;
    contentIdsOf(updates[0]).inserts.forEach((range) => (inserted += range.len));
    expect(inserted).toBe(1);
  });
});

describe('marks through rewrites (S4 3)', () => {
  it('a rewrite keeps overlapping comments, bold and link on unchanged words', () => {
    const doc = seedDoc();
    applyEdit(doc, [{ op: 'replace_block', id: 'p1', markdown: 'The quick brown fox leaps over the **lazy** [dog](https://example.com) twice. It has two sentences.' }]);
    expect(marksOf(doc, 'p1')).toBe('The |quick [c:t1]|brown[c:t1,c:t2]| fox[c:t2]| leaps over the |lazy[bold]| |dog[link]| twice. It has two sentences.');
  });

  it('a word replaced inside overlapping comments stays covered by both; neither is orphaned', () => {
    const doc = seedDoc();
    const res = applyEdit(doc, [{ op: 'replace_text', block: 'p1', old: 'quick brown', new: 'quick red' }]);
    expect(marksOf(doc, 'p1').startsWith('The |quick [c:t1]|red[c:t1,c:t2]| fox[c:t2]')).toBe(true);
    expect(res.orphaned).toEqual([]);
  });

  it('the agent removing ** and [] removes bold and link (its marks); comments stay', () => {
    const doc = seedDoc();
    applyEdit(doc, [{ op: 'replace_block', id: 'p1', markdown: 'The quick brown fox jumps over the lazy dog. It has two sentences.' }]);
    expect(marksOf(doc, 'p1')).toBe('The |quick [c:t1]|brown[c:t1,c:t2]| fox[c:t2]| jumps over the lazy dog. It has two sentences.');
  });

  it('marks survive a type change and a move in one batch; the carry names the characters as they were before it', () => {
    const doc = seedDoc();
    const clocks = new Map([...doc.store.clients.keys()].map((client) => [client, doc.store.getClock(client)]));
    const res = applyEdit(doc, [
      { op: 'replace_block', id: 'p1', markdown: '### The quick brown fox jumps over the lazy dog.' },
      { op: 'move', id: 'p1', after: 'p4' },
    ]);
    expect(nodeOf(doc, 'p1').name).toBe('heading');
    expect(marksOf(doc, 'p1')).toBe('The |quick [c:t1]|brown[c:t1,c:t2]| fox[c:t2]| jumps over the lazy dog.');
    expect(order(doc).at(-1)).toBe('p1');
    expect(res.carries.length).toBeGreaterThan(0);
    for (const carry of res.carries) {
      expect(carry.from.length).toBe(carry.to.length);
      for (const [client, clock] of carry.from) expect(clock).toBeLessThan(clocks.get(client) ?? 0);
    }
    const p1 = slotsOf(nodeOf(doc, 'p1'));
    const carried = new Set(res.carries.flatMap((carry) => carry.to.map(([client, clock]) => `${client}:${clock}`)));
    expect(p1.filter((slot) => carried.has(`${slot.client}:${slot.clock}`)).length).toBe('The quick brown fox jumps over the lazy dog.'.length);
  });
});
