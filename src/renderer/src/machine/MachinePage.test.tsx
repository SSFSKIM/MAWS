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
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { forgetLooks, LOOK_AGAIN_MS, MachinePage } from './MachinePage';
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
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set(), left: new Map() });
  useHubAccess.setState({ access: null });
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
    act(() => void window.dispatchEvent(new Event('focus')));
    act(() => roster(studio({ since: iso(1) })));
    expect(checks()).toBe(1);
    vi.setSystemTime(NOW + LOOK_AGAIN_MS);
    act(() => roster(studio()));
    expect(checks(), 'time alone asks nothing').toBe(1);
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(checks()).toBe(2);
    cleanup();
    page();
    expect(checks(), 'opened again within the minute').toBe(2);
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
  it('that doesn’t answer: since when, what was known as of then, and Try now', async () => {
    roster(studio(DOWN));
    useHubAccess.setState({ access: 'connected' });
    page();
    expect(head()).toBe('studio doesn’t answer');
    expect(document.querySelector('[data-machine-said]')!.textContent).toContain('1 hour ago');
    expect(part('works')!.textContent).toMatch(/Not known now\. At .* everything did\./);
    expect(part('running')!.textContent).toContain('Whether they still run isn’t known.');
    expect(acts()).toEqual(['Try now']);
    expect(checks()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Try now' }));
    expect(checks()).toBe(2);
    await act(() => fake.reply('machines.check', { answered: false }, 1));
    expect(document.querySelector('[data-machine-acts]')!.textContent).toContain('studio still doesn’t answer.');
  });

  it('whose folders nobody said this person may know: none, whatever its list answered', () => {
    roster(studio({ owner: false, rights: [], said: { heard: { at: iso(), live: true, may: { chat: false, terminal: false, folder: false, manage: false } } } }));
    page();
    expect(head()).toBe('You can’t start work on studio');
    expect(part('folders')).toBeNull();
    expect(document.body.textContent).not.toContain('/code/atlas');
    expect(document.querySelector('[data-machine-acts]')).toBeNull();
  });

  it('whose Claude Code isn’t signed in: the line that mends it there, Check again, and no New chat', () => {
    roster(studio(parts({ claude: { is: 'signed-out', version: '2.1.283', looked: iso(1_000) } })));
    page();
    expect(head()).toBe('Claude Code on studio isn’t signed in');
    expect(document.querySelector('[data-machine-there] code')!.textContent).toContain('claude');
    expect(acts()).toEqual(['Check again', 'Open folder…']);
    expect(part('works')!.textContent).toContain('Not now: chats');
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
