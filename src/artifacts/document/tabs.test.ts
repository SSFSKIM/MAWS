// The tabs map (D1 of docs/doperpowers/plans/2026-10-12-p3-b-documents.md; S3's artifact model): tabs are created,
// renamed, reordered by a fractional `order`, and deleted.
import { describe, expect, it } from 'vitest';
import { DOCUMENT_LIMITS } from '@shared/maws/document-tools';
import { applyV1, applyV2, diffV1, newDoc, stateV2, stateVector } from '../yjs';
import { schemaFor } from './schema';
import { addTab, createDocument, deleteTab, keyBetween, listTabs, moveTab, renameTab, tabBody, tabOfBlock } from './tabs';

const schema = schemaFor();
let n = 0;
const generateID = () => `x${++n}`;

describe('fractional order keys', () => {
  it('sorts every key between its neighbours, never ending in the lowest digit', () => {
    const keys = [keyBetween(null, null)];
    for (let i = 0; i < 30; i++) keys.push(keyBetween(keys[keys.length - 1], null));
    for (let i = 0; i < 30; i++) keys.unshift(keyBetween(null, keys[0]));
    let a = keys[10];
    const b = keys[11];
    for (let i = 0; i < 40; i++) {
      const mid = keyBetween(a, b);
      expect(a < mid && mid < b, `${a} < ${mid} < ${b}`).toBe(true);
      a = mid;
    }
    for (const key of keys) expect(key.endsWith('0')).toBe(false);
    expect([...keys].sort()).toEqual(keys);
  });
});

describe('the tabs map', () => {
  it('adds, renames, reorders and deletes tabs, the order surviving a reload', () => {
    const doc = newDoc();
    const a = createDocument(doc, { title: 'A', generateID });
    const c = addTab(doc, { title: 'C', generateID });
    const b = addTab(doc, { title: 'B', after: a, generateID });
    expect(listTabs(doc).map((tab) => tab.title)).toEqual(['A', 'B', 'C']);
    renameTab(doc, b, 'Bee');
    moveTab(doc, c, { before: a });
    expect(listTabs(doc).map((tab) => tab.title)).toEqual(['C', 'A', 'Bee']);
    moveTab(doc, c, { after: b });
    expect(listTabs(doc).map((tab) => tab.id)).toEqual([a, b, c]);
    deleteTab(doc, b);
    const reloaded = newDoc();
    applyV2(reloaded, stateV2(doc));
    expect(listTabs(reloaded).map((tab) => tab.title)).toEqual(['A', 'C']);
    expect(tabBody(reloaded, b)).toBeUndefined();
  });

  it('inserts into and reorders a run of equal order keys two replicas minted concurrently', () => {
    const doc = newDoc();
    const base = createDocument(doc, { title: 'Base', id: 'base' });
    const other = newDoc();
    applyV2(other, stateV2(doc));
    addTab(doc, { title: 'A1', id: 'a1', after: base });
    addTab(other, { title: 'B1', id: 'b1', after: base });
    const exchange = () => {
      const toOther = diffV1(doc, stateVector(other));
      const toDoc = diffV1(other, stateVector(doc));
      applyV1(other, toOther);
      applyV1(doc, toDoc);
    };
    exchange();
    expect(listTabs(doc).map((tab) => tab.id)).toEqual(['base', 'a1', 'b1']);
    expect(listTabs(doc)[1].order).toBe(listTabs(doc)[2].order); // the run the regression is about

    addTab(doc, { title: 'Between', id: 'mid', after: 'a1' });
    expect(listTabs(doc).map((tab) => tab.id)).toEqual(['base', 'a1', 'mid', 'b1']);
    moveTab(doc, base, { before: 'b1' });
    expect(listTabs(doc).map((tab) => tab.id)).toEqual(['a1', 'mid', 'base', 'b1']);
    moveTab(doc, 'b1', { after: 'a1' });
    expect(listTabs(doc).map((tab) => tab.id)).toEqual(['a1', 'b1', 'mid', 'base']);
    const orders = listTabs(doc).map((tab) => tab.order);
    expect(new Set(orders).size).toBe(orders.length);
    exchange();
    expect(listTabs(other)).toEqual(listTabs(doc));
  });

  it('refuses to delete the last tab or to create a document twice', () => {
    const doc = newDoc();
    const only = createDocument(doc, { title: 'Only', generateID });
    expect(() => deleteTab(doc, only)).toThrow(/last tab/);
    expect(() => createDocument(doc, { title: 'Again', generateID })).toThrow(/already/);
  });

  // P3-F W-DOC-B (tracker L155): the guide's 50-tab limit (DOCUMENT_LIMITS.tabs), refused by name before any write
  it('refuses a tab past the document’s limit by name and writes nothing, and adds again once a tab is gone', () => {
    const doc = newDoc();
    const first = createDocument(doc, { title: 'Tab 1', generateID });
    for (let n = 2; n <= DOCUMENT_LIMITS.tabs; n++) addTab(doc, { title: `Tab ${n}`, generateID });
    expect(listTabs(doc)).toHaveLength(50);
    const before = stateVector(doc);
    expect(() => addTab(doc, { title: 'One more', generateID })).toThrow('addTab: a document holds at most 50 tabs');
    expect(() => addTab(doc, { title: 'One more', after: first, generateID })).toThrow('addTab: a document holds at most 50 tabs');
    expect(stateVector(doc)).toEqual(before);
    expect(listTabs(doc)).toHaveLength(50);
    deleteTab(doc, first);
    addTab(doc, { title: 'Replacement', generateID });
    expect(listTabs(doc)).toHaveLength(50);
  });
});

// P4-B4 (the link grammar): a link's `#block=` names a block alone, its tab found from it (block ids are unique in a
// document), at any depth
describe('tabOfBlock', () => {
  it('names the tab holding a block, a nested one too, and null for an id no tab holds', () => {
    const doc = newDoc();
    const body = (...blocks: object[]) => schema.nodeFromJSON({ type: 'doc', content: blocks });
    const para = (id: string, text: string) => ({ type: 'paragraph', attrs: { id }, content: [{ type: 'text', text }] });
    const first = createDocument(doc, { title: 'Main', id: 'tA', body: body(para('a1', 'one'), para('a2', 'two')) });
    const second = addTab(doc, { title: 'Appendix', id: 'tB', body: body(para('b1', 'three'), { type: 'blockquote', attrs: { id: 'b2' }, content: [para('b3', 'quoted')] }) });
    expect(tabOfBlock(doc, 'a2')).toBe(first);
    expect(tabOfBlock(doc, 'b1')).toBe(second);
    expect(tabOfBlock(doc, 'b3'), 'nested inside a top-level block').toBe(second);
    expect(tabOfBlock(doc, 'nope')).toBeNull();
  });
});
