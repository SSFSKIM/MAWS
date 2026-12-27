// The happy-dom projects' environment (vitest.config.ts's `DOM`): vitest's own `happy-dom`, for a pool that gives each
// test file a fresh VM context inside a worker that lives on (`vmForks`). A context has its own window, modules and
// JavaScript globals. Two things around it are the process's, and are put right here so that a file passes or fails by
// itself, in any order, and sees the globals a file in a process of its own sees:
//
// - Node's globals. A context starts with JavaScript's alone. It is given Node's where a forked worker would have them:
//   those happy-dom has no version of (MessageChannel, structuredClone), and those of which vitest keeps Node's
//   (the timers, whose order happy-dom's differs in). Bytes are Node's kind throughout: a message port or a hash hands
//   back Node's `Uint8Array`, which a context's own would refuse in an `instanceof`; no literal makes one, so nothing in
//   a context holds the other kind.
// - What the files of one worker share. happy-dom keeps one copy of most of its classes for every window it makes
//   (`HTMLElement`, `Element`, `Range`), so a method a file stubs on a prototype and leaves there would reach the next
//   file's window; `process.env` and Node's own objects are the process's. They go back to how they were when a file's
//   window closes, whatever the file left, and a timer it left running is cleared. Node cuts small Buffers from one
//   pool, so where one lies in its `buffer` follows from every Buffer before it, and xterm's grapheme addon, given a
//   Buffer where a browser has none, reads `buffer` from its start: here each Buffer has its own.
import { runInNewContext } from 'node:vm';
import type { Environment } from 'vitest/runtime';
import { builtinEnvironments } from 'vitest/runtime';

const happy = builtinEnvironments['happy-dom'];
Buffer.poolSize = 0;
type Held = Record<PropertyKey, unknown>;

const NODE = ['global', 'Buffer', 'TextEncoder', 'TextDecoder', 'TransformStream', 'WritableStream', 'ReadableStream', 'queueMicrotask', 'atob', 'btoa', 'PerformanceEntry', 'PerformanceObserver', 'PerformanceObserverEntryList', 'performance', 'crypto'];
const BYTES = ['ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array'];

// JavaScript's own, whose prototypes end every chain below: they are the worker's, and vitest's code runs on them.
const intrinsic = new Set<unknown>(
  (runInNewContext('Object.getOwnPropertyNames(globalThis)') as string[]).flatMap((name) => {
    const value = (globalThis as unknown as Held)[name] as { prototype?: unknown } | undefined;
    return typeof value === 'function' ? [value, value.prototype] : [];
  }),
);

type Shape = Map<object, Map<PropertyKey, PropertyDescriptor>>;

/** The own properties of each class the window names and of those it extends, prototypes included, and of `more`. */
function shapeOf(window: object, more: unknown[]): Shape {
  const shape: Shape = new Map();
  const add = (held: unknown) => {
    for (let at = held; (typeof at === 'function' || (typeof at === 'object' && at !== null)) && !intrinsic.has(at) && !shape.has(at); at = Object.getPrototypeOf(at)) {
      const properties = Object.getOwnPropertyDescriptors(at) as Record<PropertyKey, PropertyDescriptor>;
      shape.set(at, new Map(Reflect.ownKeys(properties).map((key) => [key, properties[key]!])));
    }
  };
  for (const key of Object.getOwnPropertyNames(window)) {
    const value = Object.getOwnPropertyDescriptor(window, key)?.value as { prototype?: unknown } | undefined;
    if (typeof value !== 'function' || !/^[A-Z]/.test(key)) continue;
    add(value);
    add(value.prototype);
  }
  more.forEach(add);
  return shape;
}

const same = (a: PropertyDescriptor, b: PropertyDescriptor) => a.value === b.value && a.get === b.get && a.set === b.set && a.enumerable === b.enumerable && a.writable === b.writable;

function restore(shape: Shape): void {
  for (const [at, properties] of shape) {
    for (const key of Reflect.ownKeys(at)) if (!properties.has(key)) Reflect.deleteProperty(at, key);
    for (const [key, was] of properties) {
      const now = Object.getOwnPropertyDescriptor(at, key);
      if (!now || !same(now, was)) Reflect.defineProperty(at, key, was);
    }
  }
}

// Node's timers, each handle kept, so that those still pending when the window closes are cleared.
function keptTimers() {
  const handles = new Set<NodeJS.Timeout>();
  const kept = <F extends typeof setTimeout | typeof setInterval>(start: F): F => {
    const wrapped = (...args: Parameters<F>) => {
      const handle = (start as (...args: Parameters<F>) => NodeJS.Timeout)(...args);
      handles.add(handle);
      return handle;
    };
    return Object.defineProperties(wrapped, Object.getOwnPropertyDescriptors(start)) as unknown as F;
  };
  return { globals: { setTimeout: kept(setTimeout), setInterval: kept(setInterval), clearTimeout, clearInterval }, clear: () => handles.forEach((handle) => clearTimeout(handle)) };
}

const environment: Environment = {
  name: 'happy-dom',
  viteEnvironment: 'client',
  setup: happy.setup.bind(happy),
  async setupVM(options) {
    const vm = await happy.setupVM!(options);
    const window = vm.getVmContext() as Held;
    const give = (key: string, value: unknown) => Object.defineProperty(window, key, { value, configurable: true, writable: true, enumerable: false });
    for (const key of Object.getOwnPropertyNames(globalThis)) if (!(key in window) || BYTES.includes(key) || NODE.includes(key)) give(key, key === 'global' ? window : (globalThis as unknown as Held)[key]);
    const timers = keptTimers();
    for (const [key, value] of Object.entries(timers.globals)) give(key, value);
    const shape = shapeOf(window, [performance, crypto]);
    const env = { ...process.env };
    return {
      getVmContext: () => window,
      async teardown() {
        await vm.teardown();
        timers.clear();
        restore(shape);
        for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
        Object.assign(process.env, env);
      },
    };
  },
};
export default environment;
