// The live specs' engine cap (P2-F W-T, the tracker's P2-A live-harness row; e2e/support/live-budget.ts): with
// MAWS_LIVE_MAX_USD unset a spec launches the engine as before; with it set, through a forwarding script that adds
// `--max-budget-usd <what the run's cap leaves>` to every session process and passes everything else through.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cappedEngine, liveMaxUsd, spentUnder } from '../../e2e/support/live-budget';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function scratch(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-live-budget-')));
  roots.push(root);
  return root;
}
// A stand-in for the installed engine: prints the arguments it was given, one per line.
function fakeEngine(root: string): string {
  const path = join(root, 'claude-real');
  writeFileSync(path, '#!/bin/sh\nfor a in "$@"; do echo "$a"; done\n', { mode: 0o755 });
  return path;
}
const argsOf = (bin: string, args: string[]) => execFileSync(bin, args, { encoding: 'utf8' }).trim().split('\n');

describe('liveMaxUsd', () => {
  it('refuses a value it cannot cap a run with, rather than running uncapped', () => {
    for (const value of ['', '0', '-0.1', '1.5', 'abc']) expect(() => liveMaxUsd({ MAWS_LIVE_MAX_USD: value })).toThrow(/MAWS_LIVE_MAX_USD/);
  });
});

describe('cappedEngine', () => {
  it('with a cap, adds --max-budget-usd with what the cap leaves to a session process and nothing to any other', async () => {
    const root = scratch();
    const real = fakeEngine(root);
    const engine = await cappedEngine({ root, real, cap: 0.2 });
    expect(engine.bin).not.toBe(real);
    expect(engine.bin.startsWith(`${root}/`)).toBe(true);
    expect(statSync(engine.bin).mode & 0o111).not.toBe(0);
    expect(engine.budget(0)).toBeCloseTo(0.2);
    expect(argsOf(engine.bin, ['-p', '--input-format', 'stream-json', '--model', 'haiku'])).toEqual(['--max-budget-usd', '0.2000', '-p', '--input-format', 'stream-json', '--model', 'haiku']);
    expect(argsOf(engine.bin, ['--version'])).toEqual(['--version']);
    expect(argsOf(engine.bin, ['plugin', 'list', '--json'])).toEqual(['plugin', 'list', '--json']);
    expect(engine.budget(0.12)).toBeCloseTo(0.08);
    expect(argsOf(engine.bin, ['--input-format', 'stream-json'])).toEqual(['--max-budget-usd', '0.0800', '--input-format', 'stream-json']);
  });

  it('refuses a launch when less than US$0.05 of the cap is left', async () => {
    const root = scratch();
    const engine = await cappedEngine({ root, real: fakeEngine(root), cap: 0.2 });
    expect(() => engine.budget(0.16)).toThrow(/not run \(budget\): US\$0\.0400 left of US\$0\.2/);
  });
});

describe('spentUnder', () => {
  // One launch's journal as the host writes it: the spawn row (resuming `resume` or fresh), a main result per cumulative
  // figure, then the exit row (clean unless given; none for a launch whose exit was never journaled; at `exitMinute`
  // when given, else just after its other rows).
  interface Launch { id: string; minute: number; resume?: string; costs: number[]; exit?: { code: number | null; signal: string | null } | null; exitMinute?: number }
  function writeSession(userData: string, appId: string, launches: Launch[]): void {
    const dir = join(userData, 'engine-host', 'journal', appId);
    mkdirSync(dir, { recursive: true });
    for (const { id, minute, resume, costs, exit = { code: 0, signal: null }, exitMinute } of launches) {
      const at = (m: number, k: number) => new Date(Date.UTC(2026, 9, 21, 10, m, k)).toISOString();
      const frames = [
        { direction: 'meta', frame: { event: 'spawn', launchId: id, args: ['-p', '--input-format', 'stream-json', ...(resume ? ['--resume', resume] : [])] } },
        ...costs.map((cost) => ({ direction: 'in', frame: { type: 'result', subtype: 'success', parent_tool_use_id: null, total_cost_usd: cost, num_turns: 1 } })),
        ...(exit ? [{ direction: 'meta', frame: { event: 'exit', ...exit, reason: exit.signal ? 'crash' : 'stop' } }] : []),
      ].map((row, i) => JSON.stringify({ seq: i + 1, at: (row.frame as { event?: string }).event === 'exit' && exitMinute !== undefined ? at(exitMinute, 0) : at(minute, i), ...row }));
      writeFileSync(join(dir, `${id}.jsonl`), `${frames.join('\n')}\n`);
    }
  }

  it('counts each launch whole where the restored figure is unknown: a fresh launch, or one after an exit not seen clean', () => {
    const pair = (first: Partial<Launch>, second: Partial<Launch>) => {
      const userData = scratch();
      writeSession(userData, 'app-1', [{ id: 'L1', minute: 0, costs: [0.0017], ...first }, { id: 'L2', minute: 5, resume: 'engine-1', costs: [0.0042], ...second }]);
      return spentUnder(userData);
    };
    expect(pair({ exit: { code: null, signal: 'SIGKILL' } }, {})).toBeCloseTo(0.0059, 10); // no cost-state written at a kill
    expect(pair({ exit: null }, {})).toBeCloseTo(0.0059, 10); // the exit never journaled (the host gone with it)
    expect(pair({ exit: { code: 1, signal: null } }, {})).toBeCloseTo(0.0059, 10);
    expect(pair({}, { resume: undefined, costs: [0.003] })).toBeCloseTo(0.0047, 10); // fresh: its figure starts at 0
    // two host lifetimes over one profile: the resume spawned while the launch before still ran (the engine allows a
    // concurrent resume, pass2/resume-live-second.jsonl), so it restored nothing of that launch's later spend
    expect(pair({ costs: [0.02], exitMinute: 9 }, { costs: [0.03] })).toBeCloseTo(0.05, 10);
    expect(pair({ costs: [0.02], exitMinute: 4 }, { costs: [0.03] })).toBeCloseTo(0.03, 10); // exited before it: continued
    // the overlap beyond the adjacent pair: B ran inside A's lifetime and exited first, so the cost-state on disk when C
    // resumed was A's (US$0.02, C reaching US$0.04): US$0.07 spent, and C must not continue B, the launch before it
    const overlapped = scratch();
    writeSession(overlapped, 'app-1', [
      { id: 'A', minute: 0, costs: [0.02], exitMinute: 9 },
      { id: 'B', minute: 5, resume: 'engine-1', costs: [0.03], exitMinute: 6 },
      { id: 'C', minute: 10, resume: 'engine-1', costs: [0.04] },
    ]);
    expect(spentUnder(overlapped)).toBeCloseTo(0.02 + 0.03 + 0.04, 10);
    // the launch just before decides: an earlier launch's clean exit does not vouch for a later one's
    const userData = scratch();
    writeSession(userData, 'app-1', [
      { id: 'L1', minute: 0, costs: [0.0017] },
      { id: 'L2', minute: 5, resume: 'engine-1', costs: [0.0042], exit: null },
      { id: 'L3', minute: 9, resume: 'engine-1', costs: [0.005] }, // restored L1's stale US$0.0017, spent its own US$0.0033
    ]);
    expect(spentUnder(userData)).toBeCloseTo(0.0042 + 0.005, 10);
  });
});
