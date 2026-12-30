// The message box and a mod that hooks `prompt.edit`, over the editor itself: an engine that answers as 2.1.337 does
// (cli.pretty.js:395811), with a delay.
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { redo, undo } from '@tiptap/pm/history';
import type { Editor as TiptapEditor } from '@tiptap/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { Draft } from '@shared/ipc/schema/session';
import { resetCatalogStore } from '../../stores/catalog';
import { resetComposerStore } from '../../stores/composer';
import { useSessions } from '../../stores/sessions';
import { docOf, mentionNode, paragraph, pastedNode, textNode, type ComposerDoc } from '../editor/doc';
import { DRAFT_DELAY_MS } from '../editor/drafts';
import { Editor, type DraftPort, type EditorHandle } from '../editor/Editor';
import { flatten, offsetAt, posAt, splicesTo } from './flat';
import { promptKey } from './live-edit';
import type { Answer, Box } from './sync';

const APP = 'app-1' as AppSessionId;
const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const status = (more: object = {}) => useSessions.setState({ engine: new Map([[APP, { process: 'ready', uiSurface: { clientId: 'maws-main', textWithheld: true }, ...more }]]) } as never);

beforeEach(() => {
  resetComposerStore();
  resetCatalogStore();
  status();
});
afterEach(() => {
  cleanup();
  useSessions.setState({ engine: new Map() });
});

type Mod = (before: Box, after: Box) => Partial<Answer> | Promise<Partial<Answer>>;
async function mount(mod: Mod | null, { doc = null as ComposerDoc | null, delay = 0 } = {}) {
  const told: Record<string, unknown>[] = [];
  const saved: (Draft | null)[] = [];
  let box: Box = { text: '', cursor: 0 };
  const client = {
    invoke: vi.fn(async (name: string, input: Box & { by: string }) => {
      if (name === 'session.history.list') return { ok: true, value: { entries: [] } };
      if (name !== 'session.ui.draftEdit') return { ok: false, error: { code: 'internal', message: 'no' } };
      told.push({ ...input });
      const after = { text: input.text, cursor: input.cursor };
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      const answer = { ...after, ...(input.by === 'person' ? await mod?.(box, after) : {}) };
      box = { text: answer.text, cursor: answer.cursor };
      return { ok: true, value: { runs: [], superseded: false, unheard: mod === null, ...answer } };
    }),
    on: () => () => {},
    onSessionEvents: () => () => {},
    pathForFile: () => '',
  } as unknown as MawsBridge;
  const port: DraftPort = { load: async () => (doc ? { doc, attachments: [], updatedAt: '2026-12-22T00:00:00.000Z' } : null), save: async (d) => (saved.push(d), true) };
  const handle = createRef<EditorHandle>();
  const view = render(<Editor appSessionId={APP} cwd="/repo" sessionId={null} drafts={port} client={client} handle={handle} tellsMods />);
  const content = view.container.querySelector('[contenteditable]') as HTMLElement & { editor: TiptapEditor };
  if (doc) await waitFor(() => expect(content.textContent).not.toBe(''));
  await wait(0);
  const { editor } = content;
  act(() => void editor.commands.focus('end'));
  const type = (text: string) => act(() => editor.view.dispatch(editor.state.tr.insertText(text)));
  const box_ = () => {
    const flat = flatten(editor.state.doc);
    return { text: flat.text, cursor: offsetAt(flat, editor.state.selection.head) };
  };
  return { editor, content, handle, told, saved, type, box: box_, client };
}

const ASTERISKS: Mod = (_before, { text, cursor }) => ({ text: '*'.repeat(text.length), cursor });

describe('the text of the box and back', () => {
  it('reads chips as their words, and places every offset', async () => {
    const { editor } = await mount(null, { doc: docOf([paragraph(textNode('see '), mentionNode({ kind: 'file', id: 'a.ts', label: 'a.ts' }), textNode(' and')), paragraph(), paragraph(pastedNode({ id: 'p', kind: 'text', name: 'Pasted text #1', lines: 3, text: 'x\ny\nz' }), textNode('!'))]) });
    const flat = flatten(editor.state.doc);
    expect(flat.text).toBe('see @a.ts and\n\n[Pasted text #1 +3 lines]!');
    for (const offset of [0, 3, 4, 9, 13, 14, 15, 40, 41]) expect(offsetAt(flat, posAt(flat, offset)), String(offset)).toBe(offset);
    expect(posAt(flat, 6)).toBe(posAt(flat, 9)); // inside a chip is after it
    expect(splicesTo(flat, 'SEE @a.ts AND\n\n[Pasted text #1 +3 lines]!')).toEqual([{ start: 0, end: 3, insert: 'SEE' }, { start: 10, end: 13, insert: 'AND' }]);
    expect(splicesTo(flat, 'see @a.tsx and\n\n[Pasted text #1 +3 lines]!')).toEqual([{ start: 9, end: 9, insert: 'x' }]);
    expect(splicesTo(flat, 'see @b.ts and\n\n[Pasted text #1 +3 lines]!')).toEqual([{ start: 4, end: 9, insert: '@b.ts' }]);
    expect(splicesTo(flat, 'see @a.ts and\n\n[Pasted]!')).toBeNull(); // the paste's body would be lost for its words
    expect(splicesTo(flat, 'see @a.ts and\n\n!')).toEqual([{ start: 15, end: 40, insert: '' }]);
  });

  it('names keys as the engine does', () => {
    const key = (name: string, more = {}) => promptKey({ key: name, ctrlKey: false, shiftKey: false, metaKey: false, altKey: false, ...more });
    expect([key('a'), key(' '), key('Backspace', { altKey: true }), key('Shift'), key('Escape')]).toEqual([{ key: 'a' }, { key: 'space' }, { key: 'backspace', meta: true }, null, null]);
  });
});

describe('a mod’s rewrite of the box', () => {
  it.each([0, 30, 60, 90, 120])('keeps all 13 letters typed %i ms apart to a mod that masks them', async (gap) => {
    let secret = '';
    const mask: Mod = (before, after) => {
      const typed = after.text.slice(before.text.length); // typed at the end, as here
      secret += typed;
      return { text: '•'.repeat(after.text.length), cursor: after.cursor };
    };
    const { type, box } = await mount(mask, { delay: 45 });
    for (const letter of 'correct-horse') {
      type(letter);
      await wait(gap);
    }
    await waitFor(() => expect(box()).toEqual({ text: '•'.repeat(13), cursor: 13 }), { timeout: 3_000 });
    expect(secret).toBe('correct-horse');
  });

  it('goes in around chips and attachments, leaves the caret where the mod put it, and one undo takes it back for good', async () => {
    const chip = pastedNode({ id: 'p', kind: 'text', name: 'Pasted text #1', lines: 2, text: 'x\ny' });
    const attachment = { id: 'i', kind: 'image' as const, name: 'a.png', mediaType: 'image/png', bytes: 1, data: 'eA==', persisted: true };
    const { editor, type, box, saved, handle } = await mount((_b, { text }) => (text.includes(':smile:') ? { text: text.replace(':smile:', '☺'), cursor: text.indexOf(':smile:') + 1 } : {}), { doc: docOf([paragraph(chip, textNode(' ok '))], [attachment]) });
    type('a');
    await wait(60);
    type(' :smile:');
    await waitFor(() => expect(box()).toEqual({ text: '[Pasted text #1 +2 lines] ok a ☺', cursor: 32 }));
    expect(handle.current!.serialize().pastedContents['1']?.content).toBe('x\ny');
    expect(handle.current!.doc().attrs!.attachments).toHaveLength(1);
    act(() => void undo(editor.state, editor.view.dispatch));
    expect(box().text).toBe('[Pasted text #1 +2 lines] ok a :smile:');
    await wait(80);
    expect(box().text).toBe('[Pasted text #1 +2 lines] ok a :smile:');
    await waitFor(() => expect(JSON.stringify(saved.at(-1) ?? null)).toContain(':smile:'), { timeout: DRAFT_DELAY_MS + 1_000 });
  });

  it('never takes what was typed since: beside it the two stand together, inside it the person’s words stand', async () => {
    // Hold each correction until the intervening edit is in the box.
    const replies: (() => void)[] = [];
    const { editor, type, box, told } = await mount((_b, { text, cursor }) => {
      if (text !== 'teh') return {};
      return new Promise<Partial<Answer>>((resolve) => replies.push(() => resolve({ text: 'the', cursor })));
    });
    type('t');
    await waitFor(() => expect(told.at(-1)).toMatchObject({ text: 't' }));
    type('eh');
    await waitFor(() => expect(replies).toHaveLength(1));
    type(' cat');
    expect(box().text).toBe('teh cat'); // at once
    await act(async () => replies.shift()!());
    await waitFor(() => expect(box()).toEqual({ text: 'the cat', cursor: 7 }));
    await waitFor(() => expect(told.at(-1)).toMatchObject({ text: 'the cat', by: 'person' }));

    act(() => editor.view.dispatch(editor.state.tr.insertText('teh', 1, 8)));
    await waitFor(() => expect(replies).toHaveLength(1));
    act(() => editor.view.dispatch(editor.state.tr.delete(2, 3))); // the very letters it would change
    await act(async () => replies.shift()!());
    await waitFor(() => expect(told.at(-1)).toMatchObject({ text: 'th', by: 'person' }));
    expect(box().text).toBe('th');
  });

  it('puts in nothing for words undone or erased while it was asked, and is undone apart from what is typed after it', async () => {
    const { editor, type, box } = await mount((_b, { text, cursor }) => (text.endsWith('(') ? { text: `${text})`, cursor } : text === 'teh' ? { text: 'the', cursor } : {}), { delay: 60 });
    type('a');
    await wait(200);
    type('b(');
    await wait(30);
    act(() => editor.view.dispatch(editor.state.tr.delete(3, 4)));
    await wait(200);
    expect(box().text).toBe('ab');
    act(() => editor.view.dispatch(editor.state.tr.insertText('teh', 1, 3)));
    await waitFor(() => expect(box().text).toBe('the'));
    type(' ');
    expect(box().text).toBe('the ');
    act(() => void undo(editor.state, editor.view.dispatch));
    expect(box().text).toBe('the');
    act(() => void undo(editor.state, editor.view.dispatch));
    expect(box().text).toBe('teh');
    await wait(200);
    act(() => void redo(editor.state, editor.view.dispatch));
    expect(box().text).toBe('the');
  });

  it('is dropped by an undo made while it was asked, and the redo stands', async () => {
    const { editor, type, box } = await mount((_b, { text, cursor }) => (text === 'a(' ? { text: 'a()', cursor } : {}), { delay: 60 });
    type('a');
    await wait(700); // past the history's own grouping
    type('(');
    await wait(30);
    act(() => void undo(editor.state, editor.view.dispatch));
    await wait(200);
    expect(box().text).toBe('a');
    act(() => void redo(editor.state, editor.view.dispatch));
    expect(box().text).toBe('a(');
  });

  it('waits out a composition, and holds nothing back from it', async () => {
    const { editor, content, type, box, told } = await mount(ASTERISKS, { delay: 40 });
    type('a');
    await wait(20);
    let composing = true;
    Object.defineProperty(editor.view, 'composing', { configurable: true, get: () => composing });
    type('ㅎ');
    await wait(150);
    expect(box().text).toBe('aㅎ');
    const before = told.length;
    act(() => editor.view.dispatch(editor.state.tr.insertText('한', 2, 3)));
    await wait(100);
    expect([box().text, told.length]).toEqual(['a한', before]);
    composing = false;
    content.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    await waitFor(() => expect(box().text).toBe('**'));
  });

  it('paints the words a mod paints, and lets the paint follow them until the next answer', async () => {
    const { content, type } = await mount((_b, { text }) => ({ runs: text.startsWith('do') ? [{ start: 0, end: 2, underline: true }] : [] }));
    type('do');
    await waitFor(() => expect([...content.querySelectorAll('[data-mod-paint]')].map((el) => el.textContent)).toEqual(['do']));
    expect(content.querySelector<HTMLElement>('[data-mod-paint]')!.style.textDecoration).toBe('underline');
  });

  it('is asked of no host that keeps typed text, and of none once no mod listens', async () => {
    status({ uiSurface: { clientId: 'maws-main' } });
    const { type, told } = await mount(null);
    type('a');
    await wait(50);
    expect(told).toEqual([]);
    act(() => status());
    type('b');
    await wait(50);
    type('c');
    await wait(50);
    expect(told).toEqual([expect.objectContaining({ text: 'a', by: 'app' })]);
  });

  it('hears a fill as the app’s, with the caret and paint it asked for', async () => {
    const { content, type, told, handle, box } = await mount(() => ({}));
    type('a');
    await wait(60);
    act(() => void handle.current!.fill('bcd', 'append', { cursor: 2, runs: [{ start: 1, end: 2, bold: true }] }));
    expect(box()).toEqual({ text: 'abcd', cursor: 2 });
    expect(content.querySelector('[data-mod-paint]')!.textContent).toBe('c');
    await wait(60);
    expect(told.at(-1)).toMatchObject({ text: 'abcd', cursor: 2, by: 'app' });
    expect(handle.current!.promptBox()).toEqual({ text: 'abcd', cursor: 2 });
  });
});
