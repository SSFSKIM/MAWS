// Two replicas of one artifact, each with an edit its host does not have (session tabs, 2026-12-22, Binding 2).
import { describe, expect, it } from 'vitest';
import type { DocumentHandle, DocumentState } from '@artifacts/host';
import { applyV1, diffV1, newDoc, type Doc } from '@artifacts/yjs';
import { takeEdits } from './take-edits';

const replica = (doc: Doc, state: Partial<DocumentState> = {}) => ({ doc, state: () => ({ phase: 'live', synced: true, unsaved: 0, revision: 1, integrated: 0, readOnly: false, ...state }) }) as unknown as DocumentHandle;
const textOf = (doc: Doc) => doc.get('t').toString();

describe('takeEdits', () => {
  it('puts what one replica holds into the other, which keeps its own and has one edit to send', () => {
    const first = newDoc();
    first.get('t').insert(0, '-');
    const second = newDoc();
    applyV1(second, diffV1(first));
    first.get('t').insert(0, 'mine');
    second.get('t').insert(1, 'theirs');
    let updates = 0;
    first.on('update', () => void (updates += 1));
    expect(takeEdits(replica(first), replica(second))).toBe(true);
    expect(textOf(first)).toContain('mine-theirs');
    expect(updates).toBe(1);
    expect(textOf(second)).toContain('-theirs');
    expect(textOf(second)).not.toContain('mine');
  });

  it('is refused by one not open yet, or ended for good', () => {
    const doc = newDoc();
    expect(takeEdits(null, replica(doc))).toBe(false);
    expect(takeEdits(replica(doc), null)).toBe(false);
    expect(takeEdits(replica(doc, { refused: 'gone' }), replica(newDoc()))).toBe(false);
  });
});
