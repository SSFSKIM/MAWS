// The Task Board's live run's processes (test/support/board-live-lifecycle.ts; docs/doperpowers/plans/
// 2026-11-28-task-board-b2-local-page.md, M5's Decisions): what the teardown takes for the run's, how it ends a process
// and sees it exit, the sweep, and when the scratch may go, each failure path driven with a fake account of processes
// and a clock that moves only when the code under test sleeps.
import { describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { end, exited, killMarked, marked, parseScan, processOps, quiesce, removal, scratchDaemon, sweep, takeWoken, type ProcessOps } from './board-live-lifecycle';

const CONFIG = '/tmp/b2l.x/home/.claude';
const SMINOS = '/tmp/b2l.x/s';
const MARKS = [`CLAUDE_CONFIG_DIR=${CONFIG}`, `SMINOS_HOME=${SMINOS}`];

interface Fake {
  line: string;
  identity: string | null; // null: its start cannot be read
  onTerm?: 'exit' | 'stay';
  onKill?: 'exit' | 'stay';
  exitsAt?: number; // exits by itself once the fake's clock reaches this
  lineless?: boolean; // its environment cannot be read
}

/** An account of processes: each ends on the signals it is told to, a scan fails while `scanFails`, and time is the fake's. */
function account(procs: Record<number, Fake>, { scanFails = false } = {}) {
  let clock = 0;
  const signals: string[] = [];
  const running = new Map(Object.entries(procs).map(([pid, p]) => [Number(pid), { ...p }]));
  const fails = { scan: scanFails };
  const now = () => {
    for (const [pid, p] of running) if (p.exitsAt !== undefined && clock >= p.exitsAt) running.delete(pid);
    return running;
  };
  const ops: ProcessOps = {
    scan: () => (fails.scan ? null : [...now()].map(([pid, p]) => ({ pid, line: p.line, ...(p.identity !== null && { start: p.identity }) }))),
    line: (pid) => (now().get(pid)?.lineless ? null : (running.get(pid)?.line ?? null)),
    alive: (pid) => now().has(pid),
    identity: (pid) => (now().has(pid) ? running.get(pid)!.identity : null),
    signal: (pid, name) => {
      signals.push(`${pid} ${name}`);
      const p = running.get(pid);
      if (p && (name === 'SIGTERM' ? (p.onTerm ?? 'exit') : (p.onKill ?? 'exit')) === 'exit') running.delete(pid);
    },
    sleep: async (ms) => void (clock += ms),
    now: () => clock,
  };
  return { ops, signals, running, fails, reuse: (pid: number, p: Fake) => running.set(pid, p) };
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

  it('is let go only once its exit is seen: SIGTERM, then SIGKILL, then "running" when neither ends it', async () => {
    const polite = account({ 10: { line: ours(), identity: 'A' } });
    expect(await end(polite.ops, { pid: 10, identity: 'A', command: 'claude' })).toBe('exited');
    expect(polite.signals).toEqual(['10 SIGTERM']);

    const stubborn = account({ 10: { line: ours(), identity: 'A', onTerm: 'stay' } });
    expect(await end(stubborn.ops, { pid: 10, identity: 'A', command: 'claude' })).toBe('exited');
    expect(stubborn.signals).toEqual(['10 SIGTERM', '10 SIGKILL']);

    const stuck = account({ 10: { line: ours(), identity: 'A', onTerm: 'stay', onKill: 'stay' } });
    expect(await end(stuck.ops, { pid: 10, identity: 'A', command: 'claude' }, { termMs: 1_000, killMs: 1_000 })).toBe('running');
    expect(stuck.ops.now()).toBeLessThanOrEqual(2_200); // bounded
  });

  it('reads a pid held by a later process as the run’s one exited, and signals nothing to it', async () => {
    const { ops, signals, reuse } = account({});
    reuse(10, { line: 'vim notes.txt', identity: 'B' });
    expect(exited(ops, { pid: 10, identity: 'A', command: 'claude' })).toBe(true);
    expect(await end(ops, { pid: 10, identity: 'A', command: 'claude' })).toBe('exited');
    expect(signals).toEqual([]);
  });

  it('signals nothing while its start cannot be read, and does not let it go', async () => {
    const { ops, signals } = account({ 10: { line: ours(), identity: null } });
    expect(await end(ops, { pid: 10, identity: 'A', command: 'claude' }, { termMs: 500, killMs: 500 })).toBe('running');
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

  it('tells a failed scan from an empty one, and names what still runs', async () => {
    expect(await sweep(account({}, { scanFails: true }).ops, MARKS)).toEqual({ scanned: false, ended: [], left: [] });
    expect(await sweep(account({}).ops, MARKS)).toEqual({ scanned: true, ended: [], left: [] });
    const stuck = account({ 20: { line: ours(), identity: 'A', onTerm: 'stay', onKill: 'stay' } });
    expect(await sweep(stuck.ops, MARKS, { termMs: 500, killMs: 500 })).toEqual({ scanned: true, ended: [], left: ['20 claude'] });
  });

  it('kills every marked process at once when the cap is passed, and says when it could not look', () => {
    const { ops, signals } = account({ 20: { line: ours(), identity: 'A' }, 22: { line: 'zsh HOME=/home/someone', identity: 'C' } });
    expect(killMarked(ops, MARKS)).toEqual(['20 claude']);
    expect(signals).toEqual(['20 SIGKILL']);
    expect(killMarked(account({}, { scanFails: true }).ops, MARKS)).toBeNull();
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

  it('reads a marked process as a mark on its environment’s words, not on a prefix of one', () => {
    expect(marked(`x SMINOS_HOME=${SMINOS}`, MARKS)).toBe(true);
    expect(marked(`x SMINOS_HOME=${SMINOS}2 PATH=/bin`, MARKS)).toBe(false);
  });
});

describe('the held acts, released', () => {
  it('are waited for until they exit, a pid now another process’s counted as done', async () => {
    const act = `python3 sminos task act SMINOS_HOME=${SMINOS}`;
    const finishing = account({ 30: { line: act, identity: 'A', exitsAt: 1_000 }, 31: { line: 'unrelated', identity: 'Z' } });
    expect(await quiesce(finishing.ops, [30, 31], MARKS, 5_000)).toEqual([]);
    expect(finishing.ops.now()).toBeLessThan(5_000);
    const stuck = account({ 30: { line: act, identity: 'A' } });
    expect(await quiesce(stuck.ops, [30], MARKS, 5_000)).toEqual([30]);
    expect(stuck.ops.now()).toBeLessThanOrEqual(5_200);
  });

  it('waits for one whose environment cannot be read until its exit is seen, by the start it was first seen with', async () => {
    const unread = account({ 32: { line: 'x', identity: 'A', lineless: true, exitsAt: 2_000 } });
    expect(await quiesce(unread.ops, [32], MARKS, 5_000)).toEqual([]);
    expect(unread.ops.now()).toBeGreaterThanOrEqual(2_000);
    const stays = account({ 32: { line: 'x', identity: 'A', lineless: true } });
    expect(await quiesce(stays.ops, [32], MARKS, 5_000)).toEqual([32]);
    const reused = account({ 32: { line: 'x', identity: 'A', lineless: true } });
    const later = quiesce(reused.ops, [32], MARKS, 5_000); // held as 'A' at its first look
    reused.reuse(32, { line: 'x', identity: 'B', lineless: true }); // then another process takes the pid
    expect(await later).toEqual([]);
  });
});

describe('a process’s identity across an exec', () => {
  it('holds a released act that execs into the real command as the same process, until it exits', async () => {
    const act = account({ 30: { line: `sh sminos-board-barrier.sh task act SMINOS_HOME=${SMINOS}`, identity: 'Mon 10:00', exitsAt: 3_000 } });
    const waiting = quiesce(act.ops, [30], MARKS, 10_000);
    act.running.get(30)!.line = `python3 sminos task act SMINOS_HOME=${SMINOS}`; // the barrier's exec: same pid, same start
    expect(await waiting).toEqual([]);
    expect(act.ops.now()).toBeGreaterThanOrEqual(3_000); // seen to exit, not taken as gone at the exec
  });

  it('is the start time alone in the account’s own ps, which an exec leaves as it was', async () => {
    const child = spawn('/bin/sh', ['-c', 'sleep 0.4; exec sleep 30'], { stdio: 'ignore' });
    try {
      const pid = child.pid!;
      const before = processOps.identity(pid);
      const args = () => spawnSync('/bin/ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
      const was = args();
      for (const end = Date.now() + 5_000; args() === was && Date.now() < end; ) await new Promise((wake) => setTimeout(wake, 50));
      expect(args()).not.toBe(was); // the exec happened
      expect(before).not.toBeNull();
      expect(processOps.identity(pid)).toBe(before);
      expect(exited(processOps, { pid, identity: before!, command: 'sh' })).toBe(false);
    } finally {
      child.kill('SIGKILL');
    }
  });
});

describe('the scratch, removed', () => {
  it('only once the woken session is seen to exit and a sweep that scanned leaves nothing', () => {
    const clean = { scanned: true, ended: ['20 claude'], left: [] };
    expect(removal(clean, 'exited')).toEqual({ remove: true });
    expect(removal(clean, 'none')).toEqual({ remove: true });
    expect(removal(clean, 'running')).toMatchObject({ remove: false, why: expect.stringMatching(/exit was not seen/) });
    expect(removal(clean, 'foreign')).toMatchObject({ remove: false });
    expect(removal({ scanned: false, ended: [], left: [] }, 'exited')).toMatchObject({ remove: false, why: expect.stringMatching(/could not be scanned/) });
    expect(removal({ scanned: true, ended: [], left: ['21 tmux'] }, 'exited')).toMatchObject({ remove: false, why: expect.stringMatching(/21 tmux/) });
    expect(removal(clean, 'exited', false)).toMatchObject({ remove: false, why: expect.stringMatching(/did not settle/) });
    expect(removal(clean, 'exited', true, [30])).toMatchObject({ remove: false, why: expect.stringMatching(/acts released at the barrier was not seen: 30/) });
  });
});

describe('the scratch’s engine daemon, taken in one read', () => {
  const daemon = (extra = '') => `/opt/claude/versions/2.1.332 daemon run --origin transient HOME=/tmp/b2l.x/home CLAUDE_CONFIG_DIR=${CONFIG} SMINOS_HOME=${SMINOS}${extra}`;

  it('reads each process’s pid, start and line from one `ps` output, a space-padded day included', () => {
    const out = ['  501 Mon Nov 30 10:00:00 2026 /opt/claude daemon run X=1', '   7 Tue Dec  1 09:05:03 2026 sleep 30', ' 999 Mon Nov 30 10:00:00 2026 the rig itself', 'not a row'].join('\n');
    expect(parseScan(out, 999)).toEqual([
      { pid: 501, start: 'Mon Nov 30 10:00:00 2026', line: '/opt/claude daemon run X=1' },
      { pid: 7, start: 'Tue Dec  1 09:05:03 2026', line: 'sleep 30' },
    ]);
  });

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

  it('signals nothing once its pid holds another process between the read and the signal', async () => {
    const { ops, signals, reuse } = account({ 50: { line: daemon(), identity: 'Mon 10:00' } });
    const found = scratchDaemon(ops.scan()!, CONFIG, MARKS)!;
    expect(found.held).toMatchObject({ pid: 50, identity: 'Mon 10:00' });
    reuse(50, { line: 'Safari', identity: 'Mon 10:07', onTerm: 'stay', onKill: 'stay' }); // the daemon exited, its pid taken
    expect(await end(ops, found.held, { termMs: 1_000, killMs: 1_000 })).toBe('exited');
    expect(signals).toEqual([]);
  });
});
