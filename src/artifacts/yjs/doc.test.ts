import { describe, expect, it } from 'vitest';
import { applyV1, diffV1, newDoc, newDocGcOff, newSuggestionDoc, onUpdate, stateVector, transact, type Doc } from './doc';
import { liveMarkers } from './format-cleanup.fixture';

// l6-artifacts-07 (a), the pin: no doc MAWS builds runs Yjs's post-apply formatting clean-up, which would be a write of
// that doc's own that no caller started. One writer bolds a word while another, not having seen the bold, deletes it:
// the deletion, applied after the bold, leaves the bold's two markers around nothing, which is what the clean-up acts on.
describe('a doc from the constructors writes nothing after an apply (l6-artifacts-07 (a))', () => {
  function boldThenDeletion(make: () => Doc) {
    const base = make();
    base.get('t').insert(0, 'one word two');
    const bolder = make();
    const deleter = make();
    applyV1(bolder, diffV1(base));
    applyV1(deleter, diffV1(base));
    const sv = stateVector(bolder);
    bolder.get('t').format(4, 4, { bold: true });
    deleter.get('t').delete(4, 4);
    return { base: diffV1(base), bold: diffV1(bolder, sv), deletion: diffV1(deleter, stateVector(base)) };
  }
  // A doc holding the base and the bold, and every transaction and update it runs while `apply` applies the deletion.
  function receive(make: () => Doc, apply: (doc: Doc, deletion: Uint8Array) => void) {
    const updates = boldThenDeletion(make);
    const doc = make();
    applyV1(doc, updates.base);
    applyV1(doc, updates.bold);
    const transactions: unknown[] = [];
    const emitted: unknown[] = [];
    doc.on('beforeTransaction', (transaction) => transactions.push(transaction.origin));
    onUpdate(doc, (_update, origin) => emitted.push(origin));
    apply(doc, updates.deletion);
    return { transactions, emitted, markers: liveMarkers(doc.get('t')), text: doc.get('t').toString() };
  }
  const plain = (doc: Doc, deletion: Uint8Array) => applyV1(doc, deletion, 'remote');
  const nested = (doc: Doc, deletion: Uint8Array) => transact(doc, () => applyV1(doc, deletion, 'remote'), 'outer'); // a restore's, an accept's shape

  for (const [name, make] of [['newDoc', newDoc], ['newSuggestionDoc', newSuggestionDoc], ['newDocGcOff', newDocGcOff]] as const) {
    it(`${name}: runs the apply’s transaction alone and emits only its update, also when the apply joins an open transaction`, () => {
      expect(receive(make, plain)).toEqual({ transactions: ['remote'], emitted: ['remote'], markers: 2, text: 'one  two' });
      expect(receive(make, nested)).toEqual({ transactions: ['outer'], emitted: ['outer'], markers: 2, text: 'one  two' });
    });
  }
});
