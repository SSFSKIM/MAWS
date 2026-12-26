// The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F4, F5, §R; A.h's launch): a
// resume of a session whose record holds a sheet is served with the engine's question tool, on a host that lists
// engine.questionSheet, and its stored set is not touched; a launch of the engine's question tool names the sheet's home.
// C7's flip: a new conversation's `maws` is served as the engine's, after an older host's check, and a kept one as it is.
import { describe, expect, it } from 'vitest';
import type { SessionId } from '@shared/graph/ids';
import { ENGINE_MAWS_TOOLS_CAPABILITY, ENGINE_QUESTION_SHEET_CAPABILITY, PEER_CAPABILITIES } from '@shared/host/socket-protocol';
import { FULL_MAWS_TOOL_SET, type MawsToolSet } from '@shared/maws/tool-set';
import type { SheetModel, SheetRecordRead } from '@shared/sheet/model';
import type { TranscriptSummary } from '@shared/wire/store';
import type { Continuation } from '../index/sessions';
import { MAWS_TOOLS_UNSUPPORTED, resumeSheetLaunch, servedSet, sheetHomeFor, sheetOverride, wantedOf } from './served-set';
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
function setup(opts: { holds?: boolean | SheetRecordRead | Error; lists?: readonly string[]; moved?: Moved } = {}) {
  const asked: SessionId[] = [];
  const logs: string[] = [];
  const s: Pick<Setup, 'hostLists' | 'sheet' | 'log' | 'env'> & { sessions: Pick<Setup['sessions'], 'summaryOfTranscript' | 'anyContinuationFrom'> } = {
    env: {},
    sessions: {
      summaryOfTranscript: (id) => (opts.moved?.summary ? ({ sessionId: id, ...opts.moved.summary } as TranscriptSummary) : null),
      anyContinuationFrom: (from) => (opts.moved?.edge ? ({ from, ...opts.moved.edge } as Continuation) : null),
    },
    hostLists: async (capability) => (opts.lists ?? PEER_CAPABILITIES.engineHost).includes(capability),
    sheet: {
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
    const served = await resumeSheetLaunch(s, { kind: 'kept', set: stored }, ENGINE_ID);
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
  const lists = (capabilities: readonly string[]) => async (capability: string) => capabilities.includes(capability);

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
});

// C7, the flip (the composite's C7 and §9; the owner's word of 2026-12-24): a new conversation's `maws` is served as the
// engine's, after an older host's check; one MAWS launched before keeps its tool, so its prompt is not rendered anew.
describe('the flip (C7)', () => {
  const DEFAULT: MawsToolSet = { ...FULL_MAWS_TOOL_SET, question: 'engine' };
  const OLDER = PEER_CAPABILITIES.engineHost.filter((c) => c !== ENGINE_MAWS_TOOLS_CAPABILITY && c !== ENGINE_QUESTION_SHEET_CAPABILITY);

  it('a host without engine.mawsTools: the full set as before, a new session’s whatever it wanted; a kept set that is not full refused', async () => {
    const { s } = setup({ lists: OLDER });
    expect(await servedSet(s, { kind: 'kept', set: FULL_MAWS_TOOL_SET })).toEqual({ set: FULL_MAWS_TOOL_SET });
    for (const set of [FULL_MAWS_TOOL_SET, PARTIAL, DEFAULT]) expect(await servedSet(s, { kind: 'new', set })).toEqual({ set: FULL_MAWS_TOOL_SET });
    for (const set of [PARTIAL, DEFAULT]) expect(await servedSet(s, { kind: 'kept', set })).toEqual({ refused: MAWS_TOOLS_UNSUPPORTED });
    expect(await resumeSheetLaunch(s, { kind: 'new', set: FULL_MAWS_TOOL_SET }, ENGINE_ID)).toEqual({ set: FULL_MAWS_TOOL_SET, sminosHome: null });
  });

  it('a record MAWS launched before is kept, by its set, its route or who began its transcript; one it only found on disk is new, at the full set', () => {
    const gateway = { routed: null, baseUrl: null, autoModeServer: 'unknown' } as const;
    const begunBy = (entrypoint: string | null) => ({ summaryOfTranscript: () => ({ entrypoint }) as TranscriptSummary });
    const terminals = begunBy('cli');
    const found = { gateway, engineSessionId: ENGINE_ID };
    expect(wantedOf(terminals, found)).toEqual({ kind: 'new', set: FULL_MAWS_TOOL_SET });
    expect(wantedOf({ summaryOfTranscript: () => null }, found)).toEqual({ kind: 'new', set: FULL_MAWS_TOOL_SET });
    expect(wantedOf(terminals, { ...found, mawsTools: PARTIAL })).toEqual({ kind: 'kept', set: PARTIAL });
    expect(wantedOf(terminals, { ...found, gateway: { ...gateway, route: 'machine' } })).toEqual({ kind: 'kept', set: FULL_MAWS_TOOL_SET });
    expect(wantedOf(terminals, { ...found, gateway: { ...gateway, routed: false } })).toEqual({ kind: 'kept', set: FULL_MAWS_TOOL_SET });
    // the record a `/clear` made for the conversation left behind holds neither a set nor a route
    expect(wantedOf(begunBy('sdk-ts'), found)).toEqual({ kind: 'kept', set: FULL_MAWS_TOOL_SET });
  });
});
