// The happy-dom projects' environment (vitest.config.ts): vitest's own `happy-dom`, for a pool that gives each test
// file a fresh VM context inside a worker that lives on (`vmForks`). A context has its own window, modules and
// JavaScript globals; two things around it are the process's, and are put right here:
//
// - The globals. A context starts with JavaScript's alone, where a forked worker has Node's too. Those a page also has
//   and happy-dom doesn't make (MessageChannel, BroadcastChannel) and those Node's test code reads are given to it. Bytes
//   are Node's kind throughout: a message port, a hash or a file hands back Node's `Uint8Array`, which a context's own
//   would refuse as an `instanceof`, and no literal makes one, so nothing in a context holds the other kind.
// - What the files of one worker share. happy-dom keeps one copy of most of its classes for every window it makes
//   (`HTMLElement`, `Element`, `Range`), so a method a file stubs on a prototype and leaves there would reach the next
//   file's window; and `process.env` is the process's own. Both go back to how they were when a file's window closes,
//   whatever the file left behind, so a file passes or fails by itself.
import type { Environment } from 'vitest/runtime';
import { builtinEnvironments } from 'vitest/runtime';

const happy = builtinEnvironments['happy-dom'];

const BYTES = ['ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array'];

type Shape = Map<object, Map<PropertyKey, PropertyDescriptor>>;

/** The own properties of every class the window names and of what those extend, prototypes included. */
function shapeOf(window: object): Shape {
  const shape: Shape = new Map();
  const add = (held: unknown) => {
    // JavaScript's own (Object, Function, Array) end each chain: they are the worker's, and vitest's code runs on them.
    for (let at = held; (typeof at === 'function' || (typeof at === 'object' && at !== null)) && !BUILT_IN.has(at) && !shape.has(at); at = Object.getPrototypeOf(at)) {
      const properties = Object.getOwnPropertyDescriptors(at) as Record<PropertyKey, PropertyDescriptor>;
      shape.set(at, new Map(Reflect.ownKeys(properties).map((key) => [key, properties[key]!])));
    }
  };
  for (const key of Object.getOwnPropertyNames(window)) {
    const value = Object.getOwnPropertyDescriptor(window, key)?.value as unknown;
    if (typeof value !== 'function' || !/^[A-Z]/.test(key)) continue;
    add(value);
    add(value.prototype);
  }
  return shape;
}

const BUILT_IN = new Set<unknown>(
  Object.getOwnPropertyNames(globalThis).flatMap((name) => {
    const value = Object.getOwnPropertyDescriptor(globalThis, name)?.value as unknown;
    return typeof value === 'function' ? [value, value.prototype] : [];
  }),
);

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

export default {
  name: 'happy-dom',
  viteEnvironment: 'client',
  setup: happy.setup.bind(happy),
  async setupVM(options) {
    const vm = await happy.setupVM!(options);
    const window = vm.getVmContext();
    for (const key of Object.getOwnPropertyNames(globalThis)) {
      if (key in window && !BYTES.includes(key)) continue;
      Object.defineProperty(window, key, { ...Object.getOwnPropertyDescriptor(globalThis, key)!, configurable: true });
    }
    const shape = shapeOf(window);
    const env = { ...process.env };
    return {
      getVmContext: () => window,
      async teardown() {
        await vm.teardown();
        restore(shape);
        for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
        Object.assign(process.env, env);
      },
    };
  },
} satisfies Environment;
