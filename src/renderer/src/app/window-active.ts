// Whether this window is the one the person is in (ticket 979): it is on screen, and it holds the focus, in the page's
// document or in the in-app browser. The browser is a view of its own in the same window, and `document.hasFocus()` is
// false while it holds the keys, so main tells the page its native window's focus (src/main/attention/window-focus.ts).
// The document's own focus still answers where main has said nothing: before its first word, and on a page with no main.
// A reader that asks where the keyboard is in the document wants `document.hasFocus()` itself, not this.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import { ipc } from '../ipc/client';

const useNativeFocus = create<{ focused: boolean }>()(() => ({ focused: false }));

export const isWindowActive = (): boolean => document.visibilityState === 'visible' && (document.hasFocus() || useNativeFocus.getState().focused);

/** `listener` runs on whatever may have moved `isWindowActive`; it reads it again. */
export function onWindowActivity(listener: () => void): () => void {
  const off = useNativeFocus.subscribe((state, before) => state.focused !== before.focused && listener());
  window.addEventListener('focus', listener);
  window.addEventListener('blur', listener);
  document.addEventListener('visibilitychange', listener);
  return () => {
    off();
    window.removeEventListener('focus', listener);
    window.removeEventListener('blur', listener);
    document.removeEventListener('visibilitychange', listener);
  };
}

// Subscribed first, then the snapshot (C1's rule): a change heard before the answer is the newer of the two.
export function connectWindowFocus(client: MawsBridge = ipc): () => void {
  let settled = false;
  const set = (focused: boolean) => {
    settled = true;
    useNativeFocus.setState({ focused });
  };
  const off = client.on('attention.windowFocusChanged', ({ focused }) => set(focused));
  void client.invoke('attention.windowFocus', undefined).then((result) => {
    if (!result.ok) console.warn('[shell] attention.windowFocus failed', result.error);
    else if (!settled) set(result.value.focused);
  });
  return () => {
    off();
    set(false);
  };
}
