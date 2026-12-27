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
