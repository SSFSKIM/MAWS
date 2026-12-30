// The page of one of the person's other machines: what it draws from what is held, what it asks and when, and what it
// offers for each condition (docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md, "The page").
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandName, PreloadBridge } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import { MACHINE_SAYS_CAPABILITY, NEEDS, type MachineFacts } from '@shared/machine/says';
import { project, remoteRow } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { useHubAccess } from '../stores/hub-access';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useOrgEnroll } from '../stores/org-enroll';
import { DAY, ROOT, signing } from '../settings-tab/org/test-support';
import { useSessions } from '../stores/sessions';
import { useTerminals } from '../stores/terminals';
import { ShownProvider } from '../app/shown';
import { resetShellStores } from '../test-support/shell-stores';
import { closedFor } from './condition';
import { LOOK_AGAIN_MS } from './look-again';
import { forgetLooks, MachinePage } from './MachinePage';
import { openMachine } from './open';

const NOW = Date.parse('2026-12-30T10:00:00.000Z');
const iso = (ago = 0) => new Date(NOW - ago).toISOString();
const HOUR = 3_600_000;
const FACTS: MachineFacts = { platform: 'darwin', needs: NEEDS, parts: { maws: { is: 'ok', version: '1.4.2' }, chats: { is: 'ok' }, terminals: { is: 'ok' }, claude: { is: 'ok', version: '2.1.283', looked: iso(1_000) }, sminos: { is: 'ok', version: '2.151.0', can: [] } } };
const MAY = { chat: true, terminal: true, folder: true, manage: true };
const PEERS = [MACHINE_SAYS_CAPABILITY, 'rl2.executor.pty-host', 'rl2.streams', 'rl2.folders', 'rl2.read-open', 'rl2.spawn-home'];
const studio = (more: Partial<MachineState> = {}): MachineState => ({ ref: OTHER_MACHINE, name: 'studio', local: false, state: 'up', since: iso(HOUR), generation: 1, owner: true, rights: ['spawn', 'shell', 'machine-admin'], capabilities: PEERS, build: '1.4.2+b', said: { heard: { at: iso(), live: true, may: MAY, facts: FACTS } }, ...more });
const parts = (given: Partial<MachineFacts['parts']>): Partial<MachineState> => ({ said: { heard: { at: iso(), live: true, may: MAY, facts: { ...FACTS, parts: { ...FACTS.parts, ...given } } } } });
const DOWN: Partial<MachineState> = { state: 'down', since: iso(HOUR), capabilities: undefined, rights: undefined, build: undefined, said: { heard: { at: iso(HOUR), live: false, facts: FACTS } } };
const HERE: MachineState = { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: iso(HOUR), generation: 0, build: '1.4.2+b' };
const roster = (...machines: MachineState[]) => useMachines.getState().applyRoster([HERE, ...machines]);

let fake: ReturnType<typeof fakeClient>;
const bridge = (auto: Partial<Record<CommandName, unknown>> = {}) => {
  fake = fakeClient(auto);
  window.maws = fake.client as unknown as PreloadBridge;
};
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  resetShellStores();
  forgetLooks();
  bridge();
  useSessions.setState({ loaded: true, projects: new Map([project(addressOf(OTHER_MACHINE, 'atlas'), 0, { name: 'atlas', directory: '/Users/j/code/atlas', org: { key: 'repo:atlas' as OrgKey, name: 'atlas', source: 'remote', smnsId: null } })].map((p) => [p.id, p])) });
  const row = { ...remoteRow(OTHER_MACHINE, 'b1', { title: 'Redraw the coast', state: 'busy', orgKey: 'repo:atlas' as OrgKey, issued: iso(60_000) }), appId: addressOf(OTHER_MACHINE, 'b1') as AppSessionId };
  useSessions.setState({ listed: new Map([[row.appId, row]]), listedMachines: new Set([OTHER_MACHINE]) });
  useMachines.setState({ loaded: new Set([OTHER_MACHINE]) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useMachines.setState({ roster: 'unread', whole: false, machines: new Map(), loaded: new Set(), left: new Map() });
  useTerminals.setState({ terminals: [] });
  useHubAccess.setState({ access: null });
  useOrgEnroll.setState({ status: null });
  delete (window as { maws?: PreloadBridge }).maws;
});
const page = () => render(<MachinePage machine={OTHER_MACHINE} />);
const head = () => screen.getByRole('heading', { level: 2 }).textContent;
const part = (name: string) => document.querySelector<HTMLElement>(`[data-machine-part="${name}"]`);
const acts = () => within(document.querySelector<HTMLElement>('[data-machine-acts]')!).getAllByRole('button').map((b) => b.textContent);
const checks = () => fake.invoked('machines.check').length;

describe('what it asks', () => {
  it('is drawn whole from what is held before any answer, and makes one exchange', () => {
    roster(studio());
    page();
    expect(head()).toBe('You can work on studio');
    expect(part('folders')!.textContent).toContain('atlas');
    expect(part('running')!.textContent).toContain('Redraw the coast');
    expect(part('works')!.textContent).toContain('Chats, sessions in a terminal, terminals, files and pages.');
    expect(fake.calls.filter((call) => call.startsWith('invoke'))).toEqual(['invoke machines.check']);
    expect(fake.invoked('machines.check')).toEqual([{ machine: OTHER_MACHINE }]);
  });

  it('looks again for who comes back after a minute, and never by itself or for a machine that only moved', () => {
    roster(studio());
    page();
    const to = (event: 'blur' | 'focus') => act(() => void window.dispatchEvent(new Event(event)));
    act(() => roster(studio({ since: iso(1) })));
    expect(checks()).toBe(1);
    vi.setSystemTime(NOW + LOOK_AGAIN_MS);
    act(() => roster(studio()));
    to('blur');
    to('focus');
    expect(checks(), 'nor for who was here all along').toBe(1);
    to('blur');
    vi.setSystemTime(NOW + 2 * LOOK_AGAIN_MS);
    to('focus');
    expect(checks()).toBe(2);
    cleanup();
    page();
    expect(checks(), 'opened again within the minute').toBe(2);
  });

  it('makes one exchange with a machine nobody looked at yet', () => {
    roster(studio(parts({ claude: { is: 'unknown' } })));
    page();
    expect(checks()).toBe(1);
  });

  it('looks once at a machine whose MAWS began anew, and not again for one that then says no more', async () => {
    roster(studio());
    page();
    expect(checks()).toBe(1);
    await act(() => fake.reply('machines.check', { answered: true }));
    const anew = parts({ claude: { is: 'unknown' } });
    act(() => roster(studio(anew)));
    expect(checks()).toBe(2);
    expect(document.querySelector('[data-machine-said]')!.textContent, 'nobody looked yet').not.toContain('Checked');
    act(() => roster(studio({ said: { ...anew.said, check: 'asking' } })));
    act(() => roster(studio({ said: { ...anew.said, check: 'failed' } })));
    act(() => roster(studio(parts({ claude: { is: 'unknown', looked: iso() } }))));
    expect(checks()).toBe(2);
  });

  it('asks nothing while another page covers it, and looks as it is uncovered', () => {
    roster(studio());
    const at = (shown: boolean) => <ShownProvider shown={shown}><MachinePage machine={OTHER_MACHINE} /></ShownProvider>;
    const { rerender } = render(at(false));
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(checks()).toBe(0);
    rerender(at(true));
    expect(checks()).toBe(1);
  });

  it('its administration reads the org only once it is opened', async () => {
    roster(studio());
    page();
    expect(fake.invoked('org.view')).toHaveLength(0);
    await act(async () => void fireEvent.click(within(part('administration')!).getByRole('button')));
    expect(fake.invoked('org.view')).toHaveLength(1);
  });
});

describe('what it says of a machine', () => {
  it('distinguishes an org that needs signing from a machine still waiting for the new state', async () => {
    roster(studio({ said: { heard: { at: iso(), live: true, may: { chat: false, terminal: false, folder: true, manage: false, closed: 'org-old' }, facts: FACTS } } }));
    const old = { head: { version: 12, issued: iso(31 * DAY) } };
    const explain = () => document.querySelector('[data-machine-said]')!.textContent;
    useOrgEnroll.setState({ status: signing({ ...ROOT, due: true, ageDays: 31 }, old) });
    page();
    expect(head()).toBe('The org’s state is over a month old, so studio takes nothing from here');
    expect(closedFor(OTHER_MACHINE, 'chat')?.words).toBe(head());
    expect(explain()).toMatch(/Re-sign now.*Org settings/);
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Open Org settings' })));
    expect(useLayout.getState().settings).toEqual({ section: 'org', target: 'resign' });
    expect(fake.invoked('org.resign')).toEqual([]);
    useLayout.getState().closeSettings();

    const stops = iso(DAY);
    const pending = { version: 13, hash: 'signed', fork: false, exposed: true, refused: null, delegation: null, held: false };
    act(() => useOrgEnroll.setState({ status: signing({ ...ROOT, pending, ageDays: 31 }, old) }));
    expect(explain()).toMatch(/signed.*waiting/i);
    expect(explain()).not.toMatch(/admin|Re-sign now/);
    act(() => useOrgEnroll.setState({ status: signing({ ...ROOT, ageDays: 31, warning: { why: 'sign-in', stops } }, { ...old, hubAccess: 'expired' }) }));
    expect(acts()).toContain('Sign in again');
    expect(explain()).not.toMatch(/admin|Re-sign now/);

    act(() => useOrgEnroll.setState({ status: signing({ ageDays: 31 }, { ...old, hubAccess: 'expired' }) }));
    expect(acts()).toContain('Sign in again');
    expect(explain()).not.toMatch(/renew/i);
    act(() => useOrgEnroll.setState({ status: signing({ root: true, rekey: 'unmarked', ageDays: 31 }, old) }));
    expect(explain()).toMatch(/can’t sign/);
    expect(acts()).toContain('Open Org settings');

    // This Mac and studio could both have missed a renewal made elsewhere.
    act(() => useOrgEnroll.setState({ status: signing({ ageDays: 31 }, { ...old, hubAccess: 'connecting' }) }));
    expect(explain()).not.toMatch(/admin|Re-sign now/);
    act(() => useOrgEnroll.setState({ status: signing({ ageDays: 31, warning: { why: 'elsewhere', stops } }, old) }));
    expect(explain()).toMatch(/admin.*renew/i);
    expect(acts()).toEqual(['Open folder…']);

    act(() => useOrgEnroll.setState({ status: signing(ROOT, { head: { version: 13, issued: iso() } }) }));
    expect(head()).toContain('state on studio');
    expect(closedFor(OTHER_MACHINE, 'chat')?.words).toBe(head());
    expect(explain()).toMatch(/takes requests again.*newer state/);
    expect(explain()).not.toMatch(/hub|admin/i);
    expect(acts()).toEqual(['Open folder…']);
    act(() => roster(studio()));
    expect(head()).toBe('You can work on studio');
  });

  it('that doesn’t answer: since when, what was known as of then, and Try now', async () => {
    roster(studio(DOWN));
    useHubAccess.setState({ access: 'connected' });
    page();
    expect(head()).toBe('studio doesn’t answer');
    expect(document.querySelector('[data-machine-said]')!.textContent).toContain('1 hour ago');
    expect(part('works')!.textContent).toMatch(/Not known now\. At .* all its parts worked\./);
    expect(part('running')!.textContent).toContain('Whether they still run isn’t known.');
    expect(acts()).toEqual(['Try now']);
    expect(part('folders')!.textContent).toContain('kept as a draft until studio is back');
    expect(checks()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Try now' }));
    expect(checks()).toBe(2);
    await act(() => fake.reply('machines.check', { answered: false }, 1));
    expect(document.querySelector('[data-machine-acts]')!.textContent).toContain('studio still doesn’t answer.');
    act(() => roster(studio()));
    expect(document.querySelector('[data-machine-acts]')!.textContent, 'it does now').not.toContain('answer');
  });

  it('whose folders nobody said this person may know: none, whatever its list answered', () => {
    roster(studio({ owner: false, rights: [], said: { heard: { at: iso(), live: true, may: { chat: false, terminal: false, folder: false, manage: false } } } }));
    page();
    expect(head()).toBe('You can’t start work on studio');
    expect(part('folders')).toBeNull();
    expect(document.body.textContent).not.toContain('/code/atlas');
    expect(document.querySelector('[data-machine-acts]')).toBeNull();
  });

  it.each<[string, Partial<MachineState>]>([
    ['its owner by the org, told by the machine that they know nothing of it', { said: { heard: { at: iso(), live: true, may: { chat: false, terminal: false, folder: false, manage: false } } } }],
    ['whose rights went on the channel', { owner: false, rights: [] }],
    ['whose channel said so before it went', { ...DOWN, said: { heard: { at: iso(HOUR), live: false, may: { chat: false, terminal: false, folder: false, manage: false } } } }],
    ['whom it removed', { ...DOWN, refusal: 'removed' }],
  ])('shows nothing of what it has to one %s, whatever is still held here', (_, more) => {
    useTerminals.setState({ terminals: [{ id: 't1', machine: OTHER_MACHINE, status: 'running', title: 'make deploy', cwd: '/srv/secret', appSessionId: addressOf(OTHER_MACHINE, 'b1'), label: 'Terminal' }] as never });
    roster(studio());
    page();
    expect(part('running')!.textContent).toContain('make deploy');
    act(() => roster(studio(more)));
    expect([part('folders'), part('running'), part('versions')]).toEqual([null, null, null]);
    expect(document.body.textContent).not.toMatch(/atlas|Redraw|deploy|secret|1\.4\.2/);
  });

  it('does not rule out a terminal open on another Mac when only the session roster has been read', () => {
    useSessions.setState({ listed: new Map(), projects: new Map() });
    useMachines.setState({ loaded: new Set() });
    roster(studio());
    page();
    expect([part('folders'), part('running')]).toEqual([null, null]);
    act(() => useMachines.getState().setLoaded(OTHER_MACHINE));
    expect(part('running')!.textContent).toContain('No sessions are listed as running there, and this Mac has no terminal open there.');
    expect(part('folders')!.textContent).toContain('No projects there are known here yet.');
  });

  it.each([
    ['chats', 'Chats, as last heard:Redraw the coast', 1],
    ['terminals', 'Terminals, as last heard:make deploy', 0],
  ] as const)('tells what ran as it was last heard once the part that runs %s has stopped, its ring still', (name, words, ring) => {
    useTerminals.setState({ terminals: [{ id: 't1', machine: OTHER_MACHINE, status: 'running', title: 'make deploy', cwd: '/srv/www', appSessionId: addressOf(OTHER_MACHINE, 'b1'), label: 'Terminal' }] as never });
    roster(studio(parts({ [name]: { is: 'down', why: 'stopped' } })));
    page();
    expect(part('running')!.textContent).toContain(words);
    expect(within(part('running')!).queryAllByRole('img', { name: 'Running when last heard' })).toHaveLength(ring);
    expect(part('running')!.querySelectorAll('.animate-spin')).toHaveLength(1 - ring);
  });

  it.each([['not-running', 'Start'], ['not-connected', 'Restart']] as const)('sminos %s: the press and the instructions name what happens', (why, action) => {
    const state = studio(parts({ sminos: { is: 'down', why, looked: iso() } }));
    roster({ ...state, capabilities: [...PEERS, 'rl2.folder-terminals'] });
    page();
    expect(acts()).toContain(`${action} sminos…`);
    expect(document.querySelector('[data-machine-there]')!.textContent).toContain(`To ${action.toLowerCase()} it`);
  });

  it('whose Claude Code isn’t signed in: the line that mends it there, Check again, and no New chat', () => {
    roster(studio(parts({ claude: { is: 'signed-out', version: '2.1.283', looked: iso(1_000) } })));
    page();
    expect(head()).toBe('Claude Code on studio isn’t signed in');
    expect(document.querySelector('[data-machine-there] code')!.textContent).toContain('claude');
    expect(acts()).toEqual(['Check again', 'Open folder…']);
    expect(part('works')!.textContent).toContain('Not now: chats');
  });

  it('whose link is on its way: nothing to do or to press for what was wrong before', () => {
    const { said } = studio(parts({ chats: { is: 'down', why: 'record' } }));
    roster(studio({ ...DOWN, since: iso(10_000), said: { heard: { ...said!.heard!, live: false } } }));
    page();
    expect(head()).toBe('Reconnecting to studio…');
    expect([document.querySelector('[data-machine-there]'), document.querySelector('[data-machine-acts]')]).toEqual([null, null]);
  });

  it('that says nothing of itself yet: what works there is not known, and nothing is called missing', () => {
    roster(studio({ said: undefined }));
    page();
    expect(part('works')!.textContent).toContain('Not known');
    expect(part('versions')!.textContent).toContain('Claude Code and sminos: not known');
    expect(document.body.textContent).not.toMatch(/isn’t installed|not signed in/);
  });

  it('that isn’t known yet, and one that isn’t theirs any more', () => {
    page();
    expect(head()).toBe('Reading your machines…');
    expect(checks()).toBe(0);
    act(() => useMachines.getState().applyRoster([HERE], true));
    expect(head(), 'the org’s machines are not among them yet').toBe('Reading your machines…');
    useMachines.setState({ roster: 'unread' });
    act(() => useMachines.getState().rosterFailed());
    expect(head(), 'a read that failed says nothing of the machine').toBe('Couldn’t read your machines');
    act(() => roster(studio()));
    expect(head()).toBe('You can work on studio');
    act(() => roster());
    expect(head()).toBe('studio isn’t one of your machines any more');
    expect(document.querySelector('[data-machine-part]')).toBeNull();
  });
});

describe('the way there', () => {
  it('is a destination of its own for each machine, and none for this Mac', () => {
    roster(studio());
    openMachine(OTHER_MACHINE);
    expect(useLayout.getState().destination).toEqual({ kind: 'machine', ref: OTHER_MACHINE });
    useLayout.setState({ destination: null });
    openMachine(TEST_MACHINE);
    expect(useLayout.getState().destination).toBeNull();
  });
});
