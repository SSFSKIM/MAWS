// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, R3, N3.1 to N3.9, S3; Interfaces §D): a web
// link out of a session's transcript or terminal. A loopback http(s) link of a session on this Mac opens in that session's
// in-app browser, with no forward; ⌘ in a transcript leaves it to the system browser; a link of another machine's session
// is forwarded or refused as before, ⌘ or not; every other link is left to its surface.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf, bareOf } from '@shared/machine/address';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { registerPanelTool } from '../../panel/host';
import { resetSpawnTargets, useRemoteSpawn } from '../../sessions/spawn-target';
import { useMachines } from '../../stores/machines';
import { useSessions } from '../../stores/sessions';
import { useNotices } from '../../stores/notices';
import { browserTab, T1 } from '../../test-support/browser';
import { deferred, installFakeMain, ok } from '../../test-support/code';
import { A, panelOf, resetPanelStores } from '../../test-support/panel';
import { browserTool } from './BrowserTool';
import { BROWSER_COPY } from './copy';
import { resetForwards } from './forward';
import { openLinkInApp, openWebLink } from './local-link';

const R = addressOf(OTHER_MACHINE, 'session-r' as AppSessionId); // a session MAWS runs on another machine
const LOCAL = 'http://localhost:5173/';

// A forwardable loopback link and one that is not (every loopback form is src/shared/machine/loopback-link.test.ts's)
const LOOPBACK = [LOCAL, 'http://app.localhost:3000/'];
// N3.1: a loopback name that is not the host; N3.2: a loopback host under another scheme (a terminal passes any scheme
// to its forwarder)
const OTHERS = ['http://localhost:3000@example.com/', 'ws://127.0.0.1:9/'];

let main: ReturnType<typeof installFakeMain>;
// The forward's answer, held by a test until it releases it; null answers at once
let tunnel: ReturnType<typeof deferred<ReturnType<typeof ok>>> | null = null;
const browserTabs = (id: AppSessionId) => (panelOf(id)?.tabs ?? []).filter((t) => t.toolId === browserTool.id);
const toasts = () => useNotices.getState().notices.map((n) => n.text);
const sent = () => main.calls.map(({ name }) => name);

beforeEach(() => {
  resetPanelStores();
  useNotices.setState({ notices: [] });
  useMachines.setState({ machines: new Map([[OTHER_MACHINE, { name: 'mini' } as MachineState]]) });
  registerPanelTool(browserTool);
  main = installFakeMain((name, input) => {
    if (name === 'browser.tabs.open') return ok({ tab: browserTab(T1, input.appSessionId as AppSessionId, { url: input.url as string }), reused: false });
    if (name === 'remote.forward.open') return tunnel?.promise ?? ok({ localPort: 54321 });
    return ok();
  });
});
afterEach(() => {
  tunnel = null;
  resetForwards();
  useMachines.setState({ machines: new Map() });
  delete (window as { maws?: unknown }).maws;
});

describe('openLinkInApp, a session on this Mac', () => {
  it.each(LOOPBACK)('opens a loopback link in the session’s in-app browser, with no forward and nothing for the system browser: %s', (url) => {
    expect(openLinkInApp(A, url)).toBe(true);
    expect(browserTabs(A)).toHaveLength(1);
    expect(panelOf(A)!.activeTabId).toBe(browserTabs(A)[0]!.id);
    expect(main.callsOf('browser.tabs.open')).toHaveLength(1);
    expect(main.callsOf('browser.tabs.open')[0]).toMatchObject({ appSessionId: bareOf(A), select: true, reuse: 'url' });
    expect(sent()).toEqual(['browser.tabs.open']); // no remote.forward.open, no layout.openExternal
    expect(toasts()).toEqual([]);
  });

  it.each(OTHERS)('leaves any other link to its surface (N3.1, N3.2): %s', (url) => {
    expect(openLinkInApp(A, url)).toBe(false);
    expect(browserTabs(A)).toEqual([]);
    expect(sent()).toEqual([]);
    expect(openLinkInApp(A, LOCAL)).toBe(true); // the control: the loopback form is taken by the same reader
    expect(browserTabs(A)).toHaveLength(1);
  });

  it('leaves a loopback link held with ⌘ to the system browser (N3.5)', () => {
    expect(openLinkInApp(A, LOCAL, { external: true })).toBe(false);
    expect(browserTabs(A)).toEqual([]);
    expect(sent()).toEqual([]);
    expect(openLinkInApp(A, LOCAL, { external: false })).toBe(true); // the control
  });
});

describe('openLinkInApp, a session on another machine', () => {
  // The forward to its end: nothing opens while the tunnel is out; once it answers, the page opens once, at its listener
  it.each([undefined, { external: true }])('opens a forwarded link once, at the listener the forward answers, and never directly: %o', async (options) => {
    tunnel = deferred<ReturnType<typeof ok>>();
    expect(openLinkInApp(R, 'http://localhost:3000/app?x=1', options)).toBe(true);
    expect(main.callsOf('remote.forward.open')).toEqual([{ machine: OTHER_MACHINE, port: 3000 }]);
    await new Promise((resolve) => setTimeout(resolve, 0)); // the tool's open is under way and waits on the forward
    expect(main.callsOf('browser.tabs.open')).toEqual([]);
    tunnel.resolve(ok({ localPort: 61234 }));
    await vi.waitFor(() => expect(main.callsOf('browser.tabs.open')).toHaveLength(1));
    expect(main.callsOf('browser.tabs.open')[0]).toMatchObject({ url: 'http://127.0.0.1:61234/app?x=1', select: true, reuse: 'url' });
    expect(main.callsOf('layout.openExternal')).toEqual([]);
    expect(sent()).toEqual(['remote.forward.open', 'browser.tabs.open']);
  });

  // N3.3: the local branch would open these in R's browser; it reads the session's machine, so it never runs for R
  it.each([
    ['http://app.localhost:3000/', undefined],
    ['http://127.0.0.2/', { external: true }],
  ])('refuses a loopback link that cannot be forwarded with the forward’s line, and neither browser opens it (N3.3): %s %o', (url, options) => {
    expect(openLinkInApp(R, url, options)).toBe(true);
    expect(browserTabs(R)).toEqual([]);
    expect(sent()).toEqual([]);
    expect(toasts()).toEqual([BROWSER_COPY.forwarded.refused('mini')]);
    expect(openLinkInApp(A, url)).toBe(true); // the control: the same link of a session on this Mac opens in its browser
    expect(browserTabs(A)).toHaveLength(1);
  });
});

// RW9 F5: a chat set to start on another machine keeps its id here; its links are that machine's all the same
describe('openLinkInApp, a chat not started that is set to another machine', () => {
  const set = (machine: typeof OTHER_MACHINE) => {
    useSessions.setState({ records: new Map() });
    useRemoteSpawn.getState().choose(A, { machine, name: 'mini', checkout: '/r', key: null, label: 'r', folder: { path: '/r', id: 'i', binding: 'f1.b' } });
  };
  afterEach(() => resetSpawnTargets());

  it('opens the port there, in a tab that means that machine', async () => {
    set(OTHER_MACHINE);
    expect(openLinkInApp(A, 'http://0.0.0.0:3000/')).toBe(true);
    await vi.waitFor(() => expect(main.callsOf('browser.tabs.open')).toHaveLength(1));
    expect(main.callsOf('remote.forward.open')).toEqual([{ machine: OTHER_MACHINE, port: 3000 }]);
    expect(main.callsOf('browser.tabs.open')[0]).toMatchObject({ url: 'http://127.0.0.1:54321/', machine: OTHER_MACHINE });
  });

  it('goes by the machine a terminal runs on, whatever the chat is set to since', async () => {
    set(OTHER_MACHINE);
    expect(openLinkInApp(A, LOCAL, { machine: TEST_MACHINE })).toBe(true); // a shell of this Mac, from before it was set there
    expect(main.callsOf('browser.tabs.open')).toEqual([expect.objectContaining({ url: LOCAL, machine: TEST_MACHINE })]);
    resetSpawnTargets(); // this Mac's again, and a shell still there
    expect(openLinkInApp(A, LOCAL, { machine: OTHER_MACHINE })).toBe(true);
    await vi.waitFor(() => expect(main.callsOf('browser.tabs.open')).toHaveLength(2));
    expect(main.callsOf('browser.tabs.open')[1]).toMatchObject({ url: 'http://127.0.0.1:54321/', machine: OTHER_MACHINE });
  });
});

// The transcript's opener, as App.tsx registers it: the one decision first, else the host's default (layout.openExternal,
// told the session's machine)
describe('openWebLink', () => {
  it('asks layout.openExternal once, and opens no Browser tab, for a loopback link held with ⌘ (N3.5)', () => {
    openWebLink(LOCAL, A, { external: true });
    expect(main.callsOf('layout.openExternal')).toEqual([{ url: LOCAL }]);
    expect(main.callsOf('browser.tabs.open')).toEqual([]);
    expect(browserTabs(A)).toEqual([]);
  });

  it('asks layout.openExternal, as today, for a link with no session (N3.6)', () => {
    openWebLink(LOCAL, null);
    openWebLink(LOCAL);
    expect(main.callsOf('layout.openExternal')).toEqual([{ url: LOCAL }, { url: LOCAL }]);
    expect(main.callsOf('browser.tabs.open')).toEqual([]);
  });

  it('tells main the session’s machine for another machine’s link it does not take, and forwards one it does', () => {
    openWebLink('https://example.com/', R);
    expect(main.callsOf('layout.openExternal')).toEqual([{ url: 'https://example.com/' }]);
    expect(main.targetsOf('layout.openExternal')).toEqual([OTHER_MACHINE]);
    openWebLink('http://localhost:3000/', R, { external: true });
    expect(main.callsOf('layout.openExternal')).toHaveLength(1);
    expect(main.callsOf('remote.forward.open')).toEqual([{ machine: OTHER_MACHINE, port: 3000 }]);
  });
});
