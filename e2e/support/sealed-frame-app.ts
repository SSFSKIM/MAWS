// A sealed frame in the app (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §34, M4's
// Proves, "Out of process, first" and "In the app"). The app's page stands in for the frame component B7's M6 builds:
// it asks main for a sealed token with `layout.sealedFrame` and frames the token's address as M6 will, at a fixed place,
// so a press can be aimed with no read of the page. What the page and its frames do is the shared support's
// (apps/sheet-page/e2e/sealed-frame.ts), so the page's witnesses and the app's read the same frame and the same listener.
import { createSocket } from 'node:dgram';
import type { AddressInfo } from 'node:net';
import type { ElectronApplication } from '@playwright/test';
import type { Place } from '../../apps/sheet-page/e2e/sealed-frame';

/**
 * Run in the app's page: asks main for a sealed token for `document` and frames its address as M6's component will
 * (`sandbox="allow-scripts"`, no referrer), in a container at `place`. Answers the frame's address.
 */
export async function sealAndFrame({ document: html, place }: { document: string; place: Place }): Promise<string> {
  const answer = await window.maws.invoke('layout.sealedFrame', { document: html });
  if (!answer.ok) throw new Error(`layout.sealedFrame answered ${answer.error.code}: ${answer.error.message}`);
  const { url } = answer.value;
  const container = document.createElement('div');
  container.id = `${place.id}-place`;
  container.style.cssText = `position: fixed; left: ${place.left}px; top: ${place.top}px; padding: ${place.padding}px; background: #fff; z-index: 2147483647;`;
  const frame = document.createElement('iframe');
  frame.id = place.id;
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.referrerPolicy = 'no-referrer';
  frame.style.cssText = `display: block; border: 0; width: ${place.width}px; height: ${place.height}px;`;
  frame.src = url;
  container.append(frame);
  document.body.append(container);
  return url;
}

/** The processes of the app's page and of the frame at `url`, as main reads them; null where no such frame is held. */
export async function framePlacement(app: ElectronApplication, url: string): Promise<{ page: { pid: number; process: number }; frame: { pid: number; process: number } } | null> {
  return app.evaluate(({ BrowserWindow }, address) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().startsWith('file:'));
    if (!win) return null;
    const top = win.webContents.mainFrame;
    const frame = top.framesInSubtree.find((f) => f.url === address);
    if (!frame) return null;
    return { page: { pid: top.osProcessId, process: top.processId }, frame: { pid: frame.osProcessId, process: frame.processId } };
  }, url);
}

/**
 * A frame's document that, when its parent posts `'spin'`, runs a busy loop for `ms` on its own thread. It posts
 * `{ spinning: true, startedAt }` just before the loop and `{ spun, startedAt, endedAt }` just after it, each time read
 * from its own `Date.now()` (one clock for the machine, so the page can compare). A frame's posts made during its loop
 * reach the page only once the loop ends, so the page reads the loop's span from these times, never from when the posts
 * arrive. A frame in the page's own process would hold the page's interface for the whole loop.
 */
export function spinningDocument(ms: number): string {
  return `<!doctype html>
<meta charset="utf-8">
<p>a sealed frame that spins</p>
<script>
addEventListener('message', (event) => {
  if (event.data !== 'spin') return;
  const startedAt = Date.now();
  parent.postMessage({ spinning: true, startedAt }, '*');
  while (Date.now() - startedAt < ${ms}) {}
  const endedAt = Date.now();
  parent.postMessage({ spun: endedAt - startedAt, startedAt, endedAt }, '*');
});
addEventListener('load', () => parent.postMessage({ loaded: true }, '*'));
</script>
`;
}

/**
 * The main-process hook (launchMaws's `requireFirst`) for the in-app network case: the app resolves `name` to 127.0.0.1
 * (`--host-resolver-rules`, mapping that one name and nothing else), and the window's session trusts `cert`, the rig's
 * https server's certificate, by its exact bytes. It is a certificate the harness trusts, never a switch that ignores
 * certificate errors: any other certificate is judged by Chromium as before (`-3`). The built app only: a packaged
 * app's fuses refuse `-r`.
 */
export function trustedNameHook(name: string, cert: string): string {
  const trusted = cert.replace(/-----[^-]+-----|\s+/g, '');
  return `const { app, session } = require('electron');
app.commandLine.appendSwitch('host-resolver-rules', ${JSON.stringify(`MAP ${name} 127.0.0.1`)});
const TRUSTED = ${JSON.stringify(trusted)};
const body = (pem) => String(pem).replace(/-----[^-]+-----|\\s+/g, '');
app.once('ready', () => session.defaultSession.setCertificateVerifyProc((request, callback) => callback(body(request.certificate.data) === TRUSTED ? 0 : -3)));
`;
}

/**
 * A UDP socket on 127.0.0.1 that counts the datagrams it receives and answers none. A WebTransport session is QUIC over
 * UDP, and its client sends its first packet before any answer, so a count above zero means a session's packets left
 * the page that opened it. Main's request filter never sees WebTransport, so this socket is where it is measured.
 */
export async function udpCounter(): Promise<{ port: number; count(): number; close(): Promise<void> }> {
  const socket = createSocket('udp4');
  let received = 0;
  socket.on('message', () => void (received += 1));
  await new Promise<void>((done) => socket.bind(0, '127.0.0.1', done));
  return { port: (socket.address() as AddressInfo).port, count: () => received, close: () => new Promise<void>((done) => socket.close(() => done())) };
}

/**
 * The control for a WebTransport probe: main opens a hidden window on a partition of its own (no filter, no policy of the
 * app's), loads `page` (a loopback page: a secure context in the local address space, which Local Network Access lets
 * reach a local address), and opens a WebTransport session to `target` from it, as the sealed frame does. Answers what
 * the API was and how `ready` ended; the window is destroyed before it answers.
 */
export async function webTransportControl(app: ElectronApplication, page: string, target: string): Promise<{ api: string; outcome: string }> {
  return app.evaluate(async ({ BrowserWindow }, { page, target }) => {
    const win = new BrowserWindow({ show: false, webPreferences: { partition: 'e2e-webtransport-control', sandbox: true, contextIsolation: true } });
    try {
      await win.loadURL(page);
      return (await win.webContents.executeJavaScript(`(async () => {
        const api = typeof WebTransport;
        if (api !== 'function') return { api, outcome: 'none' };
        try {
          const session = new WebTransport(${JSON.stringify(target)});
          const settled = session.ready.then(() => 'ready', (error) => 'rejected: ' + error.name);
          const outcome = await Promise.race([settled, new Promise((done) => setTimeout(() => done('pending'), 3000))]);
          try { session.close(); } catch (error) {}
          return { api, outcome };
        } catch (error) {
          return { api, outcome: 'refused: ' + error.name };
        }
      })()`)) as { api: string; outcome: string };
    } finally {
      win.destroy();
    }
  }, { page, target });
}
