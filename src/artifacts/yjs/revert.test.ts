// The restore's revert, with P3-0's S7a reproductions (`s7/soak/deck/probe-revert-map.mjs`, `doc/probe-revert-attr.mjs`)
// as regression tests. The overwrite-twice cases are the v14 gap filed as https://github.com/yjs/yjs/issues/814: a map
// attribute changed two or more times since the version came back deleted (or the old value) under `Y.undoContentIds`.
// A re-pin to a `@y/y` that fixes it keeps these tests.
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { applyV1, diffV1, newDoc, stateV2, stateVector } from './doc';
import { liveMarkers } from './format-cleanup.fixture';
import { revertUpdate } from './revert';

const live = () => {
  const doc = newDoc();
  doc.clientID = 1;
  return doc;
};
const write = (doc: Y.Doc, client: number, edit: () => void) => {
  doc.clientID = client;
  doc.transact(edit);
};
const restore = (doc: Y.Doc, version: Uint8Array) => Y.applyUpdateV2(doc, revertUpdate(version, Y.encodeStateAsUpdateV2(doc)));
const element = (doc: Y.Doc) => doc.get('slides').getAttr('e1') as Y.Node | undefined;

describe('revertUpdate: a map attribute overwritten since the version (https://github.com/yjs/yjs/issues/814)', () => {
  const deck = (options: { n: number; clients: number; deleteKey?: boolean; deleteNode?: boolean; earlierRestore?: boolean }) => {
    const doc = live();
    write(doc, 1, () => {
      const el = new Y.Node('el');
      doc.get('slides').setAttr('e1', el);
      el.setAttr('left', 'v0');
      el.setAttr('top', 't0');
    });
    if (options.earlierRestore) {
      const first = Y.encodeStateAsUpdateV2(doc);
      write(doc, 2, () => element(doc)!.setAttr('left', 'x'));
      restore(doc, first);
    }
    const version = Y.encodeStateAsUpdateV2(doc);
    for (let k = 1; k <= options.n; k++) write(doc, 10 + (k % options.clients), () => element(doc)!.setAttr('left', `v${k}`));
    if (options.deleteKey) write(doc, 99, () => element(doc)!.deleteAttr('left'));
    if (options.deleteNode) write(doc, 98, () => doc.get('slides').deleteAttr('e1'));
    restore(doc, version);
    return element(doc)?.getAttrs() ?? null;
  };

  it.each([
    ['twice by one client', { n: 2, clients: 1 }],
    ['5 times by 3 clients', { n: 5, clients: 3 }],
    ['3 times, then the key deleted', { n: 3, clients: 2, deleteKey: true }],
    ['3 times, then the node deleted', { n: 3, clients: 2, deleteNode: true }],
    ['3 times after an earlier restore wrote the key', { n: 3, clients: 2, earlierRestore: true }],
  ])('brings the version’s value back when it was overwritten %s', (_, options) => {
    expect(deck(options)).toEqual({ left: 'v0', top: 't0' });
  });
});

// l6-artifacts-07 (a): a restore is planned on a scratch doc that applies the version's state and then the live state. A
// scratch that tidied formatting between the two would plan against a state no stored document holds, and its undo
// would put back, as the restorer's, a marker only its own clean-up had removed.
describe('revertUpdate over a live state that keeps redundant markers (l6-artifacts-07 (a))', () => {
  it('takes the content back to the version and inserts no marker', () => {
    const live = newDoc();
    live.get('t').insert(0, 'one word two three');
    const deleter = newDoc(); // a replica that has not seen the bold when it deletes the word
    applyV1(deleter, diffV1(live));
    const sv = stateVector(deleter);
    live.get('t').format(4, 4, { bold: true });
    const version = stateV2(live);
    deleter.get('t').delete(4, 4);
    applyV1(live, diffV1(deleter, sv));
    expect(liveMarkers(live.get('t'))).toBe(2); // the bold's two markers, around nothing
    const update = revertUpdate(version, stateV2(live));
    const inserted = Y.decodeUpdateV2(update as Uint8Array<ArrayBuffer>).structs.filter((struct) => struct instanceof Y.Item && struct.content instanceof Y.ContentFormat);
    expect(inserted).toEqual([]);
    Y.applyUpdateV2(live, update);
    const old = newDoc();
    Y.applyUpdateV2(old, version);
    expect(live.get('t').toString()).toBe('one word two three');
    expect(live.get('t').toDelta()).toEqual(old.get('t').toDelta());
    expect(liveMarkers(live.get('t'))).toBe(2);
  });
});
