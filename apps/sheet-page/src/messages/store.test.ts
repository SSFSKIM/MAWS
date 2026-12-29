// What the Messages page says of a read that did not arrive: nothing of the first, which is often a request cut off as
// the tab came back or the daemon was restarted.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MessagesApi } from '../api';
import { AGAIN_MS, createMessagesStore, MESSAGES_EVERY_MS } from './store';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('a lost read is made again a second later, and said only when that one is lost too', async () => {
  const lost = { ok: false, why: 'failed' } as const;
  const messages = vi.fn<MessagesApi['messages']>(async () => lost);
  const store = createMessagesStore({ api: { messages } as unknown as MessagesApi, visible: () => true });
  store.show({ project: null });
  store.opened();
  await vi.advanceTimersByTimeAsync(AGAIN_MS - 1);
  expect([messages.mock.calls.length, store.state().trouble]).toEqual([1, null]);
  await vi.advanceTimersByTimeAsync(1);
  expect([messages.mock.calls.length, store.state().trouble]).toEqual([2, 'failed']);
  messages.mockResolvedValue({ ok: true, read: { projects: [] } });
  await vi.advanceTimersByTimeAsync(MESSAGES_EVERY_MS);
  expect(store.state().trouble).toBeNull();
  messages.mockResolvedValueOnce(lost);
  await vi.advanceTimersByTimeAsync(MESSAGES_EVERY_MS);
  expect(store.state().trouble).toBeNull();
});

// doperpowers#1050: the message was read here before its reply was known never to have arrived
it('shows a message read here unread again once a reply to it never arrived, until that is seen too', async () => {
  const at = '2026-12-29T03:00:00.000Z';
  const message = { id: '7', kind: 'message', session: { id: 's', app: null, title: '' }, at, text: 'Ship it?', choices: [], unread: true, answer: null, open: null };
  const lost = { ...message, replies: [{ key: 'k', at, text: 'Yes', state: 'unsure', undelivered: true, why: 'The session ended first.' }] };
  let [stamp, told]: [string, object] = ['1', message];
  const overview = () => ({ ok: true, read: { projects: [{ id: 'p', name: 'P', unread: 1, lastAt: at, stamp }] } });
  const api = { messages: async () => overview(), project: async () => ({ ok: true, read: { messages: [told], more: false } }), read: async () => overview() } as unknown as MessagesApi;
  const store = createMessagesStore({ api, visible: () => true });
  const unread = async () => (await vi.advanceTimersByTimeAsync(MESSAGES_EVERY_MS), store.state().shown?.messages?.[0]?.unread);
  store.show({ project: 'p' });
  store.opened();
  expect(await unread()).toBe(true);
  store.seen(['7']);
  stamp = '2';
  expect(await unread()).toBe(false); // whatever an answer on its way says
  [stamp, told] = ['3', lost];
  expect(await unread()).toBe(true);
  store.seen(['7']);
  stamp = '4';
  expect(await unread()).toBe(false);
});
