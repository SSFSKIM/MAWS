import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { drainComposerAttachments, insertComposerText, queueComposerAttachment, registerFocusTarget, resetComposerStore, useComposerStore } from './composer';

const A = 'app-a' as AppSessionId;
const B = 'app-b' as AppSessionId;

beforeEach(() => resetComposerStore());

describe('composer store seam', () => {
  it('keeps the focus target a composer registers, and its disposer removes only its own', () => {
    const first = { focusEditor: vi.fn(), focusFrame: vi.fn(), insertText: vi.fn() };
    const second = { focusEditor: vi.fn(), focusFrame: vi.fn(), insertText: vi.fn() };
    const offFirst = registerFocusTarget(A, first);
    const offSecond = registerFocusTarget(A, second);
    offFirst();
    expect(useComposerStore.getState().focusTargets.get(A)).toBe(second);
    offSecond();
    expect(useComposerStore.getState().focusTargets.has(A)).toBe(false);
  });
});

// board ticket 739: what a widget inserts is a name (a skill's, an agent's), one line by its nature, which a file a model
// can write gives: each control character in it becomes U+FFFD, as in a mention
describe('insertComposerText of a name', () => {
  it('hands the composer one line', () => {
    const target = { focusEditor: vi.fn(), focusFrame: vi.fn(), insertText: vi.fn() };
    registerFocusTarget(A, target);
    insertComposerText(A, '/x<br>y\nz\r\u2028w ');
    expect(target.insertText).toHaveBeenCalledWith('/x<br>y\ufffdz\ufffd\ufffdw ');
  });
});

// P3-G (§D4.3, the M4 review's rulings): Mark-up's attachment for a session with no composer able to take it waits in a
// per-session queue, which a composer drains into its draft when it registers (adding, never replacing); what it
// refuses stays queued, in order, for the next one.
describe('queueComposerAttachment', () => {
  const file = (name: string) => new File(['x'], name, { type: 'image/png' });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const target = (accepts: () => boolean, log: string[]) => ({
    focusEditor: vi.fn(),
    focusFrame: vi.fn(),
    insertText: (text: string, options?: { separated?: boolean }) => void log.push(`text ${text}${options?.separated ? '' : ' (not separated)'}`),
    attachFiles: async (files: File[]) => {
      const taken = accepts();
      log.push(`${taken ? 'took' : 'refused'} ${files.map((f) => f.name).join(',')}`);
      return taken;
    },
  });

  it('waits for a composer of the session, which takes each in order, its files then its text', async () => {
    queueComposerAttachment(A, { files: [file('one.png')], text: 'Mark-up of one ' });
    queueComposerAttachment(A, { files: [file('two.png')], text: 'Mark-up of two ' });
    expect(useComposerStore.getState().attachmentQueue.get(A)).toHaveLength(2);
    const log: string[] = [];
    registerFocusTarget(B, target(() => true, log)); // another session's composer takes nothing of A's
    await settle();
    expect(log).toEqual([]);
    registerFocusTarget(A, target(() => true, log));
    await settle();
    expect(log).toEqual(['took one.png', 'text Mark-up of one ', 'took two.png', 'text Mark-up of two ']);
    expect(useComposerStore.getState().attachmentQueue.has(A)).toBe(false);
  });

  it('keeps what a busy composer refused, ahead of anything queued since, for the next registration', async () => {
    queueComposerAttachment(A, { files: [file('one.png')], text: 'one ' });
    queueComposerAttachment(A, { files: [file('two.png')], text: 'two ' });
    const log: string[] = [];
    let busy = true;
    const off = registerFocusTarget(A, target(() => !busy, log));
    await settle();
    expect(log).toEqual(['refused one.png']);
    off();
    queueComposerAttachment(A, { files: [file('three.png')], text: 'three ' });
    expect(useComposerStore.getState().attachmentQueue.get(A)?.map((q) => q.text)).toEqual(['one ', 'two ', 'three ']);
    busy = false;
    registerFocusTarget(A, target(() => !busy, log));
    await settle();
    expect(log.slice(1)).toEqual(['took one.png', 'text one ', 'took two.png', 'text two ', 'took three.png', 'text three ']);
  });

  it('drains one at a time per session: an item queued while an earlier one is still attaching lands after the rest, in order', async () => {
    queueComposerAttachment(A, { files: [file('one.png')], text: 'one ' });
    queueComposerAttachment(A, { files: [file('two.png')], text: 'two ' });
    const log: string[] = [];
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    registerFocusTarget(A, {
      ...target(() => true, log),
      attachFiles: async (files: File[]) => {
        if (files[0].name === 'one.png') await held; // item 1's conversion is still running
        log.push(`took ${files.map((f) => f.name).join(',')}`);
        return true;
      },
    });
    await settle();
    queueComposerAttachment(A, { files: [file('three.png')], text: 'three ' });
    await settle();
    expect(log).toEqual([]);
    release();
    await settle();
    expect(log).toEqual(['took one.png', 'text one ', 'took two.png', 'text two ', 'took three.png', 'text three ']);
    expect(useComposerStore.getState().attachmentQueue.has(A)).toBe(false);
  });

  it('drains again when asked (the composer accepting files again), into the composer registered then', async () => {
    queueComposerAttachment(A, { files: [file('one.png')], text: 'one ' });
    const log: string[] = [];
    let busy = true;
    registerFocusTarget(A, target(() => !busy, log));
    await settle();
    expect(log).toEqual(['refused one.png']);
    busy = false;
    drainComposerAttachments(A);
    await settle();
    expect(log).toEqual(['refused one.png', 'took one.png', 'text one ']);
    expect(useComposerStore.getState().attachmentQueue.has(A)).toBe(false);
    drainComposerAttachments(B); // nothing queued, nothing registered: nothing happens
  });
});
