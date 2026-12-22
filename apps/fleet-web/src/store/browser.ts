// How the page reaches the store: its own origin, by the browser's `fetch` and `WebSocket` (docs/doperpowers/plans/
// 2026-12-04-fleet-view-fv1-fleet-web.md, M4). The calls themselves are the shared client's (src/shared/store-client/).
import { StoreUnreachable, type FeedSocket, type StoreTransport } from '@shared/store-client/client';

/** The browser's own: same-origin, never redirected, never cached. */
export function browserTransport(): StoreTransport {
  return {
    fetch: (path, init) => fetch(path, { credentials: 'same-origin', redirect: 'manual', cache: 'no-store', ...init }),
    connect: (path) =>
      new Promise((resolve, reject) => {
        const socket = new WebSocket(`wss://${location.host}${path}`);
        let open = false;
        let on: Parameters<FeedSocket['listen']>[0] | null = null;
        socket.addEventListener('open', () => {
          open = true;
          resolve({ send: (text) => socket.send(text), close: () => socket.close(), listen: (listener) => void (on = listener) });
        });
        socket.addEventListener('message', (event) => on?.message(String(event.data)));
        socket.addEventListener('close', (event) => {
          if (open) on?.closed(event.code);
          else reject(new StoreUnreachable(`${path}: the feed closed before it opened (${event.code})`));
        });
      }),
  };
}
