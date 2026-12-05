// The shells no session owns keep spawning (P5 O6 M2, docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, "Ids
// the renderer mints"): Settings › Engine's update terminal, the Drive setup terminal and the diagnostics strip's echo
// test each file their shell under an owner the page mints. The page's client lowers every id it sends and refuses a
// bare one, so each owner is followed from where it is made to the `pty.spawn` main receives: the real producer, the
// real Terminal tool and page registry where the owner goes through them, and the page's client over a fake main that
// speaks bare ids. Only the emulator is a fake.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import type { AppSessionId } from '@shared/graph/ids';
import { GWS_INSTALL } from '../delivery/copy';
import { openGwsTerminal } from '../delivery/SendToSheet';
import { createClient } from '../ipc/client';
import { panelHost } from '../panel/host';
import type { PanelToolInit } from '../panel/tool';
import { openEngineUpdate } from '../settings-tab/engine-update';
import { createEchoStore, ECHO_MARKER } from '../stores/echo';
import { terminalTool, type TerminalParams } from '../tools/terminal';
import { terminals, TerminalRegistry } from './registry';
import { FakeRenderer } from './renderer.fake';
import { readDocumentFont, readDocumentTheme, TERMINAL_TOKEN_NAMES } from './theme';

vi.mock('./renderer', async (actual) => ({ ...(await actual<typeof import('./renderer')>()), createRenderer: async (_kind: string, opts: never) => new FakeRenderer(opts) }));

// Main's side of the preload bridge: bare ids in and out, and the machine each invoke was addressed to. Its PTY host
// answers a spawn, and a write with the echo test's marker line.
function fakeMain() {
  const listeners = new Map<string, Set<(payload: unknown, machine?: MachineRef) => void>>();
  const sent: { name: string; payload: unknown }[] = [];
  const send = (name: string, payload: unknown) => {
    sent.push({ name, payload });
    listeners.get(name)?.forEach((listener) => listener(payload, TEST_MACHINE));
  };
  const invoke = vi.fn<(name: string, input: unknown, machine?: MachineRef) => Promise<unknown>>(async (name) => {
    switch (name) {
      case 'pty.spawn':
        return { ok: true, value: { ptyId: 'pty-1', pid: 4242 } };
      case 'pty.write':
        setTimeout(() => send('pty.data', { ptyId: 'pty-1', offset: 0, data: new TextEncoder().encode(`${ECHO_MARKER}\r\n`) }));
        return { ok: true, value: undefined };
      case 'pty.hostState':
        return { ok: true, value: { state: 'ready', pid: 42, restarts: 0, revision: 1 } };
      default:
        return { ok: true, value: undefined };
    }
  });
  const on = vi.fn((name: string, listener: (payload: unknown, machine?: MachineRef) => void) => {
    const set = listeners.get(name) ?? new Set();
    set.add(listener);
    listeners.set(name, set);
    return () => set.delete(listener);
  });
  const bridge = { localMachine: TEST_MACHINE, invoke, on } as unknown as PreloadBridge;
  return { bridge, sent, spawns: () => invoke.mock.calls.filter(([name]) => name === 'pty.spawn').map(([, input, machine]) => ({ input, machine })) };
}

let main: ReturnType<typeof fakeMain>;

beforeEach(() => {
  for (const name of TERMINAL_TOKEN_NAMES) document.documentElement.style.setProperty(name, 'fixture'); // the tokens the emulator's theme reads (any value)
  main = fakeMain();
  window.maws = main.bridge;
});

// A case's terminals are released at its end, which stops their timers: an ack (16 ms after output) or a resize left
// pending fired after the teardown on a slow runner, against a bridge with no invoke or, past the file's last case, no
// window at all, and failed the shard as an unhandled error (runs 47295296601 and 47413007910).
afterEach(() => {
  for (const { id } of terminals.list()) terminals.release(id);
  vi.restoreAllMocks();
  window.maws = { localMachine: TEST_MACHINE } as unknown as PreloadBridge;
});

// Opens what `open` asks the panel host for as the page would (the Terminal tool's state, then its view's mount) and
// answers the `pty.spawn` main received.
// The page's registry outlives a test, so each tab has a label of its own.
async function spawnThroughTerminalTab(instanceId: string, open: () => string) {
  const addTool = vi.spyOn(panelHost, 'addTool').mockReturnValue(instanceId);
  open();
  const [, init] = addTool.mock.calls[0]!;
  const state = terminalTool.createState({ ...init, session: null, instanceId } as PanelToolInit<TerminalParams>);
  terminals.mount(state.terminalId!, document.body.appendChild(document.createElement('div')));
  await vi.waitFor(() => expect(main.spawns()).toHaveLength(1));
  return main.spawns()[0]!;
}

describe('a synthetic pty owner reaches main as a bare id on the local machine', () => {
  it("Settings › Engine's update terminal", async () => {
    const spawn = await spawnThroughTerminalTab('terminal:1', openEngineUpdate);
    expect(spawn).toEqual({ input: expect.objectContaining({ appSessionId: 'maws-engine-update', label: 'terminal:1', cwd: '/' }), machine: TEST_MACHINE });
  });

  it('the Drive setup terminal', async () => {
    const spawn = await spawnThroughTerminalTab('terminal:2', () => openGwsTerminal(GWS_INSTALL));
    expect(spawn).toEqual({ input: expect.objectContaining({ appSessionId: 'maws-gws-setup', label: 'terminal:2', cwd: '/' }), machine: TEST_MACHINE });
  });

  it("the diagnostics strip's echo test", async () => {
    const echo = createEchoStore(createClient(() => window.maws));
    await echo.getState().run();
    expect(echo.getState().echo).toMatchObject({ status: 'ok', pid: 4242 });
    expect(main.spawns()).toEqual([{ input: expect.objectContaining({ appSessionId: 'diagnostics', shell: '/bin/sh' }), machine: TEST_MACHINE }]);
  });
});

// perf-under-load M3 (round 1): the page's client hands one `pty.data` value to every listener, and its bytes are shared,
// not frozen (a typed array with elements cannot be frozen, and terminal output is too hot to copy per listener). The two
// real listeners, a page registry's and the echo test's, on one client, run on one buffer and leave its bytes as main sent
// them. A registry of its own: the page's subscribes once, to the bridge of the first case that opened a terminal.
describe("pty.data's bytes, shared by its listeners", () => {
  it("reach a terminal's emulator and the echo test from one buffer, unchanged", async () => {
    const client = createClient(() => window.maws);
    const drawn: FakeRenderer[] = [];
    const registry = new TerminalRegistry({
      ipc: client,
      createRenderer: async (opts) => {
        const renderer = new FakeRenderer(opts);
        drawn.push(renderer);
        return renderer;
      },
      readTheme: readDocumentTheme,
      readFont: readDocumentFont,
      runAction: () => {},
    });
    const id = registry.open({ appSessionId: at('maws-engine-update') as AppSessionId, label: 'terminal:shared', cwd: '/' });
    onTestFinished(() => registry.release(id)); // its ack timer is pending when the case ends (see afterEach)
    registry.mount(id, document.body.appendChild(document.createElement('div')));
    await vi.waitFor(() => expect(main.spawns()).toHaveLength(1)); // pty-1, the terminal's
    const echo = createEchoStore(client); // the same client: both listeners share one delivery
    await echo.getState().run();
    expect(echo.getState().echo).toMatchObject({ status: 'ok', pid: 4242 });
    const data = main.sent.filter((s) => s.name === 'pty.data').map((s) => (s.payload as { data: Uint8Array }).data);
    expect(data).toHaveLength(1);
    expect(Object.isFrozen(data[0])).toBe(false);
    expect(new TextDecoder().decode(data[0])).toBe(`${ECHO_MARKER}\r\n`);
    await vi.waitFor(() => expect(drawn[0]?.writes.join('')).toContain(ECHO_MARKER));
  });
});
