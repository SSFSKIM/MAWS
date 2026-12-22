// What main serves at a code frame's address (./protocol.ts; src/main/file-frames/): the document, the script that starts
// the worker, the worker's own script, and the modules, all under one policy. Nothing here is the modules' to change:
// they run only in the worker.
//
// Why a worker: a mod's loop must never hold the window. A sandboxed frame of another origin is given its own process,
// which Chromium decides and may one day decide otherwise; a worker has its own thread in whatever process, and can be
// ended while it loops. It also has none of the ways out a document has (navigation, a new window, images, styles,
// prefetch, WebRTC), so what is left to close is the network calls, which the policy refuses (`default-src 'none'`), and
// which the worker's script takes away besides, down to the globals the engine tells a module's author there are.
//
// The modules keep the import names the engine gave them, each written as the address the file is served at: a worker has
// no import map, and an address, unlike a blob, lets two files import each other.
//
// Known limit: a worker that fills its memory takes its process with it, which is the frame's own (measured, e2e).
import { ARTIFACT_SCHEME } from '../artifacts/scheme';
import { fileName, FRAME_HELLO, LOGS_PER_SECOND, MESSAGE_MAX, MESSAGES_PER_SECOND } from './protocol';

export const CODE_FRAME_NAME = 'frame.html';
const SHELL_NAME = 'shell.js';
const WORKER_NAME = 'worker.js';

const addressOf = (token: string): string => `${ARTIFACT_SCHEME}://${token}/`;

/** The policy of every answer at the token's address: its own scripts, one worker, nothing else of any kind. */
export const codeFramePolicy = (token: string): string =>
  `sandbox allow-scripts; default-src 'none'; script-src ${addressOf(token)}; worker-src blob:; base-uri 'none'; form-action 'none'`;

// The worker starts as a classic script that imports its own, and is sent nothing until that listens: Chromium refuses a
// module worker from a blob of an opaque origin ("cross-origin redirects of the top-level worker script"). The page's
// port is taken from the page alone. Whatever the worker says is passed on only as a string within the bounds, and one
// that says too much is ended here, on this side of the page.
const READY = 'ready';
const SHELL_NAME = 'shell.js';
const WORKER_NAME = 'worker.js';

const addressOf = (token: string): string => `${ARTIFACT_SCHEME}://${token}/`;

/** The policy of every answer at the token's address: its own scripts, one worker, nothing else of any kind. */
export const codeFramePolicy = (token: string): string =>
  `sandbox allow-scripts; default-src 'none'; script-src ${addressOf(token)}; worker-src blob:; base-uri 'none'; form-action 'none'`;

// The worker starts as a classic script that imports its own: Chromium refuses a module worker from a blob of an opaque
// origin ("cross-origin redirects of the top-level worker script"). The page's port is taken from the page alone. Whatever the worker says is passed on only as a string within the bounds,
// and one that says too much is ended here, on this side of the page.
const SHELL = String.raw`(() => {
  'use strict';
  let port = null;
  addEventListener('message', (event) => {
    if (event.source !== parent || event.data !== ${JSON.stringify(FRAME_HELLO)} || port !== null || !event.ports[0]) return;
    port = event.ports[0];
    const address = new URL(${JSON.stringify(WORKER_NAME)}, location.href).href;
    const failed = '(error) => postMessage(JSON.stringify({ type: "failed", message: String(error) }))';
    const worker = new Worker(URL.createObjectURL(new Blob(['import(' + JSON.stringify(address) + ').catch(' + failed + ')'], { type: 'text/javascript' })));
    let ended = false;
    const end = (type, message) => {
      if (ended) return;
      ended = true;
      worker.terminate();
      port.postMessage(JSON.stringify({ type, message }));
    };
    let waiting = [];
    let since = 0;
    let count = 0;
    worker.onmessage = ({ data }) => {
      if (ended) return;
      if (waiting !== null && data === ${JSON.stringify(READY)}) {
        for (const held of waiting) worker.postMessage(held);
        waiting = null;
        return;
      }
      const now = performance.now();
      if (now - since > 1000) { since = now; count = 0; }
      count += 1;
      if (count > ${MESSAGES_PER_SECOND}) end('over', 'it sent more than MAWS reads');
      else if (typeof data !== 'string' || data.length > ${MESSAGE_MAX}) end('over', 'it sent more at once than MAWS reads');
      else port.postMessage(data);
    };
    // before it listens the worker did not start; after that, an error nobody caught is the module's own
    worker.onerror = (event) => {
      event.preventDefault();
      if (waiting !== null) end('failed', event.message || 'its code could not be started');
    };
    port.onmessage = ({ data }) => {
      if (ended) return;
      if (waiting !== null) waiting.push(data);
      else worker.postMessage(data);
    };
  });
})();
`;

// The globals a module may count on beside the language's own (the engine's types, the globals of a module's environment);
// everything else the worker came with goes before any of the modules' code is loaded. No timers: a module's clock is the
// surface's ('every'), which the page stops.
const KEPT = ['AbortController', 'AbortSignal', 'TextDecoder', 'TextEncoder', 'URL', 'URLSearchParams', 'atob', 'btoa', 'crypto', 'performance', 'structuredClone', 'console'];
const LANGUAGE = [
  'globalThis', 'Infinity', 'NaN', 'undefined', 'isFinite', 'isNaN', 'parseFloat', 'parseInt', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape', 'eval',
  'Object', 'Function', 'Boolean', 'Symbol', 'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SuppressedError', 'SyntaxError', 'TypeError', 'URIError', 'DOMException',
  'Number', 'BigInt', 'Math', 'Date', 'Temporal', 'String', 'RegExp', 'Array', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'BigInt64Array',
  'BigUint64Array', 'Float16Array', 'Float32Array', 'Float64Array', 'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'FinalizationRegistry', 'ArrayBuffer', 'DataView', 'Atomics', 'JSON', 'Promise',
  'Reflect', 'Proxy', 'Iterator', 'AsyncIterator', 'Intl', 'DisposableStack', 'AsyncDisposableStack',
];

const WORKER = String.raw`
const { parse, stringify } = JSON;
const { freeze, defineProperty, getOwnPropertyNames, getPrototypeOf, keys } = Object;
const has = Object.prototype.hasOwnProperty;
const scope = globalThis;
const base = new URL('.', import.meta.url).href;
const tell = scope.postMessage.bind(scope);
const now = performance.now.bind(performance);
const send = (message) => tell(stringify(message));
const hear = scope.addEventListener.bind(scope);

const wordsOf = (error) => {
  try {
    const text = typeof error === 'object' && error !== null && error.message ? error.message : error;
    return String(text).slice(0, 500);
  } catch {
    return 'an error that could not be read';
  }
};

// What a module logs reaches the page's log, a few lines a second.
let since = 0;
let lines = 0;
const line = (...values) => {
  const at = now();
  if (at - since > 1000) { since = at; lines = 0; }
  lines += 1;
  if (lines > ${LOGS_PER_SECOND}) return;
  send({ type: 'log', text: values.map((value) => { try { return typeof value === 'string' ? value : stringify(value) ?? String(value); } catch { return '[unreadable]'; } }).join(' ').slice(0, 500) });
};

const kept = new Set(${JSON.stringify([...KEPT, ...LANGUAGE])});
const shared = EventTarget.prototype; // an AbortSignal's too, so its names are hidden on this global alone
for (let at = scope; at !== null && at !== Object.prototype; at = getPrototypeOf(at)) {
  for (const name of getOwnPropertyNames(at)) {
    if (name === 'constructor' || kept.has(name)) continue;
    if (at === shared || !Reflect.deleteProperty(at, name)) defineProperty(scope, name, { value: undefined, writable: false, configurable: false });
  }
}
for (const name of ['createObjectURL', 'revokeObjectURL']) delete URL[name];
defineProperty(scope, 'performance', { value: freeze({ now }), writable: false });
defineProperty(scope, 'console', { value: freeze({ debug: line, error: line, info: line, log: line, warn: line }), writable: false });

const frozen = (value) => {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  freeze(value);
  for (const key of keys(value)) frozen(value[key]);
  return value;
};

let driver = null;
let timers = 0;
const loaded = new Map();
const host = freeze({
  schedule: (id) => send({ type: 'schedule', id }),
  post: (id, text) => send({ type: 'post', id, data: text }),
  startTimer: (id, ms) => { timers += 1; send({ type: 'timer', id, timer: timers, ms }); return timers; },
  stopTimer: (id, timer) => send({ type: 'untimer', id, timer }),
  fault: (id, reason) => send({ type: 'fault', id, during: 'run', message: wordsOf(reason) }),
});
const say = (method, id, value) => { if (typeof driver[method] === 'function') driver[method](id, value); };
const run = (id, kind, payload) => { driver.stage(id, kind, payload); return scope.__surface__.run(); };

function componentOf(module) {
  const served = loaded.get(module);
  if (served === undefined) throw new Error('the mod serves no module "' + module + '"');
  const draws = has.call(served.exports, served.component) ? served.exports[served.component] : undefined;
  if (typeof draws !== 'function') throw new Error('"' + module + '" exports no function "' + served.component + '"');
  return draws;
}

async function load({ runtime, modules, limits }) {
  try {
    const engine = await import(base + runtime);
    scope.h = engine.h;
    scope.Fragment = engine.Fragment;
    driver = engine.install(host, frozen(limits));
    for (const { module, file, component } of modules) loaded.set(module, { exports: await import(base + file), component });
    send({ type: 'loaded' });
  } catch (error) {
    send({ type: 'failed', message: wordsOf(error) });
  }
}

function take(message) {
  const { id } = message;
  switch (message.type) {
    case 'mount':
      driver.mount(id, componentOf(message.module), frozen(message.props));
      driver.resize(id, message.columns, message.rows);
      say('setWindowFocused', id, message.focused);
      say('setMotionReduced', id, message.still);
      return;
    case 'props': return driver.setProps(id, frozen(message.props));
    case 'size': return driver.resize(id, message.columns, message.rows);
    case 'focused': return say('setWindowFocused', id, message.on);
    case 'still': return say('setMotionReduced', id, message.on);
    case 'render': {
      const tree = run(id, 'render');
      if (typeof tree !== 'string') throw new Error('it returned nothing to draw');
      return send({ type: 'drawn', id, tree, pointer: driver.hasListener(id, 'pointer') === true, key: driver.hasListener(id, 'key') === true });
    }
    case 'pointer': return void run(id, 'pointer', frozen(message.event));
    case 'key': return void run(id, 'key', frozen(message.event));
    case 'tick': return void run(id, 'tick', message.timer);
    case 'held': return void run(id, 'held', { handle: message.handle, event: frozen(message.event) });
    case 'drop': return say('dropHeld', id, message.handles);
    case 'unmount': return driver.unmount(id);
  }
}

hear('message', (event) => {
  event.stopImmediatePropagation();
  const message = parse(event.data);
  if (message.type === 'load') return void load(message);
  if (message.type === 'ping') return send({ type: 'pong', turn: message.turn });
  try {
    take(message);
  } catch (error) {
    send({ type: 'fault', id: message.id, during: message.type, message: wordsOf(error) });
  }
});
tell(${JSON.stringify(READY)});
`;

const literal = (text: string): string => JSON.stringify(text);

/** A frame's files as they are served at its token: each name's type and text. */
export function codeFrameFiles(token: string, files: readonly { key: string; source: string }[]): Map<string, { mime: string; text: string }> {
  const script = (text: string) => ({ mime: 'text/javascript; charset=utf-8', text });
  const served = new Map([
    [CODE_FRAME_NAME, { mime: 'text/html; charset=utf-8', text: `<!doctype html><meta charset="utf-8"><script src="${SHELL_NAME}"></script>` }],
    [SHELL_NAME, script(SHELL)],
    [WORKER_NAME, script(WORKER)],
  ]);
  // Every import of a file is its key as one JSON string literal, which the engine wrote (2.1.337 cli.pretty.js:216747).
  const names = new Map(files.map(({ key }, index) => [literal(key), literal(addressOf(token) + fileName(index))]));
  const keys = new RegExp([...names.keys()].map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '$^', 'g');
  files.forEach(({ source }, index) => served.set(fileName(index), script(source.replace(keys, (key) => names.get(key)!))));
  return served;
}
