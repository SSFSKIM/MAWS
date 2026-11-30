// The question sheet's C5, M4 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, §V): `engine.sheetOwed`,
// the spine's teller's table of what each session's sheet shows owed, told to the engine host whole and answered with
// the sessions whose owed keys are all in their Stop's hold.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { HostEmit, HostOn } from '@shared/host/runtime';
import { commands } from '@shared/ipc/schema';
import { MAIN_ONLY_COMMANDS } from '@shared/ipc/names';
import { gradeOf } from '@shared/ipc/grades';
import { validateCommandOutput } from '@shared/ipc/validate';
import { SHEET_OWED_MAX } from '@shared/maws/sheet-ring';
import { TESTED_ENGINE_VERSION } from './engine-compat';
import { registerEngineIpc, SHEET_DEADLINE_SHAPES } from './ipc';
import { MemorySessionStateStore } from './store/memory-session-state-store';

let userData: string;
beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'maws-ipc-sheet-'));
});
afterEach(async () => {
  await rm(userData, { recursive: true, force: true, maxRetries: 10 });
});

function engineHost(store: MemorySessionStateStore) {
  const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
  const on: HostOn = (name, handler) => void handlers.set(name, handler as (input: unknown) => Promise<unknown>);
  const emit: HostEmit = () => true;
  const binaryProbe = async () => ({ path: '/x/claude', testedVersion: TESTED_ENGINE_VERSION, version: TESTED_ENGINE_VERSION, ok: true, error: null });
  registerEngineIpc(on, emit, { userData, replayEnabled: true, binaryProbe, store });
  const tell = async (input: unknown) => {
    const checked = validateCommandOutput('engine.sheetOwed', await handlers.get('engine.sheetOwed')!(commands['engine.sheetOwed'].input.parse(input)));
    if (!checked.ok) throw new Error(`invalid output: ${checked.error.message}`);
    return checked.value;
  };
  return { handlers, tell };
}

describe('engine.sheetOwed', () => {
  it('is an internal engine-host command main alone calls, answered at once', () => {
    expect(commands['engine.sheetOwed'].owner).toBe('engine-host');
    expect(MAIN_ONLY_COMMANDS).toContain('engine.sheetOwed');
    expect(gradeOf('engine.sheetOwed')).toBe('internal');
    expect(SHEET_DEADLINE_SHAPES).toEqual({ 'engine.sheetOwed': 'immediate' });
    expect(engineHost(new MemorySessionStateStore()).handlers.has('engine.sheetOwed')).toBe(true);
  });

  it('answers the sessions whose owed keys, both lists, are all in the hold its state file kept', async () => {
    const store = new MemorySessionStateStore();
    await store.saveSheetHold('app-held' as AppSessionId, ['k-main-0001', 'k-rest-0001']);
    await store.saveSheetHold('app-part' as AppSessionId, ['k-main-0002']);
    const host = engineHost(store);
    const told = await host.tell({ sessions: [
      { appSessionId: 'app-held', main: ['k-main-0001'], rest: ['k-rest-0001'] },
      { appSessionId: 'app-part', main: ['k-main-0002'], rest: ['k-rest-0002'] }, // a rest key outside the hold
      { appSessionId: 'app-none', main: [], rest: [] }, // nothing owed is nothing held
    ] });
    expect(told).toEqual({ held: ['app-held'], unknown: [] });
    expect(await host.tell({ sessions: [] })).toEqual({ held: [], unknown: [] });
  });

  it('refuses a table past its bounds, an empty key and a field it does not know', () => {
    const input = commands['engine.sheetOwed'].input;
    const row = { appSessionId: 'app-a', main: ['k'], rest: [] };
    expect(input.safeParse({ sessions: [row] }).success).toBe(true);
    expect(input.safeParse({ sessions: [{ ...row, main: [''] }] }).success).toBe(false);
    expect(input.safeParse({ sessions: [{ ...row, main: ['k'.repeat(129)] }] }).success).toBe(false);
    expect(input.safeParse({ sessions: [{ ...row, rest: Array.from({ length: SHEET_OWED_MAX + 1 }, (_, i) => `k${i}`) }] }).success).toBe(false);
    expect(input.safeParse({ sessions: [{ ...row, ring: true }] }).success).toBe(false);
  });
});
