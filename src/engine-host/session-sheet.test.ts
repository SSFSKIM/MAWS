// The question sheet's ring in a session (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, §V): the
// ringer's evidence of a sheet launch (F31, M2's P8), the two places a Stop's hold is taken and the one where it ends,
// a person's text through the session's steer (C2), F22's pin, and W7's three recordings replayed as the engine's rows for
// a ring the session wrote (D1). A scripted transport stands in for the engine, answering control requests as it did.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { LaunchSpecSchema, type LaunchSpec } from '@shared/engine/launch-spec';
import { FULL_MAWS_TOOL_SET } from '@shared/maws/tool-set';
import { SHEET_MARK, SHEET_RING, SHEET_SENTENCE } from '@shared/maws/sheet-ring';
import type { StdinFrame, UserInputFrame } from '@shared/wire/frames';
import { parseJournalRow, type JournalRow } from '@shared/wire/journal';
import { ENGINE_BIN, ENGINE_VERSION } from '../../test/support/engine-pin';
import { FIXTURE_DIR, loadEngineJournal } from '../../test/support/fixtures';
import { MemoryJournal, scriptedTransport, type ScriptedTransport } from './conformance/scripted-transport';
import { ENGINE_SHEET_FLOOR_NOTICE_KEY, MOD_FLOOR_ENGINE_VERSION, sheetFloorNotice, TESTED_ENGINE_VERSION } from './engine-compat'; // board ticket 1114
import { buildLaunch, RELAY_URL } from './launch';
import { EngineSession, SESSION_START_HOOK_MS } from './session';
import { SheetOwed, type RingerClock } from './sheet-ring';
import { MemorySessionStateStore } from './store/memory-session-state-store';

const ID = 'app-sheet' as AppSessionId;
const ENGINE_SESSION = '55555555-5555-4555-8555-555555555555';
const prelude = loadEngineJournal('replay-handshake');
const responseOf = (seq: number) => (prelude.find((r) => r.seq === seq)!.frame as { response: { response: Record<string, unknown> } }).response.response;
const SHOWN = { mcpServers: [{ name: 'sminos', status: 'connected', source: 'plugin', tools: [{ name: 'AskUserQuestion', annotations: {} }] }] }; // M2's P8
const NOT_SHOWN = { mcpServers: [] };

function sheetSpec(home: string | null = '/tmp/maws-c5-sheet-home'): LaunchSpec {
  return LaunchSpecSchema.parse({
    appSessionId: ID, cwd: '/tmp/maws-session', additionalDirectories: [], model: 'sonnet', effort: null, permissionMode: null, gateway: 'gateway', subagentModel: null,
    resume: null, sessionId: ENGINE_SESSION, trust: null, mcpConfig: null, extraSettings: home === null ? null : { env: { SMINOS_HOME: home } }, maxBudgetUsd: null, inheritGrantsFrom: null, replay: null,
    mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' },
  });
}

// A clock the ringer's timers wait on until the test moves it
class Clock implements RingerClock {
  t = 1_000_000;
  private timers: { at: number; run: () => void; live: boolean }[] = [];
  now(): number {
    return this.t;
  }
  after(ms: number, run: () => void): () => void {
    const timer = { at: this.t + ms, run, live: true };
    this.timers.push(timer);
    return () => void (timer.live = false);
  }
  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      const next = this.timers.filter((timer) => timer.live && timer.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.t = next.at;
      next.live = false;
      next.run();
    }
    this.t = end;
  }
}

// An answer per control request: its response, or an error; null leaves the request for the test to answer
type Answers = Record<string, (request: Record<string, unknown>) => { response?: unknown; error?: string } | null>;
// `hosted`: a process under a session host, whose Stop saves the owed interrupt before anything else; `owedSave`, a wait
// before that save lands (M4 fix wave 1); `engineVersion`, the binary probe's, else the tested one (board ticket 1114: at
// or above the sheet's floor whatever engine the machine running the test has installed)
function setup(opts: { spec?: LaunchSpec; mcp?: unknown; answers?: Answers; hosted?: boolean; owedSave?: () => Promise<void>; engineVersion?: string } = {}) {
  const launchSpec = opts.spec ?? sheetSpec();
  const plan = buildLaunch(launchSpec, { PATH: '/usr/bin', HOME: '/Users/x' }, { relayUrl: RELAY_URL, bin: ENGINE_BIN, engineVersion: opts.engineVersion ?? TESTED_ENGINE_VERSION, spawnerPid: 4242 });
  const answers: Answers = {
    initialize: () => ({ response: responseOf(3) }),
    get_status: () => ({ response: responseOf(5) }),
    get_context_usage: () => ({ error: 'Context sampling is not available in this scripted scenario' }),
    mcp_status: () => ({ response: opts.mcp ?? SHOWN }),
    apply_flag_settings: () => ({}),
    set_max_thinking_tokens: () => ({}),
    cancel_async_message: () => ({ response: { cancelled: true } }),
    interrupt: () => ({ response: { still_queued: [] } }),
    ...opts.answers,
  };
  const onWrite = (frame: StdinFrame, t: ScriptedTransport) => {
    if (frame.type !== 'control_request') return;
    const answer = answers[frame.request.subtype]?.(frame.request);
    if (!answer) return;
    queueMicrotask(() => t.push({ type: 'control_response', response: answer.error === undefined ? { subtype: 'success', request_id: frame.request_id, ...(answer.response === undefined ? {} : { response: answer.response }) } : { subtype: 'error', request_id: frame.request_id, error: answer.error } }));
  };
  const transport = scriptedTransport({ onWrite, ...(opts.hosted && { holder: { pid: 77, holderId: 'L-host', fence: 1 } }) });
  const journal = new MemoryJournal();
  const logs: string[] = [];
  const store = new MemorySessionStateStore();
  const owedSave = opts.owedSave;
  if (owedSave) {
    const save = store.saveOwedInterrupt.bind(store);
    store.saveOwedInterrupt = async (id, owed) => {
      if (owed) await owedSave();
      await save(id, owed);
    };
  }
  const sheet = new SheetOwed({ store, log: (line) => logs.push(line) });
  const stops: AppSessionId[] = []; // every Stop the session accepted, in order
  const accept = sheet.stopAccepted.bind(sheet);
  sheet.stopAccepted = (id) => {
    stops.push(id);
    accept(id);
  };
  const clock = new Clock();
  const session = new EngineSession({ spec: launchSpec, plan, spawn: () => transport, journal, store, log: (m) => logs.push(m), sessionStartHookMs: () => Promise.resolve(SESSION_START_HOOK_MS), sheet, ringerClock: clock });
  return { session, transport, journal, logs, sheet, store, stops, clock, plan };
}

const flush = () => new Promise((r) => setImmediate(r));
const usersOf = (t: ScriptedTransport) => t.writes.filter((frame): frame is UserInputFrame => frame.type === 'user');
const ringsOf = (t: ScriptedTransport) => usersOf(t).filter((frame) => frame.message.content === SHEET_RING);
const tell = (sheet: SheetOwed, main: string[], rest: string[] = []) => sheet.tell([{ appSessionId: ID, main, rest }]);
const sid = { session_id: ENGINE_SESSION };
const lifecycle = (uuid: string, state: string) => ({ type: 'command_lifecycle', command_uuid: uuid, state, uuid: `lc-${uuid}-${state}`, ...sid });
const result = (uuids: string[], over: Record<string, unknown> = {}) => ({
  type: 'result', subtype: 'success', is_error: false, duration_ms: 10, duration_api_ms: 0, num_turns: 1, result: 'ok', stop_reason: 'end_turn', total_cost_usd: 0,
  usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, modelUsage: {}, permission_denials: [], terminal_reason: 'completed',
  origin: { kind: 'human' }, user_message_uuids: uuids, uuid: `r-${uuids.join('-')}`, ...sid, ...over,
});
const aborted = { subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming', errors: [] };

// A person's turn that runs: the message sent, the engine's `started` for it
async function personTurn(t: ReturnType<typeof setup>, text = 'go on'): Promise<string> {
  await t.session.send(text);
  await flush();
  const uuid = usersOf(t.transport).at(-1)!.uuid!;
  t.transport.push(lifecycle(uuid, 'queued'));
  t.transport.push(lifecycle(uuid, 'started'));
  await flush();
  return uuid;
}

describe('the ringer’s evidence of a sheet launch (F31, P8)', () => {
  it('rings a ready, idle sheet launch whose mcp_status shows sminos’s tool: the sheet_ring row, then the constant frame', async () => {
    const t = setup();
    await tell(t.sheet, ['k-main-0001']);
    await t.session.start();
    await flush();
    const rings = ringsOf(t.transport);
    expect(rings).toHaveLength(1);
    expect(rings[0]).toMatchObject({ type: 'user', message: { role: 'user', content: SHEET_RING }, priority: 'next', parent_tool_use_id: null });
    const at = t.journal.rows.findIndex((row) => row.direction === 'out' && (row.frame as { uuid?: unknown }).uuid === rings[0]!.uuid);
    expect(t.journal.rows[at - 1]!.frame).toEqual({ event: 'sheet_ring', messageUuid: rings[0]!.uuid });
    expect(t.session.queue.state.steers).toBeUndefined(); // in no published state
  });

  it('A8: never rings a process whose mcp_status shows no tool of sminos’s, nor a launch without MAWS_QUESTION_SHEET', async () => {
    const none = setup({ mcp: NOT_SHOWN });
    await tell(none.sheet, ['k-main-0001']);
    await none.session.start();
    await flush();
    none.clock.advance(60 * 60_000);
    await flush();
    expect(ringsOf(none.transport)).toEqual([]);

    const homeless = setup({ spec: sheetSpec(null) }); // the spine names no home: the host sets no variable
    expect(homeless.plan.env).not.toHaveProperty('MAWS_QUESTION_SHEET');
    await tell(homeless.sheet, ['k-main-0001']);
    await homeless.session.start();
    await flush();
    homeless.clock.advance(60 * 60_000);
    await flush();
    expect(ringsOf(homeless.transport)).toEqual([]);
    expect(homeless.transport.requestsOf('mcp_status')).toHaveLength(1); // the ready read alone: the ringer asks nothing of it
  });

  it('asks mcp_status again on row 7’s schedule while no answer is in, and rings once one shows the tool', async () => {
    let answer: unknown = null;
    const t = setup({ answers: { mcp_status: () => ({ response: answer ?? { notAList: true } }) } }); // an answer that does not parse is no evidence
    await tell(t.sheet, ['k-main-0001']);
    await t.session.start();
    await flush();
    expect(ringsOf(t.transport)).toEqual([]);
    answer = SHOWN;
    t.clock.advance(2_000);
    await flush();
    await flush();
    expect(t.transport.requestsOf('mcp_status').length).toBeGreaterThanOrEqual(2);
    expect(ringsOf(t.transport)).toHaveLength(1);
  });
});

// Board ticket 1114: a sheet launch on an engine below the sheet's floor is made without the sheet (launch.ts,
// sheetBelowFloor) and says so once, at its spawn; it is never rung, whatever mcp_status shows
describe('a sheet launch below the sheet’s floor', () => {
  const floorNotices = (t: ReturnType<typeof setup>) => t.journal.rows.filter((row) => row.direction === 'meta' && (row.frame as { key?: unknown }).key === ENGINE_SHEET_FLOOR_NOTICE_KEY);

  it('says why once, right after its spawn row, and never rings', async () => {
    const t = setup({ engineVersion: '2.1.312' });
    expect(t.plan.env).not.toHaveProperty('MAWS_QUESTION_SHEET');
    await tell(t.sheet, ['k-main-0001']);
    await t.session.start();
    await flush();
    await personTurn(t);
    t.transport.push(result([usersOf(t.transport).at(-1)!.uuid!]));
    await flush();
    t.clock.advance(60 * 60_000);
    await flush();
    const notices = floorNotices(t);
    expect(notices.map((row) => row.frame)).toEqual([{ event: 'notice', level: 'warning', key: ENGINE_SHEET_FLOOR_NOTICE_KEY, text: sheetFloorNotice('2.1.312') }]);
    expect(t.journal.rows[t.journal.rows.indexOf(notices[0]!) - 1]!.frame).toMatchObject({ event: 'spawn', engineVersion: '2.1.312' });
    expect(ringsOf(t.transport)).toEqual([]);
  });

  it('at the floor, above it, and for a launch that is no sheet launch, says nothing', async () => {
    for (const t of [setup({ engineVersion: MOD_FLOOR_ENGINE_VERSION }), setup(), setup({ spec: sheetSpec(null), engineVersion: '2.1.312' })]) {
      await t.session.start();
      await flush();
      expect(floorNotices(t)).toEqual([]);
    }
  });
});

// M6's live run (the plan's "Faults the live run found in earlier milestones"): sminos's hooks module registers its tool
// server after `initialize` resolves (its debug log's `$.tool.register (sminos)` some 50 ms after the session's first
// `mcp_status` was answered under a prestart's quick ready), so an answer read before the first turn that names no such
// server is not yet evidence of absence; one read after a turn began is (P8: by then the tools are what the model is sent).
const initFrame = (servers: unknown[]) => ({ type: 'system', subtype: 'init', cwd: '/tmp/maws-session', session_id: ENGINE_SESSION, tools: [], mcp_servers: servers, model: 'm', permissionMode: 'default', slash_commands: [], claude_code_version: ENGINE_VERSION, output_style: 'default', uuid: 'i-1' });

describe('the ringer’s evidence before the plugin registered its tool (M6’s live run)', () => {
  it('an answer read before any turn that names no sminos server is asked again on row 7’s schedule, and rings once one shows the tool', async () => {
    let answer: unknown = NOT_SHOWN;
    const t = setup({ answers: { mcp_status: () => ({ response: answer }) } });
    await tell(t.sheet, ['k-main-0001']);
    await t.session.start();
    await flush();
    expect(ringsOf(t.transport)).toEqual([]);
    answer = SHOWN; // the plugin's server, registered since
    t.clock.advance(2_000);
    await flush();
    await flush();
    expect(t.transport.requestsOf('mcp_status').length).toBeGreaterThanOrEqual(2);
    expect(ringsOf(t.transport)).toHaveLength(1);
  });

  it('A8: an answer read after a turn began that names no sminos server is final: no ring, and nothing more asked', async () => {
    const t = setup({ mcp: NOT_SHOWN });
    await t.session.start();
    await flush();
    await personTurn(t);
    t.transport.push(initFrame([]));
    t.transport.push(result([usersOf(t.transport).at(-1)!.uuid!]));
    await flush();
    await tell(t.sheet, ['k-main-0001']); // provisional evidence: the ringer asks, after the turn's init
    await flush();
    t.clock.advance(2_000);
    await flush();
    await flush();
    const asked = t.transport.requestsOf('mcp_status').length;
    t.clock.advance(60 * 60_000);
    await flush();
    expect(ringsOf(t.transport)).toEqual([]);
    expect(t.transport.requestsOf('mcp_status')).toHaveLength(asked);
  });
});

// The branch review, finding 2: a plugin reload can add or remove sminos's tool, so the evidence read before it is none;
// the session asks mcp_status again, and an answer asked before the reload never decides
const reloadAnswer = (mcpServers: unknown[]) => ({ commands: [], agents: [], plugins: [], mcpServers, error_count: 0 });

describe('the ringer’s evidence across a plugin reload (the branch review, finding 2)', () => {
  it('a reload that removes sminos after an answer showed its tool: an owed answer then rings nothing', async () => {
    let answer: unknown = SHOWN;
    const t = setup({ answers: { mcp_status: () => ({ response: answer }) } });
    await t.session.start();
    await flush();
    const asked = t.transport.requestsOf('mcp_status').length;
    answer = NOT_SHOWN;
    t.session.noteReload(reloadAnswer([]));
    await flush();
    expect(t.transport.requestsOf('mcp_status')).toHaveLength(asked + 1); // asked again at the reload
    await tell(t.sheet, ['k-main-0001']);
    await flush();
    t.clock.advance(60 * 60_000);
    await flush();
    expect(ringsOf(t.transport)).toEqual([]);
  });

  it('a reload that adds sminos after a final answer showed none: the owed answer rings', async () => {
    let answer: unknown = NOT_SHOWN;
    const t = setup({ answers: { mcp_status: () => ({ response: answer }) } });
    await t.session.start();
    await flush();
    await personTurn(t);
    t.transport.push(initFrame([]));
    t.transport.push(result([usersOf(t.transport).at(-1)!.uuid!]));
    await flush();
    await tell(t.sheet, ['k-main-0001']); // the ringer asks; the answer, read after a turn began, is final
    await flush();
    t.clock.advance(2_000);
    await flush();
    await flush();
    expect(ringsOf(t.transport)).toEqual([]);
    answer = SHOWN;
    t.session.noteReload(reloadAnswer(SHOWN.mcpServers));
    await flush();
    await flush();
    expect(ringsOf(t.transport)).toHaveLength(1);
  });

  // The narrow confirmation, item 4: a final "no" stopped the ringer's timer; a reload that invalidates it with an answer
  // owed considers again, so the unknown evidence is asked for on row 7's schedule even when the reload's one read fails
  it('a reload after a final answer showed none, whose own mcp_status fails: asked again on row 7’s schedule, and it rings', async () => {
    let answer: unknown = NOT_SHOWN;
    let fail = false;
    const t = setup({ answers: { mcp_status: () => (fail ? { error: 'the engine is busy' } : { response: answer }) } });
    await t.session.start();
    await flush();
    await personTurn(t);
    t.transport.push(initFrame([]));
    t.transport.push(result([usersOf(t.transport).at(-1)!.uuid!]));
    await flush();
    await tell(t.sheet, ['k-main-0001']);
    await flush();
    t.clock.advance(2_000);
    await flush();
    await flush();
    expect(ringsOf(t.transport)).toEqual([]); // final: the ringer stopped
    fail = true;
    t.session.noteReload(reloadAnswer(SHOWN.mcpServers));
    await flush();
    await flush();
    expect(ringsOf(t.transport)).toEqual([]);
    fail = false;
    answer = SHOWN;
    t.clock.advance(60_000);
    await flush();
    await flush();
    expect(ringsOf(t.transport)).toHaveLength(1);
  });

  it('an answer asked before the reload and read after it is no evidence', async () => {
    let answer: unknown = NOT_SHOWN; // read before any turn: no evidence yet
    let hold = false;
    const t = setup({ answers: { mcp_status: () => (hold ? null : { response: answer }) } });
    await t.session.start();
    await flush();
    hold = true;
    await tell(t.sheet, ['k-main-0001']); // the ringer asks; the answer waits
    await flush();
    const asked = t.transport.requestsOf('mcp_status').length;
    t.session.noteReload(reloadAnswer([])); // the reload removes sminos
    await flush();
    hold = false;
    answer = NOT_SHOWN;
    t.transport.answer('mcp_status', SHOWN); // the answer asked before the reload, showing the tool the reload removed
    await flush();
    await flush();
    expect(ringsOf(t.transport)).toEqual([]);
    t.clock.advance(60 * 60_000);
    await flush();
    await flush();
    expect(t.transport.requestsOf('mcp_status').length).toBeGreaterThan(asked); // asked again, after the reload
    expect(ringsOf(t.transport)).toEqual([]);
  });
});

describe('the Stop’s hold in a session', () => {
  it('is taken where the Stop is accepted, in the call, before anything is saved or written; the withdrawal cancels the unstarted ring', async () => {
    const t = setup();
    await tell(t.sheet, ['k-main-0001'], ['k-rest-0001']);
    await t.session.start();
    await flush();
    const [ring] = ringsOf(t.transport);
    const stopping = t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true });
    expect([...t.sheet.of(ID).hold].sort()).toEqual(['k-main-0001', 'k-rest-0001']); // in the call's synchronous stretch
    expect(t.transport.requestsOf('interrupt')).toEqual([]); // before the interrupt is written
    await stopping;
    t.transport.push(lifecycle(ring!.uuid!, 'cancelled')); // the engine's word for the withdrawn frame
    await flush();
    expect(t.transport.requestsOf('cancel_async_message').map((r) => r.request.message_uuid)).toEqual([ring!.uuid]);
    expect(t.journal.rows.some((row) => row.direction === 'meta' && (row.frame as Record<string, unknown>).action === 'cancel' && (row.frame as Record<string, unknown>).messageUuid === ring!.uuid)).toBe(true);
    t.clock.advance(60 * 60_000);
    await flush();
    expect(ringsOf(t.transport)).toHaveLength(1); // no ring while the table is unchanged
    expect(await t.store.loadSheetHold(ID)).toEqual(['k-main-0001', 'k-rest-0001']);
  });

  it('takes nothing for a Stop refused because the process is not ready', async () => {
    const t = setup();
    await tell(t.sheet, ['k-main-0001']);
    await expect(t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true })).rejects.toThrow('not ready');
    expect(t.sheet.of(ID).hold.size).toBe(0);
  });

  it('B1c: Stop on a running turn; the interrupt is answered; an answer is told; the turn then ends aborted: one hold, and the answer rings', async () => {
    const t = setup();
    await t.session.start();
    await flush();
    const turn = await personTurn(t);
    await t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true }); // answered; the turn still runs
    expect(t.session.queue.stopOwns()).toBe(true);
    await tell(t.sheet, ['k-new-00001']);
    await flush();
    expect(ringsOf(t.transport)).toEqual([]); // the Stop owns the session until its turn ends
    t.clock.advance(1_000);
    t.transport.push(result([turn], aborted));
    await flush();
    await flush();
    expect(t.stops).toHaveLength(1);
    expect(t.sheet.of(ID).hold.size).toBe(0); // nothing was owed at the Stop
    expect(ringsOf(t.transport)).toHaveLength(1);
  });

  it('an aborted end that no Stop accounts for takes the hold, and a person’s message written ends it', async () => {
    const t = setup();
    await t.session.start();
    await flush();
    const turn = await personTurn(t);
    await tell(t.sheet, ['k-main-0001']);
    t.transport.push(result([turn], aborted));
    await flush();
    await flush();
    expect([...t.sheet.of(ID).hold]).toEqual(['k-main-0001']);
    expect(ringsOf(t.transport)).toEqual([]);
    await t.session.send('and now?');
    expect(t.sheet.of(ID).hold.size).toBe(0);
  });

  it('a turn that ends completed takes nothing', async () => {
    const t = setup();
    await t.session.start();
    await flush();
    const turn = await personTurn(t);
    await tell(t.sheet, ['k-main-0001']);
    t.transport.push(result([turn]));
    await flush();
    await flush();
    expect(t.stops).toEqual([]);
    expect(ringsOf(t.transport)).toHaveLength(1);
  });
});

// RW6 (experimental turn-bound Stop): a Stop bound to the turn its window showed takes its hold at its handoff, in the
// stretch that writes the interrupt, so one refused at any earlier step holds no answer back
describe('a turn-bound Stop’s hold', () => {
  it('is taken at the handoff, before the interrupt is written, and never for a bound Stop refused before its write', async () => {
    const t = setup();
    await t.session.start();
    await flush();
    const first = await personTurn(t);
    // refused: the turn ends while the Stop's pause is being saved
    let release!: () => void;
    let holding = true;
    const save = t.store.saveQueue.bind(t.store);
    t.store.saveQueue = async (id, queue) => {
      if (holding && queue.paused) {
        holding = false;
        await new Promise<void>((done) => (release = done));
      }
      await save(id, queue);
    };
    const refused = t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true, presented: { launchId: t.plan.launchId, turnId: t.session.status().turn!.id } }).catch((error: unknown) => error);
    await flush();
    expect(t.stops).toEqual([]);
    t.transport.push(result([first]));
    await flush();
    release();
    expect(await refused).toMatchObject({ ipcError: { issues: { refusal: 'stale-stop' } } });
    expect(t.stops).toEqual([]); // no hold taken for it
    expect(t.transport.requestsOf('interrupt')).toEqual([]);
    // accepted: the hold is in place when the interrupt is written
    await personTurn(t, 'again');
    await tell(t.sheet, ['k-main-0001']);
    const heldAtWrite: number[] = [];
    const write = t.transport.write.bind(t.transport);
    t.transport.write = async (frame) => {
      if (frame.type === 'control_request' && frame.request.subtype === 'interrupt') heldAtWrite.push(t.sheet.of(ID).hold.size);
      return write(frame);
    };
    await t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true, presented: { launchId: t.plan.launchId, turnId: t.session.status().turn!.id } });
    expect(t.stops).toEqual([ID]);
    expect(heldAtWrite).toEqual([1]);
  });

  // The turn is aborted (the engine's own doing, or a terminal's Esc) while a bound Stop saves its pause: that Stop has
  // taken no hold and is then refused, so the abort takes its own as if no Stop were pressed
  it('leaves an abort that lands before its handoff to take the hold: nothing rings after the refusal', async () => {
    const t = setup();
    await t.session.start();
    await flush();
    const turn = await personTurn(t);
    await tell(t.sheet, ['k-main-0001']);
    let release!: () => void;
    let holding = true;
    const save = t.store.saveQueue.bind(t.store);
    t.store.saveQueue = async (id, queue) => {
      if (holding && queue.paused) {
        holding = false;
        await new Promise<void>((done) => (release = done));
      }
      await save(id, queue);
    };
    const refused = t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true, presented: { launchId: t.plan.launchId, turnId: t.session.status().turn!.id } }).catch((error: unknown) => error);
    await flush();
    t.transport.push(result([turn], aborted));
    await flush();
    expect(ringsOf(t.transport)).toEqual([]); // the Stop, not yet refused, still keeps the ringer
    release();
    expect(await refused).toMatchObject({ ipcError: { issues: { refusal: 'stale-stop' } } });
    await flush();
    expect(t.stops).toEqual([ID]);
    expect([...t.sheet.of(ID).hold]).toEqual(['k-main-0001']);
    expect(ringsOf(t.transport)).toEqual([]);
  });

  it('an abort after its handoff is the Stop’s: one hold, taken at the write', async () => {
    const t = setup();
    await t.session.start();
    await flush();
    const turn = await personTurn(t);
    await t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true, presented: { launchId: t.plan.launchId, turnId: t.session.status().turn!.id } });
    await tell(t.sheet, ['k-new-00001']); // told after the Stop, so not the Stop's to hold
    t.transport.push(result([turn], aborted));
    await flush();
    await flush();
    expect(t.stops).toEqual([ID]);
    expect(t.sheet.of(ID).hold.size).toBe(0);
  });
});

describe('the task review’s fix wave 1, in a session', () => {
  it('a Stop owns the session from its acceptance: while the owed interrupt’s save is still open, a table told rings nothing (finding 1)', async () => {
    let land!: () => void;
    const saved = new Promise<void>((resolve) => (land = resolve));
    const t = setup({ hosted: true, owedSave: () => saved });
    await t.session.start();
    await flush();
    const stopping = t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true });
    await flush();
    await tell(t.sheet, ['k-main-0001']);
    await flush();
    t.clock.advance(60_000);
    await flush();
    expect(ringsOf(t.transport)).toEqual([]);
    expect(t.transport.requestsOf('interrupt')).toEqual([]); // still in the save, before the queue's own count
    land();
    await stopping;
    await flush();
    expect(ringsOf(t.transport)).toHaveLength(1); // told after the Stop: not held, and it rings once the Stop is over
  });

  it('an aborted end read while the owed interrupt’s save is open takes no second hold (finding 1)', async () => {
    let land!: () => void;
    const saved = new Promise<void>((resolve) => (land = resolve));
    const t = setup({ hosted: true, owedSave: () => saved });
    await t.session.start();
    await flush();
    const turn = await personTurn(t);
    await tell(t.sheet, ['k-main-0001']);
    const stopping = t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true });
    await flush();
    await tell(t.sheet, ['k-main-0001', 'k-main-0002']); // told after the Stop was accepted
    t.transport.push(result([turn], aborted));
    await flush();
    await flush();
    expect(t.stops).toEqual([ID]);
    expect([...t.sheet.of(ID).hold]).toEqual(['k-main-0001']);
    land();
    await stopping;
  });

  it('a key leaves during a filled ring while a person’s message waits: the message goes out first, once (finding 3)', async () => {
    const t = setup();
    await tell(t.sheet, ['k-main-0001']);
    await t.session.start();
    await flush();
    const [ring] = ringsOf(t.transport);
    t.transport.push(lifecycle(ring!.uuid!, 'queued'));
    t.transport.push(lifecycle(ring!.uuid!, 'started'));
    await flush();
    await t.session.send('the waiting message');
    expect(usersOf(t.transport).map((frame) => frame.message.content)).toEqual([SHEET_RING]); // held behind the ring's turn
    await tell(t.sheet, ['k-main-0002']); // the ring landed the first; a second came: `still` 0, `deadline` now
    t.transport.push({ type: 'user', uuid: ring!.uuid!, isReplay: true, message: { role: 'user', content: SHEET_RING }, parent_tool_use_id: null, ...sid }); // the engine's echo: the tool filled it (W1)
    t.transport.push(result([ring!.uuid!]));
    for (let i = 0; i < 5; i++) await flush();
    expect(usersOf(t.transport).map((frame) => frame.message.content)).toEqual([SHEET_RING, 'the waiting message']);
  });
});

// M5's fix wave 1 (§Y): a ring that ends with no echo publishes no turn, and is still a turn's end to the host: its hold,
// its ringer and its queue read the result as after any turn
describe('a ring’s end with no echo, in the host (M5 fix wave 1)', () => {
  const warning = (reason: string) => ({ type: 'system', subtype: 'informational', content: `Prompt dropped by a hook: ${reason}`, level: 'warning', prevent_continuation: true, prompt_submit_outcome: { kind: 'dropped_by_hook', prompt_kept: false, reason }, uuid: `w-${reason.length}`, ...sid });
  const initOf = () => {
    const rows = recording('qsheet-c5-m1-w1');
    const init = rows.find((row) => row.direction === 'in' && (row.frame as { subtype?: unknown }).subtype === 'init')!.frame as Record<string, unknown>;
    return { ...init, session_id: ENGINE_SESSION };
  };

  it('a ring another prompt hook dropped ends at its zero-turn result, and the ringer rings again', async () => {
    const t = setup();
    await tell(t.sheet, ['k-main-0001']);
    await t.session.start();
    await flush();
    const [ring] = ringsOf(t.transport);
    t.transport.push(lifecycle(ring!.uuid!, 'queued'));
    t.transport.push(lifecycle(ring!.uuid!, 'started'));
    t.transport.push(warning('the review gate held it'));
    t.transport.push(result([ring!.uuid!], { num_turns: 0 }));
    t.transport.push(lifecycle(ring!.uuid!, 'completed'));
    for (let i = 0; i < 3; i++) await flush();
    expect(t.logs.filter((line) => line.startsWith('sheet ring: ended'))).toEqual(['sheet ring: ended stopped']);
    t.clock.advance(60 * 60_000);
    await flush();
    expect(ringsOf(t.transport)).toHaveLength(2);
  });

  // M5's fix wave 2 (re-review finding a): M4's finding 3 for a ring that ends with no echo, its result and its
  // `completed` in two deliveries
  it('a ring dropped while a person’s message waits and a new answer came: the message goes out first, once, then no second ring', async () => {
    const t = setup();
    await tell(t.sheet, ['k-main-0001']);
    await t.session.start();
    await flush();
    const [ring] = ringsOf(t.transport);
    t.transport.push(lifecycle(ring!.uuid!, 'queued'));
    t.transport.push(lifecycle(ring!.uuid!, 'started'));
    await flush();
    await t.session.send('the waiting message');
    await tell(t.sheet, ['k-main-0001', 'k-main-0002']); // the owed set changed during the ring: `still` 0, `deadline` now
    t.transport.push(warning('the review gate held it'));
    t.transport.push(result([ring!.uuid!], { num_turns: 0 }));
    for (let i = 0; i < 5; i++) await flush();
    expect(usersOf(t.transport).map((frame) => frame.message.content)).toEqual([SHEET_RING]); // the ring still holds the session
    t.transport.push(lifecycle(ring!.uuid!, 'completed'));
    for (let i = 0; i < 5; i++) await flush();
    expect(usersOf(t.transport).map((frame) => frame.message.content)).toEqual([SHEET_RING, 'the waiting message']);
  });

  it('an aborted ring result that no Stop of the host’s accounts for takes the hold', async () => {
    const t = setup();
    await tell(t.sheet, ['k-main-0001']);
    await t.session.start();
    await flush();
    const [ring] = ringsOf(t.transport);
    t.transport.push(lifecycle(ring!.uuid!, 'queued'));
    t.transport.push(lifecycle(ring!.uuid!, 'started'));
    t.transport.push(result([ring!.uuid!], { ...aborted, num_turns: 0 }));
    t.transport.push(lifecycle(ring!.uuid!, 'cancelled'));
    for (let i = 0; i < 3; i++) await flush();
    expect(t.stops).toEqual([ID]);
    expect([...t.sheet.of(ID).hold]).toEqual(['k-main-0001']);
  });

  it('a Stop whose interrupt is answered after the ring ended and a successor started does not wait on the successor', async () => {
    const t = setup({ answers: { interrupt: () => null } });
    await tell(t.sheet, ['k-main-0001']);
    await t.session.start();
    await flush();
    const [ring] = ringsOf(t.transport);
    t.transport.push(lifecycle(ring!.uuid!, 'queued'));
    t.transport.push(lifecycle(ring!.uuid!, 'started'));
    await flush();
    const stopping = t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true });
    await flush();
    t.transport.push(result([ring!.uuid!], { ...aborted, num_turns: 0 }));
    t.transport.push(lifecycle(ring!.uuid!, 'cancelled'));
    t.transport.push(initOf()); // an engine turn of its own, before the interrupt's answer
    await flush();
    const request = t.transport.requestsOf('interrupt').at(-1)!;
    t.transport.push({ type: 'control_response', response: { subtype: 'success', request_id: request.request_id, response: { still_queued: [] } } });
    await stopping;
    await flush();
    expect(t.session.queue.stopOwns()).toBe(false);
    expect(t.stops).toEqual([ID]); // the Stop's one hold
  });
});

describe('a person’s steer (C2), and F22', () => {
  it('C2: the session’s steer takes the mark out of a text that holds the ring’s text, and ends the hold once written', async () => {
    const t = setup();
    await t.session.start();
    await flush();
    await personTurn(t);
    await tell(t.sheet, ['k-main-0001']);
    t.sheet.stopAccepted(ID);
    await t.session.steer(`${SHEET_SENTENCE}${SHEET_MARK}`, { priority: 'next' });
    expect(usersOf(t.transport).at(-1)!.message.content).toBe(SHEET_SENTENCE);
    expect(t.sheet.of(ID).hold.size).toBe(0);
  });

  it('F22: an answer owed and a ring unstarted put nothing in what a process exit would lose', async () => {
    const t = setup();
    await tell(t.sheet, ['k-main-0001'], ['k-rest-0001']);
    await t.session.start();
    await flush();
    expect(ringsOf(t.transport)).toHaveLength(1);
    const status = t.session.status();
    expect(status.pendingRequests).toBe(0);
    expect(status.keepAlive).not.toContain('pending_request');
  });
});

// W7 (M2): a ring, a Stop as soon as the engine started it, the engine's frames for it in the order each recording holds.
// Each recording's rows from the ring's `out` row to its `cancelled` are played as the engine's, the recorded ring's uuid
// mapped to the one this session wrote; the recorded interrupt is this session's Stop, answered where the recording has it.
const recording = (name: string): JournalRow[] =>
  readFileSync(join(FIXTURE_DIR, 'qsheet', `${name}.jsonl`), 'utf8').split('\n').filter((line) => line.length > 0).map((line) => parseJournalRow(JSON.parse(line)));

describe('D1: W7’s three recordings, a Stop right after the ring’s start', () => {
  it.each(['qsheet-c5-m1-w7-zero', 'qsheet-c5-m1-w7', 'qsheet-c5-m1-w7-landed'])('%s: one hold, the ring ended stopped, no bare run, the queue as after any Stop', async (name) => {
    const t = setup({ answers: { interrupt: () => null } }); // the recording answers the interrupt
    await tell(t.sheet, ['k-main-0001']);
    await t.session.start();
    await flush();
    const [ring] = ringsOf(t.transport);
    expect(ring).toBeDefined();
    const rows = recording(name);
    const at = rows.findIndex((row) => row.direction === 'out' && (row.frame as { message?: { content?: unknown } }).message?.content === SHEET_RING);
    const recorded = (rows[at]!.frame as { uuid: string }).uuid;
    const engineSession = rows.map((row) => (row.frame as { session_id?: unknown }).session_id).find((id): id is string => typeof id === 'string')!;
    let interruptId: string | null = null; // the recorded interrupt's request id
    let stopping: Promise<unknown> | null = null;
    for (const row of rows.slice(at + 1)) {
      const frame = row.frame as Record<string, unknown>;
      if (row.direction === 'out' && frame.type === 'control_request' && (frame.request as { subtype?: unknown }).subtype === 'interrupt') {
        interruptId = frame.request_id as string;
        stopping = t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true });
        await flush();
        continue;
      }
      if (row.direction !== 'in') continue;
      let text = JSON.stringify(frame).replaceAll(recorded, ring!.uuid!).replaceAll(engineSession, ENGINE_SESSION);
      if (frame.type === 'control_response') {
        if (interruptId === null || !text.includes(interruptId)) continue; // only the interrupt's answer is this session's
        text = text.replaceAll(interruptId, t.transport.requestsOf('interrupt').at(-1)!.request_id);
      }
      t.transport.push(JSON.parse(text));
      await flush();
      if (frame.type === 'command_lifecycle' && frame.command_uuid === recorded && frame.state === 'cancelled') break;
    }
    await stopping;
    await flush();
    expect(t.stops).toHaveLength(1);
    expect([...t.sheet.of(ID).hold]).toEqual(['k-main-0001']);
    expect(t.logs.filter((line) => line.startsWith('sheet ring: ended'))).toEqual(['sheet ring: ended stopped']);
    expect(t.transport.requestsOf('cancel_async_message')).toEqual([]); // the ring had started: nothing to withdraw
    expect(t.session.queue.stopOwns()).toBe(false);
    expect(t.session.queue.state).toMatchObject({ entries: [], paused: false });
    t.clock.advance(60 * 60_000);
    await flush();
    expect(ringsOf(t.transport)).toHaveLength(1); // the hold has the answer
    expect(t.logs.some((line) => line.includes('rung no more'))).toBe(false);
  });
});
