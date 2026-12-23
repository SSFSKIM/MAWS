// P5 O4 M3 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §C; D16, D25): the catalog's machine half
// over the bus. `catalog.engine` answers one cwd's engine view as the wire's shape, held until an invalidation, with a
// serial new for every read and a generation that moves on `plugins.changed`, on the watch of the engine's plugin state
// (a project's settings, an MCP file whose configured servers moved) and on `catalog.engineRefresh`, each with one
// `catalog.engineChanged`. The watch and the poll are fakes: what the state watch looks at is state-watch.test.ts's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commands, type CommandInput, type CommandName, type CommandOutput, type CommandResult } from '@shared/ipc/schema';
import { validateCommandOutput } from '@shared/ipc/validate';
import { PROJECT_A, recordedEngine } from '../../../test/support/catalog-inputs';
import { fakeBus, type FakeBus } from '../../../test/support/fake-bus';
import { startCatalogMachine } from './machine';
import type { PollFn, WatchFn } from './state-watch';

type EngineView = Awaited<ReturnType<typeof recordedEngine>>; // the join's view, with its Maps (main's normalize.ts)
const CONFIG_HOME = '/scratch-root/config';
const GLOBAL_CONFIG = `${CONFIG_HOME}/.claude.json`;
let endpoints: CommandOutput<'customization.serverEndpoints'>['servers'];
let stops: (() => void)[];

beforeEach(() => {
  endpoints = [];
  stops = [];
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.useRealTimers();
});

// The engine host as the machine's reads ask it, answering from a recorded view (its answers held to the contract's
// shape), with its `plugins.changed` and the listeners the part holds on it.
function host(view: () => Promise<EngineView>) {
  const asked: { name: string; input: unknown }[] = [];
  const listeners = new Set<() => void>();
  const dispatch = async (_owner: string, name: CommandName, input: unknown): Promise<CommandResult<CommandName>> => {
    asked.push({ name, input });
    const v = await view();
    const value = (() => {
      switch (name) {
        case 'plugins.env':
          return { binary: '/bin/claude', binaryError: null, configHome: CONFIG_HOME, globalConfig: GLOBAL_CONFIG };
        case 'plugins.list':
          return { plugins: v.installed };
        case 'plugins.available':
          return { plugins: v.available };
        case 'marketplaces.list':
          return { marketplaces: v.marketplaces };
        case 'plugins.marketplaceManifest':
          return v.manifests.get((input as CommandInput<'plugins.marketplaceManifest'>).name) ?? { state: 'unknown', owner: null, plugins: [] };
        case 'customization.inventory':
          return { skills: [], servers: (v.servers ?? []).map((n) => ({ name: n, scope: 'user', path: '/x/.claude.json', transport: 'http' })), warnings: [], serversRead: true };
        case 'customization.serverEndpoints':
          return { servers: endpoints };
        case 'plugins.directoryProvenance':
          return { pluginsDir: `${CONFIG_HOME}/plugins`, entries: [...v.directoryInstalled].map(([name, repositoryKey]) => ({ name, repositoryKey })) };
        default:
          throw new Error(`unexpected ${name}`);
      }
    })();
    const checked = commands[name].output.safeParse(value);
    if (!checked.success) throw new Error(`${name}: ${checked.error.message}`);
    return { ok: true, value: checked.data } as CommandResult<CommandName>;
  };
  const hosts = {
    dispatch,
    onEvent: ((name: string, listener: () => void) => {
      if (name !== 'plugins.changed') throw new Error(`the catalog's machine half listens to ${name}`);
      listeners.add(listener);
      return () => void listeners.delete(listener);
    }) as never,
  };
  return { asked, hosts, listeners, pluginsChanged: () => listeners.forEach((listener) => listener()) };
}

function machine(engine: ReturnType<typeof host>, over: { watch?: WatchFn; poll?: PollFn } = {}): FakeBus {
  const bus = fakeBus();
  const part = startCatalogMachine({ hosts: engine.hosts as never, bus, machineSettings: '/scratch-root/machine-settings.json', log: () => {}, ...over });
  stops.push(part.stop);
  return bus;
}

const engineOf = async (bus: FakeBus, cwd: string | null) => {
  const answer = await bus.invoke('catalog.engine', { cwd });
  if (!answer.ok) throw new Error(answer.error.message);
  return answer.value;
};
const lists = (engine: ReturnType<typeof host>) => engine.asked.filter((a) => a.name === 'plugins.list').length;
const inert: { watch: WatchFn; poll: PollFn } = { watch: () => ({ close: () => {}, on: () => undefined }), poll: () => ({ close: () => {} }) };

describe('the catalog’s machine half', () => {
  it('answers a cwd’s view held until plugins.changed, a serial new per read and a generation that moves, with one catalog.engineChanged', async () => {
    const engine = host(() => recordedEngine(PROJECT_A));
    const bus = machine(engine, inert);
    const first = await engineOf(bus, PROJECT_A);
    // each listed marketplace's manifest, in the listing's order (the recording's second has no clone: `unknown`)
    expect(first.view).toMatchObject({ cwd: PROJECT_A, manifests: [['maws-discover-test', expect.objectContaining({ state: 'read' })], ['maws-recorded-pins', expect.objectContaining({ state: 'unknown' })]], directoryInstalled: [] });
    expect(validateCommandOutput('catalog.engine', first).ok).toBe(true);
    const held = await engineOf(bus, PROJECT_A);
    expect(held).toEqual(first); // the same read, under the same generation
    expect(lists(engine)).toBe(1);
    engine.pluginsChanged();
    expect(bus.emittedOf('catalog.engineChanged')).toEqual([{ scope: 'all' }]);
    const again = await engineOf(bus, PROJECT_A);
    expect(again.generation).toBe(first.generation + 1);
    expect(again.serial).toBeGreaterThan(first.serial);
    expect(lists(engine)).toBe(2);
  });

  it('never answers a serial an earlier part answered: a second load’s reads go on past the first’s', async () => {
    const first = await engineOf(machine(host(() => recordedEngine(PROJECT_A)), inert), PROJECT_A);
    for (const stop of stops.splice(0)) stop();
    const second = await engineOf(machine(host(() => recordedEngine(PROJECT_A)), inert), PROJECT_A);
    expect(second.generation).toBe(first.generation); // a new part's reads begin again
    expect(second.serial).toBeGreaterThan(first.serial); // so the serial alone tells its view from the first's
  });

  it('forgets every view at catalog.engineRefresh, with one catalog.engineChanged', async () => {
    const engine = host(() => recordedEngine(PROJECT_A));
    const bus = machine(engine, inert);
    const before = await engineOf(bus, PROJECT_A);
    expect(await bus.invoke('catalog.engineRefresh', undefined)).toEqual({ ok: true, value: { ok: true } });
    expect(bus.emittedOf('catalog.engineChanged')).toEqual([{ scope: 'all' }]);
    const after = await engineOf(bus, PROJECT_A);
    expect(after.generation).toBe(before.generation + 1);
    expect(lists(engine)).toBe(2);
  });

  it('sees an outside change to a project’s settings: that project’s view is read again, with one catalog.engineChanged naming it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const watched = new Map<string, (event: string, filename: string | null) => void>();
    const watch: WatchFn = (dir, listener) => (watched.set(dir, listener), { close: () => void watched.delete(dir), on: () => undefined });
    const engine = host(() => recordedEngine(PROJECT_A));
    const bus = machine(engine, { watch, poll: inert.poll });
    const before = await engineOf(bus, PROJECT_A);
    watched.get(`${PROJECT_A}/.claude`)!('change', 'settings.local.json');
    await vi.advanceTimersByTimeAsync(1_100);
    expect(bus.emittedOf('catalog.engineChanged')).toEqual([{ scope: 'cwd', cwd: PROJECT_A }]);
    const after = await engineOf(bus, PROJECT_A);
    expect(after.generation).toBe(before.generation + 1);
    expect(after.serial).toBeGreaterThan(before.serial);
  });

  it('on a change of an MCP file, reads again and says so only when the configured servers moved', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const polled = new Map<string, () => void>();
    const poll: PollFn = (path, listener) => (polled.set(path, listener), { close: () => void polled.delete(path) });
    const engine = host(() => recordedEngine(PROJECT_A));
    const bus = machine(engine, { watch: inert.watch, poll });
    const before = await engineOf(bus, PROJECT_A);
    polled.get(GLOBAL_CONFIG)!(); // the engine rewrote its global file: stats, not servers
    await vi.advanceTimersByTimeAsync(1_100);
    expect(bus.emittedOf('catalog.engineChanged')).toEqual([]);
    expect(await engineOf(bus, PROJECT_A)).toEqual(before);
    endpoints = [{ name: 'linear', scope: 'user', path: GLOBAL_CONFIG, transport: 'http', url: 'https://mcp.linear.app/mcp' }]; // `claude mcp add --scope user`
    polled.get(GLOBAL_CONFIG)!();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(bus.emittedOf('catalog.engineChanged')).toEqual([{ scope: 'all' }]);
    expect((await engineOf(bus, PROJECT_A)).serial).toBeGreaterThan(before.serial);
  });
});
