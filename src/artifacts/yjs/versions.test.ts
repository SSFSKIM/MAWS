import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { newDoc } from './doc';
import { versionDelta } from './versions';

// A doc edited in steps, each step's state captured as a version would be.
function history(): Uint8Array[] {
  const doc = newDoc();
  const states: Uint8Array[] = [];
  const step = (edit: () => void) => {
    doc.transact(edit);
    states.push(Y.encodeStateAsUpdateV2(doc));
  };
  step(() => {
    doc.get('root').insert(0, 'x'.repeat(4_000));
    doc.get('root').setAttr('title', 'Plan');
  });
  step(() => doc.get('root').insert(10, 'inserted '));
  step(() => doc.get('root').delete(100, 500));
  step(() => {
    doc.get('root').setAttr('title', 'Renamed');
    doc.get('files').setAttr('a.md', 'one');
  });
  step(() => doc.get('files').setAttr('a.md', 'two'));
  step(() => doc.get('root').delete(0, 20));
  return states;
}

describe('version deltas (Decision Log 8)', () => {
  it('keeps a delta to the change since the previous state, not the whole delete set again', () => {
    const states = history();
    const last = versionDelta(states[4], states[5]);
    expect(last.length).toBeLessThan(states[5].length / 4);
    // deleting again what was already deleted adds no deletion to the next delta
    const sameAgain = versionDelta(states[5], states[5]);
    expect(Y.createContentIdsFromUpdateV2(sameAgain as Uint8Array<ArrayBuffer>).deletes.isEmpty()).toBe(true);
  });
});
