// What a stranger's page did, read from outside it (§Q; T24): shared by the browser suite (strangers.spec.ts) and the
// live run (sheet-live.rig.ts). A stranger's own account of a cross-origin try is never the evidence of a refusal: a
// `no-cors` request reads the same to its page whether it was refused or obeyed, and a WebSocket that closed before it
// opened reads the same whether the daemon refused it or the transport failed. So each try is judged by the browser's
// own records: the status the network answered (CDP, since a cross-origin answer under `Cross-Origin-Resource-Policy:
// same-origin` reaches neither the page nor Playwright's response event), what the browser said on the console, and the
// frames the page sent on any WebSocket.
import type { CDPSession, Page } from '@playwright/test';

export interface Observed {
  wire: { method: string; path: string; status: number }[]; // every request to `origin` with the status the network answered
  sent(): { method: string; path: string }[]; // every request to `origin` the browser made, answered or not
  said: string[]; // the page's console
  frames: string[]; // every frame the page sent on a WebSocket
  liveRefused(): boolean; // the browser's own word that `/live`'s handshake was answered 403
  frameRefused(): boolean; // the browser's own word that the content policy refused to frame the page
}

/** Starts observing `page` (before it navigates) for its requests to `origin`. */
export async function observe(page: Page, origin: string): Promise<Observed> {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const sent = new Map<string, { method: string; path: string }>();
  const statuses = new Map<string, number>();
  const observed: Observed = {
    wire: [],
    sent: () => [...sent.values()],
    said: [],
    frames: [],
    liveRefused: () => observed.said.some((text) => /\/live' failed: .*Unexpected response code: 403/.test(text)),
    frameRefused: () => observed.said.some((text) => /violates the following Content Security Policy directive: "frame-ancestors 'none'"/.test(text)),
  };
  // the two events of one request come in either order (an answer's extra info may precede its request's event)
  const joined = new Set<string>();
  const join = (id: string) => {
    const request = sent.get(id);
    const status = statuses.get(id);
    if (request === undefined || status === undefined || joined.has(id)) return;
    joined.add(id);
    observed.wire.push({ ...request, status });
  };
  cdp.on('Network.requestWillBeSent', (event: { requestId: string; request: { method: string; url: string } }) => {
    const url = new URL(event.request.url);
    if (url.origin !== origin) return;
    sent.set(event.requestId, { method: event.request.method, path: url.pathname });
    join(event.requestId);
  });
  cdp.on('Network.responseReceivedExtraInfo', (event: { requestId: string; statusCode: number }) => {
    statuses.set(event.requestId, event.statusCode);
    join(event.requestId);
  });
  await cdp.send('Network.enable');
  page.on('console', (message) => void observed.said.push(message.text()));
  page.on('websocket', (socket) => socket.on('framesent', (frame) => void observed.frames.push(String(frame.payload))));
  return observed;
}
