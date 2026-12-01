// The Task Board's acts and main's link to this Mac's daemon (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md
// Q5): an act that reaches main while no daemon is welcomed is refused `host_unavailable` on the route, so the
// supervisor never holds it for the next connection; with a daemon welcomed it goes on, and nothing else is read.
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { ClientRef } from '@shared/ipc/client';
import type { MachineRef } from '@shared/machine/ref';
import { isUnsent } from '@shared/ipc/unsent';
import type { HostDispatch } from '../ipc/router';
import { refuseActsWithoutDaemon, TASK_BOARD_ACT_COMMANDS } from './task-board-peer';

// Electron is faked as the router's own suite fakes it (src/main/ipc/router.test.ts)
const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown, machine?: unknown) => Promise<unknown>>(),
  windows: new Map<object, { webContents: { mainFrame: object } }>(),
}));
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, input: unknown, machine?: unknown) => Promise<unknown>) => void electron.handlers.set(channel, handler),
  },
  BrowserWindow: { fromWebContents: (webContents: object) => electron.windows.get(webContents) ?? null },
  shell: { openExternal: async () => {} },
}));

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const DEV_URL = 'http://localhost:5173/';
const LINE = '{"v":1,"act":"done","key":"5eed0000-0000-4000-8000-00000000c001","task":"t1","revision":2,"text":"logged in","wake":null}';
const client = { id: 'page-1' } as unknown as ClientRef;
const welcome = { major: 3, minor: 68, build: 'ours', capabilities: [] };

function appWindow() {
  const mainFrame = { url: DEV_URL, parent: null };
  const webContents = Object.assign(new EventEmitter(), { id: 1, mainFrame, isDestroyed: () => false });
  electron.windows.set(webContents, { webContents });
  return { sender: webContents, senderFrame: mainFrame };
}

describe('a Task Board act and main’s link to this Mac’s daemon', () => {
  it('is refused host_unavailable while no daemon is welcomed, and goes on while one is; nothing but the act is read', async () => {
    let daemon: typeof welcome | null = welcome;
    const hook = refuseActsWithoutDaemon(() => daemon, 'This Mac');
    expect(TASK_BOARD_ACT_COMMANDS).toEqual(['taskBoard.act']);
    expect(await hook('taskBoard.act', { lines: [LINE] }, client)).toBeUndefined();
    daemon = null;
    const refused = await hook('taskBoard.act', { lines: [LINE] }, client);
    expect(refused).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    expect(refused?.ok === false && isUnsent(refused.error), 'marked as never sent').toBe(true);
    expect(isUnsent({ code: 'host_unavailable' }), 'the supervisor’s, for a request it sent when its link closed').toBe(false);
    expect(await hook('taskBoard.board', {}, client), 'a read is the window’s to judge by its generation').toBeUndefined();
  });

  // The gap: main's link lost, the window not yet told (its card still current), a press. The act is answered at the
  // route, and the next connection is handed nothing for it.
  it('hands the host nothing for an act pressed after the link was lost, before or after the next connection', async () => {
    vi.resetModules();
    electron.handlers.clear();
    const router = await import('../ipc/router');
    const handed: string[] = [];
    const dispatchToHost = vi.fn<HostDispatch>(async (_owner, name) => {
      handed.push(name);
      return { ok: true, value: { ok: true, verdicts: [] } };
    });
    router.installRouter({ appUrl: DEV_URL, local: LOCAL, dispatchToHost, machine: { kind: 'host' } });
    let daemon: typeof welcome | null = null; // lost in main; the window has not heard
    router.beforeCommand(TASK_BOARD_ACT_COMMANDS, refuseActsWithoutDaemon(() => daemon, 'This Mac'));
    const press = () => electron.handlers.get('maws:cmd:taskBoard.act')!(appWindow(), { lines: [LINE] });
    await expect(press()).resolves.toMatchObject({ ok: false, error: { code: 'host_unavailable', issues: { refusal: 'unsent' } } });
    daemon = welcome; // the next connection
    expect(handed, 'nothing held for it').toEqual([]);
    await expect(press()).resolves.toEqual({ ok: true, value: { ok: true, verdicts: [] } });
    expect(handed, 'a press made on it goes').toEqual(['taskBoard.act']);
  });
});
