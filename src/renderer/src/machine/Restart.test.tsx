// A restart asked for from a machine's page: when it asks first and what the question shows, what is said where nothing was
// done, and the terminals of an older service (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md).
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandName, PreloadBridge } from '@shared/ipc/schema';
import { FOLDER_TERMINALS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf } from '@shared/machine/address';
import type { StopsAsked } from '@shared/machine/press';
import { MACHINE_RESTART_CAPABILITY } from '@shared/machine/restart';
import { MACHINE_SAYS_CAPABILITY, NEEDS, type MachineFacts, type PartSays } from '@shared/machine/says';
import { remoteRow } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { useTerminals } from '../stores/terminals';
import { resetShellStores } from '../test-support/shell-stores';
import { forgetLooks, MachinePage } from './MachinePage';

const NOW = Date.parse('2026-12-30T10:00:00.000Z');
const iso = (ago = 0) => new Date(NOW - ago).toISOString();
const STOPPED: PartSays = { is: 'down', why: 'stopped' };
const RECORD: PartSays = { is: 'down', why: 'record' };
const PEERS = [MACHINE_SAYS_CAPABILITY, MACHINE_RESTART_CAPABILITY, 'rl2.executor.pty-host', 'rl2.streams', 'rl2.folders', 'rl2.read-open'];
const studio = (parts: Partial<MachineFacts['parts']> = {}, more: Partial<MachineState> = {}, heard: Record<string, unknown> = {}): MachineState => ({
  ref: OTHER_MACHINE, name: 'studio', local: false, state: 'up', since: iso(3_600_000), generation: 1, owner: true, rights: ['spawn', 'shell', 'machine-admin'], capabilities: PEERS, build: '1.4.2+b',
  said: { heard: { at: iso(), live: true, may: { chat: true, terminal: true, folder: true, manage: true }, facts: { platform: 'darwin', needs: NEEDS, parts: { maws: { is: 'ok' }, chats: { is: 'ok' }, terminals: { is: 'ok' }, claude: { is: 'ok', looked: iso(1_000) }, sminos: { is: 'ok', can: [] }, ...parts } }, ...heard } },
  ...more,
});
const asked = (more: Partial<StopsAsked> = {}): StopsAsked => ({ answered: true, question: 'q1', can: 'yes', stops: [], goesOn: [], known: { stops: true, goesOn: true }, ...more });
const roster = (machine: MachineState) => act(() => useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: iso(), generation: 0 }, machine]));

let fake: ReturnType<typeof fakeClient>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  resetShellStores();
  forgetLooks();
  fake = fakeClient();
  window.maws = fake.client as unknown as PreloadBridge;
  const row = (id: string, title: string) => ({ ...remoteRow(OTHER_MACHINE, id, { title, state: 'busy', issued: iso(60_000) }), appId: addressOf(OTHER_MACHINE, id) as AppSessionId });
  useSessions.setState({ listed: new Map([row('b1', 'Redraw the coast'), row('b2', 'Check the harbor links')].map((one) => [one.appId, one])), listedMachines: new Set([OTHER_MACHINE]) });
  useTerminals.setState({ terminals: [
    { id: 't1', machine: OTHER_MACHINE, status: 'running', title: 'pnpm dev', cwd: '/srv/atlas', appSessionId: addressOf(OTHER_MACHINE, 'b1'), label: 'Terminal', chat: null, ptyId: addressOf(OTHER_MACHINE, 'p1') },
    { id: 't2', machine: OTHER_MACHINE, status: 'running', title: null, cwd: '/srv/atlas', appSessionId: 'draft', label: 'Terminal', chat: 'chat-7', ptyId: addressOf(OTHER_MACHINE, 'p2') },
    { id: 't3', machine: OTHER_MACHINE, status: 'exited', title: null, cwd: '/', appSessionId: 'draft2', label: 'Terminal', chat: 'chat-8', ptyId: null },
    { id: 't4', machine: TEST_MACHINE, status: 'running', title: null, cwd: '/', appSessionId: 'draft3', label: 'Terminal', chat: 'chat-9', ptyId: null },
  ] as never });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set(), left: new Map() });
  useTerminals.setState({ terminals: [] });
  delete (window as { maws?: PreloadBridge }).maws;
});
const page = (machine: MachineState) => (roster(machine), render(<MachinePage machine={OTHER_MACHINE} />));
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));
const reply = (name: CommandName, value: unknown) => act(() => fake.reply(name, value));
const dialog = () => screen.queryByRole('dialog');
const row = (name: string) => within(dialog()!).getByRole('group', { name }).textContent;
const acts = () => within(document.querySelector<HTMLElement>('[data-machine-acts]')!).getAllByRole('button').map((b) => b.textContent);
const told = () => document.querySelector('[data-machine-acts]')!.textContent;

describe('a part that has stopped', () => {
  it.each([
    [{ sminos: { is: 'down', why: 'not-connected' } }, 'Restart sminos…'],
    [{ claude: { is: 'signed-out', looked: iso() } }, 'Sign in…'],
  ] as const)('repairs terminals before offering setup there: %s', async (fault, label) => {
    const more = { capabilities: [...PEERS, FOLDER_TERMINALS_CAPABILITY] };
    page(studio({ ...fault, terminals: STOPPED }, more));
    expect(acts()[0]).toBe('Restart terminals');
    expect(acts()).not.toContain(label);
    await press('Restart terminals');
    await reply('machines.stops', asked());
    expect(fake.invoked('machines.restart')).toEqual([{ machine: OTHER_MACHINE, question: 'q1' }]);
    await reply('machines.restart', { is: 'taken' });
    roster(studio(fault, more));
    expect(acts()[0]).toBe(label);
  });

  it('is restarted by one press where nothing stops, with no question, and then told as under way', async () => {
    page(studio({ chats: STOPPED }));
    expect(acts()[0]).toBe('Restart chats');
    expect(document.querySelector('[data-machine-there]'), 'no line to run where a press does it').toBeNull();
    await press('Restart chats');
    expect(fake.invoked('machines.stops')).toEqual([{ machine: OTHER_MACHINE, press: 'restart-chats', chats: ['chat-7'] }]);
    await reply('machines.stops', asked());
    expect([dialog(), fake.invoked('machines.restart')]).toEqual([null, [{ machine: OTHER_MACHINE, question: 'q1' }]]);
    await reply('machines.restart', { is: 'taken' });
    roster(studio({ chats: STOPPED }, { pressed: [{ press: 'restart-chats', at: iso(), stands: 'taken' }] }));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('The part of MAWS that runs chats on studio is being restarted');
    expect(document.querySelector('[data-machine-under-way]')!.textContent).toBe('This page says when it runs again.');
    expect(screen.queryByRole('button', { name: /Restart/ })).toBeNull();
  });

  it('asks all the same where something stops, or where that isn’t known', async () => {
    page(studio({ terminals: STOPPED }));
    await press('Restart terminals');
    await reply('machines.stops', asked({ known: { stops: false, goesOn: true } }));
    expect(row('Stops')).toContain('Which ones run isn’t known.');
    expect(fake.invoked('machines.restart')).toEqual([]);
  });

  it('that runs by now and would wait for a quiet moment is never restarted without the question', async () => {
    page(studio({ chats: STOPPED }));
    await press('Restart chats');
    await reply('machines.stops', asked({ quiet: true, goesOn: [{ kind: 'session', session: 'b1' }] }));
    expect(fake.invoked('machines.restart')).toEqual([]);
    expect(dialog()!.textContent).toContain('It happens at the next moment when none of MAWS’s tools is at work there.');
    expect(row('Stops')).toContain('A side question that waits for its answer and a connector’s sign-in that is under way may end.');
  });

  it('and is something else by the one press is asked about anew, by what the machine says now', async () => {
    page(studio({ chats: STOPPED }));
    await press('Restart chats');
    await reply('machines.stops', asked());
    await reply('machines.restart', { is: 'refused', why: 'changed' });
    await reply('machines.stops', asked({ question: 'q2', quiet: true }));
    expect(fake.invoked('machines.restart')).toHaveLength(1);
    expect(dialog()!.textContent).toMatch(/has changed since you were asked.*It happens at the next moment/);
    await press('Restart chats');
    await reply('machines.restart', { is: 'refused', why: 'changed' });
    await reply('machines.stops', asked({ question: 'q3' }));
    expect(dialog()!.textContent).not.toContain('It happens at the next moment');
    expect(row('Stops')).toBe('StopsNothing.');
  });

  it('says why nothing was done beside the press; where the machine can’t write, what to do there and no line that would restart it', async () => {
    page(studio({ chats: STOPPED }));
    await press('Restart chats');
    await reply('machines.stops', asked());
    await reply('machines.restart', { is: 'refused', why: 'busy' });
    expect(told()).toContain('It is being restarted already.');
    await press('Restart chats');
    await reply('machines.stops', asked({ can: 'no-write', question: null }));
    expect(told()).toContain('MAWS can’t write on studio now. Its disk may be full. Nothing was done. Free some space on studio, then try again.');
    expect(document.querySelector('[data-machine-there]')).toBeNull();
    await press('Restart chats');
    await reply('machines.stops', asked());
    await reply('machines.restart', { is: 'refused', why: 'unavailable' });
    expect(document.querySelector('[data-machine-there]')!.textContent).toContain('If that doesn’t help, see that the disk of studio has room, and run this there:mawsd restart');
  });

  it('that is well again by the press has nothing to restart, and the machine is read again', async () => {
    page(studio({ chats: STOPPED }));
    const looks = fake.invoked('machines.check').length;
    await press('Restart chats');
    await reply('machines.stops', asked({ can: 'nothing', question: null }));
    expect(told()).toContain('There is nothing to restart on studio now.');
    expect(fake.invoked('machines.check')).toHaveLength(looks + 1);
  });
});

describe('the question', () => {
  it('names what stops and what goes on as this window has it, and restarts once it is confirmed', async () => {
    page(studio({}, {}, { older: true }));
    await press('End older terminals…');
    await reply('machines.stops', asked({
      stops: [{ kind: 'terminal', terminal: 'p1', session: 'b1', cwd: '/srv/atlas' }, { kind: 'terminal', terminal: 'p2', chat: 'chat-7', cwd: '/srv/atlas' }, { kind: 'terminal', terminal: 'p9', session: 'b2', cwd: '/srv/site' }, { kind: 'terminal', terminal: 'p8', session: 'gone', cwd: '/' }],
      goesOn: [{ kind: 'session', session: 'b1' }, { kind: 'session', session: 'gone' }, { kind: 'page', session: 'b2' }],
    }));
    expect(dialog()!.getAttribute('aria-labelledby')).not.toBeNull();
    expect(screen.getByRole('dialog', { name: 'End the older terminals on studio?', description: /What runs in them ends with them\.\s*Terminals other people opened there may be among them\./ })).toBe(dialog());
    expect(within(within(dialog()!).getByRole('group', { name: 'Stops' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['pnpm dev in a terminal in atlas', 'A terminal in atlas, opened in a chat that isn’t started', 'A terminal in site, opened in Check the harbor links', 'A terminal in /']);
    expect(within(within(dialog()!).getByRole('group', { name: 'Goes on' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Redraw the coast', 'A session that isn’t listed here', 'A page an agent has open, in Check the harbor links']);
    expect(document.activeElement!.textContent, 'Enter alone ends nobody’s terminal').toBe('Cancel');
    await press('End terminals');
    expect(fake.invoked('machines.restart')).toEqual([{ machine: OTHER_MACHINE, question: 'q1' }]);
    await reply('machines.restart', { is: 'sent' });
    expect(dialog()).toBeNull();
  });

  it('of chats that can’t write says when it happens; Cancel sends nothing', async () => {
    page(studio({ chats: RECORD }));
    await press('Restart chats…');
    await reply('machines.stops', asked({ quiet: true, goesOn: [{ kind: 'session', session: 'b1' }] }));
    expect(dialog()!.textContent).toContain('It happens at the next moment when none of MAWS’s tools is at work there.');
    expect([row('Stops'), row('Goes on')]).toEqual([expect.stringContaining('No chat.'), expect.stringContaining('Redraw the coast')]);
    expect(dialog()!.textContent).not.toContain('ther people');
    await press('Cancel');
    expect([dialog(), fake.invoked('machines.restart')]).toEqual([null, []]);
  });

  it('is asked anew where what was shown isn’t there any more, with what is there now', async () => {
    page(studio({ chats: RECORD }));
    await press('Restart chats…');
    await reply('machines.stops', asked({ goesOn: [{ kind: 'session', session: 'b1' }] }));
    await press('Restart chats');
    await reply('machines.restart', { is: 'refused', why: 'changed' });
    expect(fake.invoked('machines.stops')).toHaveLength(2);
    await reply('machines.stops', asked({ question: 'q2', goesOn: [{ kind: 'session', session: 'b2' }] }));
    expect(within(dialog()!).getByRole('alert').textContent).toBe('What is there has changed since you were asked, so nothing was done. This is what is there now.');
    expect(row('Goes on')).toBe('Goes onCheck the harbor links');
    await press('Restart chats');
    expect(fake.invoked('machines.restart').at(-1)).toEqual({ machine: OTHER_MACHINE, question: 'q2' });
  });

  it('stands where the person didn’t confirm it; any other refusal takes its place, and leaves only Close', async () => {
    page(studio({ chats: RECORD }));
    await press('Restart chats…');
    await reply('machines.stops', asked());
    await press('Restart chats');
    await reply('machines.restart', { is: 'refused', why: 'step-up-cancelled' });
    expect(within(dialog()!).getByRole('alert').textContent).toBe('You didn’t confirm it, so nothing was sent.');
    await press('Restart chats');
    await reply('machines.restart', { is: 'refused', why: 'no-write' });
    expect(dialog()!.textContent).toContain('MAWS can’t write on studio now. Its disk may be full. Nothing was done. Free some space on studio, then try again.');
    expect(within(dialog()!).getAllByRole('button').map((b) => b.textContent), 'and no line to run').toEqual(['Close']);
  });
});

describe('a restart that waits', () => {
  const waits = (more: object = { stands: 'taken' }) => studio({ chats: RECORD }, { pressed: [{ press: 'restart-chats', at: iso(60_000), ...more }] as MachineState['pressed'] });
  const looks = () => fake.invoked('machines.waiting').length;

  it('has main look after it as long as its page is open, and nothing else has', () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval'] });
    page(waits());
    expect(fake.invoked('machines.waiting')).toEqual([{ machine: OTHER_MACHINE }]);
    act(() => void vi.advanceTimersByTime(3 * 61_000));
    expect(looks()).toBe(4);
    roster(studio());
    act(() => void vi.advanceTimersByTime(3 * 61_000));
    expect(looks()).toBe(4);
  });

  it('that didn’t happen is told with its reason, and offers the press once there is room', () => {
    page(waits({ stands: 'undone', why: 'no-room' }));
    expect(document.querySelector('[data-machine-said]')!.textContent).toContain('didn’t happen: the disk of studio is too full for it. Chats that run there go on. Free some space on studio');
    expect([screen.queryByRole('button', { name: /^Restart/ }), document.querySelector('[data-machine-there]')]).toEqual([null, null]);
    roster(waits({ stands: 'undone' }));
    expect(acts()[0]).toBe('Restart chats…');
    expect(document.querySelector('[data-machine-there]')).toBeNull();
  });
});

describe('what isn’t offered', () => {
  it('a machine that takes no restart, or a person who may not manage it: today’s words with the line to run', () => {
    const { unmount } = page(studio({ chats: STOPPED }, { capabilities: PEERS.filter((name) => name !== MACHINE_RESTART_CAPABILITY) }));
    const read = () => [acts()[0], document.querySelector('[data-machine-there] code')?.textContent];
    expect(read()).toEqual(['Check again', 'mawsd restart']);
    unmount();
    page(studio({ chats: STOPPED }, {}, { may: { chat: true, terminal: true, folder: true, manage: false } }));
    expect(read()).toEqual(['Check again', 'mawsd restart']);
  });

  it('older terminals are looked for with the page’s look, also those of a chat that isn’t started', () => {
    page(studio());
    expect(fake.invoked('machines.check')).toEqual([{ machine: OTHER_MACHINE, chats: ['chat-7'] }]);
  });

  it('older terminals are a quiet part of the page alone: not in its head, not coloured, and gone once the machine finds none', () => {
    page(studio({}, {}, { older: true }));
    const older = document.querySelector<HTMLElement>('[data-machine-part="older"]')!;
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('You can work on studio');
    expect(older.innerHTML).not.toMatch(/text-(danger|warning|success)|bg-fg/);
    expect(acts()).toEqual(['New chat', 'Open folder…']);
    roster(studio({}, { pressed: [{ press: 'end-older-terminals', at: iso(), stands: 'taken' }] }, { older: true }));
    expect(older.textContent).toContain('are being ended');
    expect(within(older).queryByRole('button')).toBeNull();
    roster(studio());
    expect(document.querySelector('[data-machine-part="older"]')).toBeNull();
  });
});
