// The sealed frame in a real browser (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// §33, Y27, M3's Proves): what the browser suite (sealed-frame.spec.ts), the Mac check of Chrome and Safari
// (sealed-frame-browsers.rig.ts) and the app's own witnesses (e2e/lane-a.spec.ts, M4) share. No page of the bundle frames anything before B7's M6, so the specs stand in for
// the two parts M6 builds: the frame's document, whose script reports what it could reach and posts its height and each
// link pressed (`frameDocument`), and the frame component's listener on the parent page (`listenForFrame`), which acts on
// a post only from its own frame's window and records what the browser said of the press when the post arrived.
//
// Every record crosses to Node without the spec touching the page while it is made: a Playwright evaluation is run as
// if by the user (CDP's `userGesture`), which itself gives the page a user activation for a few seconds. So the parent
// writes each record to its console (the browser suite reads it from there) and keeps it in `window.__sealedRecords`
// (read once, at the end, where no console can be read: Safari through safaridriver).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The marker each of the parent's console records starts with. */
export const RECORD = 'sealed-frame-record ';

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
/** A second frame's place, below the first. */
export const SECOND_PLACE: Place = { ...PLACE, id: 'sealed-frame-2', top: 360 };
/** The point of the page that presses a frame's link, which fills the frame's top-left corner. */
export const linkAt = (place: Place) => ({ x: place.left + place.padding + 100, y: place.top + place.padding + 20 });
/** A point inside a frame that is no link: its text, which starts 70 px down the frame. */
export const textAt = (place: Place) => ({ x: place.left + place.padding + 20, y: place.top + place.padding + 78 });
/** A point of the parent page outside a frame: the frame's container, which holds no control. */
export const outsideAt = (place: Place) => ({ x: place.left + 8, y: place.top + 8 });

export interface FrameDocument {
  n: number; // the frame's number in its posts, `{ sealedFrame: n, … }`
  link: string; // the address of its one link
  // what it tries at load and reports; none: it tries nothing. Its form is aimed at `<https>/form`, which the rig's server
  // would record if the frame could submit it. `page`: the surface's own origin, whose `/api/tasks` it fetches; `local`:
  // a local address of the rig's https server, which it fetches at `/local` (the app's filter refuses it); `transport`: an
  // https address it opens a WebTransport session to, reporting whether the API exists and how the session's `ready` ended;
  // `childTransport`: the same from a `srcdoc` frame it makes inside itself (a fresh global under its policy), reported
  // as `childWebTransportApi`, `childWebTransport` and `childOrigin`
  tries?: { page?: string; https: string; http: string; local?: string; transport?: string; childTransport?: string };
  unasked?: { after: number; open: string }; // a post of an address its script makes with no press, this long after load
  onBlur?: string; // where each blur of its window posts an address, `<onBlur>/blur-<k>`: a post just after a press outside it
  burst?: true; // a press on its link posts the address twice: a burst of posts after one press
}

/**
 * A frame's document. Its script posts `{ sealedFrame: n, height, viewport, hidden }` (its document's height, its own
 * window's `innerHeight`, `document.hidden`) at load and at every resize of its document, takes every press on a
 * link (stops the frame following it, posts `{ sealedFrame: n, open }`), and with `tries` reports, in a post of its
 * own `{ sealedFrame: n, report }` and in `window.__report`, what each try did and what the content policy refused.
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
  const report = {};
  window.__report = report;
  const violations = [];
  document.addEventListener('securitypolicyviolation', (event) => violations.push(event.effectiveDirective + ' ' + event.blockedURI));
  const attempt = (name, run) => { try { const value = run(); report[name] = value === undefined ? 'ran' : 'gave ' + String(value); } catch (error) { report[name] = 'refused: ' + error.name; } };
  const fetched = async (name, url) => { try { const answer = await fetch(url); report[name] = 'answered ' + answer.status + ' ' + (await answer.text()); } catch (error) { report[name] = 'failed: ' + error.name; } };
  const height = () => tell({ height: document.documentElement.scrollHeight, viewport: innerHeight, hidden: document.hidden });
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (link === null) return;
    event.preventDefault();
    tell({ open: link.href });
    if (doc.burst) tell({ open: link.href });
  });
  let blurs = 0;
  if (doc.onBlur) addEventListener('blur', () => { blurs += 1; tell({ open: doc.onBlur + '/blur-' + blurs }); });
  addEventListener('load', async () => {
    height();
    new ResizeObserver(height).observe(document.documentElement);
    if (doc.unasked) setTimeout(() => tell({ open: doc.unasked.open }), doc.unasked.after);
    report.origin = self.origin;
    if (doc.tries) {
      const { page, https, http, local, transport, childTransport } = doc.tries;
      attempt('parentDocument', () => parent.document.title);
      attempt('appBridge', () => typeof window.maws); // the app's preload global, which a frame must not have
      attempt('topLocationRead', () => top.location.href);
      attempt('localStorage', () => localStorage.length);
      attempt('sessionStorage', () => sessionStorage.length);
      attempt('cookie', () => document.cookie);
      attempt('windowOpen', () => (window.open(https + '/popup') === null ? 'null' : 'a window'));
      attempt('formSubmit', () => {
        const form = document.createElement('form');
        form.method = 'post';
        form.action = https + '/form';
        document.body.append(form);
        form.submit();
      });
      if (page) await fetched('pageTasks', page + '/api/tasks');
      await fetched('frameHostTasks', '/api/tasks');
      await fetched('https', https + '/ok');
      await fetched('http', http + '/ok');
      if (local) await fetched('local', local + '/local');
      if (transport) {
        report.webTransportApi = typeof WebTransport;
        if (typeof WebTransport === 'function') {
          try {
            const session = new WebTransport(transport);
            const settled = session.ready.then(() => 'ready', (error) => 'rejected: ' + error.name + (error.source ? ' ' + error.source : ''));
            report.webTransport = await Promise.race([settled, new Promise((done) => setTimeout(() => done('pending'), 5000))]);
            try { session.close(); } catch (error) {}
          } catch (error) {
            report.webTransport = 'refused: ' + error.name;
          }
        }
      }
      if (childTransport) {
        const child = document.createElement('iframe');
        const heard = new Promise((done) => {
          addEventListener('message', (event) => { if (event.source === child.contentWindow && event.data && event.data.childTransport) done(event.data.childTransport); });
          setTimeout(() => done({ api: 'no answer', outcome: 'no answer', origin: 'no answer' }), 9000);
        });
        const script = '(async () => { const r = { api: typeof WebTransport, origin: self.origin }; if (r.api === "function") { try { const s = new WebTransport(' + JSON.stringify(childTransport) + '); r.outcome = await Promise.race([s.ready.then(() => "ready", (e) => "rejected: " + e.name + (e.source ? " " + e.source : "")), new Promise((d) => setTimeout(() => d("pending"), 5000))]); try { s.close(); } catch (e) {} } catch (e) { r.outcome = "refused: " + e.name; } } parent.postMessage({ childTransport: r }, "*"); })();';
        child.srcdoc = '<scr' + 'ipt>' + script + '</scr' + 'ipt>';
        document.body.append(child);
        const answer = await heard;
        report.childWebTransportApi = answer.api;
        report.childWebTransport = answer.outcome;
        report.childOrigin = answer.origin;
      }
      attempt('topNavigate', () => { top.location.href = https + '/top'; });
      await new Promise((done) => setTimeout(done, 300));
    }
    report.violations = violations;
    report.done = true;
    tell({ report });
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
  data: { sealedFrame?: number; height?: number; viewport?: number; hidden?: boolean; open?: string; report?: Record<string, unknown> };
  isActive: boolean | null; // navigator.userActivation.isActive; null where the engine has no navigator.userActivation
  activeIsFrame: boolean; // the posting frame's element was document.activeElement
  spent: boolean; // that frame had opened a link, and focus had not been seen elsewhere since
  opened: boolean; // the listener opened the address: every check of Y27 passed and `open` was asked for
}

/**
 * The frame component's stand-in, run in the parent page before anything else of the test (Chrome: an init script;
 * Safari: the first script run; the app: the one evaluation that frames). With `open`, an address passes as Y27 reads it
 * (from the frame's own window; `http:` or `https:`; not a loopback, `.localhost` or IP-literal host, the cut of the
 * local test M6 makes with `isLocalAddress`; a live activation; the frame the active element; and the frame not spent
 * since its last open, which focus elsewhere in the page clears) and is opened: `true`, as a new tab with no opener and
 * no referrer; `'maws'`, in the app, by the app's open-link path (`layout.openExternal`), as the board's host opens one.
 */
export function listenForFrame(open: boolean | 'maws'): void {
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
        if (open === 'maws') void (window as unknown as { maws: { invoke(name: string, input: unknown): Promise<unknown> } }).maws.invoke('layout.openExternal', { url: url.href });
        else window.open(url.href, '_blank', 'noopener,noreferrer');
      }
    }
    records.push(record);
    console.log(`sealed-frame-record ${JSON.stringify(record)}`); // RECORD, written out: this function runs in the page
  });
}

/**
 * Each record the parent's listener writes to its console, and a wait for the first that passes `check`, made with no
 * evaluation in the page (an evaluation would give the page a user activation of its own).
 */
export function recordsOf(page: Page): { all: FrameRecord[]; next(check: (record: FrameRecord) => boolean, ms?: number): Promise<FrameRecord> } {
  const all: FrameRecord[] = [];
  const waiters: (() => void)[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (!text.startsWith(RECORD)) return;
    all.push(JSON.parse(text.slice(RECORD.length)) as FrameRecord);
    for (const wake of waiters.splice(0)) wake();
  });
  return {
    all,
    async next(check, ms = 20_000) {
      const end = Date.now() + ms;
      for (;;) {
        const found = all.find(check);
        if (found) return found;
        if (Date.now() > end) throw new Error(`no such record in ${ms} ms; heard: ${JSON.stringify(all)}`);
        await new Promise<void>((wake) => {
          waiters.push(wake);
          setTimeout(wake, 200);
        });
      }
    },
  };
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
