// accountsViewModel over the committed ClaudeUsage fixture read by C7's own reader (C11 execution document, M5 pins,
// restated at the refresh pass against the fixture: `now` two minutes after its newest reading).
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UsageSnapshot } from '@shared/usage/types';
import { ClaudeUsageReader } from '../../../main/usage/claude-usage-reader';
import { accountsViewModel, automaticChoice, usagePill } from './model';

const FIXTURE = join(__dirname, '../../../../test/fixtures/claude-usage');
const NOW = Date.parse('2026-09-29T07:36:17Z');
const ACCOUNT = { one: '477e393c-5c1a-4413-a3e6-7f5d1ed72cc3', three: '2aca3c4b-1e77-4091-908b-d183f6b0f092', five: 'c07e5b82-c428-48ae-b904-9c1a4b26ec25' };

let scratch: string;
beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-accounts-model-'));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// The fixture as C7's reader answers it; `edit` rewrites a copy's accounts.json or pins.json first.
async function read(edit?: { accounts?: (a: Record<string, unknown>[]) => unknown; pins?: (p: Record<string, unknown>) => unknown }): Promise<UsageSnapshot> {
  const dir = mkdtempSync(join(scratch, 'copy-'));
  cpSync(FIXTURE, dir, { recursive: true });
  for (const [file, fn] of [['accounts.json', edit?.accounts], ['pins.json', edit?.pins]] as const) {
    if (!fn) continue;
    const path = join(dir, file);
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(path, JSON.stringify(fn(parsed) ?? parsed));
  }
  const reader = new ClaudeUsageReader({ dir, emit: () => {}, log: () => {}, now: () => NOW });
  try {
    return await reader.snapshot([]);
  } finally {
    reader.stop(); // closes the requests file the snapshot opened, rather than leaving it to the garbage collector
  }
}

const emails = (m: ReturnType<typeof accountsViewModel>) => m.rows.map((r) => r.email);

describe('accountsViewModel marks the drain target and states why', () => {
  it('manual when pins.json says so; the relay\'s choice, with no reason, when MAWS\'s re-run disagrees', async () => {
    const manual = accountsViewModel(await read({ pins: (p) => ({ ...p, drainTargetIsManual: true }) }), null, NOW);
    expect(manual.rows[0]).toMatchObject({ uuid: ACCOUNT.three, routingWhy: 'manual' });
    const other = accountsViewModel(await read({ pins: (p) => ({ ...p, drainTarget: ACCOUNT.one }) }), null, NOW);
    expect(other.rows[0]).toMatchObject({ email: '1@example.test', role: 'routing', routingWhy: 'relay_choice' });
  });

  it('an account needing reauthentication is dimmed state, sorts last, and never takes the routing mark', async () => {
    const snapshot = await read({ accounts: (a) => a.map((x) => (x.email === '5@example.test' ? { ...x, needsReauthentication: true } : x)) });
    const model = accountsViewModel(snapshot, null, NOW);
    expect(emails(model)).toEqual(['3@example.test', '4@example.test', '1@example.test', '2@example.test', '5@example.test']);
    expect(model.rows.at(-1)).toMatchObject({ state: 'needs_reauth', role: 'other' });
    expect(model.rows[0]).toMatchObject({ email: '3@example.test', routingWhy: 'weekly_resets_soonest' });
  });
});

describe('automaticChoice re-runs the relay\'s order', () => {
  it('an account at 100 % is rejected; ties on the weekly reset keep the incumbent, then the lower 5-hour percent', async () => {
    const { accounts } = await read();
    expect(automaticChoice(accounts, ACCOUNT.three, NOW)).toBe(ACCOUNT.three);
    // Without 3@, 4@ (5h at 100 %, weekly 10-02) is rejected, so the next earliest weekly reset is 5@'s 10-03.
    expect(automaticChoice(accounts.filter((a) => a.uuid !== ACCOUNT.three), null, NOW)).toBe(ACCOUNT.five);
    const week = accounts.find((a) => a.uuid === ACCOUNT.three)!.windows.sevenDay!;
    const tied = accounts.map((a) => (a.uuid === ACCOUNT.one ? { ...a, windows: { ...a.windows, sevenDay: week } } : a));
    expect(automaticChoice(tied, ACCOUNT.one, NOW)).toBe(ACCOUNT.one); // the incumbent keeps a tie
    expect(automaticChoice(tied, null, NOW)).toBe(ACCOUNT.three); // else the lower 5-hour percent: 53 against 77
  });
});

// W6 start: the top bar's pill and the rest of the copy of ClaudeUsage's panel (E1)
describe('the usage pill and popover model (W6)', () => {
  it("the pill is the routing account's most binding percent in its worst severity", async () => {
    const model = accountsViewModel(await read(), null, NOW);
    expect(usagePill(model)).toEqual({ percent: 82, severity: 'warning', dimmed: false, account: '3@example.test', limit: 'Fable' });
    expect(model.rows.find((r) => r.email === '4@example.test')!.limits[0]).toMatchObject({ percent: 100, severity: 'critical' });
    // the drain target needing reauthentication dims the pill; with no drain target the panel's first account shows
    const reauth = await read({ accounts: (a) => a.map((x) => (x.email === '3@example.test' ? { ...x, needsReauthentication: true } : x)) });
    expect(usagePill(accountsViewModel(reauth, null, NOW))).toMatchObject({ percent: 82, dimmed: true });
    const none = await read({ pins: (p) => ({ ...p, drainTarget: null }) });
    expect(usagePill(accountsViewModel(none, null, NOW))).toMatchObject({ account: '4@example.test', percent: 100, severity: 'critical' });
  });
});
// W6 end
