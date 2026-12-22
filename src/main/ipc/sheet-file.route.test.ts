// `sheet.file` through main's real router (the question sheet's C9, Track V: docs/doperpowers/plans/2026-12-06-question-sheet-c9.md,
// E4, §I2, M5's "one valid request sent three ways"): a video's bytes are a window's of this machine alone. The router is
// the embedded machine's, its machine handlers the sheet's own (`registerSheet`) over the real service and a scratch
// record seeded from the pin's `mixed-video`; Electron is faked as in the router's suite. The top frame of an app window
// is answered the bytes; a frame inside the window, a sealed frame's document among them, is refused before any handler
// runs, which the test sees on the service. The third way, a caller the endpoint carries, is
// test/endpoint/sheet-video.test.ts's.
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import { startSheet, stopSheets } from '../../../test/support/sheet-clients';
import { SHEET_FIXTURES, seedRecord } from '../../../test/support/sheet-records';
import { registerSheet } from '../../services/sheet/service';

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const DEV_URL = 'http://localhost:5173/';
const SESSION = '5eed0000-0000-4000-8000-000000000045'; // mixed-video
const MOV = 'cb0c9e56eea53a7b0333ba326c127d7f48c06865eb520c393cde883c8b6e756f';

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown, machine?: unknown) => Promise<unknown>>(),
  windows: new Map<object, { webContents: { mainFrame: object } }>(),
}));
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, input: unknown, machine?: unknown) => Promise<unknown>) => {
      if (electron.handlers.has(channel)) throw new Error(`second handler for ${channel}`);
      electron.handlers.set(channel, handler);
    },
  },
  BrowserWindow: { fromWebContents: (webContents: object) => electron.windows.get(webContents) ?? null },
}));

let ids = 0;
function appWindow(url = DEV_URL) {
  const mainFrame = { url, parent: null };
  const webContents = Object.assign(new EventEmitter(), { id: ++ids, mainFrame, isDestroyed: () => false });
  electron.windows.set(webContents, { webContents });
  return { sender: webContents, senderFrame: mainFrame };
}
const invoke = (event: unknown, name: string, input: unknown) => electron.handlers.get(`maws:cmd:${name}`)!(event, input);

beforeEach(() => {
  vi.resetModules();
  electron.handlers.clear();
  electron.windows.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  stopSheets();
});

describe('sheet.file through main’s router', () => {
  it('answers the top frame of an app window the bytes, and refuses a frame inside it, a sealed frame among them, without asking the service', async () => {
    const router = await import('./router');
    router.installRouter({ appUrl: DEV_URL, local: LOCAL });
    const { service } = startSheet((home) => void seedRecord(home, 'mixed-video'));
    registerSheet(service, router.registerMachineHandler as never);
    const file = vi.spyOn(service, 'file');
    const input = { session: SESSION, video: MOV, offset: 0, length: 1024 * 1024 };
    const bytes = readFileSync(join(SHEET_FIXTURES, 'mixed-video/before/sheet', SESSION, 'videos', MOV));

    const top = appWindow();
    expect(await invoke(top, 'sheet.file', input)).toEqual({ ok: true, value: { ok: true, kind: 'video/quicktime', bytes: bytes.length, content: bytes.toString('base64') } });
    expect(file).toHaveBeenCalledOnce();

    vi.spyOn(console, 'warn').mockImplementation(() => {});
    file.mockClear();
    const inside = { sender: top.sender, senderFrame: { url: DEV_URL, parent: top.senderFrame } };
    const sealed = { sender: top.sender, senderFrame: { url: 'maws-artifact://3f9c2b7e4d1a8c6f0e5b9a2d7c4f1e8b/frame.html', parent: top.senderFrame } };
    const elsewhere = appWindow('maws-artifact://3f9c2b7e4d1a8c6f0e5b9a2d7c4f1e8b/frame.html'); // a top frame not of the app's origin
    for (const event of [inside, sealed, elsewhere]) {
      expect(await invoke(event, 'sheet.file', input)).toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
    }
    expect(file).not.toHaveBeenCalled();
  });
});
