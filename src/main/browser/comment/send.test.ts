import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { eventChannel } from '@shared/ipc/schema';
import type { BrowserCommentPicked } from '@shared/ipc/schema/browser';
import { sendPicked, type PickOwner } from './send';

const payload: BrowserCommentPicked = {
  tabId: 'b_0123456789ab',
  appSessionId: 'App-A' as AppSessionId,
  anchor: { kind: 'browser-element', locator: '#increment', label: 'button “Increment”', css: '#increment', role: 'button', name: 'Increment', box: { x: 1, y: 2, width: 3, height: 4 } },
  crop: 'none',
};

function owner() {
  const send = vi.fn();
  const focus = vi.fn();
  const win: PickOwner = { isDestroyed: () => false, webContents: { isDestroyed: () => false, send, focus } };
  return { win, send, focus };
}

describe('sendPicked (Design §8, Decision Log 14): the owner window alone', () => {
  it('sends the validated payload to the owner window on the event channel, and gives its page the native focus (P2-E2)', () => {
    const { win, send, focus } = owner();
    expect(sendPicked(win, payload)).toBe(true);
    expect(send).toHaveBeenCalledExactlyOnceWith(eventChannel('browser.comment.picked'), payload);
    expect(focus).toHaveBeenCalledOnce();
  });
});
