// The live suite's own guards (C3 execution document, M6): the cost read from a journal and the ledger with its cap, and
// that no live engine starts without a scratch config home or with an inherited CLAUDE* variable. Runs in `pnpm test`
// (it spawns nothing).
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { JournalRow } from '@shared/wire/journal';
import type { LaunchPlan } from '../../../src/engine-host/launch';
import { assertConfigHomeSafe, journalCost, LiveLedger, liveSpec, withRawProcess } from './live';
import { LiveHost } from './live-host';

// Offline support tests must not run the installed engine's import-time version probe.
vi.mock('../../support/engine-pin', () => ({ ENGINE_BIN: '/unused/offline-engine', ENGINE_VERSION: '2.1.283' }));

const row = (seq: number, direction: JournalRow['direction'], frame: unknown): JournalRow => ({ seq, direction, at: '2026-09-28T10:00:00.000Z', frame });
const result = (costUsd: number, numTurns: number, parent: string | null = null) => ({ type: 'result', subtype: 'success', total_cost_usd: costUsd, num_turns: numTurns, parent_tool_use_id: parent });

describe('live suite bookkeeping', () => {
  it('a journal costs its last main-lane total_cost_usd (the engine reports it cumulatively) over its non-receipt turns', () => {
    const rows = [
      row(1, 'meta', { event: 'spawn' }),
      row(2, 'in', result(0.02, 1)),
      row(3, 'in', result(0.02, 0)), // a `!` echo receipt: no turn, no new cost
      row(4, 'in', result(0.9, 2, 'toolu_child')), // a child lane's figure is not the process's
      row(5, 'in', result(0.05, 3)),
      row(6, 'out', result(7, 1)), // never an out row
    ];
    expect(journalCost(rows)).toEqual({ costUsd: 0.05, turns: 2 });
    expect(journalCost([row(1, 'meta', { event: 'spawn' })])).toEqual({ costUsd: 0, turns: 0 });
  });

  it('a figure that drops (the fresh session `/clear` starts) opens a new cumulative segment: the journal costs the sum of the peaks', () => {
    // the live 3.20 journal: 0.2049 before /clear, the /clear receipt at 0, then 0.0372 in the cleared session
    const rows = [row(1, 'in', result(0.1452, 7)), row(2, 'in', result(0.2049, 5)), row(3, 'in', result(0, 0)), row(4, 'in', result(0.0372, 2))];
    expect(journalCost(rows).costUsd).toBeCloseTo(0.2421);
    expect(journalCost(rows).turns).toBe(3);
  });

  // E11 W-E (Decision Log 22): a test run inside a Claude session carries that session's CLAUDE* variables into the
  // login-shell capture; the live host starts its engines without them, CLAUDE_CONFIG_DIR its own. The launch is stopped
  // at its spawn, which the plan reaches with the environment the engine would get.
  it('the live host starts its engines without the CLAUDE* variables the captured environment inherited', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'maws-live-env-'));
    const plans: LaunchPlan[] = [];
    const host = new LiveHost({
      userData, configHome: userData,
      binaryProbe: async () => ({ ok: true, path: '/unused/offline-engine', version: '2.1.283', error: null }) as never,
      checkRelay: async () => ({ ok: true }) as never,
      captureEnv: async () => ({ PATH: '/usr/bin', HOME: homedir(), CLAUDE_CODE_PLUGIN_DIRS: '/owner/.claude/mods/prompt-autosave', CLAUDE_MODEL: 'opus', CLAUDE_CONFIG_DIR: '/owner/.claude' }),
      spawn: (plan) => {
        plans.push(plan);
        throw new Error('offline spawn boundary');
      },
    });
    try {
      await host.callRaw('session.launch', { spec: liveSpec('/tmp/maws-live-host', { subagentModel: null }) });
      await host.waitFor(() => plans[0], 'the spawn', 5_000);
      expect(plans[0]!.env).toMatchObject({ CLAUDE_CONFIG_DIR: userData, PATH: '/usr/bin' });
      expect(plans[0]!.env).not.toHaveProperty('CLAUDE_CODE_PLUGIN_DIRS');
      expect(plans[0]!.env).not.toHaveProperty('CLAUDE_MODEL');
    } finally {
      await host.shutdown().catch(() => {});
      rmSync(userData, { recursive: true, force: true, maxRetries: 10 });
    }
  });

  it('refuses even a non-persisting live host or raw process without an explicit scratch config home', async () => {
    vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
    try {
      expect(() => new LiveHost({ userData: '/unused' })).toThrow(/scratch CLAUDE_CONFIG_DIR/);
      await expect(withRawProcess({ userData: '/unused', scratch: () => '/unused' }, liveSpec('/unused'), async () => {})).rejects.toThrow(/scratch CLAUDE_CONFIG_DIR/);
      for (const configHome of ['', homedir(), join(homedir(), '.claude'), join(homedir(), '.claude', 'projects')]) {
        expect(() => assertConfigHomeSafe({ configHome, controls: [] })).toThrow(/scratch CLAUDE_CONFIG_DIR/);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('the ledger sums the run, prints the cost line, and refuses to go on past the cap', () => {
    const ledger = new LiveLedger(1);
    ledger.add('3.1', '/j/a.jsonl', [row(1, 'in', result(0.4, 1)), row(2, 'in', result(0.5, 2))]);
    ledger.add('3.9', '/j/b.jsonl', [row(1, 'in', result(0.25, 1))]);
    expect(ledger.total).toBeCloseTo(0.75);
    expect(ledger.summary()).toBe('live cost: total_cost_usd sum = $0.75 across 3 turns');
    expect(() => ledger.assertUnderCap()).not.toThrow();
    ledger.add('3.10', '/j/c.jsonl', [row(1, 'in', result(0.3, 1))]);
    expect(() => ledger.assertUnderCap()).toThrow(/live cost cap \$1\.00 reached: \$1\.05/);
  });
});
