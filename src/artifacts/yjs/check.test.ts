import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { checkUpdate, hasPending } from './check';
import { applyV1, diffV1, mergeUpdates, newDoc, stateVector } from './doc';

// Each bad shape is first applied unchecked to a scratch doc, to show it is one plain v14 would hold outside its log
// (S2's v14 probes), then refused by the check against a fresh copy of the same host state.
function uncheckedLeavesPending(hostState: Uint8Array, update: Uint8Array): boolean {
  const scratch = newDoc();
  applyV1(scratch, hostState);
  applyV1(scratch, update);
  return hasPending(scratch);
}

describe('checkUpdate', () => {
  it("refuses a missing origin: an insert after another client's text the host does not have", () => {
    const a = newDoc();
    const b = newDoc();
    a.get('content').push([new Y.Node('paragraph')]);
    const paragraphOnly = diffV1(a);
    applyV1(b, paragraphOnly);
    const aBefore = stateVector(a);
    (a.get('content').get(0) as Y.Node).insert(0, 'from A');
    applyV1(b, diffV1(a, aBefore));
    const bBefore = stateVector(b);
    (b.get('content').get(0) as Y.Node).insert(6, ' then B');
    const update = diffV1(b, bBefore); // B's own clocks only, continuing from what the host has of B (nothing)
    const host = newDoc();
    applyV1(host, paragraphOnly);
    expect(uncheckedLeavesPending(paragraphOnly, update)).toBe(true); // parked as pendingStructs
    expect(checkUpdate(host, update)).toMatch(/origin that does not exist/);
  });

  it('refuses a deletion of clocks nobody has', () => {
    const forger = newDoc();
    forger.get('content').insert(0, 'xyz');
    const sv = stateVector(forger);
    forger.get('content').delete(0, 3);
    const deletionOnly = diffV1(forger, sv);
    const host = newDoc();
    expect(uncheckedLeavesPending(diffV1(host), deletionOnly)).toBe(true); // parked as pendingDs
    expect(checkUpdate(host, deletionOnly)).toMatch(/deletion past clock/);
  });

  it('refuses a live parent that is not a type (a forged structure)', () => {
    const forger = newDoc();
    forger.clientID = 2;
    forger.get('content').push([new Y.Node('paragraph')]); // 2:0 is a type in the forger's doc
    const sv = stateVector(forger);
    (forger.get('content').get(0) as Y.Node).insert(0, 'zz'); // parent ID 2:0
    const forged = diffV1(forger, sv);
    const other = newDoc();
    other.clientID = 2;
    other.get('t').insert(0, 'q'); // in the host, 2:0 is a string
    const host = newDoc();
    applyV1(host, diffV1(other));
    expect(checkUpdate(host, forged)).toMatch(/not a type/);
  });

  it('accepts text for a node another replica deleted meanwhile, which the integrator tombstones', () => {
    const base = newDoc();
    base.get('content').push([new Y.Node('paragraph')]);
    const baseState = diffV1(base);
    const deleter = newDoc();
    applyV1(deleter, baseState);
    const deleterBefore = stateVector(deleter);
    deleter.get('content').delete(0, 1);
    const deletion = diffV1(deleter, deleterBefore);
    const writer = newDoc();
    applyV1(writer, baseState);
    const writerBefore = stateVector(writer);
    (writer.get('content').get(0) as Y.Node).insert(0, 'late text'); // its first text: the parent goes by ID
    const late = diffV1(writer, writerBefore);

    const host = newDoc(); // gc on: the deleted paragraph's item now holds ContentDeleted
    applyV1(host, baseState);
    applyV1(host, deletion);
    expect(checkUpdate(host, late)).toBeNull();
    applyV1(host, late);
    expect(hasPending(host)).toBe(false);
    expect(host.get('content').toString()).not.toContain('late text');
  });

  it('accepts a merged update that brings a collected parent (ContentDeleted, not yet flagged deleted) with text under it', () => {
    const base = newDoc();
    base.get('content').push([new Y.Node('paragraph')]);
    const baseState = diffV1(base);
    const deleter = newDoc();
    applyV1(deleter, baseState);
    deleter.get('content').delete(0, 1);
    const writer = newDoc();
    applyV1(writer, baseState);
    const writerBefore = stateVector(writer);
    (writer.get('content').get(0) as Y.Node).insert(0, 'late text');
    const merged = mergeUpdates([diffV1(deleter), diffV1(writer, writerBefore)]);

    expect(uncheckedLeavesPending(diffV1(newDoc()), merged)).toBe(false); // the integrator tombstones the text
    const host = newDoc();
    expect(checkUpdate(host, merged)).toBeNull();
    applyV1(host, merged);
    expect(hasPending(host)).toBe(false);
    expect(host.get('content').toString()).not.toContain('late text');
  });

  it('accepts text for a node whose ancestor was deleted and collected to a GC struct', () => {
    const base = newDoc();
    base.transact(() => {
      const section = new Y.Node('section');
      base.get('content').push([section]);
      section.push([new Y.Node('paragraph')]);
    });
    const baseState = diffV1(base);
    const deleter = newDoc();
    applyV1(deleter, baseState);
    const deleterBefore = stateVector(deleter);
    deleter.get('content').delete(0, 1);
    const deletion = diffV1(deleter, deleterBefore);
    const writer = newDoc();
    applyV1(writer, baseState);
    const writerBefore = stateVector(writer);
    ((writer.get('content').get(0) as Y.Node).get(0) as Y.Node).insert(0, 'late');
    const late = diffV1(writer, writerBefore);

    const host = newDoc();
    applyV1(host, baseState);
    applyV1(host, deletion);
    expect(checkUpdate(host, late)).toBeNull();
    applyV1(host, late);
    expect(hasPending(host)).toBe(false);
  });
});
