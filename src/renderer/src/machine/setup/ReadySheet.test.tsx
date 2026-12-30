// The last step of adding a machine (RW11 H2): it ends when the machine answered, says what is missing for a chat there, and
// each press opens a terminal with its line. The page's real stores; main and the machine are played.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { beside } from '@shared/customized/beside';
import type { AppSessionId } from '@shared/graph/ids';
import { FOLDER_TERMINALS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { twoSetups } from '../../../../../test/support/customized';
import { MACHINE_RESTART_CAPABILITY } from '@shared/machine/restart';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { useDialogs } from '../../sessions/dialogs';
import { resetSpawnTargets, useRemoteSpawn } from '../../sessions/spawn-target';
import type { RendererOptions } from '../../terminal/renderer';
import { FakeRenderer } from '../../terminal/renderer.fake';
import { PRESSES } from '../presses';
import { READY } from './copy';
import { ReadySheet } from './ReadySheet';
import { useSetupRuns } from './run';
import { tryEvery } from './sheet';
import { AWAY, BARE, begins, checks, ends, enter, facts, iso, main, MAY, mini, past, PEERS, prints, pty, replies, roster, written } from './there.fake';

vi.mock('../../terminal/renderer', async (original) => ({ ...(await original<object>()), createRenderer: async (_kind: string, opts: RendererOptions) => new FakeRenderer(opts) }));
vi.mock('../../terminal/theme', () => ({ readDocumentTheme: () => ({ ansi: [] }), readDocumentFont: () => ({ family: 'mono', size: 12 }) }));

let before = 0;
beforeEach(() => {
  begins();
  resetSpawnTargets();
  before = checks();
});
afterEach(async () => {
  cleanup();
  await ends();
});
const closed = vi.fn();
const sheet = (more: Partial<Parameters<typeof ReadySheet>[0]> = {}) => (closed.mockClear(), render(<ReadySheet machine={OTHER_MACHINE} name="mini-linux" added chat={null} onClose={closed} {...more} />));
const head = () => screen.getAllByRole('status')[0]!.textContent;
const row = (id: string) => within(document.querySelector<HTMLElement>(`[data-ready-step="${id}"]`)!);
const button = (name: string) => screen.queryByRole('button', { name });

describe('a machine that was signed and hasn’t answered', () => {
  it('is waited for, tried often and then rarely, and claims nothing', async () => {
    sheet();
    expect(head()).toBe('Added. Waiting for mini-linux to answer…');
    expect(document.querySelector('[data-ready-step]')).toBeNull();
    expect(button(READY.newChat)).toBeNull();
    expect(checks() - before).toBe(1);
    await past(30_000);
    expect(checks() - before).toBe(11);
    expect(screen.getByText(READY.goesOn('mini-linux'))).toBeTruthy();
    await past(120_000);
    expect(checks() - before, 'rarely from the first minute on').toBeLessThan(31);
    expect([tryEvery(59_999), tryEvery(60_000)]).toEqual([3_000, 15_000]);
  });

  it('is looked at once when it answers, and tried no more', async () => {
    roster(mini({}, AWAY));
    sheet();
    await past(3_000);
    const waited = checks();
    roster(mini(BARE));
    await past(60_000);
    expect(checks() - waited).toBe(1);
    expect(head()).toBe('Added. It answers this Mac, and MAWS 1.24.0 runs there.');
  });

  it('says why, where this side knows', async () => {
    roster(mini({}, { ...AWAY, state: 'down', refusal: 'removed' }));
    sheet();
    expect(document.body.textContent).toContain('This Mac is no longer allowed on mini-linux.');
  });
});

describe('what is missing on it', () => {
  it('is said in order, with one press for each that can be done now', () => {
    roster(mini(BARE));
    sheet();
    expect(row('claude').getByRole('button', { name: 'Install…' })).toBeTruthy();
    expect((row('sign-in').getByRole('button', { name: 'Sign in…' }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent).toContain('Files, folders and terminals on mini-linux work already.');
  });

  it('mended by somebody else meanwhile, is seen when the person comes back to the window, and the typed line goes', async () => {
    roster(mini(BARE));
    sheet();
    await past(10);
    fireEvent.click(row('claude').getByRole('button', { name: 'Install…' }));
    await past(50);
    prints('$ ');
    await past(1_000);
    const asked = checks();
    fireEvent.focus(window);
    expect(checks() - asked).toBe(1);
    roster(mini({ sminos: { is: 'missing', looked: iso() } }));
    await past(1_000);
    expect(head()).toBe('You can work on mini-linux.');
    expect(pty.alive).toBe(false);
    expect(document.querySelector('[data-setup-terminal]')).toBeNull();
  });

  it('is done in a terminal there: the line typed, the person’s Return awaited, and the machine looked at when it ended', async () => {
    roster(mini(BARE));
    sheet();
    await past(10);
    fireEvent.click(row('claude').getByRole('button', { name: 'Install…' }));
    await past(50);
    prints('$ ');
    await past(1_000);
    expect(written).toEqual(['curl -fsSL https://claude.ai/install.sh | bash']);
    expect(row('claude').getByText(READY.pressReturn)).toBeTruthy();
    pty.idle = false;
    prints('\r\nSetting up Claude Code...\r\n');
    await past(500);
    expect(row('claude').getByText(READY.running('mini-linux'))).toBeTruthy();
    const looked = checks();
    pty.idle = true;
    prints('Installation complete!\r\n$ ');
    await past(1_000);
    expect(checks() - looked).toBe(1);
    roster(mini({ ...BARE, claude: { is: 'signed-out', version: '2.9.4', looked: iso() } }));
    await past(10);
    expect(useSetupRuns.getState().runs.size, 'its terminal has done its work').toBe(0);
    expect(row('claude').getByText('2.9.4')).toBeTruthy();
    expect((row('sign-in').getByRole('button', { name: 'Sign in…' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('is said again where what ran didn’t mend it, and its terminal stays', async () => {
    roster(mini({ claude: { is: 'signed-out', version: '2.9.4', looked: iso() } }));
    sheet({ press: 'sign-in-claude' });
    await past(50);
    prints('$ ');
    await past(1_000);
    await enter();
    prints('\r\n$ ');
    await past(1_000);
    expect(row('sign-in').getByRole('status').textContent).toBe('It ended without a sign-in.');
    const first = pty.id;
    fireEvent.click(row('sign-in').getByRole('button', { name: 'Try again' }));
    await past(50);
    expect(pty.id).not.toBe(first);
    expect(row('sign-in').getByText(READY.opening)).toBeTruthy();
    prints('$ ');
    await past(1_000);
    await enter();
    prints('\r\n$ ');
    await past(1_000);
    expect(document.querySelector('[data-setup-terminal="ended"]')).not.toBeNull();
  });

  it('gives sminos its time to connect before it is called apart', async () => {
    roster(mini({ sminos: { is: 'down', why: 'not-connected' } }));
    sheet();
    expect(row('sessions').getByText(READY.connecting)).toBeTruthy();
    expect(row('sessions').queryByRole('button')).toBeNull();
    await past(61_000);
    expect(row('sessions').getByRole('button', { name: 'Restart…' })).toBeTruthy();
  });

  it('waits for stopped terminals before typing a setup line, and offers the repair first', async () => {
    const out = { claude: { is: 'signed-out', looked: iso() } } as const;
    roster(mini({ ...out, terminals: { is: 'down', why: 'stopped' } }, { capabilities: [...PEERS, MACHINE_RESTART_CAPABILITY] }));
    sheet({ press: 'sign-in-claude' });
    await past(50);
    expect(pty.alive).toBe(false);
    expect(button('Sign in…')).toBeNull();
    replies.set('machines.stops', { answered: true, question: 'q', can: 'yes', stops: [], goesOn: [], known: { stops: true, goesOn: true } });
    replies.set('machines.restart', { is: 'refused', why: 'unavailable' });
    fireEvent.click(button('Restart terminals')!);
    await past(50);
    expect(document.querySelector('[data-machine-there] code')?.textContent).toBe('mawsd restart');
    roster(mini(out));
    await past(50);
    expect(pty.alive).toBe(true);
    expect(button('Restart terminals')).toBeNull();
  });

  it('gives the line to run there to one who can open no terminal there', () => {
    roster(mini(BARE, { owner: false, said: { heard: { at: iso(), live: true, may: { ...MAY, folder: false }, facts: facts(BARE) } } }));
    sheet();
    expect(row('claude').queryByRole('button', { name: 'Install…' })).toBeNull();
    expect(row('claude').getByText('curl -fsSL https://claude.ai/install.sh | bash')).toBeTruthy();
  });
});

it('keeps what runs there in sight while the link to it is cut, and says that it goes on', async () => {
  roster(mini(BARE));
  sheet();
  await past(10);
  fireEvent.click(row('claude').getByRole('button', { name: 'Install…' }));
  await past(50);
  prints('$ ');
  await past(1_000);
  pty.idle = false;
  prints('\r\n');
  await past(500);
  roster(mini(BARE, { state: 'down' }));
  expect(screen.getByText(READY.runsOn)).toBeTruthy();
  expect(document.querySelectorAll('[data-setup-terminal="running"]')).toHaveLength(1);
  roster(mini(BARE));
  expect(row('claude').getByText(READY.running('mini-linux'))).toBeTruthy();
  pty.idle = true;
});

it('shows what runs there, and stops it, also once no row asks for it', async () => {
  roster(mini(BARE));
  sheet();
  await past(10);
  fireEvent.click(row('claude').getByRole('button', { name: 'Install…' }));
  await past(50);
  prints('$ ');
  await past(1_000);
  pty.idle = false;
  await enter();
  prints('\r\n');
  roster(mini());
  expect(row('claude').getByText(READY.running('mini-linux')), 'its row has it while there is one').toBeTruthy();
  roster(mini({}, { said: undefined, capabilities: PEERS.slice(1) }));
  expect(row('claude').getByText(READY.title('install-claude'))).toBeTruthy();
  fireEvent.click(row('claude').getByRole('button', { name: READY.stop }));
  await past(10);
  expect([document.querySelector('[data-setup-terminal]'), pty.alive]).toEqual([null, false]);
});

it('says in the terminal that its machine takes no keys now', async () => {
  roster(mini(BARE));
  sheet({ press: 'install-claude' });
  await past(50);
  prints('$ ');
  await past(1_000);
  act(() => main!.emit('pty.keys', { ptyId: pty.id, taken: false, letGo: true } as never, OTHER_MACHINE));
  expect(document.querySelector('[data-setup-terminal] [data-keys-away]')!.textContent).toContain('Keys typed now aren’t sent. The last ones may not have arrived.');
});

it('leaves it to the window that has it', async () => {
  Object.defineProperty(navigator, 'locks', { value: { request: async (_name: string, _how: object, take: (lock: null) => void) => take(null) }, configurable: true });
  roster(mini(BARE));
  sheet({ press: 'install-claude' });
  await past(50);
  expect(screen.getByText(READY.elsewhere('mini-linux'))).toBeTruthy();
  expect([row('claude').queryByRole('button'), pty.alive]).toEqual([null, false]);
  delete (navigator as { locks?: unknown }).locks; // it is done there
  fireEvent.focus(window);
  await past(10);
  expect(screen.queryByText(READY.elsewhere('mini-linux'))).toBeNull();
  expect(row('claude').getByRole('button', { name: 'Install…' })).toBeTruthy();
});

describe('its end', () => {
  it('chooses the machine for the chat it was opened from', async () => {
    roster(mini());
    const chat = { appSessionId: 'chat-1' as AppSessionId, projectId: null, projectKey: null };
    sheet({ chat });
    expect(head()).toBe('You can work on mini-linux.');
    fireEvent.click(button(READY.useInChat)!);
    await past(10);
    expect(useRemoteSpawn.getState().chosen.get(chat.appSessionId)?.machine).toBe(OTHER_MACHINE);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('asks before it ends what still runs in its terminal, and ends a shell with nothing in it unasked', async () => {
    roster(mini(BARE));
    sheet();
    await past(10);
    fireEvent.click(row('claude').getByRole('button', { name: 'Install…' }));
    await past(50);
    prints('$ ');
    await past(1_000);
    pty.idle = false;
    prints('\r\n');
    await past(500);
    fireEvent.click(button(READY.done)!);
    expect(closed).not.toHaveBeenCalled();
    expect(screen.getByText(READY.stillRuns('mini-linux'))).toBeTruthy();
    fireEvent.click(button(READY.keep)!);
    expect(pty.alive).toBe(true);
    fireEvent.click(button(READY.done)!);
    fireEvent.click(button(READY.endAndClose)!);
    await past(10);
    expect([closed.mock.calls.length, pty.alive]).toEqual([1, false]);
  });

  it('stays, and says so, where the machine won’t end what runs there; one that says nothing holds nobody up', async () => {
    roster(mini(BARE));
    sheet({ press: 'install-claude' });
    await past(50);
    prints('$ ');
    await past(1_000);
    pty.idle = false;
    await enter();
    const end = async () => {
      fireEvent.click(button(READY.done)!);
      fireEvent.click(button(READY.endAndClose)!);
      await past(10);
    };
    pty.kill = 'refused';
    await end();
    expect(closed).not.toHaveBeenCalled();
    expect(row('claude').getByText(READY.notEnded('mini-linux'))).toBeTruthy();
    expect(button(READY.endAndClose), 'and it is asked no more').toBeNull();
    pty.kill = 'silent';
    await end();
    expect(closed).not.toHaveBeenCalled();
    await past(3_000);
    expect(closed).toHaveBeenCalledTimes(1);
    pty.kill = 'ends';
    await past(10_000); // it is owed the end by then
    expect(useSetupRuns.getState().runs.size).toBe(0);
  });
});

it('is what each press of the machine’s page opens, and none is offered where no line can be typed', async () => {
  roster(mini(BARE));
  for (const press of ['install-claude', 'sign-in-claude', 'install-sminos', 'start-sminos'] as const) {
    expect(PRESSES[press]!.offered!(OTHER_MACHINE)).toBe(true);
    await PRESSES[press]!.run(OTHER_MACHINE, 'mini-linux');
    expect(useDialogs.getState().open).toEqual({ kind: 'setUpMachine', machine: OTHER_MACHINE, press });
  }
  useDialogs.setState({ open: null });
  roster(mini(BARE, { capabilities: PEERS.filter((name) => name !== FOLDER_TERMINALS_CAPABILITY) }));
  expect(PRESSES['install-claude']!.offered!(OTHER_MACHINE)).toBe(false);
});

describe('its last row, a setup like this Mac’s', () => {
  const like = () => document.querySelector<HTMLElement>('[data-ready-step="like"]');
  const mine = (more: Partial<Parameters<typeof mini>[1]> = {}) => mini({}, { mine: true, capabilities: [...PEERS, 'rl2.machine-customized', 'rl2.machine-customize'], ...more });
  const things = [{ do: 'plugin-add', id: 'map-review@cartographers', at: 0, group: 'added', ticked: true, from: null, runs: [], needs: [], options: [], starts: null, lacks: null, versions: null, on: false, command: null, no: null }];
  const asked = (name: string) => main!.callsOf(name as never).length;

  it('closes the private list when the same machine ref belongs to someone else', async () => {
    roster(mine({ bound: 'first' }));
    replies.set('customization.beside', { is: 'read', at: iso(), beside: beside(twoSetups(Date.now()).here, twoSetups(Date.now()).there) });
    replies.set('customization.list', { is: 'list', question: 'q', things });
    sheet();
    await past(10);
    fireEvent.click(button(READY.seeList)!);
    await past(10);
    expect(document.querySelector('[data-setup-change]')).toBeTruthy();
    roster(mine({ bound: 'second' }));
    await past(10);
    expect(document.querySelector('[data-setup-change]')).toBeNull();
  });

  it('reopens on an active list, follows that operation to its end and ignores earlier completed lists', async () => {
    roster(mine({ bound: 'owner' }));
    const run = { op: 'started-earlier', sent: iso(Date.now() - 60_000), stands: 'going', over: null, things: [{ do: 'plugin-add', id: things[0]!.id, end: null }], now: 0, stopping: false, also: [] };
    replies.set('customization.changing', run);
    const first = sheet();
    await past(10);
    expect(like()!.textContent).toContain(READY.far(0, 1));
    expect(button(READY.seeList)).toBeNull();
    replies.set('customization.changing', { ...run, stands: 'over', over: iso(), now: null, things: [{ ...run.things[0]!, end: { is: 'done' } }] });
    await past(1_500);
    expect(main!.callsOf('customization.changing' as never).at(-1)).toMatchObject({ op: run.op });
    expect(like()!.dataset.state).toBe('done');
    first.unmount();
    sheet();
    await past(10);
    expect(button(READY.seeList)).not.toBeNull();
  });

  it('is there for the machine’s own people once it answered, reads nothing until it is pressed, and tells how it went', async () => {
    roster(mini({}));
    sheet();
    await past(10);
    expect(like(), 'not one that is another’s').toBeNull();
    const looked = asked('customization.beside');
    roster(mine());
    await past(5_000);
    expect(like()!.textContent).toContain(READY.like('mini-linux'));
    expect(asked('customization.beside')).toBe(looked);
    replies.set('customization.beside', { is: 'read', at: iso(), beside: beside(twoSetups(Date.now()).here, twoSetups(Date.now()).there) });
    replies.set('customization.list', { is: 'list', question: 'q', things });
    replies.set('customization.change', { is: 'sent', op: 'sent-op' });
    replies.set('customization.changing', null);
    fireEvent.click(button(READY.seeList)!);
    await past(10);
    expect(asked('customization.beside')).toBe(looked + 1);
    const list = screen.getAllByRole('dialog').at(-1)!;
    expect(list.textContent).toContain('map-review');
    replies.set('customization.changing', { op: 'sent-op', sent: iso(), stands: 'going', over: null, things: [{ do: 'plugin-add', id: things[0]!.id, end: null }], now: 0, stopping: false, also: [] });
    fireEvent.click(list.querySelector('button[type="submit"]')!);
    await past(10);
    expect(main!.callsOf('customization.change' as never).at(-1)).toEqual({ machine: OTHER_MACHINE, question: 'q', ticked: [0] });
    expect(like()!.textContent).toContain(READY.far(0, 1));
    replies.set('customization.changing', { op: 'sent-op', sent: iso(), stands: 'over', over: iso(), things: [{ do: 'plugin-add', id: things[0]!.id, end: { is: 'done' } }], now: null, stopping: false, also: [] });
    await past(10_000);
    expect(like()!.dataset.state).toBe('done');
  });

  it('says of an older one that it needs a newer MAWS', async () => {
    roster(mine({ capabilities: PEERS }));
    sheet();
    await past(10);
    expect(like()!.textContent).toContain('newer MAWS');
    expect(button(READY.seeList)).toBeNull();
  });
});
