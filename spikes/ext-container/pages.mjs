// The spike's pages: the host (MAWS's stand-in, served from file:// as MAWS's renderer is, or from maws-host:// to give
// it COOP/COEP) and one app page per kind on ext-app://<appid>/index.html?kind=<kind>. Every page exposes its probes on
// a global (`H` on the host, `A` in an app) that main drives through executeJavaScript.

const STATS = `function stats(xs){if(!xs.length)return{n:0};const s=[...xs].sort((a,b)=>a-b);const q=p=>s[Math.min(s.length-1,Math.floor(p*s.length))];return{n:s.length,p50:+q(.5).toFixed(2),p95:+q(.95).toFixed(2),max:+s[s.length-1].toFixed(2),mean:+(s.reduce((a,b)=>a+b,0)/s.length).toFixed(2)}}`;

export function hostPage() {
  return `<!doctype html><html><head><meta charset="utf-8"><title>host</title>
<style>body{margin:0;font:13px system-ui;background:#fbfbf9}#bar{height:24px;display:flex;align-items:center;gap:8px;padding:0 8px}#spin{width:12px;height:12px;background:#3a6;}#stage{position:relative}</style></head>
<body><div id="bar"><div id="spin"></div><input id="hostInput" placeholder="host"></div><div id="stage"></div><script>
${STATS}
const H = window.H = { ports: {}, keys: [] };
document.getElementById('hostInput').addEventListener('keydown', e => H.keys.push(e.key));
let angle = 0; (function spin(){ angle = (angle + 3) % 360; document.getElementById('spin').style.transform = 'rotate(' + angle + 'deg)'; requestAnimationFrame(spin); })();
H.reserved = []; H.docKeys = [];
document.addEventListener('keydown', e => H.docKeys.push((e.metaKey ? 'meta+' : '') + e.key));
window.addEventListener('message', e => { if (e.data && e.data.mawsPort) H.ports[e.data.mawsPort] = e.ports[0]; if (e.data && e.data.reservedChord) H.reserved.push(e.data.reservedChord); });
H.mount = (id, src, o = {}) => new Promise(res => {
  const f = document.createElement('iframe'); f.name = id; f.id = id;
  if (o.sandbox != null) f.setAttribute('sandbox', o.sandbox);
  if (o.allow) f.setAttribute('allow', o.allow);
  f.style.cssText = o.style || 'width:420px;height:300px;border:0';
  const t0 = Date.now(); f.onload = () => res({ t0, loaded: Date.now() }); f.src = src;
  document.getElementById('stage').appendChild(f);
});
H.unmount = id => { const f = document.getElementById(id); if (f) f.remove(); return !!f; };
H.css = (id, css) => { document.getElementById(id).style.cssText = css; return true; };
H.src = (id, src) => { document.getElementById(id).src = src; return true; };
// rAF intervals and 10 ms timer lateness over ms, measured in the host.
H.sample = ms => new Promise(res => {
  const iv = [], lag = []; let last = performance.now(); const end = last + ms; let exp = last + 10;
  const h = setInterval(() => { const n = performance.now(); lag.push(Math.max(0, n - exp)); exp = n + 10; }, 10);
  function raf(t) { iv.push(t - last); last = t; if (t < end) requestAnimationFrame(raf); else { clearInterval(h); res({ raf: stats(iv.slice(1)), fps: +(iv.length / (ms / 1000)).toFixed(1), lag: stats(lag), vis: document.visibilityState }); } }
  requestAnimationFrame(raf);
});
function channelTo(id) {
  if (H.ports[id]) return Promise.resolve(H.ports[id]);
  const ch = new MessageChannel();
  document.getElementById(id).contentWindow.postMessage({ cmd: 'port' }, '*', [ch.port2]);
  return new Promise(res => { ch.port1.onmessage = e => { if (e.data && e.data.ready) { H.ports[id] = ch.port1; res(ch.port1); } }; });
}
// A round trip of a size-byte payload, host to app to host, reps times. mode: clone | transfer | port-clone | port-transfer.
// For id '__wcv' the port is the one main handed over (the WebContentsView shape).
H.bench = async (id, mode, size, reps) => {
  const viaPort = mode.startsWith('port') || id === '__wcv';
  const transfer = mode.endsWith('transfer');
  let send, wait;
  if (viaPort) {
    const port = id === '__wcv' ? H.ports.__wcv : await channelTo(id);
    if (id === '__wcv' && !port.__ready) { port.postMessage({ hello: 1 }); await new Promise(r => { port.onmessage = e => { if (e.data && e.data.ready) r(); }; }); port.__ready = true; }
    send = (m, t) => port.postMessage(m, t); wait = () => new Promise(r => { port.onmessage = e => r(e.data); });
  } else {
    const w = document.getElementById(id).contentWindow;
    send = (m, t) => w.postMessage(m, '*', t);
    wait = () => new Promise(r => { const f = e => { if (e.source === w) { window.removeEventListener('message', f); r(e.data); } }; window.addEventListener('message', f); });
  }
  let buf = size ? new ArrayBuffer(size) : null; const rtt = [];
  for (let i = 0; i < reps; i++) {
    const t = performance.now(); const p = wait();
    send({ echo: 1, t: transfer, buf, i }, transfer && buf ? [buf] : []);
    const d = await p; rtt.push(performance.now() - t); if (transfer) buf = d.buf;
    if (size && (!d.buf || d.buf.byteLength !== size)) return { error: 'payload came back wrong' };
  }
  const s = stats(rtt); return { rtt: s, mbps: size ? +((2 * size / 1e6) / (s.p50 / 1000)).toFixed(1) : undefined };
};
</script></body></html>`;
}

export const WORKER_JS = `onmessage = e => { const r = { sab: typeof SharedArrayBuffer !== 'undefined' };
  try { const gl = e.data.canvas.getContext('webgl2'); gl.clearColor(0, 1, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); r.webgl2 = px[1] === 255; } catch (err) { r.err = String(err); }
  if (e.data.sab) r.sabValue = Atomics.load(new Int32Array(e.data.sab), 0);
  postMessage(r); };`;

const WASM_ADD = [0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 7, 1, 3, 97, 100, 100, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11];

const COMMON = (appid) => `
${STATS}
const A = window.A = { appid: ${JSON.stringify(appid)}, t0: Date.now(), ticks: { raf: 0, timer: 0 }, keys: [], firstPaint: null };
requestAnimationFrame(() => requestAnimationFrame(() => { A.firstPaint = Date.now(); }));
(function r() { A.ticks.raf++; requestAnimationFrame(r); })();
setInterval(() => { A.ticks.timer++; }, 10);
A.nextPaint = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(Date.now()))));
A.state = () => ({ vis: document.visibilityState, hidden: document.hidden, ticks: { ...A.ticks }, now: Date.now(), focus: document.hasFocus(), active: document.activeElement && document.activeElement.id });
document.addEventListener('keydown', e => A.keys.push(e.key));
A.resizes = []; window.addEventListener('resize', () => A.resizes.push([Date.now(), innerWidth]));
A.rafRate = ms => new Promise(res => { const iv = []; let last = performance.now(); const end = last + ms; (function f(t) { iv.push(t - last); last = t; if (t < end) requestAnimationFrame(f); else res({ raf: stats(iv.slice(1)), fps: +(iv.length / (ms / 1000)).toFixed(1) }); })(last); });
function echoPort(p) { p.onmessage = ev => { const d = ev.data; if (d && d.echo) p.postMessage(d, d.t && d.buf ? [d.buf] : []); else if (d && d.hello) p.postMessage({ ready: 1 }); }; }
window.addEventListener('message', e => {
  const d = e.data;
  if (d && d.cmd === 'port') { echoPort(e.ports[0]); e.ports[0].postMessage({ ready: 1 }); }
  else if (d && d.mawsPort) echoPort(e.ports[0]);
  else if (d && d.echo) e.source.postMessage(d, '*', d.t && d.buf ? [d.buf] : []);
});
A.fetchBench = async (n, reps) => { const ts = []; for (let i = 0; i < reps; i++) { const t = performance.now(); const b = await (await fetch('/bytes?n=' + n)).arrayBuffer(); if (b.byteLength !== n) return { error: 'short ' + b.byteLength }; ts.push(performance.now() - t); } const s = stats(ts); return { ms: s, mbps: +((n / 1e6) / (s.p50 / 1000)).toFixed(1) }; };
A.busy = () => { setTimeout(() => { for (;;) {} }, 0); return true; };
A.busyFor = ms => { setTimeout(() => { const end = Date.now() + ms; while (Date.now() < end) {} }, 0); return true; };
A.burnFrames = 0;
A.webglBurn = (iters, draws, tight) => {
  const c = document.createElement('canvas'); c.width = 800; c.height = 500; c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%'; document.body.appendChild(c);
  const gl = c.getContext('webgl2'); const sh = (type, src) => { const x = gl.createShader(type); gl.shaderSource(x, src); gl.compileShader(x); return x; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, '#version 300 es\\nin vec2 p; void main(){ gl_Position = vec4(p, 0, 1); }'));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, '#version 300 es\\nprecision highp float; uniform float t; out vec4 o; void main(){ vec2 u = gl_FragCoord.xy; float a = t; for (int i = 0; i < ' + iters + '; i++) { a = sin(a + u.x * 0.001) * cos(a + u.y * 0.001) + a * 0.5; } o = vec4(fract(a), 0.3, 0.5, 1.0); }'));
  gl.linkProgram(prog); gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const tl = gl.getUniformLocation(prog, 't');
  const frame = () => { for (let i = 0; i < draws; i++) { gl.uniform1f(tl, performance.now() + i); gl.drawArrays(gl.TRIANGLES, 0, 3); } gl.flush(); A.burnFrames++; };
  if (tight) { const f = () => { if (A.stopBurn) return; frame(); setTimeout(f, 0); }; f(); } else (function r() { if (A.stopBurn) return; frame(); requestAnimationFrame(r); })();
  return true;
};
A.webgpuBurn = async (iters, batch) => {
  const ad = await navigator.gpu.requestAdapter(); const dev = await ad.requestDevice();
  const buf = dev.createBuffer({ size: 4 * 256 * 256, usage: GPUBufferUsage.STORAGE });
  const mod = dev.createShaderModule({ code: '@group(0) @binding(0) var<storage, read_write> d: array<f32>; @compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) { var a = f32(g.x) * 0.001; for (var i = 0u; i < ' + iters + 'u; i++) { a = sin(a + f32(g.y) * 0.001) * cos(a) + a * 0.5; } d[g.y * 256u + g.x] = a; }' });
  const pipe = dev.createComputePipeline({ layout: 'auto', compute: { module: mod, entryPoint: 'main' } });
  const bg = dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: buf } }] });
  (async () => { while (!A.stopBurn) { for (let i = 0; i < batch; i++) { const e = dev.createCommandEncoder(); const p = e.beginComputePass(); p.setPipeline(pipe); p.setBindGroup(0, bg); p.dispatchWorkgroups(32, 32); p.end(); dev.queue.submit([e.finish()]); } await dev.queue.onSubmittedWorkDone(); A.burnFrames++; } })();
  return true;
};
A.alloc = async mb => { A.held = A.held || []; let got = 0; try { for (; got < mb; got += 64) { const a = new Uint8Array(64 * 2 ** 20); a.fill(1); A.held.push(a); await new Promise(r => setTimeout(r, 0)); } return { ok: true, mb: got }; } catch (e) { return { ok: false, mb: got, err: String(e) }; } };
A.fs = () => document.documentElement.requestFullscreen().then(() => 'entered', e => 'rejected: ' + e.name + ': ' + e.message);
A.fsExit = () => document.fullscreenElement ? document.exitFullscreen().then(() => 'exited', e => String(e)) : 'not in fullscreen';
A.pl = () => new Promise(res => { document.addEventListener('pointerlockchange', () => res('locked'), { once: true }); document.addEventListener('pointerlockerror', () => res('pointerlockerror event'), { once: true }); try { const p = document.body.requestPointerLock(); if (p && p.catch) p.catch(e => res('rejected: ' + e.name + ': ' + e.message)); } catch (e) { res('throw ' + e); } setTimeout(() => res('no answer in 3 s'), 3000); });
A.clipW = () => navigator.clipboard.writeText('ext-container spike').then(() => 'written', e => 'rejected: ' + e.name + ': ' + e.message);
A.clipR = () => navigator.clipboard.readText().then(() => 'read', e => 'rejected: ' + e.name + ': ' + e.message);
A.drop = () => { const dt = new DataTransfer(); dt.items.add(new File(['abc'], 'a.txt', { type: 'text/plain' })); let got = null; const f = e => { e.preventDefault(); got = e.dataTransfer.files.length; }; document.addEventListener('drop', f, { once: true }); document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return { syntheticDropFiles: got }; };
`;

const CAPS = `
const wait = (p, ms, label) => Promise.race([p, new Promise(r => setTimeout(() => r('timeout ' + label), ms))]);
async function webgpu() {
  if (!navigator.gpu) return 'no navigator.gpu';
  const ad = await navigator.gpu.requestAdapter(); if (!ad) return 'no adapter';
  const dev = await ad.requestDevice();
  const tex = dev.createTexture({ size: [4, 4], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const sm = dev.createShaderModule({ code: '@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{ var p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3)); return vec4f(p[i],0,1);} @fragment fn fs()->@location(0) vec4f{return vec4f(0,1,0,1);}' });
  const pl = dev.createRenderPipeline({ layout: 'auto', vertex: { module: sm, entryPoint: 'vs' }, fragment: { module: sm, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] } });
  const buf = dev.createBuffer({ size: 1024, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = dev.createCommandEncoder();
  const pass = enc.beginRenderPass({ colorAttachments: [{ view: tex.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [1, 0, 0, 1] }] });
  pass.setPipeline(pl); pass.draw(3); pass.end();
  enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: 256 }, [4, 4]);
  dev.queue.submit([enc.finish()]); await buf.mapAsync(GPUMapMode.READ);
  const px = new Uint8Array(buf.getMappedRange()).slice(0, 4);
  const ctx = document.createElement('canvas').getContext('webgpu');
  return { drew: px[0] === 0 && px[1] === 255, canvasContext: !!ctx, adapter: (ad.info && (ad.info.vendor + ' ' + ad.info.architecture)) || '?' };
}
function offscreenWorker(url) {
  return new Promise(res => {
    let w; try { w = new Worker(url); } catch (e) { return res('worker throw: ' + e.name + ': ' + e.message); }
    w.onerror = e => res('worker error: ' + (e.message || 'load failed'));
    const c = document.createElement('canvas'); c.width = c.height = 4; const oc = c.transferControlToOffscreen();
    let sab = null; if (self.crossOriginIsolated) { sab = new SharedArrayBuffer(16); Atomics.store(new Int32Array(sab), 0, 42); }
    w.onmessage = e => { res(e.data); w.terminate(); };
    w.postMessage({ canvas: oc, sab }, [oc]);
  });
}
async function idb() { return new Promise(res => { try { const rq = indexedDB.open('probe', 1); rq.onupgradeneeded = () => rq.result.createObjectStore('s'); rq.onerror = () => res('error: ' + rq.error); rq.onsuccess = () => { const db = rq.result; const tx = db.transaction('s', 'readwrite'); const st = tx.objectStore('s'); const g = st.get('mark'); g.onsuccess = () => { const prior = g.result; st.put(A.appid, 'mark'); tx.oncomplete = () => res({ ok: true, prior: prior ?? null }); }; tx.onerror = () => res('tx error: ' + tx.error); }; } catch (e) { res('throw: ' + e.name + ': ' + e.message); } }); }
async function opfs() { try { const root = await navigator.storage.getDirectory(); const fh = await root.getFileHandle('probe.txt', { create: true }); const prior = await (await fh.getFile()).text(); const w = await fh.createWritable(); await w.write(A.appid); await w.close(); return { ok: true, prior: prior || null }; } catch (e) { return 'throw: ' + e.name + ': ' + e.message; } }
A.caps = async () => {
  const r = { origin: self.origin, secure: self.isSecureContext, crossOriginIsolated: self.crossOriginIsolated, sabDefined: typeof SharedArrayBuffer !== 'undefined' };
  try { const c = document.createElement('canvas'); c.width = c.height = 4; const gl = c.getContext('webgl2'); if (!gl) r.webgl2 = 'no context'; else { gl.clearColor(1, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); r.webgl2 = px[0] === 255; } } catch (e) { r.webgl2 = 'throw ' + e; }
  try { r.webgpu = await wait(webgpu(), 10000, 'webgpu'); } catch (e) { r.webgpu = 'throw: ' + e; }
  const blob = URL.createObjectURL(new Blob([${JSON.stringify(WORKER_JS)}], { type: 'text/javascript' }));
  r.offscreenWorkerBlob = await wait(offscreenWorker(blob), 8000, 'worker');
  r.offscreenWorkerUrl = await wait(offscreenWorker('/worker.js' + (location.search.includes('coi=1') ? '?coi=1' : '')), 8000, 'worker');
  try { const { instance } = await WebAssembly.instantiate(new Uint8Array(${JSON.stringify(WASM_ADD)})); r.wasm = instance.exports.add(2, 3) === 5; } catch (e) { r.wasm = 'throw: ' + e; }
  try { new WebAssembly.Memory({ initial: 1, maximum: 2, shared: true }); r.wasmSharedMemory = true; } catch (e) { r.wasmSharedMemory = 'throw: ' + e.name; }
  if (typeof SharedArrayBuffer !== 'undefined') { try { const sab = new SharedArrayBuffer(8); const ch = new MessageChannel(); r.sabPostMessage = await wait(new Promise(res => { ch.port2.onmessage = e => res(e.data instanceof SharedArrayBuffer); ch.port2.onmessageerror = () => res('messageerror'); ch.port1.postMessage(sab); }), 2000, 'sab'); } catch (e) { r.sabPostMessage = 'throw: ' + e.name; } }
  r.idb = await wait(idb(), 5000, 'idb');
  r.opfs = await wait(opfs(), 5000, 'opfs');
  try { localStorage.setItem('k', '1'); r.localStorage = true; } catch (e) { r.localStorage = 'throw: ' + e.name; }
  try { const e = await navigator.storage.estimate(); r.quotaGB = +(e.quota / 2 ** 30).toFixed(1); } catch (e) { r.quotaGB = 'throw: ' + e.name; }
  r.fullscreenEnabled = document.fullscreenEnabled;
  return r;
};
A.video = async () => {
  const v = document.getElementById('v'); const ev = (n, ms) => wait(new Promise(r => v.addEventListener(n, () => r(true), { once: true })), ms, n);
  const out = {}; const t = performance.now();
  if (v.readyState < 1) out.metadata = await ev('loadedmetadata', 20000);
  out.duration = v.duration; out.metadataMs = Math.round(performance.now() - t);
  try { await v.play(); out.play = true; } catch (e) { out.play = 'rejected: ' + e.name; }
  const t1 = v.currentTime; await new Promise(r => setTimeout(r, 1500)); out.advancedS = +(v.currentTime - t1).toFixed(2);
  for (const frac of [0.92, 0.3, 0.75]) {
    const target = v.duration * frac; const ts = performance.now(); v.currentTime = target; const ok = await ev('seeked', 20000);
    const frame = await wait(new Promise(r => v.requestVideoFrameCallback((n, m) => r(+m.mediaTime.toFixed(2)))), 5000, 'frame');
    out['seek' + frac] = { seeked: ok, ms: Math.round(performance.now() - ts), at: +v.currentTime.toFixed(2), frame };
  }
  out.error = v.error && v.error.message; out.dropped = v.getVideoPlaybackQuality().droppedVideoFrames; out.decoded = v.getVideoPlaybackQuality().totalVideoFrames;
  return out;
};
`;

const KIND = {
  trivial: () => `<p>hello</p><input id="inp">`,
  probe: () => `<p>probe</p><input id="inp"><script>${CAPS}</script>`,
  video: (p) => `<video id="v" muted loop playsinline ${p.get('autoplay') === '0' ? '' : 'autoplay'} src="/media/${p.get('file') || 'big.mp4'}" style="width:100%;height:100%;background:#000"></video><script>${CAPS}</script>`,
  canvas: () => `<canvas id="c" width="1600" height="1000" style="width:100%;height:100%"></canvas><script>
A.heavy = (blur = true, readback = true) => { const c = document.getElementById('c'), g = c.getContext('2d', { willReadFrequently: false }); A.heavyFrames = 0;
  (function f() { g.fillStyle = '#fff'; g.fillRect(0, 0, 1600, 1000); if (blur) { g.shadowBlur = 12; g.shadowColor = '#0008'; }
    for (let i = 0; i < 3000; i++) { g.fillStyle = 'hsl(' + (i % 360) + ',70%,50%)'; g.beginPath(); g.arc(Math.random() * 1600, Math.random() * 1000, 8 + Math.random() * 30, 0, 6.28); g.fill(); }
    if (readback) g.getImageData(0, 0, 64, 64); A.heavyFrames++; requestAnimationFrame(f); })(); return true; };</script>`,
  three: () => `<div id="t" style="width:100%;height:100%"></div><script type="module">
import * as THREE from './three.module.js';
const el = document.getElementById('t'); const w = el.clientWidth || 800, h = el.clientHeight || 500;
const r = new THREE.WebGLRenderer({ antialias: true }); r.setPixelRatio(devicePixelRatio); r.setSize(w, h); el.appendChild(r.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0xf4f4f0);
const cam = new THREE.PerspectiveCamera(50, w / h, 0.1, 100); cam.position.set(0, 0, 18);
scene.add(new THREE.AmbientLight(0xffffff, 0.4)); const dl = new THREE.DirectionalLight(0xffffff, 1.5); dl.position.set(5, 8, 10); scene.add(dl);
const geo = new THREE.TorusKnotGeometry(0.5, 0.16, 160, 24); const meshes = [];
for (let i = 0; i < 300; i++) { const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(i / 300, 0.6, 0.5), roughness: 0.4, metalness: 0.2 })); m.position.set((i % 20 - 10) * 1.1, (Math.floor(i / 20) - 7) * 1.1, 0); scene.add(m); meshes.push(m); }
A.threeFrames = 0; (function f(t) { for (const m of meshes) { m.rotation.x = t / 900; m.rotation.y = t / 1300; } r.render(scene, cam); A.threeFrames++; requestAnimationFrame(f); })(0);
A.threeReady = true; A.threeTriangles = r.info.render.triangles;
</script>`,
};

export function appPage(appid, params) {
  const kind = params.get('kind') || 'trivial';
  const guard = params.get('inject') === '1' ? `<script>window.__guard = []; window.addEventListener('keydown', e => { if (e.metaKey && (e.key === 'k' || e.key === '1')) { e.preventDefault(); e.stopImmediatePropagation(); window.__guard.push(e.key); try { parent.postMessage({ reservedChord: e.key }, '*'); } catch {} } }, true);</script>` : '';
  return `<!doctype html><html><head>${guard}<meta charset="utf-8"><title>${appid}:${kind}</title><style>html,body{margin:0;height:100%;font:13px system-ui;background:#fff}</style>
<script>${COMMON(appid)}</script></head><body>${(KIND[kind] || KIND.trivial)(params)}</body></html>`;
}
