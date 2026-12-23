// The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F4, F5, §R; A.h's launch): a
// resume of a session whose record holds a sheet is served with the engine's question tool, on a host that lists
// engine.questionSheet, and its stored set is not touched; a launch of the engine's question tool names the sheet's home.
// C7's flip: a stored `maws` is served as the engine's, after an older host's check; the C5 and C8 cases run under the
// e2e seam that serves it as before (SERVE_ASK), and the flip's own cases under no seam.
import { describe, expect, it } from 'vitest';
import type { SessionId } from '@shared/graph/ids';
import { ENGINE_MAWS_TOOLS_CAPABILITY, ENGINE_QUESTION_SHEET_CAPABILITY, PEER_CAPABILITIES } from '@shared/host/socket-protocol';
import { FULL_MAWS_TOOL_SET, type MawsToolSet } from '@shared/maws/tool-set';
import type { SheetModel, SheetRecordRead } from '@shared/sheet/model';
import type { TranscriptSummary } from '@shared/wire/store';
import type { Continuation } from '../index/sessions';
import { MAWS_TOOLS_UNSUPPORTED, resumeSheetLaunch, servedSet, sheetHomeFor, sheetOverride } from './served-set';
import type { Setup } from './setup-steps';

const ENGINE_ID = 'e0000000-0000-4000-8000-0000000000c5' as SessionId;
const PARTIAL: MawsToolSet = { artifacts: false, documents: false, dashboards: false, auxiliary: true, question: 'maws' };

// a Setup's three parts the override reads: the host's list, the sheet's facts (a read of the record, as the service
// answers it, or a read that fails) and the log; each read is counted
const EMPTY: SheetModel = { v: 1, session: ENGINE_ID, seq: 3, open: [], hidden: [], sent: [], pending: [], closed: {} };
const HOLDING = { ...EMPTY, pending: [{ id: 'q1', key: 'k-answer-1' }] } as unknown as SheetModel;
// C8: what the index holds of the session's transcript (`summary`, its continuation fields alone) and an edge from it,
// joined or set apart, as `anyContinuationFrom` answers it (`edge`), for the predecessor the record cannot name yet
type Moved = { summary?: Pick<TranscriptSummary, 'continuedIn' | 'continuedAt' | 'continuedThenWrote'> | null; edge?: Pick<Continuation, 'to' | 'state'> | null };
// C7: the e2e seam that serves a stored `maws` as `ask`, as before the flip
const SERVE_ASK = { MAWS_E2E: '1', MAWS_E2E_SERVE_ASK: '1' };
function setup(opts: { holds?: boolean | SheetRecordRead | Error; lists?: readonly string[]; sheet?: false; moved?: Moved; env?: Record<string, string> } = {}) {
  const asked: SessionId[] = [];
  const logs: string[] = [];
  const s: Pick<Setup, 'hostLists' | 'sheet' | 'log' | 'env'> & { sessions: Pick<Setup['sessions'], 'summaryOfTranscript' | 'anyContinuationFrom'> } = {
    env: opts.env ?? SERVE_ASK,
    sessions: {
      summaryOfTranscript: (id) => (opts.moved?.summary ? ({ sessionId: id, ...opts.moved.summary } as TranscriptSummary) : null),
      anyContinuationFrom: (from) => (opts.moved?.edge ? ({ from, ...opts.moved.edge } as Continuation) : null),
    },
    hostLists: async (capability) => (opts.lists ?? PEER_CAPABILITIES.engineHost).includes(capability),
    sheet: opts.sheet === false ? null : {
      home: async () => '/tmp/maws-served-set-sminos',
      read: async (id) => {
        asked.push(id);
        if (opts.holds instanceof Error) throw opts.holds;
        if (typeof opts.holds === 'object') return opts.holds;
        return { status: 'ok', model: opts.holds === true ? HOLDING : EMPTY };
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
      expect(await sheetOverride(s, stored, ENGINE_ID)).toEqual({ set: { ...stored, question: 'engine' }, proof: true });
      expect(stored).toEqual(before); // nothing written back
      expect(asked).toEqual([ENGINE_ID]); // the record is read once
      expect(logs).toHaveLength(1);
    }
  });

  it('a record with nothing in it, or none at all, leaves the stored tool, and says nothing', async () => {
    for (const holds of [false, { status: 'none' } as const]) {
      const { s, logs } = setup({ holds });
      expect(await sheetOverride(s, FULL_MAWS_TOOL_SET, ENGINE_ID)).toEqual({ set: FULL_MAWS_TOOL_SET, proof: true });
      expect(logs).toEqual([]);
    }
  });

  it('a record read as busy leaves the stored tool, logged, whatever the last verified model held', async () => {
    const { s, logs } = setup({ holds: { status: 'busy' } });
    expect(await sheetOverride(s, FULL_MAWS_TOOL_SET, ENGINE_ID)).toEqual({ set: FULL_MAWS_TOOL_SET, proof: true });
    expect(logs).toEqual([expect.stringContaining('busy')]);
  });

  it('a record this build cannot read leaves the stored tool, logged with why', async () => {
    const { s, logs } = setup({ holds: { status: 'unreadable', why: 'The record’s state is of a version this build does not read.' } });
    expect(await sheetOverride(s, FULL_MAWS_TOOL_SET, ENGINE_ID)).toEqual({ set: FULL_MAWS_TOOL_SET, proof: true });
    expect(logs).toEqual([expect.stringContaining('a version this build does not read')]);
  });

  it('a read that fails leaves the stored tool, logged', async () => {
    const { s, logs } = setup({ holds: new Error('unreadable') });
    expect(await sheetOverride(s, FULL_MAWS_TOOL_SET, ENGINE_ID)).toEqual({ set: FULL_MAWS_TOOL_SET, proof: true });
    expect(logs).toEqual([expect.stringContaining('could not be read')]);
  });

  it('a host without engine.questionSheet: the stored tool, the record not read', async () => {
    const { s, asked } = setup({ holds: true, lists: PEER_CAPABILITIES.engineHost.filter((c) => c !== ENGINE_QUESTION_SHEET_CAPABILITY) });
    expect(await sheetOverride(s, FULL_MAWS_TOOL_SET, ENGINE_ID)).toEqual({ set: FULL_MAWS_TOOL_SET, proof: true });
    expect(asked).toEqual([]);
  });

  it('no engine session (a fork’s new id, a record never launched) or no sheet service: as given, nothing read; a set already the engine’s: as given', async () => {
    const one = setup({ holds: true });
    expect(await sheetOverride(one.s, FULL_MAWS_TOOL_SET, null)).toEqual({ set: FULL_MAWS_TOOL_SET, proof: true });
    expect(one.asked).toEqual([]);
    expect(await sheetOverride(setup({ holds: true, sheet: false }).s, FULL_MAWS_TOOL_SET, ENGINE_ID)).toEqual({ set: FULL_MAWS_TOOL_SET, proof: true });
    const engine = { ...PARTIAL, question: 'engine' as const };
    const two = setup({ holds: true });
    expect(await sheetOverride(two.s, engine, ENGINE_ID)).toEqual({ set: engine, proof: true });
    expect(two.asked, 'read for its role alone (C8)').toEqual([ENGINE_ID]);
  });

  // The question sheet's C8 (N3, N22): a session the record names a predecessor is launched with no proof of the sheet,
  // its stored tool as it is, whatever the record holds: `ask` for a stored `maws`, the engine's built-in for a Default.
  it('a predecessor: its stored set, a stored maws and a stored Default alike, and no proof, logged with the session that keeps its conversation', async () => {
    const KEEPER = 'e0000000-0000-4000-8000-0000000000c8';
    for (const stored of [FULL_MAWS_TOOL_SET, PARTIAL, { ...PARTIAL, question: 'engine' as const }]) {
      const { s, asked, logs } = setup({ holds: { status: 'predecessor', keeper: KEEPER } });
      expect(await sheetOverride(s, stored, ENGINE_ID)).toEqual({ set: stored, proof: false });
      expect(asked).toEqual([ENGINE_ID]);
      expect(logs).toEqual([expect.stringContaining(`kept by ${KEEPER}`)]);
    }
  });
});

// C8 (N3, N14, N22), at the resume: the set it launches and whether it names the sminos home (the proof), for a stored
// `maws` (its tool `ask`) and a stored Default (the engine's built-in), for a session X whose transcript ends in a row
// naming Y before any successor adopted its record (the record still names X its keeper, and holds an answer), and after
// one did (the record names X a predecessor); and, against them, the same X with no move.
describe('a resume of a session whose conversation went on in another (C8)', () => {
  const SUCCESSOR = 'e0000000-0000-4000-8000-0000000000c9' as SessionId;
  const DEFAULT: MawsToolSet = { ...FULL_MAWS_TOOL_SET, question: 'engine' };
  const before: Moved = { summary: { continuedIn: SUCCESSOR, continuedAt: 1_000, continuedThenWrote: false } };
  const launch = async (stored: MawsToolSet, opts: Parameters<typeof setup>[0]) => {
    const { s, logs } = setup(opts);
    const served = await resumeSheetLaunch(s, stored, ENGINE_ID);
    if ('refused' in served) throw new Error(served.refused);
    return { tool: served.set.question, proof: served.sminosHome !== null, logs };
  };

  it('before adoption, by the index’s evidence of the row: the stored tool and no proof, for a stored maws and a stored Default', async () => {
    for (const [stored, tool] of [[FULL_MAWS_TOOL_SET, 'maws'], [DEFAULT, 'engine']] as const) {
      const { tool: launched, proof, logs } = await launch(stored, { holds: true, moved: before });
      expect({ tool: launched, proof }, tool).toEqual({ tool, proof: false });
      expect(logs).toEqual([expect.stringContaining(`went on in ${SUCCESSOR}`)]);
    }
  });

  it('before adoption, with no row of X described any more but the index’s joined edge from it: the same', async () => {
    for (const [stored, tool] of [[FULL_MAWS_TOOL_SET, 'maws'], [DEFAULT, 'engine']] as const) {
      expect(await launch(stored, { holds: true, moved: { edge: { to: SUCCESSOR, state: 'joined' } } }).then(({ tool: t, proof }) => ({ tool: t, proof })), tool).toEqual({ tool, proof: false });
    }
  });

  it('after adoption, by the record’s role alone (the index holding nothing of the row): the same', async () => {
    for (const [stored, tool] of [[FULL_MAWS_TOOL_SET, 'maws'], [DEFAULT, 'engine']] as const) {
      const { tool: launched, proof, logs } = await launch(stored, { holds: { status: 'predecessor', keeper: SUCCESSOR } });
      expect({ tool: launched, proof }, tool).toEqual({ tool, proof: false });
      expect(logs).toEqual([expect.stringContaining(`kept by ${SUCCESSOR}`)]);
    }
  });

  // N2: the sheet has no turn bound, so X running and writing again after its row, before any adoption, is still X
  it('before adoption, a row X wrote turns after, and a row the summary’s window lost but the index’s edge names, set apart or not: the same', async () => {
    const after: Moved[] = [
      { summary: { continuedIn: SUCCESSOR, continuedAt: 1_000, continuedThenWrote: true } },
      { summary: {}, edge: { to: SUCCESSOR, state: 'joined' } },
      { edge: { to: SUCCESSOR, state: 'apart' } },
      { summary: {}, edge: { to: SUCCESSOR, state: 'apart' } }, // X wrote enough to be set apart and to push its row out of the window
    ];
    for (const moved of after) {
      for (const [stored, tool] of [[FULL_MAWS_TOOL_SET, 'maws'], [DEFAULT, 'engine']] as const) {
        const { tool: launched, proof } = await launch(stored, { holds: true, moved });
        expect({ tool: launched, proof }, JSON.stringify({ moved, tool })).toEqual({ tool, proof: false });
      }
    }
  });

  it('with no row naming another session, by the summary or an edge: a sheet that holds an answer is launched with the engine’s tool and the proof', async () => {
    for (const moved of [undefined, { summary: {} }]) {
      for (const stored of [FULL_MAWS_TOOL_SET, DEFAULT]) {
        const { tool, proof } = await launch(stored, { holds: true, ...(moved && { moved }) });
        expect({ tool, proof }, JSON.stringify({ moved, stored: stored.question })).toEqual({ tool: 'engine', proof: true });
      }
    }
  });
});

describe('sheetHomeFor (F4)', () => {
  const ENGINE = { ...FULL_MAWS_TOOL_SET, question: 'engine' } as const;
  const lists = (capabilities: readonly string[], asked: string[] = []) => async (capability: string) => (asked.push(capability), capabilities.includes(capability));

  it('names the sheet’s home for the engine’s question tool on a host that lists engine.questionSheet, and none where there is no home or no sheet service', async () => {
    const { s } = setup();
    expect(await sheetHomeFor(s, ENGINE)).toBe('/tmp/maws-served-set-sminos');
    expect(await sheetHomeFor({ ...s, sheet: null }, ENGINE)).toBeNull();
    const refused = { ...s, sheet: { home: () => Promise.reject(new Error('the real home under a test runner')), read: async () => ({ status: 'none' }) as const } };
    expect(await sheetHomeFor(refused, ENGINE)).toBeNull();
  });

  it('names none on a host without engine.questionSheet, the home there and the launch Default (F3, F40: as today)', async () => {
    const { s } = setup();
    const older = { ...s, hostLists: lists(PEER_CAPABILITIES.engineHost.filter((c) => c !== ENGINE_QUESTION_SHEET_CAPABILITY)) };
    expect(await older.sheet!.home()).toBe('/tmp/maws-served-set-sminos');
    expect(await sheetHomeFor(older, ENGINE)).toBeNull();
  });

  it('asks the host nothing for a launch of MAWS’s ask', async () => {
    const { s } = setup();
    const asked: string[] = [];
    expect(await sheetHomeFor({ ...s, hostLists: lists(PEER_CAPABILITIES.engineHost, asked) }, FULL_MAWS_TOOL_SET)).toBeNull();
    expect(asked).toEqual([]);
  });
});

// C7, the flip (the composite's C7 and §9; the owner's ruling of 2026-12-04 on a resume): a stored or seeded `maws` is
// served as the engine's, for a new session and a kept set alike, after an older host's check and never written back.
describe('the flip (C7)', () => {
  const NO_SEAM = {};
  const DEFAULT: MawsToolSet = { ...FULL_MAWS_TOOL_SET, question: 'engine' };
  const OLDER = PEER_CAPABILITIES.engineHost.filter((c) => c !== ENGINE_MAWS_TOOLS_CAPABILITY && c !== ENGINE_QUESTION_SHEET_CAPABILITY);

  it('a new session and a kept set whose question tool is maws are served the engine’s, every other group as given; a Default as given', async () => {
    const { s } = setup({ env: NO_SEAM });
    for (const kind of ['new', 'kept'] as const) {
      for (const set of [FULL_MAWS_TOOL_SET, PARTIAL]) {
        const before = structuredClone(set);
        expect(await servedSet(s, { kind, set }), `${kind} ${JSON.stringify(set)}`).toEqual({ set: { ...set, question: 'engine' } });
        expect(set, 'nothing written back').toEqual(before);
      }
      expect(await servedSet(s, { kind, set: DEFAULT })).toEqual({ set: DEFAULT });
    }
  });

  it('under the e2e seam alone a stored maws is served as before; MAWS_E2E_SERVE_ASK outside an e2e run is no seam', async () => {
    expect(await servedSet(setup({ env: SERVE_ASK }).s, { kind: 'new', set: FULL_MAWS_TOOL_SET })).toEqual({ set: FULL_MAWS_TOOL_SET });
    expect(await servedSet(setup({ env: SERVE_ASK }).s, { kind: 'kept', set: PARTIAL })).toEqual({ set: PARTIAL });
    expect(await servedSet(setup({ env: { MAWS_E2E_SERVE_ASK: '1' } }).s, { kind: 'kept', set: FULL_MAWS_TOOL_SET })).toEqual({ set: DEFAULT });
  });

  it('a host without engine.mawsTools: the full set as before, a new session’s whatever it wanted; a kept set that is not full refused, before any rewrite', async () => {
    const { s } = setup({ env: NO_SEAM, lists: OLDER });
    expect(await servedSet(s, { kind: 'kept', set: FULL_MAWS_TOOL_SET }), 'a session from before the flip still resumes there').toEqual({ set: FULL_MAWS_TOOL_SET });
    for (const set of [FULL_MAWS_TOOL_SET, PARTIAL, DEFAULT]) expect(await servedSet(s, { kind: 'new', set })).toEqual({ set: FULL_MAWS_TOOL_SET });
    for (const set of [PARTIAL, DEFAULT]) expect(await servedSet(s, { kind: 'kept', set })).toEqual({ refused: MAWS_TOOLS_UNSUPPORTED });
  });

  it('a resume of a session served ask before the flip: the engine’s tool and the sheet’s home, its record read for its role alone, nothing said of its stored tool', async () => {
    for (const holds of [false, true]) {
      const { s, asked, logs } = setup({ env: NO_SEAM, holds });
      expect(await resumeSheetLaunch(s, FULL_MAWS_TOOL_SET, ENGINE_ID)).toEqual({ set: DEFAULT, sminosHome: '/tmp/maws-served-set-sminos' });
      expect(asked).toEqual([ENGINE_ID]);
      expect(logs).toEqual([]);
    }
  });

  it('a predecessor with a stored maws: the engine’s built-in, no proof (the composite’s C7: no ask, no sheet)', async () => {
    const { s } = setup({ env: NO_SEAM, holds: { status: 'predecessor', keeper: 'e0000000-0000-4000-8000-0000000000c8' } });
    expect(await resumeSheetLaunch(s, FULL_MAWS_TOOL_SET, ENGINE_ID)).toEqual({ set: DEFAULT, sminosHome: null });
    expect(await resumeSheetLaunch(setup({ env: NO_SEAM, moved: { edge: { to: 'e0000000-0000-4000-8000-0000000000c9' as SessionId, state: 'joined' } } }).s, PARTIAL, ENGINE_ID)).toEqual({ set: { ...PARTIAL, question: 'engine' }, sminosHome: null });
  });

  it('a resume on a host without engine.mawsTools: a stored full set served as before, with no home; a stored set not full refused', async () => {
    expect(await resumeSheetLaunch(setup({ env: NO_SEAM, lists: OLDER }).s, FULL_MAWS_TOOL_SET, ENGINE_ID)).toEqual({ set: FULL_MAWS_TOOL_SET, sminosHome: null });
    expect(await resumeSheetLaunch(setup({ env: NO_SEAM, lists: OLDER }).s, PARTIAL, ENGINE_ID)).toEqual({ refused: MAWS_TOOLS_UNSUPPORTED });
  });
});
