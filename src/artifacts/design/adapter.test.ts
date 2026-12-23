// P3-E1 M1: the design kind's adapter on A's `KindAdapter`: the quotes a removal keeps, the restore's refusal of a frame
// past the cap, and the turn summary. The real store's cases are src/engine-host/designs/adapter.test.ts.
import { describe, expect, it } from 'vitest';
import { addThread, threadStates } from '../slides/threads';
import { transact } from '../yjs';
import { boardPath, CANVAS_PATH } from './canvas';
import { createDesignAdapter, summarizeDesignTurn } from './adapter';
import { boardFrame, designFiles, writeBoardEntry } from './model';
import { design } from './fixtures/support';

const human = { kind: 'human' as const };
const adapter = createDesignAdapter();

describe('the design adapter', () => {
  it('keeps a commented element’s last text when the agent’s publish removes it', () => {
    const doc = design();
    addThread(doc, { threadId: 't1', slideId: 'b1', elementId: 'body', quote: '', by: human, at: 1, body: 'hi' }, 'deck-comments');
    const base = designFiles(doc);
    const out = adapter.publish!(doc, base, { [boardPath('b1')]: base[boardPath('b1')]!.replace(/<p id="body"[^]*?<\/p>/, '') }, false);
    expect(out.conflicts).toEqual([]);
    expect(threadStates(doc)[0]).toMatchObject({ orphan: true, quote: 'Body of b1' });
  });

  it('(fix wave 1, 5) refuses to restore a version whose frames break the cap, before writing, and never clamps in afterRestore', () => {
    const live = design();
    const old = design([{ id: 'b1', at: { x: 0, y: 0, w: 390, h: 844 } }]);
    transact(old, () => writeBoardEntry(old, 'b1', { w: 16_384, h: 8192 })); // a legacy state no writer of this build makes
    expect(() => adapter.revertScope!(live, old, { artifactId: 'd1' })).toThrow('the version cannot be restored: board b1: 16384×8192 is 134217728 px (over 67108864 px)');
    transact(old, () => writeBoardEntry(old, 'b1', { w: undefined }));
    expect(() => adapter.revertScope!(live, old, { artifactId: 'd1' })).toThrow('the version cannot be restored: board b1: a frame has x, y, w and h');
    expect(adapter.revertScope!(live, design(), { artifactId: 'd1' })).toMatchObject({ keep: expect.anything() });
    // afterRestore is C's alone: a frame it finds is left as it is (the refusal above is the restore's guard)
    const odd = design([{ id: 'b1', at: { x: 0, y: 0, w: 390, h: 844 } }]);
    transact(odd, () => writeBoardEntry(odd, 'b1', { w: 16_384, h: 8192 }));
    adapter.afterRestore!(odd, { artifactId: 'd2', versionId: 1 });
    expect(boardFrame(odd, 'b1')).toEqual({ x: 0, y: 0, w: 16_384, h: 8192 });
  });
});

describe('summarizeDesignTurn', () => {
  it('counts boards added, changed and removed over a turn’s publishes, then the thread lines', () => {
    const b = (id: string) => boardPath(id);
    expect(summarizeDesignTurn([{ changed: [CANVAS_PATH, b('a'), b('b')], added: [b('a')], removed: [] }, { changed: [CANVAS_PATH], removed: [b('c')] }, { line: 'Replied to thread t1' }])).toBe('Published 3 boards (1 changed, 1 added, 1 removed)\nReplied to thread t1');
    expect(summarizeDesignTurn([{ changed: [CANVAS_PATH], removed: [] }])).toBe('Published the design’s canvas');
    expect(summarizeDesignTurn([{ changed: [], removed: [] }])).toBe('Published the design');
    expect(summarizeDesignTurn([{ changed: [b('a')], added: [b('a')] }, { changed: [], removed: [b('a')] }])).toBe('Published the design');
    expect(summarizeDesignTurn([{ line: 'Resolved thread t1' }])).toBe('Resolved thread t1');
  });
});
