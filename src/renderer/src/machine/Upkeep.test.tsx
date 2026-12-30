// An update of another machine's MAWS and a look at a silent one over SSH, from the machine's page: what is asked first, the
// run as it goes, what it came to, and the ways where there is no link (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-
// update-design.md). The words are @shared/machine/update-words' and are tested there.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandName, PreloadBridge } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf } from '@shared/machine/address';
import { linuxUpdate } from '@shared/machine/install-line';
import { MACHINE_SAYS_CAPABILITY, NEEDS } from '@shared/machine/says';
import type { Finding, UpdateFacts, Upkeep, UpkeepOffer, UpkeepRun, Way } from '@shared/machine/update';
import { remoteRow } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { ShownProvider } from '../app/shown';
import { closeDialog } from '../sessions/dialogs';
import { SessionDialogs } from '../sessions/SessionDialogs';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { useTerminals } from '../stores/terminals';
import { connectUpkeep, useUpkeep } from '../stores/upkeep';
import { resetShellStores } from '../test-support/shell-stores';
import { forgetLooks, MachinePage } from './MachinePage';

const NOW = new Date(2026, 11, 30, 10, 45).getTime();
const iso = (min = 0) => new Date(NOW - min * 60_000).toISOString();
const OLD = { version: '1.21.3', commit: '0f1e2d3c4b5a' };
const NEW = { version: '1.24.0', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' };
const SSH: Way = { by: 'ssh', host: 'dev@build-box' };
const PEERS = [MACHINE_SAYS_CAPABILITY, 'rl2.executor.pty-host', 'rl2.streams', 'rl2.folders', 'rl2.read-open'];
const studio = (more: Partial<MachineState> = {}): MachineState => ({
  ref: OTHER_MACHINE, name: 'studio', local: false, state: 'up', since: iso(60), generation: 1, owner: true, rights: ['spawn', 'shell', 'machine-admin'], capabilities: PEERS, build: '1.21.3+0f1e2d3c4b5a',
  said: { heard: { at: iso(), live: true, may: { chat: true, terminal: true, folder: true, manage: true }, facts: { platform: 'linux', needs: NEEDS, parts: { maws: { is: 'ok', version: '1.21.3' }, chats: { is: 'ok' }, terminals: { is: 'ok' }, claude: { is: 'ok', looked: iso() }, sminos: { is: 'ok', can: [] } } } } },
  ...more,
});
const DOWN: Partial<MachineState> = { state: 'down', since: iso(60), capabilities: undefined, rights: undefined, build: undefined, said: undefined };
const roster = (machine: MachineState) => act(() => useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: iso(), generation: 0, build: '1.24.0+a1b2c3d4e' }, machine]));
const offer = (more: Partial<UpkeepOffer> = {}): UpkeepOffer => ({ machine: OTHER_MACHINE, update: { from: OLD, to: NEW, way: SSH }, look: null, ...more });
const run = (more: Partial<UpkeepRun> = {}): UpkeepRun => ({ run: 7, machine: OTHER_MACHINE, host: 'dev@build-box', act: 'update', step: 'connecting', progress: null, prompt: null, stoppable: true, end: null, ...more });
const upkeep = (more: Partial<Upkeep> = {}): Partial<MachineState> => ({ upkeep: { act: 'update', at: iso(2), to: NEW, stands: 'going', build: null, quiet: null, until: null, ...more } });
const facts = (more: Partial<UpdateFacts> = {}): UpdateFacts => ({ from: OLD, to: NEW, way: SSH, ends: { stops: [{ kind: 'page', session: 'b1' }], goesOn: [{ kind: 'session', session: 'b1' }], known: { stops: true, goesOn: true } }, asOf: iso(), ...more });
const found = (finding: Partial<Finding>): UpkeepRun => run({ act: 'look', end: { is: 'found', finding: { found: { is: 'runs' }, at: iso(1), build: null, press: null, barred: null, ...finding } } });
const status = (offers: UpkeepOffer[], runs: UpkeepRun[] = []) => act(() => useUpkeep.setState({ offers, runs }));

let fake: ReturnType<typeof fakeClient>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  resetShellStores();
  forgetLooks();
  fake = fakeClient();
  window.maws = fake.client as unknown as PreloadBridge;
  const row = { ...remoteRow(OTHER_MACHINE, 'b1', { title: 'Redraw the coast', state: 'busy', issued: iso(1) }), appId: addressOf(OTHER_MACHINE, 'b1') as AppSessionId };
  useSessions.setState({ listed: new Map([[row.appId, row]]), listedMachines: new Set([OTHER_MACHINE]) });
  useTerminals.setState({ terminals: [{ id: 't2', machine: OTHER_MACHINE, status: 'running', title: null, cwd: '/srv', appSessionId: 'draft', label: 'Terminal', chat: 'chat-7', ptyId: addressOf(OTHER_MACHINE, 'p2') }] as never });
});
afterEach(() => {
  act(() => closeDialog());
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useUpkeep.setState({ offers: [], runs: [] });
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set(), left: new Map() });
  useTerminals.setState({ terminals: [] });
  delete (window as { maws?: PreloadBridge }).maws;
});
const page = (machine: MachineState) => (roster(machine), render(<><MachinePage machine={OTHER_MACHINE} /><SessionDialogs /></>));
const press = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));
const reply = (name: CommandName, value: unknown) => act(() => fake.reply(name, value));
const dialog = () => screen.queryByRole('dialog');
const row = (name: string) => within(dialog()!).getByRole('group', { name }).textContent;
const head = () => screen.getByRole('heading', { level: 2 }).textContent;
const box = () => document.querySelector('[data-machine-upkeep]')?.textContent ?? null;
const steps = () => screen.getAllByRole('listitem').filter((li) => li.dataset.state !== undefined).map((li) => `${li.dataset.state}: ${li.querySelector('span:last-child')!.textContent}`);
const filled = () => [...document.querySelectorAll<HTMLElement>('[data-machine-page] button')].filter((b) => /(^| )bg-fg( |$)/.test(b.className)).map((b) => b.textContent);

describe('an update of a machine that is older', () => {
  it('isn’t offered until main offers it; then beside the versions, or at the head where something needs it', () => {
    page(studio());
    expect(screen.queryByRole('button', { name: 'Update MAWS…' })).toBeNull();
    status([offer()]);
    expect(document.querySelector('[data-machine-part="versions"]')!.textContent).toContain('Update MAWS…');
    expect(head()).toBe('You can work on studio');
    roster(studio({ capabilities: PEERS.filter((name) => name !== 'rl2.folders') }));
    expect(screen.getAllByRole('button', { name: 'Update MAWS…' }), 'once').toHaveLength(1);
    expect(filled()).toEqual(['Update MAWS…']);
  });

  it('is asked about first, by the names this window has; and begun only as the person confirms, under the question shown', async () => {
    page(studio());
    status([offer()]);
    await press('Update MAWS…');
    expect(fake.invoked('ssh.upkeep.ask')).toEqual([{ machine: OTHER_MACHINE, chats: ['chat-7'] }]);
    expect(dialog()).toBeNull();
    await reply('ssh.upkeep.ask', { answered: true, question: 'q1', facts: facts() });
    expect(dialog()!.textContent).toContain('From 1.21.3 to 1.24.0, the same as on this Mac. It goes over SSH, to dev@build-box.');
    expect(row('Stops')).toMatch(/^StopsA page an agent has open, in Redraw the coast.*drop for a moment\.Any list of setup changes still running there stops\.Other people’s work there may be interrupted\.$/);
    expect(row('Goes on')).toMatch(/^Goes onRedraw the coastChats take the new version/);
    expect(fake.invoked('ssh.upkeep.begin')).toEqual([]);
    await press('Update MAWS');
    expect(fake.invoked('ssh.upkeep.begin')).toEqual([{ machine: OTHER_MACHINE, question: 'q1' }]);
    await reply('ssh.upkeep.begin', { is: 'begun', run: 7 });
    expect(dialog()).toBeNull();
  });

  it('one that wasn’t confirmed leaves the question; one that has changed is asked anew; any other says why', async () => {
    page(studio());
    status([offer()]);
    await press('Update MAWS…');
    await reply('ssh.upkeep.ask', { answered: true, question: 'q1', facts: facts() });
    await press('Update MAWS');
    await reply('ssh.upkeep.begin', { is: 'refused', why: 'not-confirmed' });
    expect(within(dialog()!).getByRole('alert').textContent).toBe('It wasn’t confirmed, so nothing was done.');
    await press('Update MAWS');
    await reply('ssh.upkeep.begin', { is: 'refused', why: 'changed' });
    await reply('ssh.upkeep.ask', { answered: true, question: 'q2', facts: facts({ from: { version: '1.22.0', commit: null } }) });
    expect(dialog()!.textContent).toMatch(/has changed since you were asked.*From 1\.22\.0 to 1\.24\.0/);
    await press('Update MAWS');
    expect(fake.invoked('ssh.upkeep.begin').at(-1)).toEqual({ machine: OTHER_MACHINE, question: 'q2' });
    await reply('ssh.upkeep.begin', { is: 'refused', why: 'rebound' });
    expect(within(dialog()!).getByRole('alert').textContent).toContain('isn’t the one you were asked under');
    expect(within(dialog()!).getAllByRole('button').map((b) => b.textContent)).toEqual(['Close']);
  });

  it('that main takes back is shown no longer, and asked anew for who is here now', async () => {
    page(studio());
    status([offer()]);
    await press('Update MAWS…');
    await reply('ssh.upkeep.ask', { answered: true, question: 'q1', facts: facts() });
    await act(async () => fake.event('ssh.upkeep.withdrawn', { question: 'q0' }));
    expect(dialog()!.textContent, 'another window’s').toContain('Redraw the coast');
    await act(async () => fake.event('ssh.upkeep.withdrawn', { question: 'q1' }));
    expect(dialog()!.textContent).toBe('Update MAWS on studio?Asking…Close');
    await reply('ssh.upkeep.ask', { answered: true, question: 'q2', facts: facts({ ends: null }) });
    expect(dialog()!.textContent).toContain('What this stops isn’t known.');
    expect(dialog()!.textContent).not.toContain('Redraw the coast');
    await act(async () => fake.event('ssh.upkeep.withdrawn', { question: 'q2' }));
    await reply('ssh.upkeep.ask', { answered: false, why: 'no-right' });
    expect(dialog()!.textContent).toBe('Update MAWS on studio?You may not manage studio from here.Close');
  });

  it('that is taken back while it is being confirmed hides what it showed, and says why once main does', async () => {
    page(studio());
    status([offer()]);
    await press('Update MAWS…');
    await reply('ssh.upkeep.ask', { answered: true, question: 'q1', facts: facts() });
    await press('Update MAWS');
    await act(async () => fake.event('ssh.upkeep.withdrawn', { question: 'q1' }));
    expect(dialog()!.textContent).not.toContain('Redraw the coast');
    await reply('ssh.upkeep.begin', { is: 'refused', why: 'rebound' });
    expect(within(dialog()!).getByRole('alert').textContent).toContain('isn’t the one you were asked under');
    expect(fake.invoked('ssh.upkeep.ask')).toHaveLength(1);
  });

  it('that can’t be asked about says why beside the press', async () => {
    page(studio());
    status([offer()]);
    await press('Update MAWS…');
    await reply('ssh.upkeep.ask', { answered: false, why: 'not-older' });
    expect(dialog()).toBeNull();
    expect(document.querySelector('[data-machine-newer]')!.textContent).toContain('isn’t older than this Mac’s now');
  });

  it('without a link: Linux gets its line in the question and nothing to confirm; a Mac the words, and no press', async () => {
    page(studio());
    vi.stubGlobal('__MAWS_SOURCE__', { sha: NEW.commit, committedAt: '2026-12-30T00:00:00.000Z' });
    const way: Way = { by: 'line' };
    status([offer({ update: { from: OLD, to: NEW, way } })]);
    await press('Update MAWS…');
    await reply('ssh.upkeep.ask', { answered: true, question: 'q1', facts: facts({ way }) });
    expect(dialog()!.querySelector('code')!.textContent).toBe(linuxUpdate({ sha: NEW.commit, committedAt: '2026-12-30T00:00:00.000Z' }));
    expect(within(dialog()!).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Close']);
    act(() => closeDialog());
    // one that hasn't said what it is gets the line too, and what running it stops before it
    status([offer({ update: { from: OLD, to: NEW, way: { by: 'unsaid' } } })]);
    expect(document.querySelector('code')).toBeNull();
    await press('Update MAWS…');
    await reply('ssh.upkeep.ask', { answered: true, question: 'q2', facts: facts({ way: { by: 'unsaid' }, ends: null }) });
    expect(dialog()!.textContent).toMatch(/What this stops isn’t known\..*Other people’s work there may be interrupted\..*If it is a Mac, install the newer MAWS there and open it\. If it runs Linux, run this there:curl/);
    act(() => closeDialog());
    vi.unstubAllGlobals(); // a build without a line
    for (const [by, words] of [['there', 'install the newer MAWS there and open it.'], ['unsaid', 'If it is a Mac, install the newer MAWS there and open it.']] as const) {
      status([offer({ update: { from: OLD, to: NEW, way: { by } } })]);
      expect(screen.queryByRole('button', { name: 'Update MAWS…' })).toBeNull();
      expect(document.querySelector('[data-machine-newer]')!.textContent).toContain(words);
      roster(studio({ capabilities: PEERS.filter((name) => name !== 'rl2.folders') }));
      expect(document.querySelectorAll('[data-machine-there]'), 'said once, under what needs it').toHaveLength(1);
      roster(studio());
    }
  });
});

describe('a run', () => {
  it('is told as it goes: its steps, the bytes, Stop for as long as it can be stopped, and then that it can’t', async () => {
    page(studio(upkeep()));
    status([], [run({ step: 'fetching', progress: { done: 12e6, total: 48e6 } })]);
    expect(head()).toBe('studio is being updated');
    expect(steps()).toEqual(['done: Connected to dev@build-box', 'done: Checked what runs there', 'running: Downloading MAWS 1.24.0 to this Mac, 12 of 48 MB', 'waiting: Restart MAWS there']);
    expect(screen.getByRole('list', { name: 'Update MAWS on studio' })).toBeTruthy();
    expect(document.querySelector('[data-machine-page] .sr-only[role="status"]')!.textContent, 'no voice counts bytes').toBe('Downloading MAWS 1.24.0 to this Mac');
    await press('Stop');
    expect(fake.invoked('ssh.upkeep.cancel')).toEqual([{ run: 7 }]);
    expect(document.querySelector('[data-machine-run]')!.textContent).toContain('Stopping…');
    await reply('ssh.upkeep.cancel', { stopped: false });
    status([], [run({ step: 'acting', stoppable: false })]);
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(document.querySelector('[data-machine-run]')!.textContent).toContain('It can’t be taken back now.');
  });

  it('asks SSH’s own questions over the page, and only the page that is seen does; its answer goes to this run', async () => {
    roster(studio(upkeep()));
    status([], [run({ prompt: { kind: 'password', origin: { kind: 'host', host: 'build-box', destination: true }, again: false, id: 3 } })]);
    const at = (shown: boolean) => <ShownProvider shown={shown}><MachinePage machine={OTHER_MACHINE} /></ShownProvider>;
    const { rerender } = render(at(false));
    expect(dialog()).toBeNull();
    rerender(at(true));
    fireEvent.change(within(dialog()!).getByLabelText(/asking for your password/), { target: { value: 'secret' } });
    await press('Connect');
    expect(fake.invoked('ssh.upkeep.answer')).toEqual([{ run: 7, prompt: 3, answer: 'secret' }]);
    expect(fake.invoked('ssh.add.answer')).toEqual([]);
  });

  it('that was refused says what wasn’t done, why and what to do, keeps SSH’s own words folded, and is put away', async () => {
    page(studio());
    status([offer()], [run({ end: { is: 'refused', why: 'no-room', step: 'checking', values: { n: '212' }, technical: 'df: 3 bytes free' } })]);
    expect(box()).toContain('MAWS on studio wasn’t updated, and nothing was changed there.');
    expect(box()).toContain('it needs 212 MB free');
    expect(screen.getAllByRole('button', { name: 'Update MAWS…' }).map((b) => b.closest('[data-machine-upkeep]') !== null), 'to try again, where it is said').toEqual([true]);
    expect(box()).not.toContain('3 bytes free');
    status([offer()], [run({ end: { is: 'refused', why: 'another-key', step: 'checking', values: {}, technical: '' } })]);
    expect(box(), 'asking again wouldn’t help').toMatch(/isn’t the one your org has\.Dismiss$/);
    status([offer()], [run({ end: { is: 'refused', why: 'no-room', step: 'checking', values: {}, technical: 'df: 3 bytes free' } })]);
    await press('Technical details');
    expect(box()).toContain('df: 3 bytes free');
    await press('Dismiss');
    expect(fake.invoked('ssh.upkeep.dismiss')).toEqual([{ machine: OTHER_MACHINE }]);
  });

  it('that is over leaves its end to the machine, and what is settled gives way to a later run’s end', () => {
    page(studio({ ...DOWN, ...upkeep({ stands: 'in', quiet: iso(1), until: iso(-1) }) }));
    status([], [run({ end: { is: 'in' } })]);
    expect(head()).toBe('studio is being updated');
    expect(box()).toBe('The update you asked for at 10:43 AM is installed, and studio hasn’t answered since.');
    expect(screen.queryByRole('button', { name: 'Dismiss' }), 'it isn’t over').toBeNull();
    expect(screen.queryByRole('button', { name: 'Try now' }), 'it is no fault').toBeNull();
    roster(studio(upkeep({ stands: 'done', build: NEW })));
    expect(box()).toBe('studio runs MAWS 1.24.0 now, as you asked at 10:43 AM.Dismiss');
    status([], [run({ end: { is: 'refused', why: 'busy', step: 'acting', values: {}, technical: '' } })]);
    expect(box()).not.toContain('as you asked');
    roster(studio(upkeep({ stands: 'unknown', until: iso(-10) })));
    expect(box(), 'what isn’t settled is told all the same').toMatch(/isn’t known yet.*wasn’t updated/);
  });

  it('that was broken off gives way to what the machine says of it once it does', () => {
    page(studio(upkeep({ stands: 'unknown', quiet: iso(1), until: iso(-10) })));
    status([offer()], [run({ end: { is: 'refused', why: 'broken-off', step: 'acting', values: {}, technical: 'killed' } })]);
    expect(box(), 'said once').toMatch(/^The update of studio was broken off.*Either version may run there now/);
    expect(head(), 'it answers').not.toContain('being updated');
    roster(studio(upkeep({ stands: 'done', build: NEW })));
    status([], [run({ end: { is: 'refused', why: 'broken-off', step: 'acting', values: {}, technical: 'killed' } })]);
    expect(box()).toBe('studio runs MAWS 1.24.0 now, as you asked at 10:43 AM.Dismiss');
  });
});

describe('a silent machine that is linked over SSH', () => {
  const LOOKS = offer({ update: null, look: { host: 'dev@build-box' } });
  it('can be looked at beside Try now, and it is said that this changes nothing; one that isn’t linked can’t', async () => {
    page(studio(DOWN));
    expect(screen.queryByRole('button', { name: 'Look over SSH…' })).toBeNull();
    status([LOOKS]);
    expect(filled()).toEqual(['Try now']);
    expect(within(document.querySelector<HTMLElement>('[data-machine-acts]')!).getAllByRole('button').map((b) => b.textContent)).toEqual(['Try now', 'Look over SSH…']);
    expect(document.querySelector('[data-machine-look]')!.textContent).toContain('Looking changes nothing there.');
    await press('Look over SSH…');
    expect(fake.invoked('ssh.upkeep.look')).toEqual([{ machine: OTHER_MACHINE }]);
    await reply('ssh.upkeep.look', { is: 'refused', why: 'no-link' });
    expect(document.querySelector('[data-machine-look]')!.textContent).toContain('This Mac has no way to studio over SSH any more.');
    status([], [run({ act: 'look', step: 'checking' })]);
    expect(head(), 'a look changes nothing, so the machine is told as it is').toBe('studio doesn’t answer');
    expect(steps()).toEqual(['done: Connected to dev@build-box', 'running: Looking whether MAWS runs there']);
  });

  it('that isn’t running is started by one press, with nothing to ask', async () => {
    page(studio(DOWN));
    status([LOOKS], [found({ found: { is: 'stopped', failing: false }, press: { act: 'start', question: 's1' } })]);
    expect(box()).toContain('MAWS isn’t running on studio.Looked at 10:44 AM.');
    expect(filled(), 'one filled button').toEqual(['Start MAWS']);
    await press('Start MAWS');
    expect(fake.invoked('ssh.upkeep.begin')).toEqual([{ machine: OTHER_MACHINE, question: 's1' }]);
    await reply('ssh.upkeep.begin', { is: 'refused', why: 'changed' });
    expect(box()).toContain('Look again.');
  });

  it('that runs and doesn’t answer is restarted, with what drops asked first', async () => {
    page(studio(DOWN));
    status([LOOKS], [found({ found: { is: 'no-answer' }, press: { act: 'restart', question: 'r1' } })]);
    await press('Restart MAWS…');
    expect(row('Stops')).toContain('Pages agents have open there close.');
    expect(row('Goes on')).toBe('Goes onChats and terminals.');
    await press('Restart MAWS');
    expect(fake.invoked('ssh.upkeep.begin')).toEqual([{ machine: OTHER_MACHINE, question: 'r1' }]);
    await reply('ssh.upkeep.begin', { is: 'refused', why: 'changed' });
    expect(within(dialog()!).getByRole('alert').textContent, 'a look’s question is asked anew only by another look').toContain('Look again.');
    expect(fake.invoked('ssh.upkeep.ask')).toEqual([]);
  });

  it('that is older is updated, whichever way it was found', async () => {
    page(studio(DOWN));
    for (const is of ['stopped', 'no-answer', 'runs'] as const) {
      status([LOOKS], [found({ found: is === 'stopped' ? { is, failing: false } : { is }, build: OLD, press: { act: 'update', question: 'u1', facts: facts({ ends: null }) } })]);
      expect(box()).toContain('is older than this Mac’s.');
      await press('Update MAWS…');
      expect(row('Stops')).toContain('What this stops isn’t known.');
      expect(row('Stops')!.includes('drop for a moment'), is).toBe(is !== 'stopped');
      act(() => closeDialog());
    }
  });

  it('that runs, or couldn’t be told: no press; and once it answers nothing of the look is left', () => {
    page(studio(DOWN));
    const said = () => document.querySelector('[data-machine-said]')!.textContent;
    status([LOOKS], [found({ found: { is: 'ssh-silent', why: 'unreachable' } })]);
    expect(said()).toContain('Nobody can tell from here whether');
    status([LOOKS], [found({})]);
    expect(box()).toBe('MAWS runs on studio. What is in the way is between this Mac and studio.Looked at 10:44 AM.Dismiss');
    expect(said(), 'it is known better now').not.toContain('Nobody can tell');
    status([LOOKS], [found({ found: { is: 'untold', why: 'no-key', values: {} } })]);
    expect(within(document.querySelector<HTMLElement>('[data-machine-upkeep]')!).getAllByRole('button').map((b) => b.textContent)).toEqual(['Dismiss']);
    roster(studio());
    expect(box()).toBeNull();
  });
});

describe('what main says of it', () => {
  it('is read once and followed; an event heard before the answer is newer', async () => {
    const off = connectUpkeep(fake.client);
    act(() => fake.event('ssh.upkeep.changed', { offers: [offer()], runs: [] }));
    await reply('ssh.upkeep.status', { offers: [], runs: [] });
    expect(useUpkeep.getState().offers).toHaveLength(1);
    off();
  });
});
