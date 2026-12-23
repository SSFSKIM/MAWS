// @vitest-environment happy-dom
// The agent's cursor in the page (E4c execution document, Design §9; Decision Log 10, 20, 23, 72, 77 (a)): main's
// `browser:cursor` messages draw one `<maws-agent-cursor>` under the page's root, its parts in a closed shadow root. It
// fades 1.5 s after the last message, is gone within a frame on `hide`, and a removed element is put back by the next
// message and on DOMContentLoaded.
//
// The shadow root is closed, so the suite reads it by recording what `attachShadow` returns.
import type { CSSStyleDeclaration, Document as HappyDocument, Element as HappyElement, ShadowRoot as HappyShadowRoot, Window as HappyWindow } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BROWSER_CURSOR_CHANNEL, type AgentCursorMessage } from '@shared/browser/cursor';
import { AGENT_CURSOR_TAG, CURSOR_TIMING, installAgentCursor, type CursorIpc } from './browser-cursor';

const win = (): HappyWindow => globalThis as unknown as HappyWindow;
const doc = (): HappyDocument => win().document;

function fakeIpc() {
  const listeners = new Map<string, (event: unknown, message: unknown) => void>();
  const ipc = {
    on: vi.fn((channel: string, listener: (event: unknown, message: unknown) => void) => listeners.set(channel, listener)),
    removeListener: vi.fn((channel: string) => listeners.delete(channel)),
  };
  const deliver = (message: AgentCursorMessage) => listeners.get(BROWSER_CURSOR_CHANNEL)?.({}, message);
  return { ipc: ipc as CursorIpc, deliver };
}

let shadows: HappyShadowRoot[];
let ipc: ReturnType<typeof fakeIpc>;
let uninstall: () => void;

const hosts = () => Array.from(doc().querySelectorAll(AGENT_CURSOR_TAG));
const part = (name: string) => shadows[0]!.querySelector(`[data-part="${name}"]`) as HappyElement | null;
const parts = (name: string) => Array.from(shadows[0]!.querySelectorAll(`[data-part="${name}"]`));
const style = (el: HappyElement | null | undefined, name: string) => (el as unknown as { style: CSSStyleDeclaration }).style.getPropertyValue(name);

beforeEach(() => {
  vi.useFakeTimers();
  doc().body.innerHTML = '<main><h1>Order form</h1></main>';
  shadows = [];
  const attach = win().Element.prototype.attachShadow;
  vi.spyOn(win().Element.prototype, 'attachShadow').mockImplementation(function (this: HappyElement, init) {
    const root = attach.call(this, init);
    shadows.push(root);
    return root;
  });
  ipc = fakeIpc();
  uninstall = installAgentCursor(ipc.ipc);
});
afterEach(() => {
  uninstall();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the agent cursor', () => {
  it('hide takes it away at once, with no fade (Decision Log 77 (a)), and the next move places the pointer anew', () => {
    ipc.deliver({ kind: 'target', x: 160, y: 47, box: { x: 100, y: 32, width: 120, height: 30 } });
    ipc.deliver({ kind: 'press', x: 160, y: 47 });
    ipc.deliver({ kind: 'hide' });
    expect(style(part('layer'), 'opacity')).toBe('0');
    expect(style(part('layer'), 'transition')).toBe('none');
    expect(parts('ripple')).toHaveLength(0);
    vi.advanceTimersByTime(CURSOR_TIMING.idleMs * 2);
    expect(style(part('layer'), 'transition')).toBe('none'); // no idle fade armed after a hide
    ipc.deliver({ kind: 'move', x: 400, y: 300 });
    expect(style(part('layer'), 'opacity')).toBe('1');
    expect(style(part('pointer'), 'transition')).toBe('none');
  });

  it('fades out 1.5 s after the last message, and a message before then keeps it shown', () => {
    ipc.deliver({ kind: 'move', x: 10, y: 10 });
    expect(style(part('layer'), 'opacity')).toBe('1');
    vi.advanceTimersByTime(1_000);
    ipc.deliver({ kind: 'move', x: 20, y: 20 });
    vi.advanceTimersByTime(1_000);
    expect(style(part('layer'), 'opacity')).toBe('1'); // the first message's timer went with it
    vi.advanceTimersByTime(CURSOR_TIMING.idleMs - 1_000);
    expect(style(part('layer'), 'opacity')).toBe('0');
    ipc.deliver({ kind: 'move', x: 30, y: 30 });
    expect(style(part('layer'), 'opacity')).toBe('1');
  });

  it('is put back by the next message when the page removed it, and moved to the end of the root on DOMContentLoaded', () => {
    ipc.deliver({ kind: 'move', x: 10, y: 10 });
    const first = hosts()[0]!;
    first.remove();
    expect(hosts()).toHaveLength(0);
    ipc.deliver({ kind: 'move', x: 20, y: 20 });
    expect(hosts()).toEqual([first]);
    expect(shadows).toHaveLength(1); // the same element, its shadow root kept
    const later = doc().createElement('div');
    doc().documentElement.appendChild(later);
    expect(doc().documentElement.lastElementChild).toBe(later);
    doc().dispatchEvent(new (win().Event)('DOMContentLoaded'));
    expect(doc().documentElement.lastElementChild).toBe(first);
  });
});
