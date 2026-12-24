// `sinceRevision`'s pure half (D7): the blocks the changes since a revision touched, found from the changes' item ids,
// and the blocks deleted since.
import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { applyV1, contentIdsOf, diffV1, newDoc, onUpdate, transact, type Doc, type Node } from '../yjs';
import { DocIndex } from './block-index';
import { schemaFor } from './schema';
import { blockIdsOf, deletedSince, touchedBlocks } from './since';
import { addTab, createDocument, tabBody } from './tabs';
import { pmnodeToDelta } from '../yjs/prosemirror';

const schema = schemaFor();
const text = (value: string): JSONContent => ({ type: 'text', text: value });
const para = (id: string, value: string): JSONContent => ({ type: 'paragraph', attrs: { id }, content: [text(value)] });

function world(): { doc: Doc; tab: string } {
  const doc = newDoc();
  const tab = createDocument(doc, {
    title: 'One',
    body: schema.nodeFromJSON({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { id: 'h1', level: 1 }, content: [text('Title')] },
        para('p1', 'First paragraph.'),
        { type: 'heading', attrs: { id: 'h2', level: 2 }, content: [text('Section')] },
        para('p2', 'Untouched paragraph.'),
        { type: 'bulletList', attrs: { id: 'ul' }, content: [{ type: 'listItem', attrs: { id: 'li1' }, content: [para('li1p', 'Item one')] }, { type: 'listItem', attrs: { id: 'li2' }, content: [para('li2p', 'Item two')] }] },
        para('p3', 'Doomed paragraph.'),
        para('p4', 'Also untouched.'),
      ],
    }),
  });
  addTab(doc, { title: 'Two', body: schema.nodeFromJSON({ type: 'doc', content: [para('z1', 'Other tab.')] }) });
  return { doc, tab };
}

const node = (doc: Doc, id: string): Node => DocIndex.of(doc).find(id)!.node;
const tops = (set: Set<{ id: string | null }>) => [...set].map((top) => top.id).sort();

/** Another replica's changes to `doc`, applied to it; answers their item ids as the host's provenance holds them. */
function changes(doc: Doc, edit: (peer: Doc) => void): Array<ReturnType<typeof contentIdsOf>> {
  const peer = newDoc();
  applyV1(peer, diffV1(doc));
  const updates: Uint8Array[] = [];
  onUpdate(peer, (update) => updates.push(update));
  edit(peer);
  for (const update of updates) applyV1(doc, update);
  return updates.map(contentIdsOf);
}

describe('what changed since a revision', () => {
  it('names the top-level blocks whose text, attributes or nested blocks changed, and the blocks deleted', () => {
    const { doc, tab } = world();
    const before = blockIdsOf(doc);
    expect([...before].sort()).toEqual(['h1', 'h2', 'li1', 'li1p', 'li2', 'li2p', 'p1', 'p2', 'p3', 'p4', 'ul', 'z1']);
    const ids = changes(doc, (peer) => {
      transact(peer, () => node(peer, 'p1').insert(0, 'Edited: '));
      transact(peer, () => node(peer, 'h2').setAttr('level', 3));
      transact(peer, () => node(peer, 'li2p').delete(0, 5));
      const body = tabBody(peer, tab)!;
      transact(peer, () => body.delete(5, 1)); // p3
      transact(peer, () => body.insert(2, [pmnodeToDelta(schema.nodeFromJSON(para('n1', 'New paragraph.')))]));
    });
    const touched = touchedBlocks(doc, ...ids.flatMap((set) => [set.inserts, set.deletes]));
    expect(tops(touched)).toEqual(['h2', 'n1', 'p1', 'ul']);
    expect(deletedSince(doc, before)).toEqual(['p3']);
  });
});
