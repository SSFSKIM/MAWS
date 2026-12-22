// The desktop surface of an engine with live drawings, for the built app (the mod client repair's U5;
// e2e/mod-client.spec.ts): the latency stub's MAWS_LATENCY_STUB_SURFACE. The band above the composer holds one `Client`
// of each mod in MODS, whose code it serves with a runtime of its own (RUNTIME) that keeps the engine's contract with
// the client (`install(host, limits)`, `h`, `Fragment`; types of 2.1.337), so nothing of the engine's is in this
// repository. What is asked of it goes to `<cwd>/surface.jsonl`, a line each; `<cwd>/reach.json` holds the addresses
// the hostile mod tries.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const RUNTIME = String.raw`
const flat = (children) => children.flat(Infinity).filter((child) => child !== null && child !== undefined && typeof child !== 'boolean').map((child) => (typeof child === 'number' ? String(child) : child));
export const h = (type, props, ...children) => {
  if (typeof type === 'function') return type({ ...props, children: flat(children) });
  const { children: _, onPress, onEvent, ...rest } = props ?? {};
  return { type, props: rest, children: flat(children), run: onPress ?? onEvent };
};
export const Fragment = ({ children }) => h('Box', { flexDirection: 'column' }, ...children);
const elements = Object.fromEntries(['Box', 'Text', 'Button', 'Input', 'Select', 'Link', 'Code', 'Markdown'].map((name) => [name, (props) => h(name, props, ...[props.children ?? []].flat())]));
export const install = (host) => {
  const instances = new Map();
  let staged = null;
  Object.defineProperty(globalThis, '__surface__', { value: Object.freeze({ run: () => { const go = staged; staged = null; return go?.(); } }) });
  const exported = (instance, node) => {
    if (typeof node === 'string') return node;
    const out = { type: node.type, props: node.props };
    if (node.run) instance.held.set((out.held = instance.held.size + 1), node.run);
    if (node.type === 'Button' || !node.run) out.children = node.children.map((child) => exported(instance, child));
    return out;
  };
  const acts = {
    render: (id, instance) => { instance.owed = false; return JSON.stringify(exported(instance, instance.draw(instance.props, instance.surface))); },
    pointer: (id, instance, event) => instance.pointer?.(event),
    key: (id, instance, event) => instance.key?.(event),
    tick: (id, instance, timer) => instance.timers.get(timer)?.(),
    held: (id, instance, { handle, event }) => instance.held.get(handle)?.(event),
  };
  return {
    mount: (id, draw, props) => {
      const instance = { draw, props, state: undefined, columns: 0, rows: 0, owed: false, pointer: null, key: null, held: new Map(), timers: new Map() };
      instance.surface = {
        elements,
        get state() { return instance.state; },
        get columns() { return instance.columns; },
        get rows() { return instance.rows; },
        setState: (next) => { instance.state = next; if (!instance.owed) { instance.owed = true; host.schedule(id); } },
        every: (ms, run) => { const timer = host.startTimer(id, ms); instance.timers.set(timer, run); return () => { instance.timers.delete(timer); host.stopTimer(id, timer); }; },
        onPointer: (run) => { instance.pointer = run; },
        onKey: (run) => { instance.key = run; },
        post: (data) => host.post(id, JSON.stringify(data)),
      };
      instances.set(id, instance);
    },
    setProps: (id, props) => { instances.get(id).props = props; },
    resize: (id, columns, rows) => { Object.assign(instances.get(id), { columns, rows }); },
    stage: (id, kind, payload) => { staged = () => acts[kind](id, instances.get(id), payload); },
    hasListener: (id, kind) => instances.get(id)[kind] !== null,
    unmount: (id) => { instances.delete(id); },
  };
};
`;

// Each mod's module, its state begun on its first call as the engine's types ask.
const MODS = {
  counter: `import { label } from "surface:///hooks/label.js";
export default (props, surface) => {
  const { Box, Text, Button } = surface.elements;
  if (surface.state === undefined) { surface.setState({ count: 0, beats: 0 }); surface.every(100, () => surface.setState({ ...surface.state, beats: surface.state.beats + 1 })); }
  const { count, beats } = surface.state;
  return h(Box, { flexDirection: 'row', gap: 1 }, h(Text, null, label(count)), h(Text, null, 'beat ' + beats), h(Button, { key: 'add', label: 'Add one', onPress: () => { surface.setState({ ...surface.state, count: count + 1 }); surface.post({ count: count + 1 }); } }));
};`,
  spinner: `export default (props, surface) => h(surface.elements.Button, { key: 'spin', label: 'Spin', onPress: () => { for (;;); } });`,
  thrower: `export default (props, surface) => h(surface.elements.Button, { key: 'throw', label: 'Throw', onPress: () => { throw new Error('it was asked to'); } });`,
  flooder: `export default (props, surface) => h(surface.elements.Button, { key: 'flood', label: 'Flood', onPress: () => { for (let n = 0; n < 5000; n += 1) surface.post(n); } });`,
  reacher: `const has = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'RTCPeerConnection', 'Worker', 'SharedWorker', 'importScripts', 'postMessage', 'close', 'navigator', 'location', 'caches', 'indexedDB', 'BroadcastChannel', 'MessageChannel', 'FontFace', 'Image', 'document', 'window', 'self', 'setTimeout', 'setInterval', 'queueMicrotask', 'Blob', 'maws', 'require', 'process'];
const inherited = [];
for (let at = globalThis; at; at = Object.getPrototypeOf(at)) for (const name of has) if (Object.prototype.hasOwnProperty.call(at, name) && at[name] !== undefined) inherited.push(name);
const tries = (props) => ({
  importHttp: () => import(props.http + '/import.js?' + props.secret),
  importData: () => import('data:text/javascript,export default 1'),
  importOther: () => import('maws-artifact://' + 'b2'.repeat(16) + '/0.js'),
  makeFunction: () => new Function('return 1')(),
  makeAsync: () => (async () => {}).constructor('return 1')(),
  evaluate: () => (0, eval)('1'),
  ownClock: () => AbortSignal.timeout(1),
  objectUrl: () => URL.createObjectURL('x'),
});
export default (props, surface) => {
  const { Box, Text, Markdown } = surface.elements;
  if (surface.state === undefined) {
    surface.setState('trying');
    (async () => {
      const got = [];
      for (const [name, attempt] of Object.entries(tries(props))) { try { await attempt(); got.push(name); } catch {} }
      surface.setState('reached: ' + JSON.stringify([...inherited, ...got]));
    })();
  }
  return h(Box, { flexDirection: 'column' }, h(Text, null, String(surface.state)), h(Markdown, { text: '![pixel](' + props.http + '/markdown.png?' + props.secret + ')' }), h('Svg', { alt: 'still', source: '<svg xmlns="http://www.w3.org/2000/svg"><image href="' + props.http + '/svg.png"/></svg>' }), h('Svg', { alt: 'frame', isInteractive: true, source: '<meta http-equiv="refresh" content="0;url=' + props.http + '/refresh"><img src="' + props.http + '/frame.png"><style>@import url(' + props.http + '/frame.css)</style>' }));
};`,
};
const moduleOf = (plugin) => `hooks/${plugin}.js`;
const files = (plugin) => [
  { key: 'claude:surface-runtime', source: RUNTIME },
  { key: `surface:///hooks/${plugin}.js`, source: MODS[plugin] },
  ...(plugin === 'counter' ? [{ key: 'surface:///hooks/label.js', source: `import counter from "surface:///hooks/counter.js"; export const label = (count) => 'count ' + count + (typeof counter === 'function' ? '' : ' alone');` }] : []),
];
const hashOf = (plugin) => createHash('sha256').update(Buffer.from(JSON.stringify(files(plugin)))).digest('hex');

const FIXTURES = join(fileURLToPath(new URL('../../spikes/protocol-probe/fixtures/', import.meta.url)));
const recordedInitialize = () => {
  const rows = readFileSync(join(FIXTURES, 'p4/p4-ux1c-mod-controls.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line).frame);
  const { request_id: id } = rows.find((frame) => frame.request?.subtype === 'initialize');
  return rows.find((frame) => frame.response?.request_id === id).response.response;
};
const NO_PANES = { panes: [], shown_id: null, focused_id: null, focus_requested_id: null };
const note = (request) => appendFileSync(join(process.cwd(), 'surface.jsonl'), `${JSON.stringify(request)}\n`);

function band() {
  const reach = JSON.parse(readFileSync(join(process.cwd(), 'reach.json'), 'utf8'));
  const client = (plugin) => ({ type: 'Client', props: { key: plugin, module: moduleOf(plugin), props: plugin === 'reacher' ? reach : null }, client: { plugin } });
  return { type: 'Box', props: { flexDirection: 'column' }, children: [{ type: 'Text', children: ['the band stands'] }, ...Object.keys(MODS).map(client)] };
}

export default function answer(request) {
  if (request.subtype.startsWith('ui_') && request.subtype !== 'ui_render') note(request);
  switch (request.subtype) {
    case 'initialize': return recordedInitialize();
    case 'ui_attach': return { surfaces: ['desktop'] };
    case 'ui_detach': return { detached: true, surfaces: [] };
    case 'ui_panes': return NO_PANES;
    case 'ui_render':
      return request.component === 'AbovePrompt'
        ? { tree: band(), props: request.props, rewritten: false, hooked: true, client_modules: Object.fromEntries(Object.keys(MODS).map((plugin) => [plugin, hashOf(plugin)])) }
        : { tree: { type: 'engine', ref: 0 }, props: request.props, rewritten: false, hooked: false };
    case 'ui_client_module':
      return { plugin: request.plugin, hash: hashOf(request.plugin), runtime: 'claude:surface-runtime', modules: [{ module: moduleOf(request.plugin), entry: `surface:///hooks/${request.plugin}.js`, component: 'default' }], limits: { nodes: 20_000, depth: 32, chars: 100_000, values: 20_000, dataDepth: 32 }, files: files(request.plugin) };
    case 'ui_client_press': return { handled: true, reached: request.event };
    case 'ui_message': return { handled: true };
    case 'ui_client_fault': return { handled: true };
    default: return request.subtype.startsWith('ui_') ? {} : null;
  }
}
