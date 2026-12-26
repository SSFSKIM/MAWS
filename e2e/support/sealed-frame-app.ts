// A sealed frame in the app (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §34, M4's
// Proves, "Out of process, first" and "In the app"): what a spec reads of a frame the app holds, and the https name and
// the UDP counter its network cases reach for.
import { createSocket } from 'node:dgram';
import type { AddressInfo } from 'node:net';
import type { ElectronApplication } from '@playwright/test';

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
 * `poke` sends it one datagram from the test's own process: the control that shows the socket counts what reaches it.
 */
export async function udpCounter(): Promise<{ port: number; count(): number; poke(): Promise<void>; close(): Promise<void> }> {
  const socket = createSocket('udp4');
  let received = 0;
  socket.on('message', () => void (received += 1));
  await new Promise<void>((done) => socket.bind(0, '127.0.0.1', done));
  const port = (socket.address() as AddressInfo).port;
  const poke = async () => {
    const sender = createSocket('udp4');
    try {
      await new Promise<void>((done, fail) => sender.send('control', port, '127.0.0.1', (error) => (error ? fail(error) : done())));
    } finally {
      sender.close();
    }
  };
  return { port, count: () => received, poke, close: () => new Promise<void>((done) => socket.close(() => done())) };
}
