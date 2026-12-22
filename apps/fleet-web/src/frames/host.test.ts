// The page's frames as B7's `SealedFrameHost` (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7a): a
// frame's address is a ticket minted for its document, a ticket released is answered nothing, and a "ready" the window
// hears is answered through the same tickets until the host stops.
import { describe, expect, it } from 'vitest';
import { pageFrames, sealedFrameHost, type FrameWindow } from './host';
import type { FrameMessage } from './tickets';

const FRAMES = 'https://frames.test';

/** A window whose iframes a test makes and whose messages it sends. */
function fakeWindow() {
  const frames: Array<{ src: string; contentWindow: { posted: unknown[]; postMessage(message: unknown): void } }> = [];
  const listeners = new Set<(event: FrameMessage) => void>();
  const win: FrameWindow = {
    addEventListener: (_type, listener) => void listeners.add(listener),
    removeEventListener: (_type, listener) => void listeners.delete(listener),
    document: { querySelectorAll: () => frames },
  };
  const make = (src: string) => {
    const contentWindow = { posted: [] as unknown[], postMessage: (message: unknown) => void contentWindow.posted.push(message) };
    frames.push({ src, contentWindow });
    return contentWindow;
  };
  const hear = (event: FrameMessage) => listeners.forEach((listener) => listener(event));
  return { win, make, hear, listeners };
}

describe('the frame host', () => {
  it('mints a ticket for each document and answers the frame host’s address for it, a fragment alone', async () => {
    const minted: string[] = [];
    const mint = (document: string) => {
      minted.push(document);
      return { ticket: 'tk-1', src: `${FRAMES}/#tk-1` };
    };
    const host = sealedFrameHost({ mint, release: () => {} });
    const load = await host.frame('<p>block</p>');
    expect(load).toMatchObject({ ok: true, url: `${FRAMES}/#tk-1` });
    expect(minted).toEqual(['<p>block</p>']);
  });

  it('forgets the ticket at release: a frame ready after it is answered nothing', async () => {
    const { win, make, hear } = fakeWindow();
    const { host } = pageFrames(FRAMES, win);
    const load = await host.frame('<p>block</p>');
    if (!load.ok) throw new Error('no frame');
    const frame = make(load.url);
    load.release();
    hear({ source: frame, origin: 'null', data: { fleetFrame: 1, ready: load.url.split('#')[1] } });
    expect(frame.posted).toEqual([]);
  });

  it('answers the frame it made, once, while it listens; and nothing once it stopped', async () => {
    const { win, make, hear, listeners } = fakeWindow();
    const { host, stop } = pageFrames(FRAMES, win);
    const one = await host.frame('<p>one</p>');
    const two = await host.frame('<p>two</p>');
    if (!one.ok || !two.ok) throw new Error('no frame');
    const first = make(one.url);
    const ticket = one.url.split('#')[1];
    hear({ source: first, origin: 'null', data: { fleetFrame: 1, ready: ticket } });
    hear({ source: first, origin: 'null', data: { fleetFrame: 1, ready: ticket } });
    expect(first.posted).toEqual([{ fleetFrame: 1, ticket, document: '<p>one</p>' }]);
    stop();
    expect(listeners.size).toBe(0);
    const second = make(two.url);
    hear({ source: second, origin: 'null', data: { fleetFrame: 1, ready: two.url.split('#')[1] } });
    expect(second.posted).toEqual([]);
  });

  it('opens a link the component checked by the opener it is given', () => {
    const opened: string[] = [];
    sealedFrameHost({ mint: () => ({ ticket: 't', src: 's' }), release: () => {} }, (href) => void opened.push(href)).open('https://example.test/a');
    expect(opened).toEqual(['https://example.test/a']);
  });
});
