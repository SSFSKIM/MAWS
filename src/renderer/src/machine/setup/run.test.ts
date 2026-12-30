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
import { beginRun, endRun, resumeRun, useSetupRuns } from './run';

vi.mock('../../terminal/renderer', async (original) => ({ ...(await original<object>()), createRenderer: async (_kind: string, opts: RendererOptions) => new FakeRenderer(opts) }));
vi.mock('../../terminal/theme', () => ({ readDocumentTheme: () => ({ ansi: [] }), readDocumentFont: () => ({ family: 'mono', size: 12 }) }));

const LINE = 'PATH="$HOME/.local/bin:$PATH" claude auth login';
type Pty = { ptyId: string; label: string; chat: string; alive: boolean; process: string; idle: boolean };
const there = { ptys: [] as Pty[], written: [] as string[], folder: 'open' as 'open' | 'refused', made: 0 };
let main: ReturnType<typeof installFakeMain> | undefined; // the first: the page's one registry listens to it from then on
const whole = ({ ptyId, label, chat, alive, process, idle }: Pty) => ({ ptyId, label, appSessionId: null, chat, pid: 1, cwd: '/home/j', alive, process, idle, shell: '/bin/bash', cols: 80, rows: 24, spawnedAt: '', paused: false, exit: null, offset: 2 });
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
const front = (idle: boolean, process = 'bash') => Object.assign(there.ptys.at(-1)!, { idle, process });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  offset = 0;
  Object.assign(there, { ptys: [], written: [], folder: 'open' });
  const fake = installFakeMain((name, input, machine) => ((machine ?? TEST_MACHINE) === OTHER_MACHINE || name.startsWith('pty.') ? answer(name, input ?? {}) : fail(`${name} asked of this Mac`)) as never);
  main ??= fake;
  if (main !== fake) window.maws = main.bridge;
  useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { capabilities: [FOLDERS_CAPABILITY, FOLDER_TERMINALS_CAPABILITY], state: 'up' } as never)]);
});
afterEach(async () => {
  await endRun(OTHER_MACHINE);
  vi.useRealTimers();
  document.body.replaceChildren();
});

/** A terminal whose shell has come to its prompt, with the line typed. */
async function typed(ended = vi.fn()) {
  await beginRun(OTHER_MACHINE, 'sign-in-claude', LINE, ended);
  shown();
  await past(10);
  prints('j@mini:~$ ');
  await past(1_000);
  return ended;
}

describe('the line', () => {
  it('is typed once the shell stands at its prompt, whole, and is never sent', async () => {
    await beginRun(OTHER_MACHINE, 'sign-in-claude', LINE, vi.fn());
    shown();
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
    await beginRun(OTHER_MACHINE, 'sign-in-claude', LINE, vi.fn());
    shown();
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
    await beginRun(OTHER_MACHINE, 'sign-in-claude', LINE, vi.fn());
    shown();
    await past(10);
    front(false, 'vim');
    prints('~');
    await past(16_000);
    expect(there.written).toEqual([]);
    expect(run()!.at).toBe('untyped');
  });
});

describe('what was sent', () => {
  it('is followed to its end, and told once', async () => {
    const ended = await typed();
    prints(LINE); // the echo of what was typed is no line sent
    await past(5_000);
    expect(run()!.at).toBe('typed');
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
    prints('\r\nj@mini:~$ '); // over before anyone looked
    await past(1_000);
    expect(ended).toHaveBeenCalledTimes(1);
    front(false, 'sleep');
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
    await resumeRun(OTHER_MACHINE, { 'sign-in-claude': LINE }, ended);
    await past(500);
    expect(run()).toMatchObject({ press: 'sign-in-claude', at: 'running' });
    expect([runs.alive, idles.alive]).toEqual([true, false]);
    runs.idle = true;
    await past(4_000);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(there.written, 'and types nothing into it').toEqual([]);
  });

  it('asks nothing of a machine it never opened one on', async () => {
    const before = main!.calls.length;
    await resumeRun(OTHER_MACHINE, { 'sign-in-claude': LINE }, vi.fn());
    expect(main!.calls.slice(before)).toEqual([]);
  });
});

it('ends with its terminal, whatever runs in it', async () => {
  await typed();
  front(false, 'claude');
  await endRun(OTHER_MACHINE);
  expect(there.ptys.at(-1)!.alive).toBe(false);
  expect(run()).toBeUndefined();
});
