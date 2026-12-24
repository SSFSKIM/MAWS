import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CommandName, EventName, PreloadBridge } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import { createBridge as createBridgeOf, type BridgeTransport } from './bridge';

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const OTHER = 'OtherMachineRef0000000' as MachineRef;
const createBridge = (transport: BridgeTransport) => createBridgeOf(transport, LOCAL);

function fakeTransport() {
  const listeners = new Map<string, Set<(event: unknown, payload: unknown, machine?: unknown) => void>>();
  const transport = {
    invoke: vi.fn<(channel: string, input: unknown, machine?: unknown) => Promise<unknown>>(async () => ({ ok: true, value: 'answer' })),
    on: vi.fn((channel: string, listener: (event: unknown, payload: unknown, machine?: unknown) => void) => {
      if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel)!.add(listener);
    }),
    removeListener: vi.fn((channel: string, listener: (event: unknown, payload: unknown, machine?: unknown) => void) => {
      listeners.get(channel)?.delete(listener);
    }),
  };
  const deliver = (channel: string, payload: unknown, machine?: unknown) => listeners.get(channel)?.forEach((l) => l({}, payload, machine));
  return { transport: transport as unknown as BridgeTransport & typeof transport, deliver, listeners };
}

// The page can call the bridge with any string; the registries' types do not reach across contextBridge.
const loose = (bridge: PreloadBridge) => bridge as unknown as {
  invoke(name: string, input?: unknown): Promise<unknown>;
  on(name: string, listener: (payload: unknown) => void): () => void;
};

describe('preload bridge', () => {
  it('answers a name outside the command registry with unknown_command, without touching IPC', async () => {
    const { transport } = fakeTransport();
    const result = await loose(createBridge(transport)).invoke('nope.thing');
    expect(result).toEqual({ ok: false, error: { code: 'unknown_command', message: 'unknown command: nope.thing' } });
    expect(transport.invoke).not.toHaveBeenCalled();
  });

  // P3-F (artifact-protocol finding 6): main answers the host's export request; no page can
  it('answers maws.artifact.exported with unknown_command without touching IPC', async () => {
    const { transport } = fakeTransport();
    const result = await loose(createBridge(transport)).invoke('maws.artifact.exported', { appSessionId: 'app-1', requestId: 'mcp-export', answer: { ok: false, error: 'fabricated' } });
    expect(result).toMatchObject({ ok: false, error: { code: 'unknown_command' } });
    expect(transport.invoke).not.toHaveBeenCalled();
  });

  it('refuses prototype keys as command names', async () => {
    const { transport } = fakeTransport();
    const result = await loose(createBridge(transport)).invoke('constructor');
    expect(result).toMatchObject({ ok: false, error: { code: 'unknown_command' } });
  });

  it('turns a transport rejection into an internal error rather than a rejected promise', async () => {
    const { transport } = fakeTransport();
    transport.invoke.mockRejectedValueOnce(new Error("No handler registered for 'maws:cmd:settings.get'"));
    const result = await createBridge(transport).invoke('settings.get', undefined);
    expect(result).toEqual({
      ok: false,
      error: { code: 'internal', message: "No handler registered for 'maws:cmd:settings.get'" },
    });
  });

  // P5 O8 M7b: a main-only event (`MAIN_ONLY_EVENTS`) is no window's: the raw project channel's journal is read by main and
  // the endpoint alone, a window sees only `org.channel.*`
  it('throws synchronously for a main-only event, channel.changed, without touching IPC', () => {
    const { transport } = fakeTransport();
    expect(() => loose(createBridge(transport)).on('channel.changed', () => {})).toThrow('unknown event: channel.changed');
    expect(transport.on).not.toHaveBeenCalled();
  });

  it('delivers a registered event’s payload, without the IPC event object, until unsubscribed', () => {
    const { transport, deliver, listeners } = fakeTransport();
    const listener = vi.fn();
    const off = createBridge(transport).on('pty.data', listener);
    deliver('maws:evt:pty.data', { ptyId: 'p1', data: 'x' }, OTHER);
    expect(listener).toHaveBeenCalledExactlyOnceWith({ ptyId: 'p1', data: 'x' }, OTHER);
    off();
    deliver('maws:evt:pty.data', { ptyId: 'p1', data: 'y' });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listeners.get('maws:evt:pty.data')?.size).toBe(0);
  });
});

// Compile-time: the registries type the bridge.
void ((bridge: PreloadBridge) => {
  const name: CommandName = 'settings.get';
  const event: EventName = 'settings.changed';
  void bridge.invoke(name, undefined);
  bridge.on(event, (state) => void state.resolvedTheme);
});

// Debt wave 4: the sandboxed preload bundles its whole import graph, so the allowlist is X2's zod-free name lists and
// nothing it imports reaches a registry module or zod (235 kB, then 313 kB, when it imported the registries).
describe('preload bundle', () => {
  it('imports no schema: its module graph reaches neither `@shared/ipc/schema` nor zod', () => {
    const src = resolve(__dirname, '..');
    const seen = new Set<string>();
    const bare = new Set<string>();
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const text = readFileSync(file, 'utf8');
      // value imports, re-exports, side-effect imports and dynamic imports: `import type` and `export type` are erased
      const specs = [
        ...text.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+'([^']+)'/gms),
        ...text.matchAll(/^import\s+'([^']+)'/gm),
        ...text.matchAll(/\b(?:import|require)\(\s*'([^']+)'\s*\)/g),
      ];
      for (const [, spec] of specs) {
        if (spec.startsWith('.') || spec.startsWith('@shared/')) {
          const base = spec.startsWith('.') ? resolve(dirname(file), spec) : resolve(src, 'shared', spec.slice(8));
          walk(existsSync(`${base}.ts`) ? `${base}.ts` : resolve(base, 'index.ts'));
        } else bare.add(spec);
      }
    };
    walk(resolve(__dirname, 'index.ts'));
    expect([...bare]).toEqual(['electron']);
    expect([...seen].filter((f) => f.includes('/shared/ipc/schema'))).toEqual([]);
    expect(seen).toContain(resolve(src, 'shared/ipc/names.ts'));
  });
});
