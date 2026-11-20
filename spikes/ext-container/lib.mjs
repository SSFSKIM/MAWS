// Shared pieces of the ext-container spike's Electron main: the two privileged schemes and their handler, the
// footprint reader (as test/support/daemon-idle.ts reads it), statistics, windows that never take focus, and the
// RESULT line every suite prints. Findings only, never product code.
import { BrowserWindow, protocol, screen, session } from 'electron';
import { execFileSync } from 'node:child_process';
import { constants, existsSync, readFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { appPage, hostPage, WORKER_JS } from './pages.mjs';

export const here = dirname(fileURLToPath(import.meta.url));
export const scratch = join(here, 'scratch');
export const APP_SCHEME = 'ext-app'; // ext-app://<appid>/...: one origin per app
export const HOST_SCHEME = 'maws-host'; // the host page on a privileged scheme (only to give it COOP/COEP headers)
export const PRELOAD = join(here, 'preload.cjs');

// Before ready, once: both schemes standard and secure (an origin per host name, a secure context), fetch and CORS on
// (the bridge's fetch leg, a worker script), streamed (media).
export function registerSchemes() {
  const privileges = { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true };
  protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges }, { scheme: HOST_SCHEME, privileges }]);
}

export const ranges = []; // every Range header the handler answered, with the status
const threeDir = join(scratch, 'deps/node_modules/three/build');
const COI = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'cross-origin' };

// One handler for both schemes. `?coi=1` on a page adds COOP, COEP and CORP; every answer carries CORP cross-origin
// and ACAO * so a COEP page may load it and an opaque-origin frame may fetch it.
export function handler(request) {
  const url = new URL(request.url);
  const base = { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'no-store' };
  const coi = url.searchParams.get('coi') === '1' ? COI : {};
  if (url.protocol === `${HOST_SCHEME}:` && url.pathname === '/index.html') return new Response(appPage(url.hostname, url.searchParams), { headers: { ...base, 'Content-Type': 'text/html' } }); // an app page on the host's own origin (the same-process case)
  if (url.protocol === `${HOST_SCHEME}:`) return new Response(hostPage(), { headers: { ...base, ...coi, 'Content-Type': 'text/html' } });
  const path = url.pathname;
  if (path === '/index.html') return new Response(appPage(url.hostname, url.searchParams), { headers: { ...base, ...coi, 'Content-Type': 'text/html' } });
  if (path === '/worker.js') return new Response(WORKER_JS, { headers: { ...base, ...coi, 'Content-Type': 'text/javascript' } });
  if (path === '/three.module.js' || path === '/three.core.js') return new Response(readFileSync(join(threeDir, path.slice(1))), { headers: { ...base, 'Content-Type': 'text/javascript' } });
  if (path === '/bytes') return new Response(new Uint8Array(Number(url.searchParams.get('n'))), { headers: { ...base, 'Content-Type': 'application/octet-stream' } });
  if (path.startsWith('/media/')) return serveFile(join(scratch, 'media', path.slice(7)), request, base);
  return new Response('not found', { status: 404, headers: base });
}

// A file with single-range 206 answers, as src/main/artifacts/scheme-handler.ts serves one.
async function serveFile(file, request, base) {
  if (!existsSync(file)) return new Response('not found', { status: 404, headers: base });
  const fh = await open(file, constants.O_RDONLY);
  const size = (await fh.stat()).size;
  const header = request.headers.get('Range');
  const m = header && /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  let start = 0, end = size - 1, status = 200;
  if (m && !(m[1] === '' && m[2] === '')) {
    if (m[1] === '') start = Math.max(0, size - Number(m[2]));
    else { start = Number(m[1]); if (m[2] !== '') end = Math.min(Number(m[2]), size - 1); }
    if (start >= size) { await fh.close(); ranges.push({ header, status: 416 }); return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } }); }
    status = 206;
  }
  ranges.push({ header, status, start, end, size });
  const headers = { ...base, 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1) };
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  return new Response(Readable.toWeb(fh.createReadStream({ start, end })), { status, headers });
}

export function serveOn(ses) {
  for (const s of [APP_SCHEME, HOST_SCHEME]) if (!ses.protocol.isProtocolHandled(s)) ses.protocol.handle(s, handler);
}

// Permission requests and checks, recorded with the requesting origin; everything is denied (nothing here may go
// fullscreen, lock the pointer or touch the owner's clipboard).
export const permissions = [];
export const grant = new Set(); // permissions a suite chooses to grant (fullscreen, under disableHtmlFullscreenWindowResize)
export function recordPermissions(ses) {
  ses.setPermissionRequestHandler((wc, permission, cb, details) => { permissions.push({ kind: 'request', permission, origin: details?.requestingUrl ?? details?.securityOrigin, frame: details?.isMainFrame === false ? 'sub' : 'main', granted: grant.has(permission) }); cb(grant.has(permission)); });
  ses.setPermissionCheckHandler((wc, permission, origin) => { if (/clipboard|fullscreen|pointer/i.test(permission)) permissions.push({ kind: 'check', permission, origin }); return false; });
}

// A window that never takes focus: hidden, or shown inactive in the bottom-left corner of the work area, ignoring the
// mouse. backgroundThrottling off for the host page, as the brief asks for a measured page.
export function hostWindow({ visible = false, width = 960, height = 600, preload = true, offscreen = false } = {}) {
  const area = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    show: false, width, height, x: area.x + 8, y: area.y + area.height - height - 8, focusable: false, skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false, disableHtmlFullscreenWindowResize: true, ...(offscreen && { offscreen: true }), ...(preload && { preload: PRELOAD }) },
  });
  if (visible) { win.showInactive(); win.setIgnoreMouseEvents(true); }
  return win;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const load1 = () => +loadavg()[0].toFixed(1);
export function stats(xs) {
  if (!xs.length) return { n: 0 };
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), max: +s[s.length - 1].toFixed(2), mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2) };
}
export function result(row, data) { console.log(`RESULT ${JSON.stringify({ row, load1: load1(), ...data })}`); }

// test/support/daemon-idle.ts's reader: ri_phys_footprint, resident size and CPU time (user + system, ns) per pid, by
// proc_pid_rusage.
const READER = `
import ctypes, sys
libproc = ctypes.CDLL('/usr/lib/libproc.dylib', use_errno=True)
libc = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
class Timebase(ctypes.Structure): _fields_ = [('numer', ctypes.c_uint32), ('denom', ctypes.c_uint32)]
tb = Timebase(); libc.mach_timebase_info(ctypes.byref(tb))
for pid in sys.argv[1:]:
    info = (ctypes.c_uint64 * 12)()
    if libproc.proc_pid_rusage(int(pid), 0, info) == 0: print(pid, info[9], info[8], (info[2] + info[3]) * tb.numer // tb.denom)
    else: print(pid, 'errno', ctypes.get_errno())
`;
export function footprints(pids) {
  const out = execFileSync('python3', ['-c', READER, ...pids.map(String)], { encoding: 'utf8' });
  const map = new Map();
  for (const line of out.trim().split('\n')) { const [pid, fp, rss, cpuNs] = line.split(' '); if (fp !== 'errno') map.set(Number(pid), { footprintMB: Number(fp) / 2 ** 20, residentMB: Number(rss) / 2 ** 20, cpuNs: Number(cpuNs) }); }
  return map;
}

// Every process of this app, by type, with getAppMetrics' working set and private bytes and the footprint.
export function memory(app) {
  const metrics = app.getAppMetrics();
  const fps = footprints(metrics.map((m) => m.pid));
  const procs = metrics.map((m) => ({ pid: m.pid, type: m.type, name: m.name ?? m.serviceName, workingSetMB: +(m.memory.workingSetSize / 1024).toFixed(1), privateMB: m.memory.privateBytes ? +(m.memory.privateBytes / 1024).toFixed(1) : undefined, footprintMB: +(fps.get(m.pid)?.footprintMB ?? 0).toFixed(1), cpu: +m.cpu.percentCPUUsage.toFixed(1) }));
  const sum = (k, f = () => true) => +procs.filter(f).reduce((a, p) => a + (p[k] ?? 0), 0).toFixed(1);
  return { procs, totalFootprintMB: sum('footprintMB'), totalWorkingSetMB: sum('workingSetMB'), rendererFootprintMB: sum('footprintMB', (p) => p.type === 'Tab'), gpuFootprintMB: sum('footprintMB', (p) => p.type === 'GPU') };
}

export function frameByName(wc, name) { return wc.mainFrame.framesInSubtree.find((f) => { try { return f.name === name; } catch { return false; } }); } // a dead frame's process throws on access
export async function waitFor(fn, ms = 15000, step = 50) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(step); }
}
export function partitionSession(name) { const s = session.fromPartition(name); serveOn(s); recordPermissions(s); return s; }
