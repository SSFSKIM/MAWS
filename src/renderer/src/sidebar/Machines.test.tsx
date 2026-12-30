// The person's other machines under the projects: quiet while all is well, the same short word for the same thing, and
// nothing said of machines that weren't read yet (docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md, "The sidebar").
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { MACHINE_SAYS_CAPABILITY, NEEDS, type MachineFacts } from '@shared/machine/says';
import type { PreloadBridge } from '@shared/ipc/schema';
import { fakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { useHubAccess } from '../stores/hub-access';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { resetShellStores } from '../test-support/shell-stores';
import { Machines } from './Machines';

const NOW = Date.parse('2026-12-30T10:00:00.000Z');
const iso = (ago = 0) => new Date(NOW - ago).toISOString();
const MINI = 'MiniMachineRef00000000' as MachineRef;
const FACTS: MachineFacts = { platform: 'darwin', needs: NEEDS, parts: { maws: { is: 'ok', version: '1.4.2' }, chats: { is: 'ok' }, terminals: { is: 'ok' }, claude: { is: 'ok', looked: iso(1_000) }, sminos: { is: 'ok', can: [] } } };
const entry = (ref: MachineRef, name: string, more: Partial<MachineState> = {}): MachineState => ({ ref, name, local: false, state: 'up', since: iso(3_600_000), generation: 1, owner: true, rights: ['spawn', 'shell', 'machine-admin'], capabilities: [MACHINE_SAYS_CAPABILITY, 'rl2.executor.pty-host', 'rl2.streams', 'rl2.folders', 'rl2.read-open'], said: { heard: { at: iso(), live: true, may: { chat: true, terminal: true, folder: true, manage: true }, facts: FACTS } }, ...more });
const roster = (...machines: MachineState[]) => useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: iso(), generation: 0 }, ...machines]);
const DOWN: Partial<MachineState> = { state: 'down', capabilities: undefined, rights: undefined, said: undefined };
let online = true;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  resetShellStores();
  useHubAccess.setState({ access: 'connected' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
  useHubAccess.setState({ access: null });
});
const rows = () => within(document.querySelector<HTMLElement>('[data-machines] ul')!).getAllByRole('button').map((b) => b.textContent);
const draw = () => render(<Machines offersPeople={() => false} />);

it('isn’t there while the machines weren’t read, nor with none but this Mac: neither is said', () => {
  const { container } = draw();
  expect(container.textContent).toBe('');
  act(() => roster());
  expect(container.textContent).toBe('');
  act(() => roster(entry(OTHER_MACHINE, 'studio')));
  expect(screen.getByRole('region').textContent).toContain('1 machine');
});

it('says of one that is being updated that it is, whether it answers or not', () => {
  const upkeep: MachineState['upkeep'] = { act: 'update', at: iso(60_000), to: null, stands: 'going', build: null, quiet: null, until: null };
  roster(entry(OTHER_MACHINE, 'studio', { upkeep }), entry(MINI, 'mini', { ...DOWN, upkeep: { ...upkeep, act: 'restart', quiet: iso(30_000) } }));
  draw();
  expect(rows()).toEqual(['minirestarting', 'studiobeing updated']);
});

it('names those that work and nothing more, and says one word of each that doesn’t', () => {
  roster(entry(OTHER_MACHINE, 'studio'), entry(MINI, 'mini', DOWN));
  draw();
  expect(rows()).toEqual(['minidoesn’t answer', 'studio']);
  expect(document.querySelector('[data-machines]')!.innerHTML).not.toMatch(/text-(danger|warning|success)/);
  act(() => roster(entry(OTHER_MACHINE, 'studio', { said: { heard: { at: iso(), live: true, may: { chat: true, terminal: true, folder: true, manage: true }, facts: { ...FACTS, parts: { ...FACTS.parts, claude: { is: 'signed-out', looked: iso(1_000) } } } } } }), entry(MINI, 'mini', { state: 'connecting', since: iso(1_000), capabilities: undefined })));
  expect(rows(), 'one that comes back says nothing').toEqual(['mini', 'studioneeds a sign-in']);
});

it('says of one whose part is being restarted that, and nothing of a restart that waits or of terminals in an older service', () => {
  const facts = (chats: 'stopped' | 'record'): MachineState['said'] => ({ heard: { at: iso(), live: true, older: true, may: { chat: true, terminal: true, folder: true, manage: true }, facts: { ...FACTS, parts: { ...FACTS.parts, chats: { is: 'down', why: chats } } } } });
  const pressed: MachineState['pressed'] = [{ press: 'restart-chats', at: iso(60_000), stands: 'taken' }];
  roster(entry(OTHER_MACHINE, 'studio', { said: facts('stopped'), pressed }), entry(MINI, 'mini', { said: facts('record'), pressed }));
  draw();
  expect(rows()).toEqual(['minichats need a restart', 'studiorestarting']);
  act(() => roster(entry(OTHER_MACHINE, 'studio', { said: { heard: { ...facts('stopped')!.heard!, facts: FACTS } } })));
  expect(rows()).toEqual(['studio']);
});

it('says once what this Mac lacks, and not on each row', () => {
  roster(entry(OTHER_MACHINE, 'studio', DOWN), entry(MINI, 'mini', DOWN));
  draw();
  act(() => {
    online = false;
    window.dispatchEvent(new Event('offline'));
  });
  expect(rows()).toEqual(['mini', 'studio']);
  expect(screen.getByRole('status').textContent).toBe('This Mac is offline');
});

it('says once that the hub’s sign-in here ended, while a machine stays silent for want of it, and renews it', () => {
  const fake = fakeClient();
  window.maws = fake.client as unknown as PreloadBridge;
  useHubAccess.setState({ access: 'expired' });
  roster(entry(OTHER_MACHINE, 'studio', { owner: true }), entry(MINI, 'mini', { owner: true }));
  draw();
  expect(screen.queryByRole('status'), 'both answer directly').toBeNull();
  act(() => roster(entry(OTHER_MACHINE, 'studio', { ...DOWN, owner: true }), entry(MINI, 'mini', { ...DOWN, owner: true })));
  expect(screen.getByRole('status').textContent).toBe('This Mac’s hub sign-in has expired.');
  fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
  expect(fake.invoked('org.signIn')).toHaveLength(1);
  delete (window as { maws?: PreloadBridge }).maws;
});

it('says nothing of the parts of a machine it doesn’t reach now, and keeps what the last look found of one it does', () => {
  const facts = (heard: string, looked: string, live: boolean) => ({ said: { heard: { at: heard, live, facts: { ...FACTS, parts: { ...FACTS.parts, chats: { is: 'down' as const, why: 'stopped' as const }, claude: { is: 'signed-out' as const, looked } } } } } });
  roster(entry(OTHER_MACHINE, 'studio', { ...facts(iso(86_400_000), iso(86_400_000), false), state: 'connecting', since: iso(1_000), capabilities: undefined }));
  draw();
  expect(rows()).toEqual(['studio']);
  act(() => roster(entry(OTHER_MACHINE, 'studio', { said: { heard: { at: iso(), live: true, may: { chat: true, terminal: true, folder: true, manage: true }, facts: { ...FACTS, parts: { ...FACTS.parts, claude: { is: 'signed-out', looked: iso(3_600_000) } } } } } })));
  expect(rows()).toEqual(['studioneeds a sign-in']);
});

it('opens the machine’s page, and is marked while it is shown', () => {
  roster(entry(OTHER_MACHINE, 'studio'));
  draw();
  fireEvent.click(screen.getByRole('button', { name: 'studio' }));
  expect(useLayout.getState().destination).toEqual({ kind: 'machine', ref: OTHER_MACHINE });
  expect(screen.getByRole('button', { name: 'studio' }).getAttribute('aria-current')).toBe('page');
});
