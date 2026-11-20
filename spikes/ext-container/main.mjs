// The ext-container spike's Electron main: one suite per launch, each printing RESULT lines (run.mjs collects them).
//   electron spikes/ext-container --suite=<iso|caps|blast|cost|bridge|overlay> [--shape=iframe|wcv] [--out=<dir>]
// Windows never take focus: hidden where the check works, else shown inactive in the bottom-left corner, ignoring the
// mouse. Every timing is indicative (the Mac is loaded); each RESULT line carries the 1-minute load.
import { app, clipboard, nativeImage, session, WebContentsView, MessageChannelMain } from 'electron';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostPage } from './pages.mjs';
import { footprints, frameByName, grant, here, hostWindow, load1, memory, partitionSession, permissions, PRELOAD, ranges, recordPermissions, registerSchemes, result, scratch, serveOn, sleep, stats, waitFor } from './lib.mjs';

const argv = Object.fromEntries(process.argv.filter((a) => a.startsWith('--') && a.includes('=')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=')]; }));
const suite = argv.suite;
const out = argv.out || join(here, 'runs', 'adhoc');
mkdirSync(out, { recursive: true });
const profile = join(scratch, 'profiles', `${suite}-${argv.shape || 'x'}-${process.versions.electron}`);
rmSync(profile, { recursive: true, force: true });
app.setPath('userData', profile);
registerSchemes();
if (argv.features) app.commandLine.appendSwitch('enable-features', argv.features);
for (const sw of (argv.switches || '').split(',').filter(Boolean)) app.commandLine.appendSwitch(sw);

const hostFile = join(scratch, 'host.html');
writeFileSync(hostFile, hostPage());
const APP = (id, kind = 'trivial', extra = '') => `ext-app://${id}/index.html?kind=${kind}${extra}`;
const SANDBOX = { opaque: 'allow-scripts allow-pointer-lock', origin: 'allow-scripts allow-same-origin allow-pointer-lock', none: null };
const ALLOW = 'fullscreen; clipboard-read; clipboard-write; cross-origin-isolated';
const withTimeout = (p, ms, label = 'timeout') => Promise.race([p, sleep(ms).then(() => label)]);
const js = (target, code, gesture = false, ms = 30000) => withTimeout(Promise.resolve(target.executeJavaScript(code, gesture)).catch((e) => `error: ${e.message}`), ms, `timeout ${ms} ms`);

async function hostIn(win, kind = 'file') {
  if (kind === 'file') await win.loadFile(hostFile);
  else await win.loadURL(`maws-host://host/host.html${kind === 'coi' ? '?coi=1' : ''}`);
  return win;
}
async function mount(win, id, src, o = {}) {
  const r = await js(win.webContents, `H.mount(${JSON.stringify(id)}, ${JSON.stringify(src)}, ${JSON.stringify(o)})`);
  const frame = await waitFor(() => frameByName(win.webContents, id), 5000);
  await waitFor(async () => frame && (await js(frame, 'typeof A', false, 2000)) === 'object', 10000);
  return { frame, ...r };
}
function appView(win, id, { partition = `persist:app-${id}`, bounds = { x: 0, y: 0, width: 420, height: 300 }, throttle = true, attach = true } = {}) {
  partitionSession(partition);
  const view = new WebContentsView({ webPreferences: { partition, sandbox: true, contextIsolation: true, preload: PRELOAD, backgroundThrottling: throttle, disableHtmlFullscreenWindowResize: true } });
  if (attach) win.contentView.addChildView(view);
  view.setBounds(bounds);
  return view;
}
async function loadView(view, url) {
  await view.webContents.loadURL(url);
  await waitFor(async () => (await js(view.webContents, 'typeof A', false, 2000)) === 'object', 10000);
  return view;
}
const procOf = (f) => ({ pid: f.osProcessId, rph: f.processId, origin: f.origin, url: f.url.replace(/\?.*/, '') });

// ---- Q1: process isolation ------------------------------------------------------------------------------------------
async function iso() {
  for (const hostKind of ['file', 'maws-host']) {
    const win = await hostIn(hostWindow(), hostKind);
    const host = win.webContents.mainFrame;
    const cases = [['a1', 'a', 'opaque'], ['a2', 'a', 'opaque'], ['b1', 'b', 'opaque'], ['c1', 'c', 'origin'], ['c2', 'c', 'origin'], ['d1', 'd', 'origin'], ['e1', 'e', 'none'], ['e2', 'e', 'none'], ['a3', 'a', 'origin']];
    const frames = {};
    for (const [name, id, sb] of cases) { const { frame } = await mount(win, name, APP(id), { sandbox: SANDBOX[sb] }); frames[name] = { sandbox: sb, ...procOf(frame) }; }
    const types = Object.fromEntries(app.getAppMetrics().map((m) => [m.pid, m.type]));
    for (const f of Object.values(frames)) f.type = types[f.pid];
    result('iso.iframe', { host: hostKind, hostPid: host.osProcessId, hostOrigin: host.origin, frames, rendererCount: app.getAppMetrics().filter((m) => m.type === 'Tab').length });
    win.destroy();
  }
  // The same app twice in two host windows.
  const w1 = await hostIn(hostWindow()), w2 = await hostIn(hostWindow());
  const f1 = (await mount(w1, 'x', APP('c'), { sandbox: SANDBOX.origin })).frame, f2 = (await mount(w2, 'x', APP('c'), { sandbox: SANDBOX.origin })).frame;
  const g1 = (await mount(w1, 'y', APP('a'), { sandbox: SANDBOX.opaque })).frame, g2 = (await mount(w2, 'y', APP('a'), { sandbox: SANDBOX.opaque })).frame;
  result('iso.iframe.twoWindows', { originApp: [f1.osProcessId, f2.osProcessId], opaqueApp: [g1.osProcessId, g2.osProcessId], hosts: [w1.webContents.getOSProcessId(), w2.webContents.getOSProcessId()] });
  w1.destroy(); w2.destroy();
  // WebContentsView per app.
  const win = await hostIn(hostWindow());
  const va1 = await loadView(appView(win, 'a'), APP('a'));
  const va2 = await loadView(appView(win, 'a'), APP('a')); // same app, same partition, second view
  const vb = await loadView(appView(win, 'b'), APP('b'));
  const va3 = await loadView(appView(win, 'a', { partition: 'persist:app-a-2' }), APP('a'));
  result('iso.wcv', { host: win.webContents.getOSProcessId(), appA: va1.webContents.getOSProcessId(), appAsecondView: va2.webContents.getOSProcessId(), appB: vb.webContents.getOSProcessId(), appAotherPartition: va3.webContents.getOSProcessId() });
  win.destroy();
}

// ---- Q3/Q4: capabilities --------------------------------------------------------------------------------------------
async function gestures(target, wc, win) {
  const events = [];
  for (const ev of ['enter-html-full-screen', 'leave-html-full-screen']) wc.on(ev, () => events.push(ev));
  const before = permissions.length;
  // granted first: the window must not resize or go fullscreen (disableHtmlFullscreenWindowResize on the webContents)
  grant.add('fullscreen');
  const fsGranted = await js(target, 'A.fs()', true, 5000);
  await sleep(300);
  const fsState = { windowFullScreen: win.isFullScreen(), windowVisible: win.isVisible(), windowBounds: win.getBounds(), inPage: await js(target, '!!document.fullscreenElement', false, 3000) };
  const fsExit = await js(target, 'A.fsExit()', false, 3000);
  grant.delete('fullscreen');
  await sleep(300);
  const fsDenied = await js(target, 'A.fs()', true, 5000);
  const pl = await js(target, 'A.pl()', true, 8000);
  const clipR = await js(target, 'A.clipR()', true, 5000);
  const drop = await js(target, 'A.drop()', true, 3000);
  return { fullscreenDenied: fsDenied, fullscreenGranted: fsGranted, fsState, fsExit, pointerLock: pl, clipboardRead: clipR, drop, events, permissions: permissions.slice(before) };
}
// The focus-bound ones (clipboard, pointer lock) in a hidden unfocusable window whose webContents takes focus without
// the OS's: clipboard write only when the owner's clipboard holds plain text alone, which is put back after.
async function focused(make) {
  const win = hostWindow({ preload: false, offscreen: argv.osr === '1' });
  await hostIn(win);
  const { target, focus } = await make(win);
  (focus ?? (() => win.webContents.focus()))();
  await js(target, `(() => { const i = document.createElement('input'); i.id = 'inp'; document.body.prepend(i); i.focus(); return 1; })()`);
  const before = permissions.length;
  const textOnly = !['public.png', 'public.tiff', 'public.html', 'public.rtf', 'public.file-url', 'image/png', 'text/html', 'text/rtf'].some((f) => clipboard.has(f)); // Electron 44's main clipboard: clear, has, readText, writeText, read, write
  const r = { focus: await js(target, 'document.hasFocus()'), clipboardRead: await js(target, 'A.clipR()', true, 5000), pointerLock: await js(target, 'A.pl()', true, 5000) };
  if (textOnly) { const saved = clipboard.readText(); r.clipboardWrite = await js(target, 'A.clipW()', true, 5000); r.clipboardHeld = clipboard.readText() === 'ext-container spike'; clipboard.writeText(saved); }
  else r.clipboardWrite = 'not tried (the owner clipboard holds more than plain text)';
  r.permissions = permissions.slice(before);
  win.destroy();
  return r;
}

async function caps() {
  const shape = argv.shape || 'iframe';
  if (shape === 'iframe') {
    const variants = [
      ['opaque', 'file', SANDBOX.opaque, ''], ['origin', 'file', SANDBOX.origin, ''],
      ['opaque+coi app only', 'file', SANDBOX.opaque, '&coi=1'], ['origin+coi app only', 'file', SANDBOX.origin, '&coi=1'],
      ['opaque+coi host+app', 'coi', SANDBOX.opaque, '&coi=1'], ['origin+coi host+app', 'coi', SANDBOX.origin, '&coi=1'],
    ];
    for (const [label, hostKind, sandbox, extra] of variants) {
      const win = await hostIn(hostWindow({ preload: false }), hostKind);
      win.webContents.on('enter-html-full-screen', () => {});
      const hostCOI = await js(win.webContents, 'self.crossOriginIsolated');
      const { frame } = await mount(win, 'p', APP('a', 'probe', extra), { sandbox, allow: ALLOW });
      const c = await js(frame, 'A.caps()', false, 60000);
      const extraRows = label.includes('coi') ? {} : await gestures(frame, win.webContents, win);
      result(`caps.iframe.${label}`, { hostCrossOriginIsolated: hostCOI, caps: c, ...extraRows });
      win.destroy();
    }
    // Storage per app origin: a writes, b reads, a again; under the opaque sandbox too.
    for (const sbx of ['origin', 'opaque']) {
      const win = await hostIn(hostWindow({ preload: false }));
      const seq = [];
      for (const [name, id] of [['s1', 'a'], ['s2', 'b'], ['s3', 'a']]) {
        const { frame } = await mount(win, name, APP(id, 'probe'), { sandbox: SANDBOX[sbx] });
        const c = await js(frame, 'A.caps()', false, 60000);
        seq.push({ app: id, idb: c.idb, opfs: c.opfs, localStorage: c.localStorage });
        await js(win.webContents, `H.unmount('${name}')`);
      }
      result(`caps.iframe.storage.${sbx}`, { seq });
      win.destroy();
    }
    for (const sbx of ['origin', 'opaque']) result(`caps.iframe.focused.${sbx}`, await focused(async (win) => ({ target: (await mount(win, 'f', APP('a', 'probe'), { sandbox: SANDBOX[sbx], allow: ALLOW })).frame })));
    // Video across the 3 GB file, served with 206 ranges.
    for (const sbx of ['opaque', 'origin']) {
      ranges.length = 0;
      const win = await hostIn(hostWindow({ visible: true, width: 700, height: 460 }));
      const { frame } = await mount(win, 'v', APP('a', 'video'), { sandbox: SANDBOX[sbx], style: 'width:640px;height:360px;border:0' });
      const v = await js(frame, 'A.video()', false, 90000);
      result(`caps.iframe.video.${sbx}`, { video: v, ranges: summarizeRanges() });
      win.destroy();
    }
  } else {
    for (const [label, extra] of [['plain', ''], ['coi', '&coi=1']]) {
      const win = await hostIn(hostWindow({ preload: false }));
      const view = await loadView(appView(win, 'a', { partition: `persist:app-a-${label}` }), APP('a', 'probe', extra));
      const c = await js(view.webContents, 'A.caps()', false, 60000);
      const extraRows = label === 'coi' ? {} : await gestures(view.webContents, view.webContents, win);
      result(`caps.wcv.${label}`, { caps: c, ...extraRows });
      win.destroy();
    }
    const win = await hostIn(hostWindow({ preload: false }));
    const seq = [];
    for (const id of ['a', 'b', 'a']) {
      const view = await loadView(appView(win, id), APP(id, 'probe'));
      const c = await js(view.webContents, 'A.caps()', false, 60000);
      seq.push({ app: id, idb: c.idb, opfs: c.opfs });
      win.contentView.removeChildView(view); view.webContents.close();
    }
    result('caps.wcv.storage', { seq });
    result('caps.wcv.focused', await focused(async (w) => { const v = await loadView(appView(w, 'a', { partition: 'persist:app-a-focus' }), APP('a', 'probe')); return { target: v.webContents, focus: () => v.webContents.focus() }; }));
    win.destroy();
    ranges.length = 0;
    const w2 = await hostIn(hostWindow({ visible: true, width: 700, height: 460 }));
    const view = await loadView(appView(w2, 'a', { bounds: { x: 0, y: 30, width: 640, height: 360 } }), APP('a', 'video'));
    const v = await js(view.webContents, 'A.video()', false, 90000);
    result('caps.wcv.video', { video: v, ranges: summarizeRanges() });
    w2.destroy();
  }
}
function summarizeRanges() {
  return { requests: ranges.length, statuses: [...new Set(ranges.map((r) => r.status))], firstFew: ranges.slice(0, 6).map((r) => `${r.header ?? '(none)'} -> ${r.status}`), maxStartGB: +(Math.max(0, ...ranges.map((r) => r.start ?? 0)) / 2 ** 30).toFixed(2) };
}

// ---- Q2: blast radius -----------------------------------------------------------------------------------------------
// The host's frame rate and responsiveness while one app misbehaves, in the iframe shape or beside a WebContentsView.
async function hostProbe(win, ms = 4000) {
  const rtts = [];
  let on = true;
  const pinger = (async () => { while (on) { const t = performance.now(); await js(win.webContents, '1', false, 5000); rtts.push(performance.now() - t); await sleep(100); } })();
  const s = await js(win.webContents, `H.sample(${ms})`, false, ms + 20000);
  on = false; await pinger;
  return { ...s, mainToHostRtt: stats(rtts) };
}
async function blast() {
  const shape = argv.shape || 'iframe';
  const gone = [];
  app.on('child-process-gone', (e, d) => gone.push({ event: 'child-process-gone', type: d.type, reason: d.reason, name: d.name }));
  app.on('render-process-gone', (e, wc, d) => gone.push({ event: 'app render-process-gone', isHost: wc === win?.webContents, reason: d.reason }));
  var win = await hostIn(hostWindow({ visible: true, width: 1000, height: 560 }));
  win.webContents.on('render-process-gone', (e, d) => gone.push({ host: true, reason: d.reason }));
  const style = 'width:600px;height:500px;border:0;position:absolute;left:390px;top:0';
  let current = null;
  const open = async (kind, id) => {
    if (shape === 'iframe') { const { frame } = await mount(win, id, APP(id, kind), { sandbox: SANDBOX.origin, style }); return { target: frame, pid: () => frame.osProcessId, close: () => js(win.webContents, `H.unmount('${id}')`) }; }
    const view = await loadView(appView(win, id, { bounds: { x: 390, y: 24, width: 600, height: 500 }, throttle: false }), APP(id, kind));
    view.webContents.on('render-process-gone', (e, d) => gone.push({ app: id, reason: d.reason }));
    return { target: view.webContents, view, pid: () => view.webContents.getOSProcessId(), close: () => { win.contentView.removeChildView(view); view.webContents.close(); } };
  };
  result(`blast.${shape}.baseline`, await hostProbe(win));
  // heavy 2D canvas: 3000 arcs a frame, with and without shadow blur and a readback
  for (const [label, blur, readback] of [['canvas.blur+readback', true, true], ['canvas.blur', true, false], ['canvas.plain', false, false]]) {
    current = await open('canvas', `k${label.length}`);
    await js(current.target, `A.heavy(${blur}, ${readback})`);
    await sleep(1000);
    result(`blast.${shape}.${label}`, { ...(await hostProbe(win)), app: await js(current.target, 'A.rafRate(2000)', false, 15000), gpu: memory(app).procs.find((p) => p.type === 'GPU') });
    await current.close();
    await sleep(1500);
  }
  // heavy WebGL (three.js, 300 torus knots)
  current = await open('three', 't');
  await waitFor(() => js(current.target, 'A.threeReady === true', false, 3000), 20000);
  await sleep(1000);
  result(`blast.${shape}.three`, { ...(await hostProbe(win)), app: await js(current.target, 'A.rafRate(2000)', false, 15000) });
  await current.close();
  // 2 GB allocation
  current = await open('trivial', 'm');
  const allocP = js(current.target, 'A.alloc(2048)', false, 120000);
  const during = await hostProbe(win, 4000);
  const alloc = await allocP;
  await sleep(500);
  const mem = memory(app).procs.find((p) => p.pid === current.pid());
  result(`blast.${shape}.alloc2GB`, { ...during, alloc, appProcess: mem, gone: gone.splice(0) });
  await current.close();
  await sleep(1500);
  // busy loop, then end only that process and reload
  current = await open('trivial', 'z');
  const pidBefore = current.pid();
  await js(current.target, 'A.busy()');
  await sleep(500);
  const hung = await js(current.target, '1', false, 2000);
  const busyRow = await hostProbe(win);
  let recovered;
  const t0 = Date.now();
  if (shape === 'iframe') {
    process.kill(pidBefore, 'SIGKILL');
    await sleep(800);
    const hostAlive = await js(win.webContents, '1+1', false, 3000);
    let deadFrame; try { const dead = frameByName(win.webContents, 'z'); deadFrame = dead ? { stillListed: true, detached: dead.detached } : { stillListed: false }; } catch (e) { deadFrame = String(e.message); }
    await js(win.webContents, `H.src('z', ${JSON.stringify(APP('z'))})`);
    const f = await waitFor(async () => { const fr = frameByName(win.webContents, 'z'); return fr && fr.osProcessId !== pidBefore && (await js(fr, 'typeof A', false, 1000)) === 'object' ? fr : null; }, 15000);
    recovered = { hostAlive, deadFrame, newPid: f?.osProcessId, reloadMs: Date.now() - t0, appWorks: f ? await js(f, 'A.ticks.raf > 0', false, 3000) : false };
  } else {
    current.view.webContents.forcefullyCrashRenderer();
    await sleep(800);
    const hostAlive = await js(win.webContents, '1+1', false, 3000);
    current.view.webContents.reload();
    await waitFor(async () => (await js(current.view.webContents, 'typeof A', false, 1000)) === 'object', 15000);
    recovered = { hostAlive, newPid: current.view.webContents.getOSProcessId(), reloadMs: Date.now() - t0, appWorks: await js(current.view.webContents, 'A.ticks.raf > 0', false, 3000) };
  }
  result(`blast.${shape}.busy`, { ...busyRow, appAnsweredWhileBusy: hung, pidBefore, recovered, gone: gone.splice(0), after: await hostProbe(win, 2000) });
  // A busy frame navigated by the host without killing it: does a same-site reload reuse the hung process?
  if (shape === 'iframe') {
    const z = frameByName(win.webContents, 'z');
    await js(z, 'A.busy()');
    await sleep(300);
    const pidHung = z.osProcessId;
    await js(win.webContents, `H.src('z', ${JSON.stringify(APP('z') + '&again=1')})`);
    const f = await waitFor(async () => { const fr = frameByName(win.webContents, 'z'); return fr && (await js(fr, 'typeof A', false, 1000)) === 'object' ? fr : null; }, 8000);
    result('blast.iframe.busyNavigate', { pidHung, navigatedWithoutKill: !!f, newPid: f?.osProcessId, note: 'host set the iframe src of a hung same-app frame' });
    try { process.kill(pidHung, 'SIGKILL'); } catch {}
  }
  win.destroy();
}

// ---- Q5: cost --------------------------------------------------------------------------------------------------------
async function settle(ms = 3000) { await sleep(ms); return memory(app); }
function delta(m, base) {
  return { totalFootprintMB: +(m.totalFootprintMB - base.totalFootprintMB).toFixed(1), rendererFootprintMB: +(m.rendererFootprintMB - base.rendererFootprintMB).toFixed(1), gpuFootprintMB: +(m.gpuFootprintMB - base.gpuFootprintMB).toFixed(1), totalWorkingSetMB: +(m.totalWorkingSetMB - base.totalWorkingSetMB).toFixed(1) };
}
async function cost() {
  const shape = argv.shape || 'iframe';
  const win = await hostIn(hostWindow({ visible: true, width: 1300, height: 640 }));
  const rect = (i) => ({ x: 10 + (i % 3) * 430, y: 30 + Math.floor(i / 3) * 310, width: 420, height: 300 });
  const style = (i) => { const r = rect(i); return `position:absolute;left:${r.x}px;top:${r.y - 24}px;width:${r.width}px;height:${r.height}px;border:0`; };
  const kinds = { trivial: '', three: '', 'video-360p': '&file=small.mp4', 'video-415Mbps': '&file=big.mp4' };
  const add = async (kind, id, i, o = {}) => {
    const t0 = Date.now();
    if (shape === 'iframe') {
      const { frame } = await mount(win, id, APP(id, kind.startsWith('video') ? 'video' : kind, o.extra ?? ''), { sandbox: SANDBOX.origin, style: o.style ?? style(i) });
      const fp = await waitFor(() => js(frame, 'A.firstPaint', false, 2000), 15000);
      return { target: frame, firstPaintMs: fp ? fp - t0 : null, remove: () => js(win.webContents, `H.unmount('${id}')`) };
    }
    const view = appView(win, id, { bounds: rect(i), attach: o.attach ?? true });
    await loadView(view, APP(id, kind.startsWith('video') ? 'video' : kind, o.extra ?? ''));
    const fp = await waitFor(() => js(view.webContents, 'A.firstPaint', false, 2000), 15000);
    return { target: view.webContents, view, firstPaintMs: fp ? fp - t0 : null, remove: () => { win.contentView.removeChildView(view); view.webContents.close(); } };
  };
  await sleep(2000);
  // memory per additional app
  const tabs = () => app.getAppMetrics().filter((m) => m.type === 'Tab').length;
  const hostTabs = tabs();
  for (const kind of Object.keys(kinds)) {
    await waitFor(() => tabs() === hostTabs, 20000, 250); // the previous kind's renderers gone
    const base = await settle(4000);
    const steps = []; const apps = [];
    for (let i = 0; i < 3; i++) {
      const a = await add(kind.replace(/\W/g, ''), `${kind.replace(/\W/g, '')}${i}`, i, { extra: kinds[kind] });
      if (kind === 'three') await waitFor(() => js(a.target, 'A.threeReady === true', false, 2000), 20000);
      apps.push(a);
      const m = await settle(4000);
      steps.push({ apps: i + 1, ...delta(m, base), firstPaintMs: a.firstPaintMs });
    }
    const last = steps[2];
    result(`cost.${shape}.memory.${kind}`, { steps, perAppFootprintMB: +(last.totalFootprintMB / 3).toFixed(1), firstAppFootprintMB: steps[0].totalFootprintMB, marginalFootprintMB: +((last.totalFootprintMB - steps[0].totalFootprintMB) / 2).toFixed(1), baseTotalFootprintMB: base.totalFootprintMB, procs: (await settle(0)).procs.map((p) => `${p.type}:${p.footprintMB}`) });
    for (const a of apps) await a.remove();
    await settle(3000);
  }
  // mount to first paint: cold (fresh origin, new process), prewarmed (loaded hidden), parked (shown, hidden 8 s, shown)
  const cold = [], prewarm = [], parked = [];
  for (let i = 0; i < 4; i++) {
    const a = await add('trivial', `cold${i}`, 0);
    cold.push(a.firstPaintMs); await a.remove(); await sleep(500);
  }
  for (let i = 0; i < 4; i++) {
    const id = `warm${i}`;
    let a;
    if (shape === 'iframe') a = await add('trivial', id, 0, { style: 'display:none' });
    else a = await add('trivial', id, 0, { attach: false });
    await sleep(1500);
    const p = js(a.target, 'A.nextPaint()', false, 10000);
    const t0 = Date.now();
    if (shape === 'iframe') await js(win.webContents, `H.css('${id}', ${JSON.stringify(style(0))})`); else win.contentView.addChildView(a.view);
    const tp = await p; prewarm.push(typeof tp === 'number' ? tp - t0 : tp);
    await sleep(500);
    const hide = () => (shape === 'iframe' ? js(win.webContents, `H.css('${id}', 'display:none')`) : a.view.setVisible(false));
    await hide(); await sleep(8000);
    const p2 = js(a.target, 'A.nextPaint()', false, 10000);
    const t1 = Date.now();
    if (shape === 'iframe') await js(win.webContents, `H.css('${id}', ${JSON.stringify(style(0))})`); else a.view.setVisible(true);
    const tp2 = await p2; parked.push(typeof tp2 === 'number' ? tp2 - t1 : tp2);
    await a.remove(); await sleep(500);
  }
  result(`cost.${shape}.firstPaint`, { coldMs: cold, prewarmedRevealMs: prewarm, parkedRevealMs: parked, cold: stats(cold.filter(Number.isFinite)), prewarmed: stats(prewarm.filter(Number.isFinite)), parked: stats(parked.filter(Number.isFinite)) });
  // hidden CPU and throttling, on a three.js app
  const a = await add('three', 'h', 0);
  await waitFor(() => js(a.target, 'A.threeReady === true', false, 2000), 20000);
  const pid = () => (shape === 'iframe' ? a.target.osProcessId : a.target.getOSProcessId());
  const methods = shape === 'iframe'
    ? { visible: style(0), 'display:none': 'display:none', 'visibility:hidden': `${style(0)};visibility:hidden`, offscreen: 'position:absolute;left:-5000px;top:0;width:420px;height:300px;border:0', covered: style(0) }
    : { visible: 'visible', 'setVisible(false)': 'hide', removed: 'remove', covered: 'cover', offscreen: 'off' };
  let cover = null;
  for (const [name, how] of Object.entries(methods)) {
    if (shape === 'iframe') {
      await js(win.webContents, `H.css('h', ${JSON.stringify(how)})`);
      if (name === 'covered') await js(win.webContents, `(() => { const d = document.createElement('div'); d.id = 'cover'; d.style.cssText = ${JSON.stringify(style(0) + ';background:#ddd;z-index:5')}; document.getElementById('stage').appendChild(d); return 1; })()`);
    } else {
      a.view.setVisible(true); if (!win.contentView.children.includes(a.view)) win.contentView.addChildView(a.view); a.view.setBounds(rect(0));
      if (how === 'hide') a.view.setVisible(false);
      if (how === 'remove') win.contentView.removeChildView(a.view);
      if (how === 'off') a.view.setBounds({ ...rect(0), x: -5000 });
      if (how === 'cover') { cover = appView(win, 'cover', { bounds: rect(0) }); await loadView(cover, APP('cover')); }
    }
    await sleep(1500);
    const gpuPid = app.getAppMetrics().find((m) => m.type === 'GPU').pid;
    const s0 = await js(a.target, 'A.state()'); const c0 = footprints([pid(), gpuPid]);
    await sleep(3000);
    const s1 = await js(a.target, 'A.state()'); const c1 = footprints([pid(), gpuPid]);
    const secs = (s1.now - s0.now) / 1000;
    const pct = (p) => +((c1.get(p).cpuNs - c0.get(p).cpuNs) / 1e7 / secs).toFixed(1);
    result(`cost.${shape}.hidden.${name}`, { rafPerS: +((s1.ticks.raf - s0.ticks.raf) / secs).toFixed(1), timer10msPerS: +((s1.ticks.timer - s0.ticks.timer) / secs).toFixed(1), appCpuPct: pct(pid()), gpuCpuPct: pct(gpuPid), vis: s1.vis });
    if (cover && shape === 'wcv') { win.contentView.removeChildView(cover); cover.webContents.close(); cover = null; }
    if (shape === 'iframe' && name === 'covered') await js(win.webContents, `document.getElementById('cover').remove()`);
  }
  // unload and restore
  if (shape === 'wcv') { a.view.setVisible(true); if (!win.contentView.children.includes(a.view)) win.contentView.addChildView(a.view); a.view.setBounds(rect(0)); }
  else await js(win.webContents, `H.css('h', ${JSON.stringify(style(0))})`);
  await sleep(1500);
  const loaded = await settle(2000);
  const tU = Date.now(); await a.remove();
  const freed = await settle(3000);
  const tR = Date.now(); const b = await add('three', 'h2', 0); await waitFor(() => js(b.target, 'A.threeReady === true', false, 2000), 20000);
  const restoreMs = Date.now() - tR;
  result(`cost.${shape}.unloadRestore`, { freedFootprintMB: +(loaded.totalFootprintMB - freed.totalFootprintMB).toFixed(1), restoreToFirstPaintMs: b.firstPaintMs, restoreToSceneReadyMs: restoreMs, unloadCallMs: tR - tU - 3000 });
  await b.remove();
  win.destroy();
}

// ---- Q6: bridge throughput -------------------------------------------------------------------------------------------
async function bridge() {
  const win = await hostIn(hostWindow());
  const sizes = [[1024, 50], [2 ** 20, 20], [100 * 2 ** 20, 4]];
  const lat = {};
  // iframe shape (both sandboxes)
  for (const sbx of ['opaque', 'origin']) {
    const { frame } = await mount(win, `b${sbx}`, APP(`b${sbx}`), { sandbox: SANDBOX[sbx] });
    for (const mode of ['clone', 'transfer', 'port-clone', 'port-transfer']) for (const [size, reps] of sizes) {
      result(`bridge.iframe.${sbx}.${mode}.${size}`, await js(win.webContents, `H.bench('b${sbx}', '${mode}', ${size}, ${reps})`, false, 180000));
    }
    lat[`iframe.${sbx}.window`] = await js(win.webContents, `H.bench('b${sbx}', 'clone', 0, 300)`, false, 60000);
    lat[`iframe.${sbx}.port`] = await js(win.webContents, `H.bench('b${sbx}', 'port-clone', 0, 300)`, false, 60000);
    for (const [size, reps] of sizes) result(`bridge.iframe.${sbx}.fetch.${size}`, await js(frame, `A.fetchBench(${size}, ${reps})`, false, 180000));
  }
  // WebContentsView shape: a MessageChannelMain pair, one end to the host page, one to the app page
  const view = await loadView(appView(win, 'w', { throttle: false }), APP('w'));
  const { port1, port2 } = new MessageChannelMain();
  win.webContents.postMessage('port', '__wcv', [port1]);
  view.webContents.postMessage('port', 'app', [port2]);
  await waitFor(() => js(win.webContents, '!!H.ports.__wcv'), 5000);
  for (const mode of ['port-clone', 'port-transfer']) for (const [size, reps] of sizes) result(`bridge.wcv.${mode}.${size}`, await js(win.webContents, `H.bench('__wcv', '${mode}', ${size}, ${reps})`, false, 180000));
  lat['wcv.port'] = await js(win.webContents, `H.bench('__wcv', 'port-clone', 0, 300)`, false, 60000);
  for (const [size, reps] of sizes) result(`bridge.wcv.fetch.${size}`, await js(view.webContents, `A.fetchBench(${size}, ${reps})`, false, 180000));
  result('bridge.latency', lat);
  win.destroy();
}

// From each width the app saw (its resize event) back to when that width was set: how far the app's layout trails the
// divider. Widths set but never seen were coalesced.
function resizeLag(sets, seen) {
  const lags = [];
  for (const [t, w] of seen) { const set = sets.filter(([ts, ws]) => ws === w && ts <= t).pop(); if (set) lags.push(t - set[0]); }
  return { ...stats(lags), widthsSet: sets.length, resizeEventsSeen: seen.length };
}

// ---- Q4: WebContentsView specifics -----------------------------------------------------------------------------------
async function overlay() {
  const win = await hostIn(hostWindow({ visible: true, width: 900, height: 560 }));
  const appV = await loadView(appView(win, 'o', { bounds: { x: 0, y: 24, width: 900, height: 536 }, throttle: false }), APP('o', 'three'));
  await waitFor(() => js(appV.webContents, 'A.threeReady === true', false, 2000), 20000);
  await sleep(1500);
  const alone = await js(appV.webContents, 'A.rafRate(3000)', false, 20000);
  // a transparent second view on top, holding a bubble at its bottom-right
  const ov = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, transparent: true } });
  ov.setBackgroundColor('#00000000');
  win.contentView.addChildView(ov);
  ov.setBounds({ x: 0, y: 24, width: 900, height: 536 });
  const t0 = Date.now();
  await ov.webContents.loadURL('data:text/html,' + encodeURIComponent('<html style="background:transparent"><body style="margin:0;background:transparent"><div style="position:fixed;right:20px;bottom:20px;width:200px;height:80px;border-radius:16px;background:rgb(255,0,255)"></div><script>requestAnimationFrame(()=>requestAnimationFrame(()=>window.painted=Date.now()))</script></body></html>'));
  const ovPaint = await waitFor(() => js(ov.webContents, 'window.painted', false, 2000), 10000);
  await sleep(800);
  const withOverlay = await js(appV.webContents, 'A.rafRate(3000)', false, 20000);
  // the window as composited, by screencapture of its window id
  let pixels = 'not captured';
  try {
    const id = win.getMediaSourceId().split(':')[1];
    const png = join(scratch, 'overlay.png');
    execFileSync('screencapture', ['-x', '-o', '-l', id, png]);
    const img = nativeImage.createFromPath(png); const { width, height } = img.getSize(); const bmp = img.toBitmap();
    const sx = width / 900, sy = height / 560;
    const at = (x, y) => { const i = (Math.floor(y * sy) * width + Math.floor(x * sx)) * 4; return [bmp[i + 2], bmp[i + 1], bmp[i]]; }; // BGRA
    pixels = { bubble: at(780, 510), appUnderTransparentArea: at(450, 300), size: [width, height] };
    rmSync(png, { force: true });
  } catch (e) { pixels = `screencapture failed: ${e.message}`; }
  // the still trick: capture the app view's page
  const caps = [];
  for (let i = 0; i < 5; i++) { const t = performance.now(); const img = await appV.webContents.capturePage(); caps.push(performance.now() - t); if (i === 0) var stillSize = img.getSize(); }
  const ovMem = memory(app).procs.find((p) => p.pid === ov.webContents.getOSProcessId());
  result('overlay.wcv', { appFpsAlone: alone, appFpsWithOverlay: withOverlay, overlayFirstPaintMs: ovPaint ? ovPaint - t0 : null, overlayProcess: ovMem, pixels, capturePageMs: stats(caps), stillSize });
  win.contentView.removeChildView(ov); ov.webContents.close();

  // keyboard routing: keys sent to the host's webContents and to the app's
  const hostKeys = [], appKeys = [];
  win.webContents.on('before-input-event', (e, i) => hostKeys.push(i.key));
  appV.webContents.on('before-input-event', (e, i) => appKeys.push(i.key));
  appV.webContents.focus();
  await js(appV.webContents, `(() => { const i = document.createElement('input'); i.id = 'inp'; document.body.prepend(i); i.focus(); return 1; })()`);
  const focusState = { appFocused: appV.webContents.isFocused(), hostFocused: win.webContents.isFocused() };
  for (const k of ['q', 'w']) { appV.webContents.sendInputEvent({ type: 'keyDown', keyCode: k }); appV.webContents.sendInputEvent({ type: 'char', keyCode: k }); appV.webContents.sendInputEvent({ type: 'keyUp', keyCode: k }); }
  await sleep(300);
  const wcvRouting = { focusState, mainSawOnHost: [...hostKeys], mainSawOnApp: [...appKeys], appPageGot: await js(appV.webContents, 'A.keys') };
  win.contentView.removeChildView(appV); appV.webContents.close();
  // iframe shape: a key sent to the host webContents while the app frame's input has focus, in the shown window and in
  // a hidden one (whose webContents takes focus without the OS's, as the caps suite found)
  const iframeRouting = {};
  for (const [label, w] of [['shown', win], ['hidden', await hostIn(hostWindow())]]) {
    const seen = [];
    const listener = (e, i) => seen.push(i.key);
    w.webContents.on('before-input-event', listener);
    const { frame } = await mount(w, 'kf', APP('kf'), { sandbox: SANDBOX.origin, style: 'width:400px;height:200px;border:0' });
    await js(w.webContents, `document.addEventListener('keydown', e => H.keys.push('doc:' + e.key)), 1`);
    w.webContents.focus();
    await js(w.webContents, `document.getElementById('kf').focus(), 1`);
    const frameFocus = await js(frame, `(() => { const i = document.createElement('input'); i.id = 'inp'; document.body.prepend(i); i.focus(); return document.hasFocus(); })()`);
    for (const k of ['e', 'r']) { w.webContents.sendInputEvent({ type: 'keyDown', keyCode: k }); w.webContents.sendInputEvent({ type: 'char', keyCode: k }); w.webContents.sendInputEvent({ type: 'keyUp', keyCode: k }); }
    await sleep(300);
    iframeRouting[label] = { hostWebContentsFocused: w.webContents.isFocused(), frameHasFocus: frameFocus, mainSawOnHost: seen, framePageGot: await js(frame, 'A.keys'), hostPageGot: await js(w.webContents, 'H.keys'), frameInputValue: await js(frame, `document.getElementById('inp').value`) };
    w.webContents.off('before-input-event', listener);
    await js(w.webContents, `H.unmount('kf')`);
    if (w !== win) w.destroy();
  }
  result('overlay.keyboard', { wcv: wcvRouting, iframe: iframeRouting });

  // divider drag: the app's width changes every frame for 3 s
  const { frame: tf } = await mount(win, 'dt', APP('dt', 'three'), { sandbox: SANDBOX.origin, style: 'position:absolute;left:300px;top:0;width:600px;height:530px;border:0' });
  await waitFor(() => js(tf, 'A.threeReady === true', false, 2000), 20000);
  await sleep(1000);
  const dragIframe = js(win.webContents, `(() => { const f = document.getElementById('dt'); const t0 = performance.now(); return new Promise(r => { (function d(t) { const k = (t - t0) / 3000; const x = 200 + Math.round(150 * Math.sin(k * 12)); f.style.left = x + 'px'; f.style.width = (900 - x) + 'px'; (H.sets = H.sets || []).push([Date.now(), 900 - x]); if (k < 1) requestAnimationFrame(d); else r(1); })(t0); }); })()`, false, 20000);
  const [hostDuring, appDuring] = await Promise.all([js(win.webContents, 'H.sample(3000)', false, 20000), js(tf, 'A.rafRate(3000)', false, 20000)]);
  await dragIframe;
  result('overlay.drag.iframe', { host: hostDuring, app: appDuring, resizeLagMs: resizeLag(await js(win.webContents, 'H.sets'), await js(tf, 'A.resizes')) });
  await js(win.webContents, `H.unmount('dt')`);
  const dv = await loadView(appView(win, 'dv', { bounds: { x: 300, y: 24, width: 600, height: 530 }, throttle: false }), APP('dv', 'three'));
  await waitFor(() => js(dv.webContents, 'A.threeReady === true', false, 2000), 20000);
  await sleep(1000);
  const setB = [], sets = [];
  const tStart = Date.now();
  const timer = setInterval(() => { const k = (Date.now() - tStart) / 3000; const x = 200 + Math.round(150 * Math.sin(k * 12)); const t = performance.now(); dv.setBounds({ x, y: 24, width: 900 - x, height: 530 }); setB.push(performance.now() - t); sets.push([Date.now(), 900 - x]); }, 16);
  const [hostD, appD] = await Promise.all([js(win.webContents, 'H.sample(3000)', false, 20000), js(dv.webContents, 'A.rafRate(3000)', false, 20000)]);
  clearInterval(timer);
  result('overlay.drag.wcv', { host: hostD, app: appD, resizeLagMs: resizeLag(sets, await js(dv.webContents, 'A.resizes')), setBoundsCalls: setB.length, setBoundsMs: stats(setB) });
  win.destroy();
}

// ---- (8) reserved chords while an app holds the keyboard focus ---------------------------------------------------------
// Keys are dispatched through the DevTools protocol (Input.dispatchKeyEvent), which routes to the focused widget as real
// input does (sendInputEvent goes to the main frame's widget only, so it cannot reach a focused out-of-process frame).
const KEYS = [['k', true], ['1', true], ['x', false]];
async function press(wc, key, meta) {
  const vk = key === '1' ? 49 : key.toUpperCase().charCodeAt(0);
  const base = { key, code: key === '1' ? 'Digit1' : `Key${key.toUpperCase()}`, windowsVirtualKeyCode: vk, modifiers: meta ? 4 : 0 };
  await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: meta ? 'rawKeyDown' : 'keyDown', ...base, ...(meta ? {} : { text: key }) });
  await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}
const reserved = (i) => i.meta && (i.key === 'k' || i.key === '1');
async function keys() {
  const win = await hostIn(hostWindow({ visible: true, width: 900, height: 560 }));
  win.webContents.debugger.attach('1.3');
  for (const inject of [false, true]) for (const prevent of [false, true]) {
    const seen = [];
    const listener = (e, i) => { if (i.type === 'keyDown' || i.type === 'rawKeyDown') seen.push(`${i.meta ? 'meta+' : ''}${i.key}`); if (prevent && reserved(i)) e.preventDefault(); };
    win.webContents.on('before-input-event', listener);
    await js(win.webContents, 'H.docKeys.length = 0, H.reserved.length = 0, 1');
    const { frame } = await mount(win, 'kk', APP('kk', 'trivial', inject ? '&inject=1' : ''), { sandbox: SANDBOX.origin, style: 'width:400px;height:200px;border:0' });
    win.webContents.focus();
    await js(win.webContents, `document.getElementById('kk').focus(), 1`);
    const frameFocus = await js(frame, `(() => { const i = document.createElement('input'); i.id = 'inp'; document.body.prepend(i); i.focus(); return document.hasFocus(); })()`);
    for (const [k, m] of KEYS) await press(win.webContents, k, m);
    await sleep(300);
    result(`keys.iframe.${inject ? 'inject' : 'noinject'}.${prevent ? 'prevent' : 'noprevent'}`, { frameFocus, hostProcess: win.webContents.getOSProcessId(), frameProcess: frame.osProcessId, mainBeforeInputOnHost: seen, appPageGot: await js(frame, 'A.keys'), appInputValue: await js(frame, `document.getElementById('inp').value`), injectedGuardGot: await js(frame, 'window.__guard || null'), hostPageGot: await js(win.webContents, 'H.docKeys'), hostGotReservedByBridge: await js(win.webContents, 'H.reserved') });
    win.webContents.off('before-input-event', listener);
    await js(win.webContents, `H.unmount('kk')`);
  }
  for (const inject of [false, true]) for (const prevent of [false, true]) {
    const onHost = [], onApp = [];
    const hl = (e, i) => { if (i.type !== 'keyUp') onHost.push(`${i.meta ? 'meta+' : ''}${i.key}`); };
    win.webContents.on('before-input-event', hl);
    const view = await loadView(appView(win, 'kv', { partition: `persist:kv-${inject}-${prevent}`, bounds: { x: 420, y: 24, width: 460, height: 500 } }), APP('kv', 'trivial', inject ? '&inject=1' : ''));
    view.webContents.on('before-input-event', (e, i) => { if (i.type !== 'keyUp') onApp.push(`${i.meta ? 'meta+' : ''}${i.key}`); if (prevent && reserved(i)) e.preventDefault(); });
    view.webContents.debugger.attach('1.3');
    view.webContents.focus();
    const appFocus = await js(view.webContents, `(() => { const i = document.createElement('input'); i.id = 'inp'; document.body.prepend(i); i.focus(); return document.hasFocus(); })()`);
    for (const [k, m] of KEYS) await press(view.webContents, k, m);
    await sleep(300);
    result(`keys.wcv.${inject ? 'inject' : 'noinject'}.${prevent ? 'preventOnApp' : 'noprevent'}`, { appFocus, mainBeforeInputOnHost: onHost, mainBeforeInputOnApp: onApp, appPageGot: await js(view.webContents, 'A.keys'), appInputValue: await js(view.webContents, `document.getElementById('inp').value`), injectedGuardGot: await js(view.webContents, 'window.__guard || null') });
    win.webContents.off('before-input-event', hl);
    win.contentView.removeChildView(view); view.webContents.close();
  }
  win.destroy();
}

// ---- (9) a GPU-bound runaway, and a busy loop in a same-process frame --------------------------------------------------
async function gpu() {
  const shape = argv.shape || 'iframe';
  const win = await hostIn(hostWindow({ visible: true, width: 1000, height: 560 }));
  result(`gpu.${shape}.baseline`, await hostProbe(win));
  for (const [label, start] of [['webgl-raf', 'A.webglBurn(300, 20, false)'], ['webgl-tight', 'A.webglBurn(300, 20, true)'], ['webgpu-tight', 'A.webgpuBurn(3000, 8)']]) {
    const id = label.replace(/\W/g, '');
    let target, close;
    if (shape === 'iframe') { target = (await mount(win, id, APP(id), { sandbox: SANDBOX.origin, style: 'width:600px;height:500px;border:0;position:absolute;left:390px;top:0' })).frame; close = () => js(win.webContents, `H.unmount('${id}')`); }
    else { const v = await loadView(appView(win, id, { bounds: { x: 390, y: 24, width: 600, height: 500 }, throttle: false }), APP(id)); target = v.webContents; close = () => { win.contentView.removeChildView(v); v.webContents.close(); }; }
    await js(target, start, false, 15000);
    await sleep(1000);
    const b0 = await js(target, 'A.burnFrames', false, 5000);
    const probe = await hostProbe(win);
    const b1 = await js(target, 'A.burnFrames', false, 5000);
    result(`gpu.${shape}.${label}`, { ...probe, appBurnPerS: typeof b0 === 'number' && typeof b1 === 'number' ? +((b1 - b0) / 4.5).toFixed(1) : `${b0} / ${b1}`, gpu: memory(app).procs.find((p) => p.type === 'GPU') });
    await js(target, 'A.stopBurn = true', false, 5000);
    await close();
    await sleep(2500);
  }
  win.destroy();
}
async function sameproc() {
  const win = await hostIn(hostWindow({ visible: true, width: 1000, height: 560 }), 'maws-host');
  const cases = [['same-origin frame', 'maws-host://host/index.html?kind=trivial', SANDBOX.none], ['same-site, sandbox allow-scripts (opaque)', 'maws-host://host/index.html?kind=trivial', SANDBOX.opaque], ['own app origin', APP('sp'), SANDBOX.origin]];
  for (const [label, src, sandbox] of cases) {
    const id = `s${cases.findIndex((c) => c[0] === label)}`;
    const { frame } = await mount(win, id, src, { sandbox });
    const sameProcess = frame.osProcessId === win.webContents.getOSProcessId();
    const probeP = hostProbe(win, 4000); // started first: a blocked host thread cannot start a sample
    await sleep(500);
    await js(frame, 'A.busyFor(2000)');
    const probe = await probeP;
    await sleep(500);
    result(`sameproc.${label}`, { sameProcess, hostPid: win.webContents.getOSProcessId(), framePid: frame.osProcessId, ...probe });
    await js(win.webContents, `H.unmount('${id}')`);
  }
  win.destroy();
}

const suites = { iso, caps, blast, cost, bridge, overlay, keys, gpu, sameproc };
app.whenReady().then(async () => {
  serveOn(session.defaultSession); recordPermissions(session.defaultSession);
  result('meta', { electron: process.versions.electron, chrome: process.versions.chrome, suite, shape: argv.shape, features: argv.features ?? null });
  try { await suites[suite](); } catch (e) { result('error', { message: e.stack }); }
  console.log('DONE');
  app.exit(0);
});
app.on('window-all-closed', () => {});
