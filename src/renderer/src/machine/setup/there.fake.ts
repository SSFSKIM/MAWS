// A machine whose setup terminal is played: its shell, what it prints and runs, and what main answers of it. Its tests mock
// ../../terminal/renderer and ../../terminal/theme themselves. Test-only.
import { act } from '@testing-library/react';
import { vi } from 'vitest';
import { FOLDER_TERMINALS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { MachineState } from '@shared/ipc/schema/machines';
import { MACHINE_SAYS_CAPABILITY, NEEDS, type MachineFacts } from '@shared/machine/says';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { useMachines } from '../../stores/machines';
import type { FakeRenderer } from '../../terminal/renderer.fake';
import { terminals } from '../../terminal/registry';
import { fail, installFakeMain, ok } from '../../test-support/code';
import { resetShellStores } from '../../test-support/shell-stores';
import { closeSetup, openSetup, useSetupRuns } from './run';

export const iso = (at = Date.now()) => new Date(at).toISOString();
export const MAY = { chat: true, terminal: true, folder: true, manage: true };
export const PEERS = [MACHINE_SAYS_CAPABILITY, FOLDER_TERMINALS_CAPABILITY, 'rl2.executor.pty-host', 'rl2.streams', 'rl2.folders', 'rl2.read-open', 'rl2.spawn-home'];
export type Parts = Partial<MachineFacts['parts']>;
export const facts = (parts: Parts): MachineFacts => ({ platform: 'linux', needs: NEEDS, parts: { maws: { is: 'ok', version: '1.24.0' }, chats: { is: 'ok' }, terminals: { is: 'ok' }, claude: { is: 'ok', version: '2.9.4', looked: iso() }, sminos: { is: 'ok', version: '1.163.0', can: [] }, ...parts } });
export const mini = (parts: Parts = {}, more: Partial<MachineState> = {}): MachineState => ({
  ref: OTHER_MACHINE, name: 'mini-linux', local: false, state: 'up', since: iso(), generation: 1, owner: true, rights: ['spawn', 'shell', 'machine-admin'], capabilities: PEERS, build: '1.24.0+b',
  said: { heard: { at: iso(), live: true, may: MAY, facts: facts(parts) } }, ...more,
});
export const AWAY: Partial<MachineState> = { state: 'connecting', capabilities: undefined, rights: undefined, build: undefined, said: undefined };
export const HERE: MachineState = { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: iso(), generation: 0, build: '1.24.0+b' };
export const roster = (...machines: MachineState[]) => act(() => useMachines.getState().applyRoster([HERE, ...machines]));
export const BARE: Parts = { claude: { is: 'missing', looked: iso() }, sminos: { is: 'missing', looked: iso() } };

export let main: ReturnType<typeof installFakeMain> | undefined;
/** What main answers to anything else, by its name. */
export const replies = new Map<string, unknown>();
export const pty = { alive: false, idle: true, id: '', label: '', chat: '', kill: 'ends' as 'ends' | 'refused' | 'silent' };
export const written: string[] = [];
let made = 0;
let offset = 0;
export const prints = (text: string) => act(() => {
  const data = new TextEncoder().encode(text);
  main!.emit('pty.data', { ptyId: pty.id, offset, data } as never, OTHER_MACHINE);
  offset += data.length;
});
const answer = (name: string, input: Record<string, unknown>) => {
  if (replies.has(name)) return ok(replies.get(name));
  if (name === 'machines.check') return ok({ answered: true });
  if (name === 'folder.open') return ok({ status: 'open', binding: 'f1.home', id: 'id', path: '/home/j', name: 'j', repository: null, tools: false });
  if (name === 'pty.spawnIn') {
    Object.assign(pty, { alive: true, idle: true, id: `pty-${++made}`, label: input.label, chat: input.chat });
    offset = 0;
    return ok({ status: 'started', ptyId: pty.id, pid: 1, cwd: '/home/j' });
  }
  if (name === 'pty.listBefore') return ok({ ptys: pty.alive && pty.chat === input.chat ? [{ ptyId: pty.id, label: pty.label, chat: pty.chat, appSessionId: null, pid: 1, cwd: '/home/j', shell: 'bash', cols: 80, rows: 24, spawnedAt: '', paused: false, exit: null, offset, alive: true, process: pty.idle ? 'bash' : 'curl', idle: pty.idle }] : [] });
  if (name === 'pty.kill' && pty.kill === 'refused') return fail('not yours', 'internal', { refusal: 'grade' });
  if (name === 'pty.kill' && pty.kill === 'silent') return new Promise((resolve) => setTimeout(resolve, 10_000, fail('no answer', 'timeout')));
  if (name === 'pty.kill') pty.alive = false;
  if (name === 'pty.write') written.push(String(input.data));
  if (name === 'pty.hostState') return ok({ state: 'ready', pid: 1, restarts: 0, revision: 1 });
  return ok();
};
/** The person's Return in the terminal. */
export const enter = async () => {
  act(() => (terminals.get(useSetupRuns.getState().runs.get(OTHER_MACHINE)!.terminal)!.renderer as FakeRenderer).type('\r'));
  await past(1);
};
export const checks = () => main!.callsOf('machines.check').length;
export const past = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

export function begins(): void {
  vi.useFakeTimers({ now: Date.parse('2026-12-30T10:00:00.000Z') });
  resetShellStores();
  localStorage.clear();
  written.length = 0;
  replies.clear();
  Object.assign(pty, { alive: false, idle: true, kill: 'ends' });
  const fake = installFakeMain((name, input) => answer(name, input ?? {}) as never);
  main ??= fake; // the registry of terminals listens to the first one
  window.maws = main.bridge;
}
export async function ends(): Promise<void> {
  await openSetup(OTHER_MACHINE, vi.fn());
  await closeSetup(OTHER_MACHINE);
  vi.useRealTimers();
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set(), left: new Map() });
}
