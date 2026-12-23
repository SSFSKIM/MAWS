// Ticket 979: the window is active while it holds the focus, in the page's document or in the in-app browser, whose view
// takes the document's focus and not the window's (window-active.ts).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { connectWindowFocus, isWindowActive } from './window-active';

let fake: FakeClient;
let off: () => void;

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  fake = fakeClient();
  off = connectWindowFocus(fake.client);
});
afterEach(() => {
  off();
  vi.restoreAllMocks();
});

it('listens before it asks, and a change heard before the answer stands over it', async () => {
  expect(fake.calls).toEqual(['on attention.windowFocusChanged', 'invoke attention.windowFocus']);
  fake.event('attention.windowFocusChanged', { focused: true });
  await fake.reply('attention.windowFocus', { focused: false });
  expect(isWindowActive()).toBe(true);
});
