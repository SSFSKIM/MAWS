// The sealed frame in a real browser (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// §33, Y27, M3's Proves): what the Mac check of Chrome and Safari (sealed-frame-browsers.rig.ts) runs, and the servers
// html-preview.spec.ts, e2e/lane-a.spec.ts and the board's live rigs also use. The first stand in for the two parts of
// B7's M6: the frame's document, whose script posts its height and each link pressed (`frameDocument`), and the frame
// component's listener on the parent page (`listenForFrame`), which acts on a post only from its own frame's window and
// records what the browser said of the press when the post arrived.
//
// Every record is made without the check touching the page: an evaluation is run as if by the user (CDP's
// `userGesture`), which itself gives the page a user activation for a few seconds. So the parent keeps each record in
// `window.__sealedRecords`, read once, at the end.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Where a frame stands on the parent page, in CSS pixels, so a press can be aimed with no read of the page. */
export interface Place {
  id: string; // the iframe element's id
  left: number;
  top: number;
  padding: number;
  width: number;
  height: number;
}
export const PLACE: Place = { id: 'sealed-frame', left: 40, top: 120, padding: 20, width: 360, height: 160 };
/** The point of the page that presses a frame's link, which fills the frame's top-left corner. */
export const linkAt = (place: Place) => ({ x: place.left + place.padding + 100, y: place.top + place.padding + 20 });

export interface FrameDocument {
  n: number; // the frame's number in its posts, `{ sealedFrame: n, … }`
  link: string; // the address of its one link
  unasked?: { after: number; open: string }; // a post of an address its script makes with no press, this long after load
}

/**
 * A frame's document. Its script posts `{ sealedFrame: n, height, viewport, hidden }` (its document's height, its own
 * window's `innerHeight`, `document.hidden`) at load and at every resize of its document, takes every press on a
 * link (stops the frame following it, posts `{ sealedFrame: n, open }`), and posts its origin once
 * (`{ sealedFrame: n, report: { origin } }`).
 */
export function frameDocument(doc: FrameDocument): string {
  const settings = JSON.stringify(doc);
  return `<!doctype html>
<meta charset="utf-8">
<style>html, body { margin: 0; } a { position: fixed; left: 0; top: 0; width: 200px; height: 40px; display: block; }</style>
<a id="link" href="${doc.link}">the link</a>
<p style="margin: 70px 0 0">a sealed frame</p>
<script>
(() => {
  const doc = ${settings};
  const tell = (data) => { try { parent.postMessage(Object.assign({ sealedFrame: doc.n }, data), '*'); } catch (error) {} };
  const height = () => tell({ height: document.documentElement.scrollHeight, viewport: innerHeight, hidden: document.hidden });
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (link === null) return;
    event.preventDefault();
    tell({ open: link.href });
  });
  addEventListener('load', () => {
    height();
    new ResizeObserver(height).observe(document.documentElement);
    if (doc.unasked) setTimeout(() => tell({ open: doc.unasked.open }), doc.unasked.after);
    tell({ report: { origin: self.origin } });
  });
})();
</script>
`;
}

/** One post the parent's listener heard, with what the browser said when it arrived. */
export interface FrameRecord {
  at: number;
  frame: string | null; // the id of the iframe whose window posted it; null for any other source
  fromFrame: boolean; // its source was a frame's own window
  data: { sealedFrame?: number; height?: number; viewport?: number; hidden?: boolean; open?: string; report?: { origin: string } };
  isActive: boolean | null; // navigator.userActivation.isActive; null where the engine has no navigator.userActivation
  activeIsFrame: boolean; // the posting frame's element was document.activeElement
  spent: boolean; // that frame had opened a link, and focus had not been seen elsewhere since
  opened: boolean; // the listener opened the address: every check of Y27 passed and `open` was asked for
}

/**
 * The frame component's stand-in, run in the parent page before anything else of the test (Chrome: an init script;
 * Safari: the first script run). With `open`, an address passes as Y27 reads it
 * (from the frame's own window; `http:` or `https:`; not a loopback, `.localhost` or IP-literal host, the cut of the
 * local test M6 makes with `isLocalAddress`; a live activation; the frame the active element; and the frame not spent
 * since its last open, which focus elsewhere in the page clears) and is opened as a new tab with no opener and
 * no referrer.
 */
export function listenForFrame(open: boolean): void {
  if (window.top !== window) return; // an init script runs in every frame: the parent's alone
  const records: FrameRecord[] = [];
  (window as unknown as { __sealedRecords: FrameRecord[] }).__sealedRecords = records;
  const spent = new Set<HTMLIFrameElement>();
  addEventListener('focusin', (event) => {
    for (const element of [...spent]) if (event.target !== element) spent.delete(element);
  });
  addEventListener('message', (event: MessageEvent) => {
    const element = Array.from(document.querySelectorAll('iframe')).find((each) => each.contentWindow === event.source) ?? null;
    const data = (event.data ?? {}) as FrameRecord['data'];
    const activation = (navigator as { userActivation?: { isActive: boolean } }).userActivation;
    const record: FrameRecord = { at: Date.now(), frame: element?.id ?? null, fromFrame: element !== null, data, isActive: activation ? activation.isActive : null, activeIsFrame: element !== null && document.activeElement === element, spent: element !== null && spent.has(element), opened: false };
    if (open && element !== null && typeof data.open === 'string') {
      let url: URL | null;
      try {
        url = new URL(data.open);
      } catch {
        url = null;
      }
      const host = url?.hostname ?? '';
      const local = host === 'localhost' || host.endsWith('.localhost') || /^[\d.]+$/.test(host) || host.startsWith('[');
      if (url !== null && (url.protocol === 'https:' || url.protocol === 'http:') && !local && record.isActive === true && record.activeIsFrame && !record.spent) {
        spent.add(element);
        record.opened = true;
        window.open(url.href, '_blank', 'noopener,noreferrer');
      }
    }
    records.push(record);
  });
}

/**
 * Run in the paired page: mints a ticket for `document` with the page's own credential, and frames its address as M6's
 * component will (`sandbox="allow-scripts"`, no referrer), in a container at PLACE. Answers the frame's address.
 */
export async function mintAndFrame({ document: html, credential, place }: { document: string; credential: string | null; place: Place }): Promise<string> {
  const stored = credential ?? (JSON.parse(localStorage.getItem('maws.sheet.credential') ?? 'null') as { credential: string } | null)?.credential;
  if (!stored) throw new Error('this page is not paired');
  const minted = await fetch('/api/frames', { method: 'POST', headers: { Authorization: `Bearer ${stored}` }, body: html });
  if (minted.status !== 200) throw new Error(`the mint answered ${minted.status}`);
  const { url } = (await minted.json()) as { url: string };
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

/** A server of the rig's on loopback, its every request recorded by path. */
export interface RigServer {
  port: number;
  paths: string[];
  close(): Promise<void>;
}
/** The rig's https server, with the certificate it serves (PEM), so a harness can trust that certificate alone. */
export interface RigHttpsServer extends RigServer {
  cert: string;
}

// Answers `ok` to anything, readable from any origin (a sealed frame's is opaque: its requests say `null`)
const answerOk = (paths: string[]) => (req: IncomingMessage, res: ServerResponse) => {
  paths.push(new URL(req.url ?? '/', 'http://rig').pathname);
  res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' }).end('ok');
};

/** The rig's server over plain HTTP, on 127.0.0.1. */
export async function httpServer(): Promise<RigServer> {
  const paths: string[] = [];
  const server = createHttpServer(answerOk(paths));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { port: (server.address() as AddressInfo).port, paths, close: () => new Promise<void>((done) => (server.closeAllConnections(), server.close(() => done()))) };
}

/**
 * The rig's server over HTTPS, on 127.0.0.1, with a certificate for `name` made now by `openssl` (on the gate's Linux
 * and on macOS alike). No browser trusts it: the suite's browser is told to accept it (Playwright's `ignoreHTTPSErrors`),
 * and the browser is told that `name` is 127.0.0.1 (`--host-resolver-rules`).
 */
export async function httpsServer(name: string): Promise<RigHttpsServer> {
  const dir = mkdtempSync(join(tmpdir(), 'sealed-frame-tls-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '2', '-subj', `/CN=${name}`, '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
    const paths: string[] = [];
    const cert = readFileSync(join(dir, 'cert.pem'), 'utf8');
    const server = createHttpsServer({ key: readFileSync(join(dir, 'key.pem')), cert }, answerOk(paths));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return { port: (server.address() as AddressInfo).port, paths, cert, close: () => new Promise<void>((done) => (server.closeAllConnections(), server.close(() => done()))) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
