// RW6: Edit of a message that waited, its session on another machine and no box open. Main keeps its copy of the words
// until `intent.boxed`, so what is asked here is when the window says that: a page that ends sooner has lost nothing.
// The drafts, their queue to the machine and the box are the product's; the machine is the fake client.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { forgetSubmissions, sessionDrafts } from '../composer/editor/controller';
import { docOf, paragraph, textNode } from '../composer/editor/doc';
import { resetRemoteDrafts } from '../composer/editor/drafts';
import { Editor } from '../composer/editor/Editor';
import { forgetUnsent } from '../lane-b/access-forget';
import { resetReaderRows } from '../lane-b/reader-rows';
import { useRemoteLaneB } from '../lane-b/remote-session';
import { followIntents, intentOf } from '../stores/intents';
import { resetShellStores } from '../test-support/shell-stores';
import { editMessage } from './again';

const R = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
const ID = '00000000-0000-4000-8000-000000000001';
let fake: FakeClient;
let off: () => void;

beforeEach(() => {
  resetShellStores();
  resetRemoteDrafts();
  resetReaderRows();
  useRemoteLaneB.setState({ states: new Map([[R, {} as never]]) });
  fake = fakeClient({ 'session.history.list': { entries: [] } });
  off = followIntents(fake.client);
});
afterEach(() => {
  off();
  cleanup();
  forgetSubmissions();
});

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));
const mains = () => fake.intents.boxing.has(ID);
const answer = async (name: 'session.drafts.get' | 'session.drafts.set', value: unknown) => {
  await act(() => fake.reply(name, value));
  await settle();
};
/** It came back, and the person pressed Edit where no box is. */
async function edited(draft: string | null = null) {
  fake.intents.add({ id: ID, to: R, stands: 'asks', text: 'carry on', draft });
  await settle();
  await editMessage(fake.client, intentOf(ID)!);
  await settle();
}
async function openBox() {
  const { container } = render(<Editor appSessionId={R} cwd="/repo" sessionId={null} client={fake.client} drafts={sessionDrafts(fake.client, R)} />);
  await settle();
  return () => container.querySelector('[contenteditable]')!.textContent;
}

describe('the words of a message edited with no box open', () => {
  // the defect: a save only handed over counts as kept, and a window that ends before its answer loses the message
  it('are main’s until its machine has answered that it keeps them', async () => {
    await edited();
    await answer('session.drafts.get', null);
    expect(JSON.stringify(fake.invoked('session.drafts.set'))).toContain('carry on');
    expect(mains()).toBe(true);
    await answer('session.drafts.set', undefined);
    expect(mains()).toBe(false);
  });

  // the defect: a save that failed is told as one that was kept; or main keeps, and asks about again, what a box has
  it('stay main’s where the save fails, and are a box’s once one opens with them', async () => {
    await edited();
    await answer('session.drafts.get', null);
    await act(() => fake.fail('session.drafts.set', 'Not sent: mini doesn’t answer', 'host_unavailable'));
    await settle();
    expect(mains()).toBe(true);
    const shown = await openBox();
    expect(shown()).toBe('carry on');
    expect(mains()).toBe(false);
  });

  // the defect: the memory of this page counts as a store
  it('stay main’s where the machine keeps no drafts, so that only this window’s memory has them', async () => {
    await edited();
    await act(() => fake.fail('session.drafts.get', 'refused', 'internal', { refusal: 'not-offered' }));
    await settle();
    expect(fake.invoked('session.drafts.set')).toEqual([]);
    expect(mains()).toBe(true);
  });

  // the defect: the draft that a message was typed as is found in this window's own queue, and taken for stored
  it('are main’s while the draft they went by is itself on its way there, and are not saved a second time', async () => {
    const VERSION = '2026-12-28T10:00:00.000Z';
    void sessionDrafts(fake.client, R).save({ doc: docOf([paragraph(textNode('carry on'))]), attachments: [], updatedAt: VERSION });
    await answer('session.drafts.get', null);
    await edited(VERSION);
    expect([fake.invoked('session.drafts.set').length, mains()]).toEqual([1, true]);
    await answer('session.drafts.set', undefined);
    expect([fake.invoked('session.drafts.set').length, mains()]).toEqual([1, false]);
  });

  // the defect: words merged into a later save are told by the first one's name, which is never stored
  it('of two messages are both main’s until the one draft that holds them is kept', async () => {
    const SECOND = '00000000-0000-4000-8000-000000000002';
    await edited();
    await answer('session.drafts.get', null);
    fake.intents.add({ id: SECOND, to: R, stands: 'asks', text: 'and then' });
    await editMessage(fake.client, intentOf(SECOND)!);
    await settle();
    await act(() => fake.fail('session.drafts.set', 'Not sent: mini doesn’t answer', 'host_unavailable')); // the first alone
    await settle();
    await answer('session.drafts.get', null);
    expect(JSON.stringify(fake.invoked('session.drafts.set').at(-1))).toMatch(/and then.*carry on/);
    expect(fake.intents.boxing.size).toBe(2);
    await answer('session.drafts.set', undefined);
    expect(fake.intents.boxing.size).toBe(0);
  });

  // the defect: the reader or the box that waits for the stored draft outlives the person, and gives their words to the next
  it.each([false, true])('are not in the next person’s draft when another member signs in before it was read, a box open: %s', async (open) => {
    await edited();
    if (open) await openBox();
    forgetUnsent();
    for (let i = 0; i < fake.invoked('session.drafts.get').length; i += 1) await act(() => fake.reply('session.drafts.get', null, i).catch(() => {})); // the read that was out, and the next one
    await settle();
    expect(fake.invoked('session.drafts.set')).toEqual([]);
    cleanup();
    const words = await openBox();
    expect(words()).toBe('');
  });
});
