// Who may read and act on pull requests (docs/doperpowers/specs/2026-12-22-pull-requests-design.md, Binding 3): a live
// page of the app's own window and nobody else, refused by the router before any `gh` runs. The commands go through the
// router as the app installs it to the service itself, whose `gh` is counted.
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import { commands } from '@shared/ipc/schema/pulls';
import { gradeOf } from '@shared/ipc/grades';
import { MachineRefSchema } from '@shared/machine/ref';
import { ghChild } from '../../../test/support/fake-gh-child';
import { github, oid, pull, repository } from '../../../test/support/fake-github';
import type { MainContext } from '../ipc/router';
import { knownShell } from '../../../test/support/known-shell';

const DEV_URL = 'http://localhost:5173/';
const LOCAL = MachineRefSchema.parse('LocalMachineRef0000000');
const OTHER = MachineRefSchema.parse('OtherMachineRef0000000');

const electron = vi.hoisted(() => ({ handlers: new Map<string, (event: unknown, input: unknown, machine?: unknown) => Promise<unknown>>(), windows: new Map<object, unknown>() }));
vi.mock('electron', () => ({
  app: { on: () => {}, getPath: () => '/tmp' },
  ipcMain: { on: () => {}, handle: (channel: string, handler: never) => void electron.handlers.set(channel, handler) },
  BrowserWindow: { fromWebContents: (webContents: object) => electron.windows.get(webContents) ?? null },
}));

const REF = { repository: 'harbor/atlas', number: 7 };
const HEAD = oid('c7');
const SESSION = 'a1111111-1111-4111-8111-111111111111';
// one of each, as the page sends it
const INPUTS: Record<keyof typeof commands, unknown> = {
  'pulls.list': { finished: false, also: ['harbor/atlas'], again: true },
  'pulls.states': { pulls: [REF] },
  'pulls.projects': {},
  'pulls.read': { ...REF, again: true },
  'pulls.files': { ...REF, head: HEAD, base: 'main', baseOid: null },
  'pulls.patch': { ...REF, head: HEAD, base: 'main', baseOid: null, path: 'a.ts' },
  'pulls.log': { ...REF, job: 9 },
  'pulls.picture': { url: 'https://github.com/user-attachments/assets/00000000-0000-4000-8000-000000000000' },
  'pulls.choices': { pull: REF, of: 'labels', like: '' },
  'pulls.ask': { act: 'merge', pulls: [{ ...REF, head: HEAD, base: 'main', method: 'squash', queue: false }] },
  'pulls.answer': { token: '00000000-0000-4000-8000-000000000000' },
  'pulls.act': { act: 'comment', pull: REF, body: '@everyone' },
  'pulls.tells': {},
  'pulls.tell': { pull: REF, appSessionId: SESSION },
  'pulls.worktree': { ...REF, head: HEAD, trusted: true },
  'pulls.account': REF,
  'pulls.writeAccount': { ...REF, head: HEAD, base: 'main', baseOid: null },
  'pulls.stopAccount': REF,
};

type Modules = { router: typeof import('../ipc/router'); windows: typeof import('../windows'); clients: typeof import('../ipc/clients'); openFile: typeof import('../files/open-file') };
let m: Modules;
let child: ReturnType<typeof ghChild>;
let stop: () => Promise<void> = () => Promise.resolve();
const emit = vi.fn(() => true);
let engine: ((id: string, status: unknown) => void)[] = [];
let ids = 0;
function windowAt(url = DEV_URL) {
  const mainFrame = { url, parent: null };
  const webContents = Object.assign(new EventEmitter(), { id: ++ids, mainFrame, isDestroyed: () => false });
  const win = Object.assign(new EventEmitter(), { webContents, isDestroyed: () => false });
  electron.windows.set(webContents, win);
  return { event: { sender: webContents, senderFrame: mainFrame }, win };
}
const invoke = (event: unknown, name: string, input: unknown, machine?: unknown) => electron.handlers.get(`maws:cmd:${name}`)!(event, input, machine) as Promise<CommandResult<CommandName>>;

beforeEach(async () => {
  vi.resetModules();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  electron.handlers.clear();
  electron.windows.clear();
  engine = [];
  m = { router: await import('../ipc/router'), windows: await import('../windows'), clients: await import('../ipc/clients'), openFile: await import('../files/open-file') };
  const { startPulls } = await import('./index');
  child = ghChild(github({ 'harbor/atlas': repository([pull({ number: 7 })]) }));
  m.router.installRouter({ appUrl: DEV_URL, local: LOCAL, dispatchToHost: async () => ({ ok: true, value: null }), remote: async () => ({ ok: true, value: null }), machine: { kind: 'host' } });
  m.router.guardCommand(m.openFile.APP_PAGE_ONLY, m.openFile.appPageOnly(DEV_URL)); // as src/main/app.ts installs it
  stop = startPulls({
    register: m.router.registerMainHandler,
    emit: emit as never,
    view: { projects: () => [], record: () => null, triage: () => null, engineStatuses: () => [], visibleSessions: () => [], on: ((event: string, listener: never) => { if (event === 'engine') engine.push(listener); return () => {}; }) as never, unavailable: () => null },
    invoke: async () => ({ ok: false, error: { code: 'internal', message: 'not here' } }),
    send: async () => true,
    file: join('/nowhere-invented', 'tells.json'),
    accounts: join('/nowhere-invented', 'accounts.json'),
    hosts: async () => ({ ok: false, error: { code: 'internal', message: 'not here' } }),
    shell: () => knownShell({ PATH: '/invented' }),
    env: { MAWS_GH: '/invented/gh', MAWS_E2E: '1' },
    spawn: child.spawn,
  }).stop;
}, 60_000); // the router's and the service's modules, loaded afresh
afterEach(async () => {
  await stop();
  vi.restoreAllMocks();
});

describe('the pull request commands', () => {
  it('are client commands, so no other machine and no web client is offered one', () => {
    for (const name of Object.keys(commands) as (keyof typeof commands)[]) {
      expect(commands[name].owner, name).toBe('main');
      expect(gradeOf(name), name).toBe('client');
    }
  });

  it('are refused, reading included, before any gh runs, to all but the app window’s own page', async () => {
    const top = windowAt();
    m.windows.registerAppWindow(top.win as never);
    const foreign = windowAt('https://example.com/');
    m.windows.registerAppWindow(foreign.win as never);
    const pages = {
      'a plugin’s pane in the window': { sender: top.event.sender, senderFrame: { url: DEV_URL, parent: top.event.senderFrame } },
      'a second window of the same origin': windowAt().event,
      'another origin': foreign.event,
    };
    const far = { id: 'remote:1/page:3.1', onGone: () => () => {} } as unknown as MainContext['client'];
    for (const [name, input] of Object.entries(INPUTS) as [keyof typeof commands, unknown][]) {
      const refused = { ok: false, error: { code: 'forbidden_sender' } };
      for (const [who, event] of Object.entries(pages)) await expect(invoke(event, name, input), `${name} from ${who}`).resolves.toMatchObject(refused);
      await expect(m.router.dispatchLocal(name, input as never, { client: far, target: LOCAL }), `${name} from another machine or a web client`).resolves.toMatchObject(refused);
      await expect(m.router.invokeOwn(name, input as never, { client: m.clients.mainClient, target: LOCAL }), `${name} from main, which an agent’s tool and a mod go through`).resolves.toMatchObject(refused);
      const aimed = await invoke(top.event, name, input, OTHER);
      expect(aimed.ok, `${name} aimed at another machine`).toBe(false);
    }
    expect(child.calls).toEqual([]);
  });

  it('take a name, a number and text, and nothing gh would read as a path, a flag or a query', async () => {
    const top = windowAt();
    m.windows.registerAppWindow(top.win as never);
    for (const [name, input] of [
      ['pulls.read', { repository: 'harbor/../../user', number: 7, again: true }],
      ['pulls.read', { repository: '--hostname=evil.example/x', number: 7, again: true }],
      ['pulls.read', { ...REF, number: '7/files', again: true }],
      ['pulls.log', { ...REF, job: '9?x' }],
      ['pulls.act', { act: 'comment', pull: REF, body: 'x', query: 'mutation {}' }],
      ['pulls.act', { act: 'merge', pull: REF }],
      ['pulls.writeAccount', { ...REF, head: HEAD, base: 'main', baseOid: null, prompt: 'x' }],
    ] as const) await expect(invoke(top.event, name, input), JSON.stringify(input)).resolves.toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(child.calls).toEqual([]);
  });

  it('are said to be old once a session’s engine reports a push to one, once for each report', () => {
    const status = (at: string, url = 'https://github.com/harbor/atlas/pull/7') => ({ appSessionId: SESSION, turn: null, exit: null, published: { url, action: 'pushed', at } });
    const later = new Date(Date.now() + 1_000).toISOString();
    for (const each of [status('2026-01-01T00:00:00Z'), status(later), status(later), status(new Date(Date.now() + 2_000).toISOString(), 'https://example.com/x')]) for (const hear of engine) hear(SESSION, each);
    expect(emit.mock.calls).toEqual([['pulls.changed', { pulls: [REF] }]]);
  });

  it('answer the app window’s page', async () => {
    const top = windowAt();
    m.windows.registerAppWindow(top.win as never);
    await expect(invoke(top.event, 'pulls.read', INPUTS['pulls.read'])).resolves.toMatchObject({ ok: true, value: { value: { number: 7 } } });
    await expect(invoke(top.event, 'pulls.act', INPUTS['pulls.act'])).resolves.toMatchObject({ ok: true, value: { result: 'done' } });
    expect(child.operations()).toEqual(['One', 'One', 'addComment']);
  });
});
