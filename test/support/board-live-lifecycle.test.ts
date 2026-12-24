// The Task Board's live run's processes (test/support/board-live-lifecycle.ts; docs/doperpowers/plans/
// 2026-11-28-task-board-b2-local-page.md, M5's Decisions): what the teardown takes for the run's and what it signals, so it
// never ends a process of the account that is not the run's, driven with a fake account of processes and a clock that
// moves only when the code under test sleeps.
import { describe, expect, it } from 'vitest';
import { end, exited, killMarked, scratchDaemon, sweep, takeWoken, type ProcessOps } from './board-live-lifecycle';

const CONFIG = '/tmp/b2l.x/home/.claude';
const SMINOS = '/tmp/b2l.x/s';
const MARKS = [`CLAUDE_CONFIG_DIR=${CONFIG}`, `SMINOS_HOME=${SMINOS}`];

interface Fake {
  line: string;
  identity: string | null; // null: its start cannot be read
  onTerm?: 'exit' | 'stay';
  onKill?: 'exit' | 'stay';
}

/** An account of processes: each ends on the signals it is told to, and time is the fake's. */
function account(procs: Record<number, Fake>) {
  let clock = 0;
  const signals: string[] = [];
  const running = new Map(Object.entries(procs).map(([pid, p]) => [Number(pid), { ...p }]));
  const ops: ProcessOps = {
    scan: () => [...running].map(([pid, p]) => ({ pid, line: p.line, ...(p.identity !== null && { start: p.identity }) })),
    line: (pid) => running.get(pid)?.line ?? null,
    alive: (pid) => running.has(pid),
    identity: (pid) => running.get(pid)?.identity ?? null,
    signal: (pid, name) => {
      signals.push(`${pid} ${name}`);
      const p = running.get(pid);
      if (p && (name === 'SIGTERM' ? (p.onTerm ?? 'exit') : (p.onKill ?? 'exit')) === 'exit') running.delete(pid);
    },
    sleep: async (ms) => void (clock += ms),
    now: () => clock,
  };
  return { ops, signals, running, reuse: (pid: number, p: Fake) => running.set(pid, p) };
}

const ours = (extra = '') => `claude --bg --resume s1 HOME=/tmp/b2l.x/home CLAUDE_CONFIG_DIR=${CONFIG} SMINOS_HOME=${SMINOS}${extra}`;

describe('the woken session, taken for the run’s', () => {
  it('whenever its environment carries one of the run’s scratch paths and its start is readable; one scratch home is enough to be ended', () => {
    const { ops } = account({
      10: { line: ours(), identity: 'Mon 10:00 claude' },
      11: { line: `claude --bg --resume s1 CLAUDE_CONFIG_DIR=${CONFIG} SMINOS_HOME=/home/someone/.sminos`, identity: 'Mon 10:00 claude' },
      12: { line: ours(), identity: null },
      14: { line: 'claude --bg --resume s1 CLAUDE_CONFIG_DIR=/home/someone/.claude SMINOS_HOME=/home/someone/.sminos', identity: 'Mon 10:00 claude' },
    });
    expect(takeWoken(ops, 10, MARKS)).toEqual({ state: 'held', held: { pid: 10, identity: 'Mon 10:00 claude', command: 'claude' } });
    expect(takeWoken(ops, 11, MARKS)).toEqual({ state: 'held', held: { pid: 11, identity: 'Mon 10:00 claude', command: 'claude' } });
    expect(takeWoken(ops, 12, MARKS)).toMatchObject({ state: 'foreign', why: expect.stringMatching(/cannot be read/) });
    expect(takeWoken(ops, 14, MARKS)).toEqual({ state: 'foreign', why: 'its environment carries none of the run’s scratch paths' });
    expect(takeWoken(ops, 13, MARKS)).toEqual({ state: 'gone' });
  });

  it('reads a pid held by a later process as the run’s one exited, and signals nothing to it', async () => {
    const { ops, signals, reuse } = account({});
    reuse(10, { line: 'vim notes.txt', identity: 'B' });
    expect(exited(ops, { pid: 10, identity: 'A', command: 'claude' })).toBe(true);
    expect(await end(ops, { pid: 10, identity: 'A', command: 'claude' })).toBe('exited');
    expect(signals).toEqual([]);
  });
});

describe('the sweep of the scratch’s processes', () => {
  it('ends every process that carries a mark, and none that does not', async () => {
    const { ops, signals, running } = account({
      20: { line: ours(), identity: 'A' },
      21: { line: `tmux -L qs4-1 HOME=/tmp/b2l.x/home SMINOS_HOME=${SMINOS}`, identity: 'B', onTerm: 'stay' },
      22: { line: `claude HOME=/home/someone CLAUDE_CONFIG_DIR=${CONFIG}x`, identity: 'C' },
    });
    expect(await sweep(ops, MARKS)).toEqual({ scanned: true, ended: ['20 claude', '21 tmux'], left: [] });
    expect(signals).toEqual(['20 SIGTERM', '21 SIGTERM', '21 SIGKILL']);
    expect([...running.keys()]).toEqual([22]);
  });

  it('kills a marked process only while its pid is still that process: one replaced since the scan, or whose start was not read, is not signalled', () => {
    const { ops, signals, reuse } = account({ 20: { line: ours(), identity: 'A' }, 21: { line: ours(), identity: 'B' }, 23: { line: ours(), identity: null } });
    const scan = ops.scan;
    ops.scan = () => {
      const found = scan();
      reuse(20, { line: 'zsh HOME=/home/someone', identity: 'A2' }); // the pid freed and taken by another process after the scan
      return found;
    };
    expect(killMarked(ops, MARKS)).toEqual(['21 claude']);
    expect(signals).toEqual(['21 SIGKILL']);
  });
});

describe('the scratch’s engine daemon, taken in one read', () => {
  const daemon = (extra = '') => `/opt/claude/versions/2.1.332 daemon run --origin transient HOME=/tmp/b2l.x/home CLAUDE_CONFIG_DIR=${CONFIG} SMINOS_HOME=${SMINOS}${extra}`;

  it('takes only a `daemon run` argv of the run’s marks naming the scratch configuration, with the start the same read gave', () => {
    const procs = [
      { pid: 20, start: 'A', line: `bash -c echo daemon run CLAUDE_CONFIG_DIR=${CONFIG} SMINOS_HOME=${SMINOS}` }, // the words, not its argv
      { pid: 21, start: 'A', line: '/opt/claude daemon run --origin transient CLAUDE_CONFIG_DIR=/home/someone/.claude' }, // the account's own
      { pid: 22, line: daemon() }, // no start read with it
      { pid: 23, start: 'Mon 10:00', line: daemon() },
    ];
    expect(scratchDaemon(procs, CONFIG, MARKS)).toEqual({ held: { pid: 23, identity: 'Mon 10:00', command: 'claude daemon run' }, line: daemon() });
    expect(scratchDaemon(procs.slice(0, 3), CONFIG, MARKS)).toBeNull();
  });
});
