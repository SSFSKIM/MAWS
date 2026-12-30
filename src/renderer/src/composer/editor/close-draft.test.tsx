import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { Draft } from '@shared/ipc/schema/session';
import { fakeClient } from '../../../../../test/support/fake-client';
import { at, OTHER_MACHINE } from '../../../../../test/support/machine';
import type { AppSessionId } from '@shared/graph/ids';
import type { ChatStart } from '@shared/ipc/schema/intent';
import { addressOf } from '@shared/machine/address';
import { closeDialog, useDialogs } from '../../sessions/dialogs';
import { beforeCloseUnstarted } from '../../sessions/setup-actions';
import { applyStart, startOf, useStarts } from '../../stores/starts';
import { ID, intent, putIntent, resetSetupStore } from '../../test-support/setup-intents';
import { resetShellStores } from '../../test-support/shell-stores';
import { docOf, paragraph, textNode } from './doc';
import { docOfDraft, writtenHere } from './drafts';
import { plainTextOf } from './serialize';
import { UNREAD, type Unread } from './unread';
import { wordsLeftHere } from '../../lane-b/left-words';
import { Editor, type EditorHandle } from './Editor';

const APP = at(ID); // P5 O6 M2: the page's id of setup-intents' `ID`

beforeEach(() => { resetShellStores(); resetSetupStore(); useStarts.setState({ starts: new Map() }); });
afterEach(() => { cleanup(); closeDialog(); delete (window as { maws?: PreloadBridge }).maws; });

it('confirms closing text typed before the draft writer debounce has saved', async () => {
  const fake = fakeClient({ 'session.intent.discard': () => ({ leftover: null }), 'session.history.list': () => ({ entries: [] }) });
  window.maws = fake.client as unknown as PreloadBridge;
  putIntent(intent({ appSessionId: APP }));
  const save = vi.fn();
  const handle = createRef<EditorHandle>();
  render(<Editor appSessionId={APP} cwd="/repo" sessionId={null} client={fake.client} drafts={{ load: async () => null, save }} handle={handle} />);
  await act(async () => handle.current!.insertText('just typed'));
  expect(save).not.toHaveBeenCalled();
  const closing = beforeCloseUnstarted(APP);
  expect(useDialogs.getState().open?.kind).toBe('confirm');
  closeDialog();
  expect(await closing).toBe('kept');
  expect(fake.invoked('session.intent.discard')).toEqual([]);
});

// RW11 H3: its machine may have the draft, and be removed while no box shows it
it('leaves what was written in it, as text, until it is open again or was cleared', async () => {
  const fake = fakeClient({ 'session.history.list': () => ({ entries: [] }) });
  window.maws = fake.client as unknown as PreloadBridge;
  const handle = createRef<EditorHandle>();
  const box = () => render(<Editor appSessionId={APP} cwd="/repo" sessionId={null} client={fake.client} drafts={{ load: async () => null, save: vi.fn(async () => true) }} handle={handle} />);
  const first = box();
  await act(async () => handle.current!.insertText('saved there'));
  expect(writtenHere(APP)).toBeNull();
  first.unmount();
  expect(writtenHere(APP)).toBe('saved there');
  const second = box();
  await act(async () => {}); // it has its stored draft
  expect(writtenHere(APP)).toBeNull();
  second.unmount();
});

it('and while the box open again cannot read its stored draft, with what is typed there since, open or closed', async () => {
  const fake = fakeClient({ 'session.history.list': () => ({ entries: [] }) });
  window.maws = fake.client as unknown as PreloadBridge;
  const handle = createRef<EditorHandle>();
  let kept: Draft | null | Unread = null;
  const save = vi.fn(async (draft: Draft | null) => ((kept = draft), true));
  const box = () => render(<Editor appSessionId={APP} cwd="/repo" sessionId={null} client={fake.client} drafts={{ load: async () => kept, save }} handle={handle} />);
  const words = () => wordsLeftHere(APP).map(({ text }) => text);
  const first = box();
  await act(async () => handle.current!.insertText('saved there'));
  first.unmount();
  const stored = kept;
  kept = UNREAD;
  for (const typed of ['and', ' this']) {
    const again = box();
    await act(async () => {});
    await act(async () => handle.current!.insertText(typed));
    expect(words()[0]).toMatch(/^saved there\nand/);
    again.unmount();
  }
  expect(words()).toEqual(['saved there\nand this']);
  // read at last, with no box open: saved together, and said once
  vi.useFakeTimers();
  try {
    kept = stored;
    const open = box();
    open.unmount();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
  } finally {
    vi.useRealTimers();
  }
  expect(plainTextOf(docOfDraft(kept as Draft | null)!)).toBe('saved there\nand this');
  expect(words()).toEqual(['saved there\nand this']);
});

it('confirms closing a persisted attachment-only draft', async () => {
  const fake = fakeClient({ 'session.intent.discard': () => ({ leftover: null }) });
  window.maws = fake.client as unknown as PreloadBridge;
  putIntent(intent({ appSessionId: APP, draft: { doc: { ...docOf([paragraph()]), attrs: { attachments: [{ id: 'a', kind: 'image', name: 'screenshot.png', mediaType: 'image/png', bytes: 3, data: 'YWJj', persisted: true }] } }, attachments: [], updatedAt: '2026-10-02T00:00:00.000Z' } }));
  const closing = beforeCloseUnstarted(APP);
  expect(useDialogs.getState().open?.kind).toBe('confirm');
  closeDialog();
  expect(await closing).toBe('kept');
  expect(fake.invoked('session.intent.discard')).toEqual([]);
});

it('keeps the stored close guard after empty Enter while the draft is loading', async () => {
  const fake = fakeClient({ 'session.intent.discard': () => ({ leftover: null }), 'session.history.list': () => ({ entries: [] }) });
  window.maws = fake.client as unknown as PreloadBridge;
  const draft: Draft = { doc: docOf([paragraph(textNode('stored thought'))]), attachments: [], updatedAt: '2026-10-02T00:00:00.000Z' };
  putIntent(intent({ appSessionId: APP, draft }));
  let loaded!: (draft: Draft | null) => void;
  const { container } = render(<Editor appSessionId={APP} cwd="/repo" sessionId={null} client={fake.client} drafts={{ load: () => new Promise((resolve) => { loaded = resolve; }), save: vi.fn(async () => true) }} />);
  fireEvent.keyDown(container.querySelector('[contenteditable]')!, { key: 'Enter' });
  const closing = beforeCloseUnstarted(APP);
  const dialog = useDialogs.getState().open?.kind;
  closeDialog();
  const outcome = await closing;
  await act(async () => loaded(draft));
  expect(dialog).toBe('confirm');
  expect(outcome).toBe('kept');
  expect(fake.invoked('session.intent.discard')).toEqual([]);
});

// RW9 F6: a start on another machine, whose first message goes by itself, or whose words are about to be the chat's.
it('keeps a chat whose start is under way, and one whose chat came while the question stood', async () => {
  const fake = fakeClient({ 'session.intent.discard': () => ({ leftover: null }), 'intent.startOver': () => undefined });
  window.maws = fake.client as unknown as PreloadBridge;
  putIntent(intent({ appSessionId: APP, draft: { doc: docOf([paragraph(textNode('build it'))]), attachments: [], updatedAt: 'v1' } }));
  const start: ChatStart = { tab: APP, machine: OTHER_MACHINE, name: 'mini', message: 'msg', pressedAt: 1, stands: 'going', asking: false, cut: false, session: null, why: null };
  applyStart(start);
  expect(await beforeCloseUnstarted(APP)).toBe('kept');
  expect(useDialogs.getState().open).toBeNull();

  applyStart({ ...start, asking: true, cut: true });
  const closing = beforeCloseUnstarted(APP);
  applyStart({ ...start, cut: true, stands: 'started', session: addressOf(OTHER_MACHINE, 'app-9' as AppSessionId) });
  const { open } = useDialogs.getState();
  if (open?.kind !== 'confirm') throw new Error('it asks');
  open.answer(true);
  expect(await closing).toBe('kept');
  expect([fake.invoked('session.intent.discard'), startOf(APP)?.stands]).toEqual([[], 'started']);
  closeDialog();

  // nothing heard of it: the discard lets go of it first
  applyStart({ ...start, asking: true, cut: true });
  const again = beforeCloseUnstarted(APP);
  const asked = useDialogs.getState().open;
  if (asked?.kind !== 'confirm') throw new Error('it asks');
  asked.answer(true);
  expect(await again).toBe('closed');
  expect(fake.calls.filter((call) => /startOver|discard/.test(call))).toEqual(['invoke intent.startOver', 'invoke session.intent.discard']);
});
