// The load scene's browser pages (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1): a loopback
// `node:http` server at an ephemeral port, so no page reaches the network, serving the six pages the scene opens, one
// placed in a pane and five hidden, each doing what a page a person leaves open does:
//
// - `/static.html`: a static page (the one placed);
// - `/timer.html`: a 10 Hz `setInterval` writing a counter;
// - `/socket.html`: a WebSocket to this server's `/ws`, pinging every second and counting the answers;
// - `/raf.html`: a `requestAnimationFrame` loop drawing on a canvas;
// - `/heavy.html`: a heavy DOM, 20,000 elements in a table;
// - `/static2.html`: a second static page.
//
// Each page's title names it, so a test can find its tab.
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { WebSocketServer } from 'ws';

export const LOAD_PAGES = ['/static.html', '/timer.html', '/socket.html', '/raf.html', '/heavy.html', '/static2.html'] as const;
export const PLACED_PAGE = '/static.html';

const page = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const PAGES: Record<string, string> = {
  '/static.html': page('Load static', '<h1>Static</h1><p>A page with nothing running.</p>'),
  '/static2.html': page('Load static two', '<h1>Static two</h1><p>Another page with nothing running.</p>'),
  '/timer.html': page('Load timer', '<p id="n">0</p><script>let n = 0; setInterval(() => { document.getElementById("n").textContent = String(++n); }, 100);</script>'),
  '/socket.html': page('Load socket', '<p id="n">0</p><script>let n = 0; const ws = new WebSocket(`ws://${location.host}/ws`); ws.onmessage = () => { document.getElementById("n").textContent = String(++n); }; setInterval(() => { if (ws.readyState === 1) ws.send("ping"); }, 1000);</script>'),
  '/raf.html': page('Load frames', '<canvas id="c" width="320" height="200"></canvas><script>const g = document.getElementById("c").getContext("2d"); let t = 0; const draw = () => { t += 1; g.clearRect(0, 0, 320, 200); g.fillRect((t * 3) % 320, 80, 40, 40); requestAnimationFrame(draw); }; requestAnimationFrame(draw);</script>'),
  '/heavy.html': page('Load heavy', `<table>${Array.from({ length: 2_000 }, (_, r) => `<tr>${Array.from({ length: 10 }, (_, c) => `<td>${r}.${c}</td>`).join('')}</tr>`).join('')}</table>`),
};

export interface LoadPages {
  origin: string;
  url(path: string): string;
  close(): Promise<void>;
}

export async function startLoadPages(): Promise<LoadPages> {
  const sockets = new Set<Socket>();
  const server: Server = createServer((req, res) => {
    const body = PAGES[new URL(req.url ?? '/', 'http://localhost').pathname];
    if (body === undefined) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (ws) => ws.on('message', () => ws.send('pong')));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  return {
    origin,
    url: (path) => `${origin}${path}`,
    close: async () => {
      for (const client of wss.clients) client.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
