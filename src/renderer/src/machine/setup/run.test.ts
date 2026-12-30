// The terminal a machine's setup is done in (RW11 H2, q15): the line is typed and never sent, what ends is noticed, and
// what an app left running there is found again. Over the page's real registry; the machine is played.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOLDER_TERMINALS_CAPABILITY, FOLDERS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { useMachines } from '../../stores/machines';
import type { RendererOptions } from '../../terminal/renderer';
import { FakeRenderer } from '../../terminal/renderer.fake';
import { terminals } from '../../terminal/registry';
import { fail, installFakeMain, ok } from '../../test-support/code';
import { STUDIO } from '../../test-support/code-disk';
import { beginRun, closeSetup, endRun, openSetup, useSetupRuns } from './run';

vi.mock('../../terminal/renderer', async (original) => ({ ...(await original<object>()), createRenderer: async (_kind: string, opts: RendererOptions) => new FakeRenderer(opts) }));
vi.mock('../../terminal/theme', () => ({ readDocumentTheme: () => ({ ansi: [] }), readDocumentFont: () => ({ family: 'mono', size: 12 }) }));

const LINE = 'PATH="$HOME/.local/bin:$PATH" claude auth login';
type Pty = { ptyId: string; label: string; chat: string; alive: boolean; process: string; idle: boolean };
const there = { ptys: [] as Pty[], written: [] as string[], folder: 'open' as 'open' | 'refused', made: 0, keeps: false, shell: '/bin/bash' };
let main: ReturnType<typeof installFakeMain> | undefined; // the first: the page's one registry listens to it from then on
const whole = ({ ptyId, label, chat, alive, process, idle }: Pty) => ({ ptyId, label, appSessionId: null, chat, pid: 1, cwd: '/home/j', alive, process, idle, shell: there.shell, cols: 80, rows: 24, spawnedAt: '', paused: false, exit: null, offset: 2 });
function answer(name: string, input: Record<string, unknown>): unknown {
  if (name === 'folder.open') return there.folder === 'open' ? ok({ status: 'open', binding: 'f1.home', id: 'id', path: '/home/j', name: 'j', repository: null, tools: false }) : ok({ status: 'refused', reason: 'not-owner' });
  if (name === 'pty.spawnIn') {
    const pty = { ptyId: `pty-${++there.made}`, label: String(input.label), chat: String(input.chat), alive: true, process: 'bash', idle: true };
    there.ptys.push(pty);
    return ok({ status: 'started', ptyId: pty.ptyId, pid: 1, cwd: '/home/j' });
  }
  if (name === 'pty.listBefore') return ok({ ptys: there.ptys.filter((pty) => pty.chat === input.chat).map(whole) });
  if (name === 'pty.attach') {
    const { chat, process: _process, idle: _idle, ...info } = whole(there.ptys.find((pty) => pty.ptyId === input.ptyId)!);
    void [_process, _idle];
    return ok({ info: { ...info, appSessionId: chat }, checkpoint: null, replay: new TextEncoder().encode('$ '), replayFrom: 0, nextOffset: 2 });
  }
  if (name === 'pty.kill' && there.keeps) return fail('not yours', 'internal', { refusal: 'grade' });
  if (name === 'pty.kill') for (const pty of there.ptys) if (pty.ptyId === input.ptyId) pty.alive = false;
  if (name === 'pty.write') there.written.push(String(input.data));
  if (name === 'pty.hostState') return ok({ state: 'ready', pid: 1, restarts: 0, revision: 1 });
  return ok();
}
let offset = 0;
const prints = (text: string) => {
  const data = new TextEncoder().encode(text);
  main!.emit('pty.data', { ptyId: there.ptys.at(-1)!.ptyId, offset, data } as never, OTHER_MACHINE);
  offset += data.length;
};
const run = () => useSetupRuns.getState().runs.get(OTHER_MACHINE);
const shown = () => terminals.mount(run()!.terminal, document.body.appendChild(document.createElement('div')));
const past = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** The person at the keyboard. */
const types = (text: string) => (terminals.get(run()!.terminal)!.renderer as FakeRenderer).type(text);
const front = (idle: boolean, process = 'bash') => Object.assign(there.ptys.at(-1)!, { idle, process });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  offset = 0;
  Object.assign(there, { ptys: [], written: [], folder: 'open', keeps: false, shell: '/bin/bash' });
  const fake = installFakeMain((name, input, machine) => ((machine ?? TEST_MACHINE) === OTHER_MACHINE || name.startsWith('pty.') ? answer(name, input ?? {}) : fail(`${name} asked of this Mac`)) as never);
  main ??= fake;
  if (main !== fake) window.maws = main.bridge;
  useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { capabilities: [FOLDERS_CAPABILITY, FOLDER_TERMINALS_CAPABILITY], state: 'up' } as never)]);
});
afterEach(async () => {
  there.keeps = false;
  await openSetup(OTHER_MACHINE, vi.fn());
  await closeSetup(OTHER_MACHINE);
  vi.useRealTimers();
  document.body.replaceChildren();
});

async function begun(ended = vi.fn()) {
  void openSetup(OTHER_MACHINE, ended);
  await beginRun(OTHER_MACHINE, 'sign-in-claude', LINE);
  shown();
  return ended;
}
/** A terminal whose shell has come to its prompt, with the line typed. */
async function typed() {
  const ended = await begun();
  await past(10);
  prints('j@mini:~$ ');
  await past(1_000);
  return ended;
}

describe('the line', () => {
  it('is typed once the shell stands at its prompt, whole, and is never sent', async () => {
    await begun();
    await past(500);
    expect(there.written, 'nothing before the prompt').toEqual([]);
    prints('j@mini:~$ ');
    await past(1_000);
    expect(there.written).toEqual([LINE]);
    expect(there.written.join('')).not.toMatch(/[\r\n]/);
    expect(run()!.at).toBe('typed');
    await past(60_000);
    expect(there.written, 'nor typed again').toEqual([LINE]);
  });

  it('waits for what the shell runs as it starts', async () => {
    await begun();
    await past(10);
    front(false, 'nvm');
    prints('loading…');
    await past(2_000);
    expect(there.written).toEqual([]);
    front(true);
    prints('$ ');
    await past(1_000);
    expect(there.written).toEqual([LINE]);
  });

  it('is left to the person where no prompt comes', async () => {
    await begun();
    await past(10);
    front(false, 'vim');
    prints('~');
    await past(16_000);
    expect(there.written).toEqual([]);
    expect(run()!.at).toBe('untyped');
  });

  it('answers no question a shell asks as it starts, where that shell says when it is at its prompt', async () => {
    there.shell = '/bin/zsh';
    await begun();
    await past(10);
    prints('[oh-my-zsh] Would you like to update? [Y/n] ');
    await past(5_000);
    expect(there.written).toEqual([]);
    vi.spyOn(terminals.get(run()!.terminal)!.renderer as FakeRenderer, 'probe').mockReturnValue({ modes: () => ({ bracketedPaste: true }) } as never);
    prints('$ ');
    await past(1_000);
    expect(there.written).toEqual([LINE]);
  });

  it('is left to them too where they type first, were it while its shell is asked what runs', async () => {
    await begun();
    await past(10);
    prints('$ ');
    await past(100);
    types('l');
    await past(5_000);
    expect(there.written).toEqual(['l']);
    expect(run()!.at).toBe('untyped');
  });
});

describe('what was sent', () => {
  it('is followed to its end, and told once', async () => {
    const ended = await typed();
    prints(`${LINE}\r\n> `); // the echo of what was typed is no line sent, however the shell draws it
    types('\x1b[200~more\rlines\x1b[201~'); // nor is a paste it only shows
    await past(5_000);
    expect(run()!.at).toBe('typed');
    types('\r');
    await past(1);
    expect(run()!.at, 'their Return is').toBe('running');
    front(false, 'claude');
    prints('\r\nOpening browser to sign in…\r\n');
    await past(5_000);
    expect(run()!.at).toBe('running');
    expect(ended).not.toHaveBeenCalled();
    front(true);
    prints('Login successful.\r\nj@mini:~$ ');
    await past(1_000);
    expect(run()!.at).toBe('ended');
    expect(ended).toHaveBeenCalledTimes(1);
    await past(10_000);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('is noticed where it ends at once, and where it says nothing at its end', async () => {
    const ended = await typed();
    types('\r');
    await past(1_500);
    expect(ended, 'the machine has said nothing to it yet').not.toHaveBeenCalled();
    prints('\r\nj@mini:~$ '); // over before anyone looked
    await past(1_000);
    expect(ended).toHaveBeenCalledTimes(1);
    front(false, 'sleep'); // begun by a key of the shell's own
    prints('sleep 9\r\n');
    await past(1_000);
    expect(run()!.at).toBe('running');
    front(true);
    await past(4_000);
    expect(ended).toHaveBeenCalledTimes(2);
  });
});

describe('an app started again', () => {
  const left = (label: string, idle: boolean) => {
    const pty = { ptyId: `left-${label}`, label, chat: localStorage.getItem('maws.machine-setup.word')!, alive: true, process: idle ? 'bash' : 'claude', idle };
    there.ptys.push(pty);
    return pty;
  };
  it('shows again what still runs there, and ends a shell with nothing in it', async () => {
    localStorage.setItem('maws.machine-setup.word', 'setup-of-this-profile');
    const [runs, idles] = [left('sign-in-claude', false), left('install-sminos', true)];
    const ended = vi.fn();
    await openSetup(OTHER_MACHINE, ended);
    await past(500);
    expect(run()).toMatchObject({ press: 'sign-in-claude', at: 'running' });
    expect([runs.alive, idles.alive]).toEqual([true, false]);
    runs.idle = true;
    await past(4_000);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(there.written, 'and types nothing into it').toEqual([]);
  });

  it('leaves what it finds running, whatever was pressed before it was found', async () => {
    localStorage.setItem('maws.machine-setup.word', 'setup-of-this-profile');
    const runs = left('sign-in-claude', false);
    void openSetup(OTHER_MACHINE, vi.fn());
    await beginRun(OTHER_MACHINE, 'install-claude', 'a');
    expect([run()!.press, runs.alive, there.ptys.length]).toEqual(['sign-in-claude', true, 1]);
  });

  it('asks nothing of a machine it never opened one on', async () => {
    const before = main!.calls.length;
    await openSetup(OTHER_MACHINE, vi.fn());
    expect(main!.calls.slice(before)).toEqual([]);
  });
});

describe('its end', () => {
  it('takes with it whatever runs there', async () => {
    await typed();
    front(false, 'claude');
    await endRun(OTHER_MACHINE);
    expect(there.ptys.at(-1)!.alive).toBe(false);
    expect(run()).toBeUndefined();
  });

  it('refused, leaves the terminal in sight, and puts none in its place', async () => {
    await typed();
    there.keeps = true;
    await beginRun(OTHER_MACHINE, 'sign-in-claude', LINE);
    expect(run()).toMatchObject({ at: 'typed', closing: 'refused' });
    expect(there.ptys).toHaveLength(1);
    there.keeps = false;
    await endRun(OTHER_MACHINE);
    expect(run()).toBeUndefined();
  });

  it('calls off what hasn’t begun, and two presses at once leave one terminal', async () => {
    void openSetup(OTHER_MACHINE, vi.fn());
    void beginRun(OTHER_MACHINE, 'install-claude', 'a');
    await beginRun(OTHER_MACHINE, 'sign-in-claude', LINE);
    expect(run()!.press).toBe('sign-in-claude');
    void beginRun(OTHER_MACHINE, 'install-claude', 'a');
    await closeSetup(OTHER_MACHINE);
    expect(run()).toBeUndefined();
    expect(terminals.list()).toEqual([]);
  });

  it('is not what putting the sheet away means for what runs', async () => {
    await typed();
    types('\r');
    await past(1);
    await closeSetup(OTHER_MACHINE, { keep: true });
    expect(run()!.at).toBe('running');
    await openSetup(OTHER_MACHINE, vi.fn());
    expect(run()!.at).toBe('running');
  });
});

it('is one window’s at a time: another neither types there nor ends what this one typed', async () => {
  const held = new Set<string>();
  const locks = {
    async request(name: string, _options: object, act: (lock: object | null) => unknown) {
      if (held.has(name)) return void (await act(null));
      held.add(name);
      await act({});
      held.delete(name);
    },
  };
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
  const [mine] = [`maws.machine-setup ${OTHER_MACHINE}`];
  try {
    localStorage.setItem('maws.machine-setup.word', 'setup-of-this-profile');
    there.ptys.push({ ptyId: 'theirs', label: 'sign-in-claude', chat: 'setup-of-this-profile', alive: true, process: 'bash', idle: true });
    held.add(mine);
    await openSetup(OTHER_MACHINE, vi.fn());
    await beginRun(OTHER_MACHINE, 'sign-in-claude', LINE);
    expect(useSetupRuns.getState().elsewhere.has(OTHER_MACHINE)).toBe(true);
    expect([run(), there.ptys[0]!.alive, there.ptys.length]).toEqual([undefined, true, 1]);
    held.delete(mine); // the other window is done
    await openSetup(OTHER_MACHINE, vi.fn());
    expect([useSetupRuns.getState().elsewhere.size, held.has(mine), there.ptys[0]!.alive]).toEqual([0, true, false]);
    await closeSetup(OTHER_MACHINE);
    expect(held.has(mine)).toBe(false);
  } finally {
    delete (navigator as { locks?: unknown }).locks;
  }
});
