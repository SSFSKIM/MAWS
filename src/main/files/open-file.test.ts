// Open File…'s handler and the guard's predicate (UX wave U6e, docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md,
// §C, decisions 3 and 9; the sequences C1 to C3). The client port is faked, so no panel is raised; each pick and each
// grant is a promise the case releases. The predicate runs over main's real page instances (`clientOf`) and app-window
// registry (`registerAppWindow`), with fake web contents and windows.
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientPort, PickAnswer } from '@shared/client/port';
import type { AppSessionId } from '@shared/graph/ids';
import { endableClientRef, type ClientRef } from '@shared/ipc/client';
import type { CommandResult } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import { clientOf } from '../ipc/clients';
import { registerAppWindow } from '../windows';
import { isAppPage, openChosenFile, type OpenFileDeps } from './open-file';

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const SESSION = 'app-1' as AppSessionId;
const CHOSEN = '/work/notes/link-to-roadmap.md';
const REAL = '/work/notes/plans/roadmap.md';

// A promise the case settles by hand.
function held<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (settle = resolve));
  return { promise, settle };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

type Grant = OpenFileDeps['grant'];
const granted = (): CommandResult<'files.grant'> => ({ ok: true, value: { status: 'granted', path: REAL } });

function depsOf(options: { pick?: ClientPort['pick']; grant?: Grant } = {}) {
  const pick = vi.fn<ClientPort['pick']>(options.pick ?? (async () => ({ paths: [CHOSEN] })));
  const grant = vi.fn<Grant>(options.grant ?? (async () => granted()));
  const deps: OpenFileDeps = { port: { pick }, isAppPage: () => true, grant };
  return { deps, pick, grant };
}

let clients = 0;
const asker = () => ({ client: endableClientRef(`page:${++clients}.1`), target: LOCAL });

describe('layout.openFile: the chooser, then the grant', () => {
  it('asks the port for one file on the asker, grants the chosen path for the bare session id, and answers the granted real path', async () => {
    const { deps, pick, grant } = depsOf();
    const ctx = asker();
    await expect(openChosenFile({ appSessionId: SESSION }, ctx, deps)).resolves.toEqual({ status: 'opened', path: REAL });
    expect(pick).toHaveBeenCalledExactlyOnceWith(ctx.client, { kind: 'file', multiple: false }); // no filter, no starting folder
    expect(grant).toHaveBeenCalledExactlyOnceWith({ appSessionId: SESSION, path: CHOSEN });
  });

  // C2
  it('C2: a second ask of the same page while its chooser is open answers cancelled at once; one chooser; another page has its own', async () => {
    const choice = held<PickAnswer>();
    const { deps, pick, grant } = depsOf({ pick: () => choice.promise });
    const ctx = asker();
    const first = openChosenFile({ appSessionId: SESSION }, ctx, deps);
    await tick();
    await expect(openChosenFile({ appSessionId: SESSION }, ctx, deps)).resolves.toEqual({ status: 'cancelled' });
    expect(pick).toHaveBeenCalledOnce();
    const other = asker();
    const second = openChosenFile({ appSessionId: SESSION }, other, deps);
    await tick();
    expect(pick.mock.calls.map(([client]) => client)).toEqual([ctx.client, other.client]);
    choice.settle({ paths: [CHOSEN] });
    await expect(first).resolves.toEqual({ status: 'opened', path: REAL });
    await expect(second).resolves.toEqual({ status: 'opened', path: REAL });
    expect(grant).toHaveBeenCalledTimes(2);
    // the chooser closed: the same page asks again
    pick.mockImplementation(async () => ({ cancelled: true }));
    await expect(openChosenFile({ appSessionId: SESSION }, ctx, deps)).resolves.toEqual({ status: 'cancelled' });
    expect(pick).toHaveBeenCalledTimes(3);
  });

  // C3
  it('C3: a grant the daemon refuses with an error, does not know, does not answer in time or that throws: refused unavailable, nothing opened', async () => {
    const failures: Grant[] = [
      async () => ({ ok: false, error: { code: 'unknown_command', message: 'files.grant' } }), // a daemon of an older build
      async () => ({ ok: false, error: { code: 'timeout', message: 'machine did not answer files.grant in 10000 ms' } }),
      async () => ({ ok: false, error: { code: 'host_unavailable', message: 'machine is not running' } }),
      async () => ({ ok: false, error: { code: 'internal', message: 'could not write the grants file' } }),
      async () => {
        throw new Error('the transport broke');
      },
    ];
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const grant of failures) {
      const { deps } = depsOf({ grant });
      await expect(openChosenFile({ appSessionId: SESSION }, asker(), deps)).resolves.toEqual({ status: 'refused', reason: 'unavailable' });
    }
    expect(logged).toHaveBeenCalledOnce(); // the throw alone is a fault; an answered refusal is the daemon's
    logged.mockRestore();
  });
});

// Fake web contents and windows, shaped as `clientOf`, `registerAppWindow` and the origin test read them: a navigation
// starts (`did-start-navigation`) and the main frame is then at the new URL.
const APP_URL = 'http://localhost:5173/'; // the dev server's; the built app's is a file: URL
let contentsIds = 0;
const windowsOpen: EventEmitter[] = [];
function windowWithPage(url = APP_URL) {
  const mainFrame = { url };
  const webContents = Object.assign(new EventEmitter(), { id: ++contentsIds, mainFrame, isDestroyed: () => false });
  const win = Object.assign(new EventEmitter(), { webContents, isDestroyed: () => false });
  windowsOpen.push(win);
  const navigate = (to: string) => {
    webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    mainFrame.url = to;
  };
  return { webContents, win, navigate };
}
function appWindowWithPage(url = APP_URL) {
  const made = windowWithPage(url);
  registerAppWindow(made.win as never);
  return made;
}
afterEach(() => {
  for (const win of windowsOpen.splice(0)) win.emit('closed');
});
const appPage = (client: ClientRef) => isAppPage(client, APP_URL);

describe('the guard’s predicate: a live page of an app window, at the app’s origin', () => {
  it('holds for no page an app window navigated to at another origin', () => {
    const app = appWindowWithPage();
    app.navigate('https://example.com/landing');
    expect(appPage(clientOf(app.webContents as never))).toBe(false);
    const built = appWindowWithPage('file:///Applications/MAWS.app/Contents/Resources/app.asar/out/renderer/index.html');
    expect(isAppPage(clientOf(built.webContents as never), 'file:///Applications/MAWS.app/Contents/Resources/app.asar/out/renderer/index.html')).toBe(true);
    expect(isAppPage(clientOf(built.webContents as never), APP_URL)).toBe(false); // the dev origin is not the built app's
  });

  it('C1 over the real predicate: the page reloads while the chooser is open, so no grant is sent', async () => {
    const app = appWindowWithPage();
    const choice = held<PickAnswer>();
    const { deps, grant } = depsOf({ pick: () => choice.promise });
    const ctx = { client: clientOf(app.webContents as never), target: LOCAL };
    const answering = openChosenFile({ appSessionId: SESSION }, ctx, { ...deps, isAppPage: appPage });
    await tick();
    app.navigate(APP_URL);
    choice.settle({ paths: [CHOSEN] });
    await expect(answering).resolves.toEqual({ status: 'cancelled' });
    expect(grant).not.toHaveBeenCalled();
  });
});
