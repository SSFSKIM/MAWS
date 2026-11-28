// The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F4, F5, §R; A.h's launch): a
// resume of a session whose record holds a sheet is served with the engine's question tool, on a host that lists
// engine.questionSheet, and its stored set is not touched; a launch of the engine's question tool names the sheet's home.
import { describe, expect, it } from 'vitest';
import type { SessionId } from '@shared/graph/ids';
import { ENGINE_QUESTION_SHEET_CAPABILITY, PEER_CAPABILITIES } from '@shared/host/socket-protocol';
import { FULL_MAWS_TOOL_SET, type MawsToolSet } from '@shared/maws/tool-set';
import { sheetHomeFor, sheetOverride } from './served-set';
import type { Setup } from './setup-steps';

const ENGINE_ID = 'e0000000-0000-4000-8000-0000000000c5' as SessionId;
const PARTIAL: MawsToolSet = { artifacts: false, documents: false, dashboards: false, auxiliary: true, question: 'maws' };

// a Setup's three parts the override reads: the host's list, the sheet's facts (a record that holds or not, or a read that
// fails) and the log; each holds call is counted
function setup(opts: { holds?: boolean | Error; lists?: readonly string[]; sheet?: false } = {}) {
  const asked: SessionId[] = [];
  const logs: string[] = [];
  const s: Pick<Setup, 'hostLists' | 'sheet' | 'log'> = {
    hostLists: async (capability) => (opts.lists ?? PEER_CAPABILITIES.engineHost).includes(capability),
    sheet: opts.sheet === false ? null : {
      home: async () => '/tmp/maws-served-set-sminos',
      holds: async (id) => {
        asked.push(id);
        if (opts.holds instanceof Error) throw opts.holds;
        return opts.holds ?? false;
      },
    },
    log: (line) => void logs.push(line),
  };
  return { s, asked, logs };
}

describe('sheetOverride (F5)', () => {
  it('a record that holds a sheet: the set served is the stored one with the engine’s question tool, the stored set as it was', async () => {
    for (const stored of [FULL_MAWS_TOOL_SET, PARTIAL]) {
      const { s, asked, logs } = setup({ holds: true });
      const before = structuredClone(stored);
      expect(await sheetOverride(s, stored, ENGINE_ID)).toEqual({ ...stored, question: 'engine' });
      expect(stored).toEqual(before); // nothing written back
      expect(asked).toEqual([ENGINE_ID]); // the record is read once
      expect(logs).toHaveLength(1);
    }
  });

  it('a record with nothing in it, or none at all, leaves the stored tool, and says nothing', async () => {
    const { s, logs } = setup({ holds: false });
    expect(await sheetOverride(s, FULL_MAWS_TOOL_SET, ENGINE_ID)).toBe(FULL_MAWS_TOOL_SET);
    expect(logs).toEqual([]);
  });

  it('a record that cannot be read leaves the stored tool, logged', async () => {
    const { s, logs } = setup({ holds: new Error('unreadable') });
    expect(await sheetOverride(s, FULL_MAWS_TOOL_SET, ENGINE_ID)).toBe(FULL_MAWS_TOOL_SET);
    expect(logs).toEqual([expect.stringContaining('could not be read')]);
  });

  it('a host without engine.questionSheet: the stored tool, the record not read', async () => {
    const { s, asked } = setup({ holds: true, lists: PEER_CAPABILITIES.engineHost.filter((c) => c !== ENGINE_QUESTION_SHEET_CAPABILITY) });
    expect(await sheetOverride(s, FULL_MAWS_TOOL_SET, ENGINE_ID)).toBe(FULL_MAWS_TOOL_SET);
    expect(asked).toEqual([]);
  });

  it('no engine session (a fork’s new id, a record never launched), no sheet service, or a set already the engine’s: as given, nothing read', async () => {
    const one = setup({ holds: true });
    expect(await sheetOverride(one.s, FULL_MAWS_TOOL_SET, null)).toBe(FULL_MAWS_TOOL_SET);
    expect(one.asked).toEqual([]);
    expect(await sheetOverride(setup({ holds: true, sheet: false }).s, FULL_MAWS_TOOL_SET, ENGINE_ID)).toBe(FULL_MAWS_TOOL_SET);
    const engine = { ...PARTIAL, question: 'engine' as const };
    const two = setup({ holds: true });
    expect(await sheetOverride(two.s, engine, ENGINE_ID)).toBe(engine);
    expect(two.asked).toEqual([]);
  });
});

describe('sheetHomeFor (F4)', () => {
  it('names the sheet’s home for the engine’s question tool alone, and none where there is no home or no sheet service', async () => {
    const { s } = setup();
    expect(await sheetHomeFor(s, { ...FULL_MAWS_TOOL_SET, question: 'engine' })).toBe('/tmp/maws-served-set-sminos');
    expect(await sheetHomeFor(s, FULL_MAWS_TOOL_SET)).toBeNull();
    expect(await sheetHomeFor({ sheet: null }, { ...FULL_MAWS_TOOL_SET, question: 'engine' })).toBeNull();
    const refused = { sheet: { home: () => Promise.reject(new Error('the real home under a test runner')), holds: async () => false } };
    expect(await sheetHomeFor(refused, { ...FULL_MAWS_TOOL_SET, question: 'engine' })).toBeNull();
  });
});
