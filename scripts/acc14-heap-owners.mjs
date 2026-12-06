// A V8 heap snapshot's owners (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M17's heap by owner; M1's
// diagnostics may reuse it): retained size by class, as DevTools' Summary counts it, from the dominator tree, with every
// label from a vetted list, so nothing a heap holds (a transcript, a path, a title) can become a label.
//
// A snapshot is read as a stream (one of a large daemon's heap is too long for a single JSON.parse), keeping only the
// node and edge fields the reduction needs and, of its strings, only the names of the top candidate classes. A label is
// a V8 node type, `(closure)` for every function, or an object's constructor name when it is on the vetted list (the
// script's own runtime's global constructors, Node's internal classes below, and the names a build declares as a class
// or function, read from its bundle: `declaredNames`); every other constructor is summed under `other`.
import { Buffer } from 'node:buffer';
import { closeSync, createReadStream, openSync, readSync } from 'node:fs';

// V8's node types, the only type labels kept
export const NODE_TYPES = ['hidden', 'array', 'string', 'object', 'code', 'closure', 'regexp', 'number', 'native', 'synthetic', 'concatenated string', 'sliced string', 'symbol', 'bigint', 'object shape'];

// Node's own classes, which no bundle declares
export const NODE_CLASSES = ['EventEmitter', 'Socket', 'Server', 'Readable', 'Writable', 'Duplex', 'Transform', 'PassThrough', 'ReadableState', 'WritableState', 'BufferList', 'TCP', 'Pipe', 'TTY', 'Process', 'ChildProcess', 'Timeout', 'TimersList', 'Immediate', 'ImmediateList', 'FSReqCallback', 'FSEvent', 'FSWatcher', 'StatWatcher', 'Stats', 'WriteWrap', 'ShutdownWrap', 'TCPConnectWrap', 'PipeConnectWrap', 'Module', 'Interface', 'Signal', 'MessagePort', 'Worker', 'Hash', 'Hmac', 'Cipher', 'KeyObject', 'ZlibBase', 'Zlib', 'Inflate', 'Deflate', 'Gunzip', 'Gzip', 'IncomingMessage', 'ServerResponse', 'ClientRequest', 'Agent', 'HTTPParser', 'TLSSocket', 'TLSWrap', 'SecureContext', 'Histogram', 'RecordableHistogram', 'PerformanceObserver', 'AsyncResource', 'AsyncLocalStorage', 'Dirent', 'Dir', 'FileHandle', 'StringDecoder', 'Session'];

const CODE_WORD = /^[A-Za-z_$][\w$]{0,79}$/;

/** The names `path` (a build's bundle, or a JS file) declares as a class or a function. */
export function declaredNames(path) {
  const names = new Set();
  const declared = /\b(?:class|function\*?)\s+([A-Za-z_$][\w$]{0,79})/g;
  const fd = openSync(path, 'r');
  try {
    const chunk = Buffer.alloc(1 << 22);
    let carry = '';
    for (;;) {
      const read = readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) break;
      const text = carry + chunk.subarray(0, read).toString('latin1');
      for (const match of text.matchAll(declared)) names.add(match[1]);
      carry = text.slice(-100);
    }
  } finally {
    closeSync(fd);
  }
  return names;
}

/** The vetted labels: this runtime's global constructors, Node's classes, and `declared` (a build's names). */
export function vettedNames(declared = []) {
  const globals = Object.getOwnPropertyNames(globalThis).filter((name) => /^[A-Z]/.test(name) && typeof globalThis[name] === 'function');
  return new Set([...globals, ...NODE_CLASSES, ...declared].filter((name) => CODE_WORD.test(name)));
}


const SECTION = { nodes: Buffer.from('"nodes":['), edges: Buffer.from('"edges":['), strings: Buffer.from('"strings":[') };

/**
 * A V8 heap snapshot read as a stream: the node and edge fields this reduction needs, and of its strings only those
 * `wantStrings(graph)` names once the graph is read (a snapshot of a large heap is too long for one JSON.parse).
 */
export async function readHeapSnapshot(path, wantStrings, chunkBytes = 1 << 22) {
  let head = Buffer.alloc(0);
  let meta = null;
  let state = 'head';
  let nodes = null;
  let edges = null;
  let value = 0;
  let inNumber = false;
  let at = 0; // numbers read in the section
  let pending = Buffer.alloc(0); // a section marker's search window
  const strings = new Map();
  let stringIndex = 0;
  let inString = false;
  let escaped = false;
  let parts = null; // the string being kept
  let stringsWanted = null;
  const begin = (section) => {
    state = section;
    at = 0;
    value = 0;
    inNumber = false;
  };
  const stash = (index, number) => {
    if (state === 'nodes') {
      const field = index % meta.nodeFields;
      const node = (index - field) / meta.nodeFields;
      if (field === meta.nf.type) nodes.type[node] = number;
      else if (field === meta.nf.name) nodes.name[node] = number;
      else if (field === meta.nf.self) nodes.self[node] = number;
      else if (field === meta.nf.edges) nodes.edgeCount[node] = number;
    } else {
      const field = index % meta.edgeFields;
      const edge = (index - field) / meta.edgeFields;
      if (field === meta.ef.type) edges.type[edge] = number;
      else if (field === meta.ef.to) edges.to[edge] = number / meta.nodeFields;
    }
  };
  // Numbers until the section's `]`; answers where it ended, or -1
  const numbers = (chunk, from) => {
    for (let i = from; i < chunk.length; i += 1) {
      const byte = chunk[i];
      if (byte >= 48 && byte <= 57) {
        value = value * 10 + (byte - 48);
        inNumber = true;
        continue;
      }
      if (inNumber) {
        stash(at, value);
        at += 1;
        value = 0;
        inNumber = false;
      }
      if (byte === 93) return i + 1;
    }
    return -1;
  };
  // Looks for `marker` across chunks; answers the offset after it in `chunk`, or -1
  const seek = (chunk, from, marker) => {
    const window = Buffer.concat([pending, chunk.subarray(from)]);
    const found = window.indexOf(marker);
    if (found === -1) {
      pending = window.subarray(Math.max(0, window.length - marker.length + 1));
      return -1;
    }
    const after = found + marker.length - pending.length + from;
    pending = Buffer.alloc(0);
    return after;
  };
  const readStrings = (chunk, from) => {
    let start = inString ? from : -1;
    for (let i = from; i < chunk.length; i += 1) {
      const byte = chunk[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (byte === 92) escaped = true;
        else if (byte === 34) {
          inString = false;
          if (parts !== null) {
            parts.push(chunk.subarray(start, i + 1));
            strings.set(stringIndex, JSON.parse(Buffer.concat(parts).toString('utf8')));
            parts = null;
          }
          stringIndex += 1;
        }
        continue;
      }
      if (byte === 34) {
        inString = true;
        start = i;
        parts = stringsWanted.has(stringIndex) ? [] : null;
      } else if (byte === 93) return true;
    }
    if (inString && parts !== null) parts.push(chunk.subarray(start));
    return false;
  };
  for await (const chunk of createReadStream(path, { highWaterMark: chunkBytes })) {
    let offset = 0;
    while (offset < chunk.length && state !== 'done') {
      if (state === 'head') {
        const window = Buffer.concat([head, chunk.subarray(offset)]);
        const found = window.indexOf(SECTION.nodes);
        if (found === -1) {
          head = window;
          offset = chunk.length;
          continue;
        }
        const text = window.subarray(0, found).toString('utf8').trim().replace(/,$/, '');
        const { snapshot } = JSON.parse(`${text}}`);
        meta = metaOf(snapshot);
        nodes = { type: new Uint8Array(meta.nodeCount), name: new Uint32Array(meta.nodeCount), self: new Float64Array(meta.nodeCount), edgeCount: new Uint32Array(meta.nodeCount) };
        edges = { type: new Uint8Array(meta.edgeCount), to: new Uint32Array(meta.edgeCount) };
        offset = found + SECTION.nodes.length - head.length + offset;
        head = Buffer.alloc(0);
        begin('nodes');
      } else if (state === 'nodes' || state === 'edges') {
        const ended = numbers(chunk, offset);
        if (ended === -1) offset = chunk.length;
        else {
          offset = ended;
          if (state === 'nodes') begin('seek-edges');
          else {
            stringsWanted = wantStrings({ meta, nodes, edges }); // the graph is whole: the strings it names are known
            begin('seek-strings');
          }
        }
      } else if (state === 'seek-edges' || state === 'seek-strings') {
        const found = seek(chunk, offset, state === 'seek-edges' ? SECTION.edges : SECTION.strings);
        if (found === -1) offset = chunk.length;
        else {
          offset = found;
          begin(state === 'seek-edges' ? 'edges' : 'strings');
        }
      } else if (state === 'strings') {
        const done = readStrings(chunk, offset);
        offset = chunk.length;
        if (done) state = 'done';
      }
    }
  }
  if (meta === null || state !== 'done') throw new Error('not a whole heap snapshot');
  return { meta, nodes, edges, strings };
}

function metaOf(snapshot) {
  const { meta } = snapshot;
  const nodeFields = meta.node_fields.length;
  const edgeFields = meta.edge_fields.length;
  const nodeTypes = meta.node_types[0];
  const edgeTypes = meta.edge_types[0];
  return {
    nodeFields,
    edgeFields,
    nodeCount: snapshot.node_count,
    edgeCount: snapshot.edge_count,
    nodeTypes,
    edgeTypes,
    nf: { type: meta.node_fields.indexOf('type'), name: meta.node_fields.indexOf('name'), self: meta.node_fields.indexOf('self_size'), edges: meta.node_fields.indexOf('edge_count') },
    ef: { type: meta.edge_fields.indexOf('type'), to: meta.edge_fields.indexOf('to_node') },
  };
}

// The dominator tree (Cooper, Harvey and Kennedy's iterative algorithm over a postorder, as DevTools builds it), each
// object's retained size, and the retained size by class: a class counts an object only when no object of the same
// class dominates it, so nested instances are not counted twice. A weak edge never retains; a shortcut only from the root.
export function heapOwnersOf({ meta, nodes, edges }, { candidates = 100 } = {}) {
  const n = meta.nodeCount;
  const first = new Uint32Array(n + 1);
  for (let i = 0; i < n; i += 1) first[i + 1] = first[i] + nodes.edgeCount[i];
  const weak = meta.edgeTypes.indexOf('weak');
  const shortcut = meta.edgeTypes.indexOf('shortcut');
  const essential = (from, edge) => edges.type[edge] !== weak && (edges.type[edge] !== shortcut || from === 0);
  // postorder from the root
  const order = new Uint32Array(n);
  const post = new Int32Array(n).fill(-1);
  const cursor = new Uint32Array(n);
  const stack = new Uint32Array(n);
  const seen = new Uint8Array(n);
  let top = 0;
  let count = 0;
  stack[top++] = 0;
  seen[0] = 1;
  cursor[0] = first[0];
  while (top > 0) {
    const node = stack[top - 1];
    let next = -1;
    for (let edge = cursor[node]; edge < first[node + 1]; edge += 1) {
      const to = edges.to[edge];
      if (!seen[to] && essential(node, edge)) {
        cursor[node] = edge + 1;
        next = to;
        break;
      }
    }
    if (next === -1) {
      cursor[node] = first[node + 1];
      top -= 1;
      post[node] = count;
      order[count] = node;
      count += 1;
    } else {
      seen[next] = 1;
      cursor[next] = first[next];
      stack[top++] = next;
    }
  }
  // predecessors of each reachable node, by postorder number
  const predCount = new Uint32Array(count + 1);
  for (let node = 0; node < n; node += 1) {
    if (post[node] === -1) continue;
    for (let edge = first[node]; edge < first[node + 1]; edge += 1) if (essential(node, edge) && post[edges.to[edge]] !== -1) predCount[post[edges.to[edge]] + 1] += 1;
  }
  for (let k = 0; k < count; k += 1) predCount[k + 1] += predCount[k];
  const preds = new Uint32Array(predCount[count]);
  const fill = predCount.slice(0, count);
  for (let node = 0; node < n; node += 1) {
    if (post[node] === -1) continue;
    for (let edge = first[node]; edge < first[node + 1]; edge += 1) {
      const to = post[edges.to[edge]];
      if (essential(node, edge) && to !== -1) preds[fill[to]++] = post[node];
    }
  }
  const root = count - 1;
  const dom = new Int32Array(count).fill(-1);
  dom[root] = root;
  const intersect = (a, b) => {
    while (a !== b) {
      while (a < b) a = dom[a];
      while (b < a) b = dom[b];
    }
    return a;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (let k = root - 1; k >= 0; k -= 1) {
      let idom = -1;
      for (let p = predCount[k]; p < predCount[k + 1]; p += 1) {
        const pred = preds[p];
        if (dom[pred] === -1) continue;
        idom = idom === -1 ? pred : intersect(pred, idom);
      }
      if (idom !== -1 && dom[k] !== idom) {
        dom[k] = idom;
        changed = true;
      }
    }
  }
  const retained = new Float64Array(count);
  for (let k = 0; k < count; k += 1) retained[k] = nodes.self[order[k]];
  for (let k = 0; k < root; k += 1) retained[dom[k]] += retained[k];
  // classes: an object's constructor name, else its type
  const object = meta.nodeTypes.indexOf('object');
  const classIds = new Map();
  const classOf = new Uint32Array(count);
  const keys = [];
  for (let k = 0; k < count; k += 1) {
    const node = order[k];
    const type = nodes.type[node];
    const key = type === object ? `${type}:${nodes.name[node]}` : `t:${type}`; // every function is one class, `(closure)`
    let id = classIds.get(key);
    if (id === undefined) {
      id = keys.length;
      classIds.set(key, id);
      keys.push({ type, name: type === object ? nodes.name[node] : null, count: 0, self: 0, retained: 0 });
    }
    classOf[k] = id;
    keys[id].count += 1;
    keys[id].self += nodes.self[node];
  }
  // retained by class, walking the dominator tree with each class's open count
  const childCount = new Uint32Array(count + 1);
  for (let k = 0; k < root; k += 1) childCount[dom[k] + 1] += 1;
  for (let k = 0; k < count; k += 1) childCount[k + 1] += childCount[k];
  const kids = new Uint32Array(Math.max(childCount[count], 1));
  const place = childCount.slice(0, count);
  for (let k = 0; k < root; k += 1) kids[place[dom[k]]++] = k;
  const open = new Uint32Array(keys.length);
  const walk = new Int32Array(2 * count + 1);
  let depth = 0;
  walk[depth++] = root;
  while (depth > 0) {
    const item = walk[--depth];
    if (item < 0) {
      open[classOf[~item]] -= 1;
      continue;
    }
    const id = classOf[item];
    if (open[id] === 0) keys[id].retained += retained[item];
    open[id] += 1;
    walk[depth++] = ~item;
    for (let c = childCount[item]; c < childCount[item + 1]; c += 1) walk[depth++] = kids[c];
  }
  const synthetic = meta.nodeTypes.indexOf('synthetic');
  const ranked = keys.filter((key) => key.type !== synthetic).sort((a, b) => b.retained - a.retained).slice(0, candidates);
  return { totalBytes: retained[root], reachable: count, ranked };
}

/**
 * A heap snapshot's top owners, labelled from `names` (vettedNames) alone: a V8 node type, `(closure)`, a vetted
 * constructor name, or `other` for every constructor not on the list (whose retained sizes are summed, so `other` can
 * count an object twice when one of its classes dominates another).
 */
export async function heapOwners(path, { top = 30, chunkBytes, names = vettedNames() } = {}) {
  let found = null;
  const snapshot = await readHeapSnapshot(path, (graph) => {
    found = heapOwnersOf(graph);
    return new Set(found.ranked.filter((key) => key.name !== null).map((key) => key.name));
  }, chunkBytes);
  const { nodeTypes } = snapshot.meta;
  const merged = new Map();
  for (const key of found.ranked) {
    const typeName = nodeTypes[key.type];
    let label = NODE_TYPES.includes(typeName) ? `(${typeName})` : '(other type)';
    if (key.name !== null) {
      const text = snapshot.strings.get(key.name);
      label = typeof text === 'string' && names.has(text) ? text : 'other';
    }
    const entry = merged.get(label) ?? { name: label, count: 0, selfKiB: 0, retainedKiB: 0 };
    entry.count += key.count;
    entry.selfKiB += key.self / 1_024;
    entry.retainedKiB += key.retained / 1_024;
    merged.set(label, entry);
  }
  const owners = [...merged.values()].sort((a, b) => b.retainedKiB - a.retainedKiB).slice(0, top).map((entry) => ({ ...entry, selfKiB: Math.round(entry.selfKiB), retainedKiB: Math.round(entry.retainedKiB) }));
  return { totalKiB: Math.round(found.totalBytes / 1_024), objects: found.reachable, owners };
}

// acc14 (diagnostic, never committed to master): self size by V8 node type; the internal groups of the code, hidden,
// array, object shape and native types by name, a name kept only when it is a V8 internal one (VETTED_INTERNAL or the
// `system / <Class>` form V8 gives its own objects), else summed as `(other <type>)`; and the self sizes alone of the
// strings of at least `bigString` bytes (a bundle's source is one), never their text.
const INTERNAL_FORM = /^system \/ [A-Z][A-Za-z]{1,48}$/;
const VETTED_INTERNAL = new Set(['(code)', '(compiled code)', '(bytecode)', '(BytecodeArray)', '(shared function info)', '(script)', '(scope info)', '(feedback vector)', '(feedback metadata)', '(object properties)', '(object elements)', '(map descriptors)', '(transition array)', '(prototype transitions)', '(context data)', '(code relocation info)', '(code deopt data)', '(constant pool)', '(handler table)', '(source position table)', '(internalized strings)', '(object shape)', '(array literals)', '(object literals)', '(function scope info)', '(preparse data)', '(source positions)', '(Bytecode)', '(Code)', '(Script)', '(SharedFunctionInfo)', '(ScopeInfo)', '(FeedbackVector)', '(FeedbackMetadata)', '(PreparseData)']);
export async function typeTotals(path, { bigString = 8_192, groups = 80 } = {}) {
  let picked = [];
  const snapshot = await readHeapSnapshot(path, ({ meta, nodes }) => {
    const grouped = new Set(['code', 'hidden', 'array', 'object shape', 'native'].map((t) => meta.nodeTypes.indexOf(t)));
    const sums = new Map();
    for (let i = 0; i < meta.nodeCount; i += 1) {
      if (!grouped.has(nodes.type[i])) continue;
      const key = `${nodes.type[i]}:${nodes.name[i]}`;
      const e = sums.get(key) ?? { type: nodes.type[i], name: nodes.name[i], count: 0, self: 0 };
      e.count += 1;
      e.self += nodes.self[i];
      sums.set(key, e);
    }
    picked = [...sums.values()].sort((a, b) => b.self - a.self).slice(0, groups);
    return new Set(picked.map((e) => e.name));
  });
  const { meta, nodes, strings } = snapshot;
  const byType = {};
  const big = [];
  const stringType = meta.nodeTypes.indexOf('string');
  for (let i = 0; i < meta.nodeCount; i += 1) {
    const t = meta.nodeTypes[nodes.type[i]] ?? 'unknown';
    const e = (byType[t] ??= { count: 0, selfKiB: 0 });
    e.count += 1;
    e.selfKiB += nodes.self[i] / 1_024;
    if (nodes.type[i] === stringType && nodes.self[i] >= bigString) big.push(nodes.self[i]);
  }
  for (const e of Object.values(byType)) e.selfKiB = Math.round(e.selfKiB);
  const internal = new Map();
  for (const e of picked) {
    const type = meta.nodeTypes[e.type];
    const text = strings.get(e.name);
    const label = typeof text === 'string' && (VETTED_INTERNAL.has(text) || INTERNAL_FORM.test(text)) ? `${type}: ${text}` : `(other ${type})`;
    const m = internal.get(label) ?? { label, count: 0, selfKiB: 0 };
    m.count += e.count;
    m.selfKiB += e.self / 1_024;
    internal.set(label, m);
  }
  return { byType, internal: [...internal.values()].map((m) => ({ ...m, selfKiB: Math.round(m.selfKiB) })).sort((a, b) => b.selfKiB - a.selfKiB), bigStrings: big.sort((a, b) => b - a) };
}
