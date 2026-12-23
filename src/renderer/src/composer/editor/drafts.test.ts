import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft } from '@shared/ipc/schema/session';
import { docOf, paragraph, pastedNode, textNode } from './doc';
import { createDraftWriter, docOfDraft, draftOf } from './drafts';

const NOW = '2026-09-29T12:00:00.000Z';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('drafts save after a pause, restore, and clear when empty', () => {
  it('writes null for an emptied editor and flushes a pending write at once', () => {
    const save = vi.fn<(draft: Draft | null) => void>();
    const writer = createDraftWriter(save, { now: () => NOW });
    writer.change(docOf([paragraph(textNode('x'))]));
    writer.change(docOf([paragraph(textNode('  ')), paragraph()]));
    writer.flush();
    expect(save.mock.calls).toEqual([[null]]);
    writer.flush();
    expect(save).toHaveBeenCalledTimes(1); // nothing pending
    writer.change(docOf([paragraph(textNode('y'))]));
    writer.cancel();
    vi.advanceTimersByTime(1000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('keeps a draft holding only an atom, and restores what it wrote', () => {
    const doc = docOf([paragraph(pastedNode({ id: 'p', kind: 'text', name: 'Pasted text #1', lines: 2, text: 'a\nb' }))]);
    const draft = draftOf(doc, NOW);
    expect(draft).not.toBeNull();
    expect(docOfDraft(draft)).toEqual(doc);
    expect(docOfDraft(null)).toBeNull();
    expect(docOfDraft({ doc: { type: 'not-a-doc' }, attachments: [], updatedAt: NOW })).toBeNull();
  });
});
