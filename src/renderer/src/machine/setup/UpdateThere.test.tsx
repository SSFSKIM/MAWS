// The update of a Linux machine this Mac has no SSH link to (RW11 H5): the question, then a terminal there with the line typed,
// the machine's silence while its MAWS restarts, and what it says it runs once it is back. The page's real stores and the
// real run of a line; main and the machine are played.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineState } from '@shared/ipc/schema/machines';
import { linuxUpdate } from '@shared/machine/install-line';
import type { UpdateFacts } from '@shared/machine/update';
import { terminalAway } from '@shared/machine/update-words';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { closeDialog, openDialog, useDialogs } from '../../sessions/dialogs';
import { SessionDialogs } from '../../sessions/SessionDialogs';
import type { RendererOptions } from '../../terminal/renderer';
import { FakeRenderer } from '../../terminal/renderer.fake';
import { openUpdate } from '../update';
import { READY } from './copy';
import { useSetupRuns } from './run';
import { AWAY, begins, checks, ends, enter, facts, iso, main, MAY, mini, past, prints, pty, replies, roster, written } from './there.fake';

vi.mock('../../terminal/renderer', async (original) => ({ ...(await original<object>()), createRenderer: async (_kind: string, opts: RendererOptions) => new FakeRenderer(opts) }));
vi.mock('../../terminal/theme', () => ({ readDocumentTheme: () => ({ ansi: [] }), readDocumentFont: () => ({ family: 'mono', size: 12 }) }));

const SOURCE = { sha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', committedAt: '2026-12-30T08:00:00.000Z' };
const LINE = linuxUpdate(SOURCE);
const ask: UpdateFacts = { from: { version: '1.21.3', commit: '0f1e2d3c4b5a' }, to: { version: '1.24.0', commit: SOURCE.sha }, way: { by: 'line' }, ends: null, asOf: '2026-12-30T10:00:00.000Z' };
const OLD = '1.21.3+0f1e2d3c4b5a';
const NEW = '1.24.0+a1b2c3d4e5f6';
const old = (more: Partial<MachineState> = {}) => mini({}, { build: OLD, ...more });

beforeEach(() => {
  begins();
  vi.stubGlobal('__MAWS_SOURCE__', SOURCE);
  replies.set('ssh.upkeep.ask', { answered: true, question: 'q1', facts: ask });
  replies.set('ssh.upkeep.begin', { is: 'begun', run: null });
});
afterEach(async () => {
  act(() => closeDialog());
  cleanup();
  await ends();
  vi.unstubAllGlobals();
});
const dialog = () => screen.queryByRole('dialog');
const button = (name: string) => screen.queryByRole('button', { name });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const lines = () => written.filter((data) => data === LINE).length;
const says = () => document.querySelector('[data-update-there]')?.querySelector('[role="status"]')?.textContent ?? null;
const question = async (machine = old()) => {
  roster(machine);
  render(<SessionDialogs />);
  await act(() => openUpdate(OTHER_MACHINE, 'mini-linux'));
};
const typed = async () => {
  press('Open a terminal there');
  await past(50);
  prints('$ ');
  await past(1_000);
};
const runs = async () => {
  await typed();
  pty.idle = false;
  await enter();
  prints('\r\nDownloading MAWS for Linux (x64)…\r\n');
  await past(500);
};
const over = async () => {
  pty.idle = true;
  prints('$ ');
  await past(1_000);
};

describe('the question', () => {
  it('opens a terminal there only once it was read and pressed, with the line typed and not sent', async () => {
    await question();
    expect(dialog()!.textContent).toContain('you press Return to run it');
    expect([dialog()!.querySelector('code'), pty.alive]).toEqual([null, false]);
    await typed();
    expect(written).toEqual([LINE]);
    expect(LINE).toMatch(/ update$/);
    expect(says()).toBe(READY.pressReturn);
    expect(document.querySelector('[data-setup-terminal="typed"]')).not.toBeNull();
  });

  it('gives the line to copy where none can be typed from here', async () => {
    await question(old({ owner: false, said: { heard: { at: iso(), live: true, may: { ...MAY, folder: false }, facts: facts({}) } } }));
    expect(dialog()!.querySelector('code')!.textContent).toBe(LINE);
    expect(button('Open a terminal there')).toBeNull();
  });

  it('nor where the terminals there are down', async () => {
    await question(mini({ terminals: { is: 'down' } }, { build: OLD }));
    expect(dialog()!.querySelector('code')!.textContent).toBe(LINE);
    expect(button('Open a terminal there')).toBeNull();
  });

  it('whose right has gone by the press types nothing, and says why', async () => {
    await question();
    replies.set('ssh.upkeep.begin', { is: 'refused', why: 'no-right' });
    press('Open a terminal there');
    await past(50);
    expect(dialog()!.textContent).toContain('You may not manage mini-linux from here.');
    expect([pty.alive, written]).toEqual([false, []]);
  });
});

it('gives the line to copy where the terminal can’t be opened after all', async () => {
  await question();
  replies.set('folder.open', { status: 'refused', reason: 'not-owner' });
  press('Open a terminal there');
  await past(50);
  expect(dialog()!.querySelector('[data-setup-line] code')!.textContent).toBe(LINE);
  expect(says(), 'it isn’t being opened').toBe('');
  replies.set('ssh.upkeep.begin', { is: 'refused', why: 'no-right' });
  replies.delete('folder.open');
  press(READY.tryAgain);
  await past(50);
  expect(dialog()!.textContent, 'the right is asked for before each try').toContain('You may not manage mini-linux from here.');
  expect(pty.alive).toBe(false);
});

it('gives the line to copy where the shell ends before its first prompt', async () => {
  await question();
  press('Open a terminal there');
  await past(50);
  pty.alive = false;
  act(() => main!.emit('pty.exit', { ptyId: pty.id, exitCode: 1, signal: null } as never, OTHER_MACHINE));
  await past(50);
  expect(dialog()!.textContent).toContain(READY.gone('mini-linux'));
  expect(dialog()!.querySelector('[data-setup-line] code')!.textContent).toBe(LINE);
  press(READY.tryAgain);
  await past(50);
  prints('$ ');
  await past(1_000);
  expect(written, 'and types it once tried again').toEqual([LINE]);
});

describe('something else that runs in the machine’s setup terminal', () => {
  /** A sign-in, begun and running, whose sheet has gone for another. */
  const signsIn = async () => {
    roster(old({ said: { heard: { at: iso(), live: true, may: MAY, facts: facts({ claude: { is: 'signed-out', looked: iso() } }) } } }));
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'setUpMachine', machine: OTHER_MACHINE, press: 'sign-in-claude' }));
    await past(50);
    prints('$ ');
    await past(1_000);
    pty.idle = false;
    await enter();
    prints('\r\n');
    await past(500);
  };

  it('is named and left to itself; the update waits for its end', async () => {
    await signsIn();
    const first = pty.id;
    await act(() => openUpdate(OTHER_MACHINE, 'mini-linux'));
    expect(says(), 'no update runs').toBeNull();
    press('Open a terminal there');
    await past(50);
    expect(says()).toBe(READY.otherRuns('mini-linux', 'sign-in-claude'));
    expect([pty.id, pty.alive, lines()]).toEqual([first, true, 0]);
    press(READY.showIt);
    await past(50);
    expect(document.querySelector('[data-setup-terminal="running"]')).not.toBeNull();
    expect([pty.id, pty.alive]).toEqual([first, true]);
    await act(() => openUpdate(OTHER_MACHINE, 'mini-linux'));
    press('Open a terminal there');
    await past(50);
    await over();
    prints('$ ');
    await past(1_000);
    expect([pty.id === first, lines()]).toEqual([false, 1]);
  });

  it('and closing the update’s sheet doesn’t end it', async () => {
    await signsIn();
    await act(() => openUpdate(OTHER_MACHINE, 'mini-linux'));
    press('Open a terminal there');
    await past(50);
    press(READY.close);
    await past(50);
    expect([dialog(), pty.alive]).toEqual([null, true]);
  });

  it('were it the update, is not replaced by a step of the setup', async () => {
    await question(old({ said: { heard: { at: iso(), live: true, may: MAY, facts: facts({ claude: { is: 'signed-out', looked: iso() } }) } } }));
    await runs();
    const first = pty.id;
    act(() => openDialog({ kind: 'setUpMachine', machine: OTHER_MACHINE, press: 'sign-in-claude' }));
    await past(50);
    expect([pty.id, pty.alive]).toEqual([first, true]);
    expect(dialog()!.textContent).toContain(READY.running('mini-linux'));
  });
});

describe('what is run there', () => {
  it('goes on while its MAWS restarts and nothing says that it doesn’t answer; what came of it is the machine’s word', async () => {
    await question();
    await runs();
    expect(says()).toBe(READY.running('mini-linux'));
    roster(old({ ...AWAY, state: 'down', since: iso() }));
    await past(1_000);
    expect(says()).toBe(terminalAway('mini-linux'));
    expect(document.querySelector('[data-setup-terminal="running"]')).not.toBeNull();
    await past(120_000);
    expect(says(), 'also once a link that lasts is told as silent elsewhere').toBe(terminalAway('mini-linux'));
    roster(mini({}, { build: NEW }));
    await past(10);
    expect(says()).toBe('mini-linux runs MAWS 1.24.0 now.');
    expect(pty.alive, 'it runs to its end').toBe(true);
    dialog()!.focus(); // as the browser leaves it when the terminal, which has the keyboard, is taken out
    await over();
    expect([pty.alive, document.querySelector('[data-setup-terminal]')], 'and its terminal has done its work').toEqual([false, null]);
    await past(20);
    expect(document.activeElement?.textContent).toBe(READY.done);
    press(READY.done);
    expect(dialog()).toBeNull();
  });

  it('a silence that lasts is told as one', async () => {
    await question();
    await runs();
    roster(old({ ...AWAY, state: 'down', since: iso() }));
    await past(5 * 60_000 + 1_000);
    expect(says()).toBe('mini-linux doesn’t answer.');
  });

  it('that ended is not judged before the machine answered a look made since; and can be tried again', async () => {
    await question();
    await runs();
    replies.set('machines.check', { answered: false });
    const asked = checks();
    await over();
    expect(says(), 'the channel from before says nothing of now').toBe(READY.checking);
    replies.delete('machines.check');
    await past(4_000);
    expect(checks() - asked).toBeGreaterThan(1);
    expect(says()).toBe('It ended, and mini-linux still runs MAWS 1.21.3.');
    const first = pty.id;
    press(READY.tryAgain);
    await past(50);
    prints('$ ');
    await past(1_000);
    expect([pty.id === first, lines()]).toEqual([false, 2]);
    roster(mini({}, { build: NEW })); // done meanwhile by somebody else
    await past(1_000);
    expect([says(), pty.alive]).toEqual(['mini-linux runs MAWS 1.24.0 now.', false]);
  });

  it('is asked about before it is ended by closing', async () => {
    await question();
    await runs();
    press(READY.close);
    expect(screen.getByText(READY.stillRuns('mini-linux'))).toBeTruthy();
    press(READY.keep);
    press(READY.close);
    press(READY.endAndClose);
    await past(10);
    expect([dialog(), pty.alive]).toEqual([null, false]);
  });

  it('goes on in this window while another dialog stands in its place, and is shown again', async () => {
    await question();
    await runs();
    act(() => openDialog({ kind: 'hiddenProjects' }));
    await past(10);
    expect(pty.alive).toBe(true);
    act(() => useDialogs.setState({ open: null }));
    await act(() => openUpdate(OTHER_MACHINE, 'mini-linux'));
    await past(50);
    expect(says(), 'with nothing asked again').toBe(READY.running('mini-linux'));
    expect(lines()).toBe(1);
  });
});

it('leaves it to the window that has the machine’s setup', async () => {
  Object.defineProperty(navigator, 'locks', { value: { request: async (_name: string, _how: object, take: (lock: null) => void) => take(null) }, configurable: true });
  await question();
  press('Open a terminal there');
  await past(50);
  expect([says(), pty.alive]).toEqual([READY.elsewhere('mini-linux'), false]);
  delete (navigator as { locks?: unknown }).locks; // it is done there
  fireEvent.focus(window);
  await past(50);
  expect(useSetupRuns.getState().runs.get(OTHER_MACHINE)?.press).toBe('update-maws');
});
