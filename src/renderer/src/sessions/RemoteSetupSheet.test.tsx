// The remote setup's sheet (P5 O7 M9, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Remote setup"): a
// machine with no registered checkout of the org project asks which of its folders holds it (the other checkouts' paths
// first, a private folder opened only when asked), reads that folder's trust there, shows the machine's trust card when it
// isn't trusted, registers the folder (the owners' act), and the New chat tab then starts there on that checkout, the
// trust accepted with it. A machine refusing an untrusted checkout at Send offers the same card.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge, ProjectRecord } from '@shared/ipc/schema';
import { addressOf, bareOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import type { TrustState } from '@shared/sessions/trust';
import { project } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { registerCloseGuard, workOf } from '../keymap/actions-runtime';
import { panelHost, registerPanelTool } from '../panel/host';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { intent, MESSAGE, putIntent } from '../test-support/setup-intents';
import { filesTool } from '../tools/code/files/FilesTool';
import { closeDialog, openDialog, useDialogs } from './dialogs';
import { folderStandingOf, sayFolder } from '../ipc/place';
import { useNotices } from '../stores/notices';
import { resetRemoteSpawn, spawnTargetOf, useRemoteSpawn } from './remote-spawn';
import { BEFORE_CHAT, folderNotice } from './folder-words';
import { isProjectThere, SETUP_WORDS } from './remote-setup';
import { SessionDialogs } from './SessionDialogs';
import { beforeCloseUnstarted } from './setup-actions';
import { useSetup } from './store';

const TAB = addressOf(TEST_MACHINE, 'new-1' as AppSessionId);
const KEY = 'repo:github.com/acme/app' as OrgKey;
const HOME = '/Users/mini';
const APP = `${HOME}/Developer/GitHub/app`;
const entry = (path: string, isProtected = false) => ({ name: path.slice(path.lastIndexOf('/') + 1), path, protected: isProtected });
const HOME_PAGE = { entries: [entry(`${HOME}/Developer`), entry(`${HOME}/Documents`, true)], cursor: null };
const trustOf = (over: Partial<TrustState> = {}): TrustState => ({ directory: APP, trustKey: APP, keyKind: 'repo', configPath: `${HOME}/.claude.json`, trusted: false, source: null, isHome: false, found: [], ...over });
const registered = (directory: string): { project: ProjectRecord; location: { kind: 'directory'; path: string } } => ({
  project: { ...project('app', 0), directory }, // main's answer: a bare id, the page's client lifts it to the machine's address
  location: { kind: 'directory', path: directory },
});

let fake: FakeClient;
const install = (answers: Parameters<typeof fakeClient>[0] = {}) => {
  fake = fakeClient(answers);
  window.maws = fake.client as unknown as PreloadBridge;
};
const openFolderSetup = () =>
  act(() => openDialog({ kind: 'remoteSetup', request: { kind: 'folder', tab: TAB, machine: OTHER_MACHINE, name: 'mini', key: KEY, home: HOME, first: HOME_PAGE, suggestions: [APP] } }));
const folders = () => within(screen.getByRole('list', { name: 'Folders on mini' }));

beforeEach(() => {
  resetRemoteSpawn();
  render(<SessionDialogs />);
});
afterEach(() => {
  act(() => closeDialog());
  cleanup();
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('reviewing trust after Send in a registered folder outside home', () => {
  const path = '/Volumes/Work/app';
  const folder = { path, id: 'id-app', binding: 'f1.app' };
  const target = { machine: OTHER_MACHINE, name: 'mini', checkout: path, key: KEY, folder };
  const review = (capabilities: string[]) => {
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-12-30T00:00:00Z', generation: 1, carrier: 'relay', capabilities }]);
    const then = vi.fn();
    act(() => openDialog({ kind: 'remoteSetup', request: { kind: 'trust', tab: TAB, target, then } }));
    return then;
  };
  afterEach(() => useMachines.setState(useMachines.getInitialState()));

  it('shows what that binding would load and keeps it for the accepted start', async () => {
    const trust = trustOf({ directory: path, trustKey: path, found: [{ file: '.mcp.json', summary: '1 MCP server: build' }] });
    install({ 'folder.trust': { status: 'read', trust } });
    const retry = review(['rl2.folders', 'rl2.folders.start', 'rl2.folders.trust']);
    expect(fake.invoked('session.trust.check')).toEqual([]);
    expect(fake.invoked('folder.trust')).toEqual([{ binding: folder.binding }]);
    expect(fake.machines('folder.trust')).toEqual([OTHER_MACHINE]);
    const accept = await screen.findByRole('button', { name: SETUP_WORDS.trustAndStart });
    expect(screen.getByRole('dialog').textContent).toContain('1 MCP server: build');
    expect(retry).not.toHaveBeenCalled();
    fireEvent.click(accept);
    expect(spawnTargetOf(TAB, KEY)).toEqual({ ...target, trust: 'accepted' });
    expect(retry).toHaveBeenCalledOnce();
  });

  it('does not ask by path if the folder was replaced', async () => {
    install({ 'folder.trust': { status: 'refused', reason: 'replaced' } });
    const retry = review(['rl2.folders', 'rl2.folders.start', 'rl2.folders.trust']);
    expect((await screen.findByRole('alert')).textContent).toContain(folderNotice('replaced', 'mini').title);
    expect(fake.invoked('session.trust.check')).toEqual([]);
    expect(screen.queryByRole('button', { name: SETUP_WORDS.trustAndStart })).toBeNull();
    expect(retry).not.toHaveBeenCalled();
  });

  it('keeps the home-only trust read and its words on an older machine', async () => {
    install();
    review(['rl2.folders', 'rl2.folders.start']);
    expect(fake.invoked('folder.trust')).toEqual([]);
    expect(fake.invoked('session.trust.check')).toEqual([{ directory: path }]);
    await act(() => fake.fail('session.trust.check', 'outside-home', 'internal', { refusal: 'outside-home' }));
    expect(screen.getByRole('alert').textContent).toBe(SETUP_WORDS.outsideHome('mini'));
  });
});

describe('setting a project up on another machine', () => {
  it('asks for the folder, reads its trust there, shows that machine’s trust card, registers the folder, and starts there trusted', async () => {
    install({ 'machine.folders.list': { entries: [entry(`${APP}/src`)], cursor: null }, 'session.trust.check': trustOf(), 'session.projects.addFolder': registered(APP) });
    openFolderSetup();
    const sheet = screen.getByRole('dialog', { name: 'New project on mini' });
    expect(sheet.textContent, 'the word cut (W166): no paragraph first; the warning comes on opening a private folder').not.toContain('macOS protects');
    expect(folders().getAllByRole('button').map((b) => b.textContent)).toEqual(['Developer', 'Documentsprivate']);
    // the home is no project: greyed, still in the Tab order, saying why (board ticket 815)
    expect(within(sheet).getByRole('button', { name: SETUP_WORDS.use, description: SETUP_WORDS.useHint }).getAttribute('aria-disabled')).toBe('true');
    // the other checkouts' path first
    fireEvent.click(within(within(sheet).getByRole('group', { name: SETUP_WORDS.suggestions })).getByRole('button', { name: '~/Developer/GitHub/app' }));
    await waitFor(() => expect(folders().getAllByRole('button').map((b) => b.textContent)).toEqual(['src']));
    expect(fake.invoked('machine.folders.list')).toEqual([{ path: APP }]);
    expect(fake.machines('machine.folders.list')).toEqual([OTHER_MACHINE]);
    expect(within(sheet).getByText('~/Developer/GitHub/app', { selector: 'span' })).toBeTruthy(); // where the list is
    fireEvent.click(within(sheet).getByRole('button', { name: SETUP_WORDS.use }));
    // the machine's own trust card: no start without trusting, which the machine would refuse
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Trust this folder on mini?' })).toBeTruthy());
    expect(fake.invoked('session.trust.check')).toEqual([{ directory: APP }]);
    expect(fake.invoked('session.projects.addFolder')).toEqual([]); // nothing registered before the card is answered
    expect(screen.getByText(APP)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start without trusting' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: SETUP_WORDS.trust }));
    await waitFor(() => expect(useDialogs.getState().open).toBeNull());
    expect(fake.invoked('session.projects.addFolder')).toEqual([{ directory: APP }]);
    expect(fake.machines('session.projects.addFolder')).toEqual([OTHER_MACHINE]);
    // the tab's place on mini: the folder's new project there, named on the chip, whatever the local project (2026-11-06)
    expect(spawnTargetOf(TAB, KEY)).toEqual({ machine: OTHER_MACHINE, name: 'mini', checkout: APP, key: null, label: registered(APP).project.name, trust: 'accepted' });
    expect(spawnTargetOf(TAB, null)).toEqual(spawnTargetOf(TAB, KEY));
  });

  it('opens a private folder only when asked, warning first, and reads inside it only while within it', async () => {
    install({ 'machine.folders.list': (input: { path?: string }) => (input.path === undefined ? HOME_PAGE : { entries: [entry(`${input.path}/inner`)], cursor: null }) });
    openFolderSetup();
    fireEvent.click(folders().getByRole('button', { name: /^Documents/ }));
    expect(screen.getByText(SETUP_WORDS.openPrivate('~/Documents', 'mini'))).toBeTruthy();
    expect(fake.invoked('machine.folders.list')).toEqual([]); // nothing read inside before the answer
    fireEvent.click(screen.getByRole('button', { name: SETUP_WORDS.back }));
    expect(fake.invoked('machine.folders.list')).toEqual([]);
    fireEvent.click(folders().getByRole('button', { name: /^Documents/ }));
    fireEvent.click(screen.getByRole('button', { name: SETUP_WORDS.open }));
    await waitFor(() => expect(folders().getAllByRole('button').map((b) => b.textContent)).toEqual(['inner']));
    fireEvent.click(folders().getByRole('button', { name: 'inner' }));
    await waitFor(() => expect(fake.invoked('machine.folders.list')).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: SETUP_WORDS.up }));
    await waitFor(() => expect(screen.getByText('~/Documents', { selector: 'span' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: SETUP_WORDS.up }));
    await waitFor(() => expect(fake.invoked('machine.folders.list')).toHaveLength(4));
    expect(fake.invoked('machine.folders.list')).toEqual([
      { path: `${HOME}/Documents`, open: true },
      { path: `${HOME}/Documents/inner`, open: true },
      { path: `${HOME}/Documents`, open: true },
      {}, // the home again: nothing opened
    ]);
  });

  it('registers a folder the machine already trusts without a card, and says a refusal, staying open', async () => {
    install({ 'machine.folders.list': { entries: [], cursor: null }, 'session.trust.check': trustOf({ trusted: true, source: 'trustKey' }) });
    openFolderSetup();
    fireEvent.click(folders().getByRole('button', { name: 'Developer' }));
    await waitFor(() => expect(screen.getByText(SETUP_WORDS.empty)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: SETUP_WORDS.use }));
    await waitFor(() => expect(fake.pending('session.projects.addFolder')).toBe(1));
    expect(screen.queryByRole('dialog', { name: 'Trust this folder on mini?' })).toBeNull();
    await act(() => fake.fail('session.projects.addFolder', 'cancelled', 'internal', { refusal: 'step-up-cancelled' }));
    expect(screen.getByRole('alert').textContent).toBe(SETUP_WORDS.cancelled);
    expect(useDialogs.getState().open?.kind).toBe('remoteSetup');
    fireEvent.click(screen.getByRole('button', { name: SETUP_WORDS.use }));
    await waitFor(() => expect(fake.pending('session.projects.addFolder')).toBe(1));
    await act(() => fake.reply('session.projects.addFolder', registered(`${HOME}/Developer`)));
    await waitFor(() => expect(useDialogs.getState().open).toBeNull());
    expect(spawnTargetOf(TAB, KEY)).toEqual({ machine: OTHER_MACHINE, name: 'mini', checkout: `${HOME}/Developer`, key: null, label: registered(`${HOME}/Developer`).project.name }); // no trust to carry
  });

  it('applies nothing once cancelled while the trust read is out: no registration starts', async () => {
    install({ 'machine.folders.list': { entries: [], cursor: null } }); // the trust read stays out until answered
    openFolderSetup();
    fireEvent.click(folders().getByRole('button', { name: 'Developer' }));
    await waitFor(() => expect(screen.getByText(SETUP_WORDS.empty)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: SETUP_WORDS.use }));
    await waitFor(() => expect(fake.pending('session.trust.check')).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(useDialogs.getState().open).toBeNull();
    await act(() => fake.reply('session.trust.check', trustOf({ trusted: true, source: 'trustKey' })));
    expect(fake.invoked('session.projects.addFolder')).toEqual([]);
    expect(spawnTargetOf(TAB, KEY)).toBeNull();
  });

  it('applies nothing once dismissed while the registration is out, and leaves a later dialog open', async () => {
    install({ 'machine.folders.list': { entries: [], cursor: null }, 'session.trust.check': trustOf({ trusted: true, source: 'trustKey' }) });
    openFolderSetup();
    fireEvent.click(folders().getByRole('button', { name: 'Developer' }));
    await waitFor(() => expect(screen.getByText(SETUP_WORDS.empty)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: SETUP_WORDS.use }));
    await waitFor(() => expect(fake.pending('session.projects.addFolder')).toBe(1));
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'New project on mini' }), { key: 'Escape' });
    expect(useDialogs.getState().open).toBeNull();
    act(() => openDialog({ kind: 'hiddenProjects' }));
    await act(() => fake.reply('session.projects.addFolder', registered(`${HOME}/Developer`)));
    expect(spawnTargetOf(TAB, KEY)).toBeNull();
    expect(useDialogs.getState().open).toEqual({ kind: 'hiddenProjects' });
  });

  it('offers the trust card of a registered checkout the machine refused untrusted, and starts once it is accepted', async () => {
    install({ 'session.trust.check': trustOf() });
    const then = vi.fn();
    const target = { machine: OTHER_MACHINE, name: 'mini', checkout: APP, key: KEY };
    act(() => openDialog({ kind: 'remoteSetup', request: { kind: 'trust', tab: TAB, target, then } }));
    // the sheet opens on its "Reading its trust" line, under the same title; the card follows once the read answers
    const trustAndStart = await within(await screen.findByRole('dialog', { name: 'Trust this folder on mini?' })).findByRole('button', { name: SETUP_WORDS.trustAndStart });
    expect(fake.invoked('session.trust.check')).toEqual([{ directory: APP }]);
    fireEvent.click(trustAndStart);
    await waitFor(() => expect(useDialogs.getState().open).toBeNull());
    expect(spawnTargetOf(TAB, KEY)).toEqual({ ...target, trust: 'accepted' });
    expect(then).toHaveBeenCalledOnce();
    expect(fake.invoked('session.projects.addFolder')).toEqual([]); // registered already
  });
});

// RW9 F1: a folder there for one chat, and what a start in it adds
describe('a folder opened on another machine', () => {
  const offs: (() => void)[] = [];
  // RW9 F2: Open shows its files, and lets an empty chat go
  beforeEach(() => void offs.push(registerPanelTool(filesTool), registerCloseGuard('session', async (ref) => ref.kind === 'session' && (await beforeCloseUnstarted(ref.appSessionId)) === 'closed')));
  afterEach(() => {
    offs.splice(0).forEach((off) => off());
    useSetup.setState({ intents: new Map() });
  });
  const opened = { status: 'open', binding: 'f1.app', id: 'id-app', path: APP, name: 'app', repository: null, tools: true };
  const folder = { path: APP, id: 'id-app', binding: 'f1.app' };
  const openSheet = () =>
    act(() => openDialog({ kind: 'remoteSetup', request: { kind: 'folder', opens: true, tab: TAB, machine: OTHER_MACHINE, name: 'mini', key: null, home: HOME, first: HOME_PAGE, suggestions: [APP] } }));

  it('is the chat’s, with what its machine stated of it, and nothing is registered or trusted', async () => {
    install({ 'machine.folders.list': { entries: [], cursor: null }, 'folder.open': opened });
    openSheet();
    const sheet = screen.getByRole('dialog', { name: BEFORE_CHAT.openTitle('mini') });
    fireEvent.click(within(sheet).getByRole('button', { name: '~/Developer/GitHub/app' }));
    await waitFor(() => expect(screen.getByText(SETUP_WORDS.empty)).toBeTruthy());
    fireEvent.click(within(sheet).getByRole('button', { name: BEFORE_CHAT.open }));
    await waitFor(() => expect(useDialogs.getState().open).toBeNull());
    expect([fake.invoked('folder.open'), fake.machines('folder.open')]).toEqual([[{ path: APP }], [OTHER_MACHINE]]);
    expect(spawnTargetOf(TAB, null)).toEqual({ machine: OTHER_MACHINE, name: 'mini', checkout: APP, key: null, label: 'app', folder });
    expect([fake.invoked('session.trust.check'), fake.invoked('session.projects.addFolder')]).toEqual([[], []]);
  });

  // RW9 F2
  it('is gone to where it is open already, whatever its path is written as there, and the empty chat that asked goes', async () => {
    const OPEN = addressOf(TEST_MACHINE, 'new-2' as AppSessionId);
    install({ 'machine.folders.list': { entries: [], cursor: null }, 'folder.open': opened, 'session.intent.discard': { leftover: null } });
    for (const [appSessionId, location] of [[TAB, null], [OPEN, null]] as const) putIntent(intent({ appSessionId, location }));
    act(() => useRemoteSpawn.getState().choose(OPEN, { machine: OTHER_MACHINE, name: 'mini', checkout: `${HOME}/link`, key: null, folder: { ...folder, path: `${HOME}/link` } }));
    const go = async () => {
      openSheet();
      fireEvent.click(screen.getByRole('button', { name: '~/Developer/GitHub/app' }));
      await waitFor(() => expect(screen.getByText(SETUP_WORDS.empty)).toBeTruthy());
      fireEvent.click(screen.getByRole('button', { name: BEFORE_CHAT.open }));
      await waitFor(() => expect(useDialogs.getState().open).toBeNull());
    };
    await go();
    expect(useLayout.getState().shown).toBe(OPEN);
    await waitFor(() => expect(fake.invoked('session.intent.discard')).toEqual([{ appSessionId: bareOf(TAB) }]));
    expect(spawnTargetOf(TAB, null)).toBeNull();
    // one whose folder couldn't be opened has it now
    putIntent(intent({ appSessionId: TAB, location: null }));
    act(() => useRemoteSpawn.getState().choose(OPEN, { machine: OTHER_MACHINE, name: 'mini', checkout: APP, key: null }));
    act(() => sayFolder(OPEN, spawnTargetOf(OPEN, null)!, { at: 'unreached' }));
    await go();
    expect([spawnTargetOf(OPEN, null)?.folder, folderStandingOf(OPEN)]).toEqual([folder, null]);
    await waitFor(() => expect(fake.invoked('session.intent.discard')).toHaveLength(2));
    // one with something typed in it was meant for the folder: it stays, and the folder is open in both
    putIntent(intent({ appSessionId: TAB, location: null, message: MESSAGE }));
    await go();
    expect(spawnTargetOf(TAB, null)).toMatchObject({ checkout: APP, folder });
    expect(fake.invoked('session.intent.discard')).toHaveLength(2);
  });

  it('where a folder that moved is now: the file open beside the chat is the one there, and stays in front', async () => {
    install({ 'machine.folders.list': { entries: [], cursor: null }, 'folder.open': opened });
    putIntent(intent({ appSessionId: TAB, location: null, message: MESSAGE }));
    act(() => useLayout.setState({ hydrated: true }));
    act(() => useLayout.getState().goTo(TAB));
    const was = { machine: OTHER_MACHINE, name: 'mini', checkout: `${HOME}/before`, key: null, folder: { ...folder, path: `${HOME}/before` } };
    act(() => useRemoteSpawn.getState().choose(TAB, was));
    let held = '';
    act(() => void (held = panelHost.addTool('files', { appSessionId: TAB, params: { file: `${HOME}/before/a.ts`, line: null, machine: OTHER_MACHINE } })));
    act(() => sayFolder(TAB, was, { at: 'refused', reason: 'gone' }));
    openSheet();
    fireEvent.click(screen.getByRole('button', { name: '~/Developer/GitHub/app' }));
    await waitFor(() => expect(screen.getByText(SETUP_WORDS.empty)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: BEFORE_CHAT.open }));
    await waitFor(() => expect(useDialogs.getState().open).toBeNull());
    expect(spawnTargetOf(TAB, null)).toMatchObject({ checkout: APP });
    expect(workOf(TAB).map(({ id }) => id)).toEqual([held]);
    expect(useLayout.getState().panelParams[held]).toMatchObject({ file: `${APP}/a.ts` });
  });

  it('says why a folder isn’t opened, and stays', async () => {
    install({ 'machine.folders.list': { entries: [], cursor: null }, 'folder.open': { status: 'refused', reason: 'outside-home' } });
    openSheet();
    fireEvent.click(screen.getByRole('button', { name: '~/Developer/GitHub/app' }));
    await waitFor(() => expect(screen.getByText(SETUP_WORDS.empty)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: BEFORE_CHAT.open }));
    expect((await screen.findByRole('alert')).textContent).toBe(folderNotice('outside-home', 'mini').title);
    expect(spawnTargetOf(TAB, null)).toBeNull();
  });

  it('says at Send that the folder becomes a project others can see, and adds it on that answer alone', async () => {
    install({ 'session.trust.check': trustOf(), 'session.projects.addFolder': registered(APP), 'folder.open': opened });
    const then = vi.fn();
    const target = { machine: OTHER_MACHINE, name: 'mini', checkout: APP, key: null, label: 'app', folder };
    act(() => useRemoteSpawn.getState().choose(TAB, target));
    act(() => openDialog({ kind: 'remoteSetup', request: { kind: 'add', tab: TAB, target, then } }));
    const sheet = screen.getByRole('dialog', { name: BEFORE_CHAT.start('mini') });
    expect(sheet.textContent).toContain(BEFORE_CHAT.adds('mini'));
    const accept = await within(sheet).findByRole('button', { name: SETUP_WORDS.trustAndStart });
    expect(fake.invoked('session.projects.addFolder')).toEqual([]);
    fireEvent.click(accept);
    await waitFor(() => expect(then).toHaveBeenCalledOnce());
    expect(fake.invoked('session.projects.addFolder')).toEqual([{ directory: APP }]);
    expect(spawnTargetOf(TAB, null)).toEqual({ ...target, label: registered(APP).project.name, trust: 'accepted' });
    expect(await isProjectThere(spawnTargetOf(TAB, null)!, fake.client)).toBe(true); // the Send that follows asks nothing more
    expect(fake.invoked('session.projects.list')).toEqual([]);
  });

  it('starts nothing where the machine files the folder under another project', async () => {
    install({ 'session.trust.check': { ...trustOf(), trusted: true }, 'session.projects.addFolder': registered('/srv/main'), 'folder.open': opened });
    const then = vi.fn();
    const target = { machine: OTHER_MACHINE, name: 'mini', checkout: APP, key: null, label: 'app', folder };
    act(() => useRemoteSpawn.getState().choose(TAB, target));
    act(() => openDialog({ kind: 'remoteSetup', request: { kind: 'add', tab: TAB, target, then } }));
    const add = await screen.findByRole('button', { name: BEFORE_CHAT.addAndStart });
    await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(add);
    expect((await screen.findByRole('alert')).textContent).toBe(BEFORE_CHAT.filedElsewhere('mini', '/srv/main'));
    expect(then).not.toHaveBeenCalled();
    expect(spawnTargetOf(TAB, null)).toEqual(target);
  });

  it('adds nothing once another folder is there', async () => {
    install({ 'session.trust.check': { ...trustOf(), trusted: true }, 'folder.open': { status: 'refused', reason: 'replaced' } });
    const target = { machine: OTHER_MACHINE, name: 'mini', checkout: APP, key: null, label: 'app', folder };
    act(() => useRemoteSpawn.getState().choose(TAB, target));
    act(() => openDialog({ kind: 'remoteSetup', request: { kind: 'add', tab: TAB, target, then: vi.fn() } }));
    const add = await screen.findByRole('button', { name: BEFORE_CHAT.addAndStart });
    await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(add);
    expect((await screen.findByRole('alert')).textContent).toBe(folderNotice('replaced', 'mini').title);
    expect(fake.invoked('session.projects.addFolder')).toEqual([]);
  });

  it('says a folder has no tools as it is chosen', async () => {
    install({ 'machine.folders.list': { entries: [], cursor: null }, 'folder.open': { ...opened, tools: false } });
    openSheet();
    fireEvent.click(screen.getByRole('button', { name: '~/Developer/GitHub/app' }));
    await waitFor(() => expect(screen.getByText(SETUP_WORDS.empty)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: BEFORE_CHAT.open }));
    const { title, detail } = folderNotice('out-of-reach', 'mini');
    await waitFor(() => expect(useNotices.getState().notices.map((n) => n.text)).toContain(`${title}. ${detail}`));
    expect(folderStandingOf(TAB)).toEqual({ at: 'refused', reason: 'out-of-reach' });
  });
});
