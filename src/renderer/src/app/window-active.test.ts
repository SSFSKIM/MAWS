// Ticket 979: the window is active while it holds the focus, in the page's document or in the in-app browser, whose view
// takes the document's focus and not the window's (window-active.ts).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { connectWindowFocus, isWindowActive, onWindowActivity } from './window-active';

let fake: FakeClient;
let off: () => void;
let documentFocused: boolean;
let visibility: DocumentVisibilityState;

beforeEach(() => {
  documentFocused = false;
  visibility = 'visible';
  vi.spyOn(document, 'hasFocus').mockImplementation(() => documentFocused);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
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

it('is the document’s focus until main has said, then either’s, and never a hidden page’s', async () => {
  expect(isWindowActive()).toBe(false);
  documentFocused = true;
  expect(isWindowActive()).toBe(true);
  documentFocused = false;
  await fake.reply('attention.windowFocus', { focused: true });
  expect(isWindowActive()).toBe(true);
  visibility = 'hidden';
  expect(isWindowActive()).toBe(false);
});

it('tells its listeners of main’s changes and the document’s, until they stop listening', () => {
  const listener = vi.fn();
  const stop = onWindowActivity(listener);
  fake.event('attention.windowFocusChanged', { focused: true });
  fake.event('attention.windowFocusChanged', { focused: true }); // no change
  expect(listener).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event('blur'));
  window.dispatchEvent(new Event('focus'));
  document.dispatchEvent(new Event('visibilitychange'));
  expect(listener).toHaveBeenCalledTimes(4);
  stop();
  fake.event('attention.windowFocusChanged', { focused: false });
  window.dispatchEvent(new Event('blur'));
  expect(listener).toHaveBeenCalledTimes(4);
});
