// P5 O1 M5, acceptance 4: one fixture `machine` namespace, `probe`, invoked through the router bound to a host (its handlers
// run in a host runtime behind a real Unix socket, reached by main's real host supervisor over the detached transport).
// The remote handler sees the invoking page's ClientRef, prefixed by its connection, ending when the page does or when the
// link closes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineRef } from '@shared/machine/ref'; // P5 O6 M2: the router's local machine
import * as z from 'zod';
import { fakeProfile, FakeProcesses, FakeSupervisor, type FakeProfile } from '../../../test/support/fake-supervisor';
import { fakePage, type FakePage } from '../../../test/support/fake-page';
import { createHostRuntime, type HostOn } from '@shared/host/runtime';
import type { WireRegistry } from '@shared/ipc/registry';

// Electron is faked: `ipcMain.handle` records one handler per channel; each fake page is its own window's webContents.
// The supervisor imports electron for its utility transport, which these tests never use.
const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown) => Promise<unknown>>(),
  windows: new Map<object, { webContents: { mainFrame: object } }>(),
}));
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, input: unknown) => Promise<unknown>) => {
      if (electron.handlers.has(channel)) throw new Error(`second handler for ${channel}`);
      electron.handlers.set(channel, handler);
    },
  },
  BrowserWindow: { fromWebContents: (webContents: object) => electron.windows.get(webContents) ?? null },
  app: { isPackaged: false, getPath: () => '/nonexistent' },
  utilityProcess: {},
  MessageChannelMain: class {},
}));

import { createRouter } from './router';
import { createHostSupervisor, type HostSupervisor } from '../hosts/supervisor';

const APP_URL = 'http://localhost:5173/';
const TIMING = { connectTimeoutMs: 200, helloTimeoutMs: 150, startTimeoutMs: 1_200, pidPollMs: 20, waitRetryMs: 80, killGraceMs: 60 };

const PROBE = {
  commands: {
    'probe.hold': { owner: 'machine', input: z.strictObject({ key: z.string() }), output: z.strictObject({ holds: z.number().int() }) },
  },
  events: {},
  hostEvents: [],
  ptyHostEvents: [],
  machineEvents: [],
  mainOnly: new Set<string>(),
} as const satisfies WireRegistry;

// The `probe` service, registered in the host's runtime. Holds are counted per client and dropped when the client ends.
function registerProbe(on: HostOn<typeof PROBE>, holds: Map<string, Set<string>>): void {
  on('probe.hold', async ({ key }, { client }) => {
    let keys = holds.get(client.id);
    if (!keys) {
      const created = (keys = new Set());
      holds.set(client.id, created);
      client.onGone(() => {
        if (holds.get(client.id) === created) holds.delete(client.id);
      });
    }
    keys.add(key);
    return { holds: keys.size };
  });
}

interface AppPage {
  page: FakePage;
  event: { sender: FakePage; senderFrame: object };
}

function appPage(): AppPage {
  const page = fakePage();
  const mainFrame = { url: APP_URL, parent: null };
  electron.windows.set(page, { webContents: { mainFrame } });
  return { page, event: { sender: page, senderFrame: mainFrame } };
}

const invoke = (from: AppPage, name: string, input?: unknown) => {
  const handler = electron.handlers.get(`maws:cmd:${name}`);
  if (!handler) throw new Error(`no ipcMain handler for ${name}`);
  return handler(from.event, input) as Promise<{ ok: boolean; value?: unknown; error?: unknown }>;
};

const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), { timeout: 3_000, interval: 5 });

// The probe namespace bound to a host, its router installed: `holds` is the handlers' own state.
interface Bound {
  holds: Map<string, Set<string>>;
  fake: FakeSupervisor; // the remote end
  close(): Promise<void>;
}

let profile: FakeProfile;
let processes: FakeProcesses;

beforeEach(() => {
  electron.handlers.clear();
  electron.windows.clear();
  profile = fakeProfile('maws-mf-');
  processes = new FakeProcesses();
});

afterEach(() => profile.dispose());

async function bind(): Promise<Bound> {
  const holds = new Map<string, Set<string>>();
  const runtime = createHostRuntime<typeof PROBE>((on) => registerProbe(on, holds), { registry: PROBE });
  const fake = await new FakeSupervisor(profile, processes, { pid: processes.newPid(), runtime }).start();
  const supervisor: HostSupervisor = createHostSupervisor({
    hosts: { machine: { modulePath: profile.modulePath, serviceName: 'maws-machine', transport: 'detached' } },
    registry: PROBE,
    emit: () => true,
    restartBackoffMs: [30, 60, 90],
    detached: {
      userData: () => profile.userData,
      packaged: () => false,
      env: () => ({ HOME: '/home/owner', MAWS_HOST_MODE: 'detached' }),
      spawn: () => {
        throw new Error('the test runs its own supervisor; nothing is spawned');
      },
      ...processes.deps,
      timing: TIMING,
      log: () => {},
    },
  });
  await supervisor.start();
  expect(supervisor.snapshot('machine').state).toBe('ready');
  const router = createRouter({ appUrl: APP_URL, local: 'LocalMachineRef0000000' as MachineRef, registry: PROBE, dispatchToHost: supervisor.dispatch, machine: { kind: 'host' } });
  router.install();
  return {
    holds,
    fake,
    close: async () => {
      supervisor.stop();
      await fake.die();
    },
  };
}

describe('a machine namespace over a host link (P5 O1 M5)', () => {
  it('drops a page’s holds when the page goes, and only that page’s', async () => {
    const bound = await bind();
    const [a, b] = [appPage(), appPage()];
    await expect(invoke(a, 'probe.hold', { key: 'x' })).resolves.toEqual({ ok: true, value: { holds: 1 } });
    await expect(invoke(a, 'probe.hold', { key: 'y' })).resolves.toEqual({ ok: true, value: { holds: 2 } });
    await expect(invoke(b, 'probe.hold', { key: 'x' })).resolves.toEqual({ ok: true, value: { holds: 1 } });
    expect(bound.holds.size).toBe(2);
    a.page.destroy();
    await until(() => bound.holds.size === 1);
    expect([...bound.holds.keys()][0]).toMatch(new RegExp(`page:${b.page.id}\\.1$`));
    // a reloaded page is a new client: its holds start afresh, and its previous instance's are gone
    await invoke(b, 'probe.hold', { key: 'y' });
    b.page.reload();
    await until(() => bound.holds.size === 0);
    await expect(invoke(b, 'probe.hold', { key: 'x' })).resolves.toEqual({ ok: true, value: { holds: 1 } });
    await bound.close();
  });

  it('ends every remote client of a link when the link closes, and a client asking again is held on the next link', async () => {
    const bound = await bind();
    const [a, b] = [appPage(), appPage()];
    await invoke(a, 'probe.hold', { key: 'x' });
    await invoke(b, 'probe.hold', { key: 'x' });
    const before = [...bound.holds.keys()];
    expect(before).toHaveLength(2);
    bound.fake.dropClient(); // the supervisor lives on; main reconnects
    await until(() => bound.holds.size === 0);
    await expect(invoke(a, 'probe.hold', { key: 'x' })).resolves.toEqual({ ok: true, value: { holds: 1 } });
    const [after] = [...bound.holds.keys()];
    expect(after).not.toBe(before[0]); // a fresh connection prefix, the same page part
    expect(after!.slice(after!.indexOf('/'))).toBe(before[0]!.slice(before[0]!.indexOf('/')));
    await bound.close();
  });
});
