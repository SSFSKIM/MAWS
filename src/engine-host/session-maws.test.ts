// E1 M1 (E1 execution document, Plan of Work M1, "What it proves"): the `maws` server on a real EngineSession. Scripted:
// the handshake, the tool list, the retired `send_file` refused (board ticket 848), `show_pane` through
// the pane bridge (answered, refused, silent), the withdrawn and exited calls, and every event reproduced by a journal
// rebuild. Replayed: E0a's pass3/p1-sdk-mcp-roundtrip through the app's own handshake, up to the probe's own writes.
// E1 M2 (Plan of Work M2, "What it proves"): the `ask` lifecycle on the same scripted session (blocking and async, the
// claim-write-commit rule with its failures, the withdrawn and exit cancellations, every event on rebuild).
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, AttentionId, RequestId, SessionId, ToolUseId } from '@shared/graph/ids';
import { PANE_ANSWER_MS } from '@shared/maws/panes';
import { askSteerText } from '@shared/maws/ask';
import {
  ArtifactCreateResultSchema, ArtifactDescribeTypeResultSchema, ArtifactReadResultSchema, // UX wave U10b (M10)
  MAWS_TOOL_ANNOTATIONS, MAWS_TOOL_NAMES /* board ticket 421 */, mawsToolList, SHOW_PANE_NOTES /* U12a */, TOOL_ERRORS, type AskAnswer,
} from '@shared/maws/tools';
import { MAWS_FILE_INSTRUCTIONS /* board ticket 421 */, MAWS_SERVER_INSTRUCTIONS, mawsServerInstructions } from '@shared/maws/instructions'; // P4-B4; U12a: the join
import { FULL_MAWS_TOOL_SET, listedTools /* the question sheet's C7 */, withArtifacts, type MawsToolSet } from '@shared/maws/tool-set'; // board ticket 421
import type { StdinFrame } from '@shared/wire/frames';
import type { JournalRow } from '@shared/wire/journal';
import type { LaunchSpec } from '@shared/engine/launch-spec'; // U12a
import { loadJournal } from '../../test/support/fixtures';
import { ENGINE_BIN, FIXTURE_ENGINE_VERSION } from '../../test/support/engine-pin';
import { handshakePrelude } from './conformance/harness';
import { MemoryJournal } from './conformance/scripted-transport';
import { launchSpec, scriptedSession } from './conformance/session-harness';
import { buildLaunch, RELAY_URL } from './launch';
import { appReplayHandshake } from './replay-handshake';
import { replayEngine, type ReplayTransport } from './replay-transport';
import { EngineSession, type EngineSessionOptions } from './session';
import { SessionStream } from './session-stream';
import { AskAnswerMismatch } from './tool-server/ask';
import { openDocuments, type Documents } from './documents'; // P3-A
import { linkedReadOf } from '@shared/maws/linked-read'; // UX wave U10b (M10)

async function until(check: () => boolean, what: string, ms = 10_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

let userData: string;
let cwd: string;
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'maws-e1-session-'));
  cwd = mkdtempSync(join(tmpdir(), 'maws-e1-cwd-'));
  writeFileSync(join(cwd, 'hello.txt'), 'HELLO_E1');
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(userData, { recursive: true, force: true });
  rmSync(cwd, { recursive: true, force: true });
});

type Rpc = { jsonrpc: string; id: unknown; result?: { content?: { text: string }[]; isError?: boolean; tools?: unknown[] } & Record<string, unknown>; error?: { code: number; message: string } };

// A scripted session whose engine sends the `maws` server JSON-RPC messages, as 2.1.290 does (E0a Q1).
// U12a: `spec` adds to the launch spec (a browser backend in its settings environment).
async function mawsSession(transport: NonNullable<Parameters<typeof scriptedSession>[0]>['transport'] = {}, session: Partial<EngineSessionOptions> = {} /* P2-E1 */, spec: Partial<LaunchSpec> = {}) {
  const run = scriptedSession({ spec: { cwd, ...spec }, session: { appVersion: '0.9.0', ...session }, transport });
  const shows: unknown[] = [];
  run.session.on('paneShow', (request) => shows.push(request));
  // E2: the capture requests
  const captures: unknown[] = [];
  run.session.on('artifactCapture', (request) => captures.push(request));
  await run.session.start();
  let n = 0;
  const mcp = (message: Record<string, unknown>, server = 'maws'): RequestId => {
    const id = `mcp-${++n}` as RequestId;
    run.transport.push({ type: 'control_request', request_id: id, request: { subtype: 'mcp_message', server_name: server, message: { jsonrpc: '2.0', ...message } } });
    return id;
  };
  const call = (name: string, args: unknown, toolUseId = `toolu_${n + 1}`) => mcp({ id: n + 10, method: 'tools/call', params: { name, arguments: args, _meta: { 'claudecode/toolUseId': toolUseId, progressToken: n + 10 } } });
  const answerOf = (id: RequestId): Rpc | undefined =>
    (run.transport.writes.find((w) => w.type === 'control_response' && (w as { response: { request_id: string } }).response.request_id === id) as { response: { response: { mcp_response: Rpc } } } | undefined)?.response.response.mcp_response;
  const answered = async (id: RequestId) => {
    await until(() => answerOf(id) !== undefined, `the answer to ${id}`);
    return answerOf(id)!;
  };
  const maws = () => run.events.filter((e) => e.kind.startsWith('maws.'));
  return { ...run, shows, captures, mcp, call, answerOf, answered, maws };
}

describe('the maws server on an EngineSession (scripted)', () => {
  it('answers the handshake and lists the twelve tools with their annotations', async () => {
    const run = await mawsSession();
    const init = await run.answered(run.mcp({ id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-code', version: '2.1.290' } } }));
    expect(init.result).toEqual({ protocolVersion: '2025-11-25', capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'maws', version: '0.9.0' }, instructions: MAWS_SERVER_INSTRUCTIONS });
    expect(await run.answered(run.mcp({ method: 'notifications/initialized' }))).toEqual({ jsonrpc: '2.0', result: {}, id: 0 });
    const list = await run.answered(run.mcp({ id: 1, method: 'tools/list' }));
    expect(list.result!.tools).toEqual(mawsToolList());
    expect((list.result!.tools as { name: string; annotations: unknown }[]).map((t) => [t.name, t.annotations])).toEqual([
      // board ticket 848: send_file left on 2026-11-23
      ['ask', { ...MAWS_TOOL_ANNOTATIONS, title: 'Ask questions' }], ['show_pane', { ...MAWS_TOOL_ANNOTATIONS, title: 'Show pane' }],
      // E2 (Decision Log 4): the writers are not read-only
      ['artifact_create', { readOnlyHint: false, openWorldHint: false, title: 'Create artifact' }],
      ['artifact_list', { ...MAWS_TOOL_ANNOTATIONS, title: 'List artifacts' }], ['artifact_screenshot', { ...MAWS_TOOL_ANNOTATIONS, title: 'Screenshot artifact' }],
      // E4c's six browser tools left on 2026-10-08 (P1 A-54); P3-A (M6) appends six and retires artifact_update
      ['artifact_describe_type', { ...MAWS_TOOL_ANNOTATIONS, title: 'Describe artifact kind' }], ['artifact_read', { ...MAWS_TOOL_ANNOTATIONS, title: 'Read artifact' }],
      ['artifact_publish', { readOnlyHint: false, openWorldHint: false, title: 'Publish artifact' }], ['artifact_upload_asset', { readOnlyHint: false, openWorldHint: false, title: 'Upload artifact asset' }],
      ['artifact_list_assets', { ...MAWS_TOOL_ANNOTATIONS, title: 'List artifact assets' }], ['artifact_export', { readOnlyHint: false, openWorldHint: false, title: 'Export artifact' }],
      ['artifact_dataset', { readOnlyHint: false, openWorldHint: false, title: 'Bind dashboard dataset' }], // P3-E (E2 M2)
      // P3-B (M7): the document tools, appended after A's
      ['artifact_edit', { readOnlyHint: false, openWorldHint: false, title: 'Edit document' }], ['artifact_comments', { ...MAWS_TOOL_ANNOTATIONS, title: 'List document comments' }],
      ['artifact_reply', { readOnlyHint: false, openWorldHint: false, title: 'Reply to a document comment' }], ['artifact_resolve', { readOnlyHint: false, openWorldHint: false, title: 'Resolve a document comment' }],
      ['artifact_search', { ...MAWS_TOOL_ANNOTATIONS, title: 'Search artifacts' }], // P4-B4: after B's; P4-R7z took P4-R7's message out after it
      ['artifact_delete', { readOnlyHint: false, destructiveHint: true, openWorldHint: false, title: 'Delete artifact' }], // UX wave U10b (M4): last
    ]);
    // board ticket 420: the ask alone is listed always loaded (P4-A3's tools an edit needs were, until then)
    expect((list.result!.tools as { name: string; _meta?: unknown }[]).filter((t) => t._meta !== undefined)).toEqual([expect.objectContaining({ name: 'ask', _meta: { 'anthropic/alwaysLoad': true } })]);
    expect((await run.answered(run.mcp({ id: 2, method: 'resources/list' }))).error).toEqual({ code: -32601, message: 'Method not found: resources/list' });
    expect((await run.answered(run.mcp({ id: 0, method: 'initialize' }, 'maws2'))).error!.code).toBe(-32601);
    // handshake traffic is protocol, never an unknown frame or an event of its own
    expect(run.events.filter((e) => e.kind === 'frame.unknown' || e.kind.startsWith('maws.'))).toEqual([]);
    expect(run.transport.requestsOf('initialize')[0]!.request.sdkMcpServers).toEqual(['maws']);
    run.transport.exit(0);
    await run.session.exited;
  });

  // Board ticket 848: send_file left the server. A call, valid or not, is answered with the sentence that teaches the
  // path link; nothing is written and no delivery is told, live or on rebuild. A journal written before still yields its
  // `maws.delivery.file` (conformance/fixtures.test.ts, p1-maws-send-file).
  it('refuses a call of the retired send_file with the sentence, writes no artifact and yields no event, live and on rebuild', async () => {
    const documents = openDocuments(userData, () => {})!;
    const run = await mawsSession({}, { artifacts: () => documents.store });
    for (const args of [{ files: ['hello.txt'], caption: 'the greeting' }, { files: ['gone.txt'] }, { files: [] }]) {
      const rpc = await run.answered(run.call('send_file', args));
      expect(rpc.result, JSON.stringify(args)).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.sendFileRetired }], isError: true });
    }
    expect(documents.store.list({ kind: 'file' })).toEqual([]);
    expect(existsSync(join(userData, 'deliverables'))).toBe(false);
    expect(run.maws()).toEqual([]);
    run.transport.exit(0);
    await run.session.exited;
    expect(run.rebuilt()).toEqual(run.events);
    documents.close();
  });

  // U12a (M1; A1's test that fails before): the launch spec's browser backend decides the instructions at the handshake,
  // and the note a browser answer carries
  describe('a session launched with MAWS’s in-app browser as its backend (U12a)', () => {
    const BACKEND = { extraSettings: { env: { CUA_BROWSER_BACKENDS: '/tmp/maws-u12a/app-s.sock' } } };
    const initialize = { id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-code', version: '2.1.290' } } };
    const instructionsOf = async (spec: Partial<LaunchSpec>) => {
      const run = await mawsSession({}, {}, spec);
      return ((await run.answered(run.mcp(initialize))).result as { instructions: string }).instructions;
    };

    it('is given both paragraphs at initialize; a session without one, an empty one or other settings is given the first alone', async () => {
      expect(await instructionsOf(BACKEND)).toBe(mawsServerInstructions({ inAppBrowser: true, artifacts: true }));
      expect(await instructionsOf({})).toBe(MAWS_SERVER_INSTRUCTIONS);
      expect(await instructionsOf({ extraSettings: { env: { CUA_BROWSER_BACKENDS: '' } } })).toBe(MAWS_SERVER_INSTRUCTIONS);
      expect(await instructionsOf({ extraSettings: { env: { OTHER: 'x' }, permissions: { allow: [] } } })).toBe(MAWS_SERVER_INSTRUCTIONS);
    });

    it('a browser answer carries the window’s page and the note; another pane’s answer neither', async () => {
      const run = await mawsSession({}, {}, BACKEND);
      const opened = { kind: 'panel-tool', toolId: 'browser', tabId: 'browser:1', title: 'Browser' } as const;
      const page = run.call('show_pane', { pane: 'browser', target: 'http://localhost:4173/' }, 'toolu_page');
      await until(() => run.shows.length === 1, 'the pane request');
      run.session.answerPane(page, { ok: true, opened, page: 'reloaded' });
      expect((await run.answered(page)).result!.content![0]!.text).toBe(JSON.stringify({ status: 'shown', pane: 'browser', opened, page: 'reloaded', note: SHOW_PANE_NOTES.browser }, null, 2)); // the key order the agent reads
      const terminal = run.call('show_pane', { pane: 'terminal' }, 'toolu_term');
      await until(() => run.shows.length === 2, 'the second pane request');
      const term = { kind: 'panel-tool', toolId: 'terminal', tabId: 'terminal:1', title: 'Terminal' } as const;
      run.session.answerPane(terminal, { ok: true, opened: term });
      expect(JSON.parse((await run.answered(terminal)).result!.content![0]!.text)).toEqual({ status: 'shown', pane: 'terminal', opened: term });
      await until(() => run.maws().length === 2, 'the pane events');
      const [shown] = run.maws();
      expect(shown).toMatchObject({ kind: 'maws.pane.shown', toolUseId: 'toolu_page', pane: 'browser', target: 'http://localhost:4173/', opened, error: null }); // the journaled event's shape, unchanged
      expect(Object.keys(shown!)).not.toContain('page');
      expect(Object.keys(shown!)).not.toContain('note');
    });
  });

  it('show_pane asks the windows, answers what opened and yields maws.pane.shown; a refusal and an unknown pane too', async () => {
    const run = await mawsSession();
    const terminal = run.call('show_pane', { pane: 'terminal' }, 'toolu_term');
    await until(() => run.shows.length === 1, 'the pane request');
    expect(run.shows).toEqual([{ appSessionId: run.session.status().appSessionId, requestId: terminal, pane: 'terminal', target: null, line: null }]);
    expect(run.session.status().pendingRequests).toBe(1); // the call in flight
    const opened = { kind: 'panel-tool', toolId: 'terminal', tabId: 'terminal:1', title: 'Terminal' } as const;
    expect(run.session.answerPane(terminal, { ok: true, opened })).toBe('delivered');
    expect(run.session.answerPane(terminal, { ok: true, opened })).toBe('not_pending'); // a second window
    expect(JSON.parse((await run.answered(terminal)).result!.content![0]!.text)).toEqual({ status: 'shown', pane: 'terminal', opened });
    expect(run.session.status().pendingRequests).toBe(0);

    const unavailable = run.call('show_pane', { pane: 'tasks', target: 'release' }, 'toolu_tasks');
    await until(() => run.shows.length === 2, 'the second pane request');
    run.session.answerPane(unavailable, { ok: false, error: TOOL_ERRORS.paneUnavailable('tasks') });
    expect((await run.answered(unavailable)).result).toEqual({ content: [{ type: 'text', text: 'show_pane: the tasks pane is not available in this build of MAWS' }], isError: true });

    // UX wave U6d (O-44): the retired artifact pane is refused by the host with the sentence that teaches the link, and
    // is still a pane call with that error, live and on rebuild
    const retired = await run.answered(run.call('show_pane', { pane: 'artifact', target: 'launch-plan', at: { slide: 's2' } }, 'toolu_art'));
    expect(retired.result).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.artifactPaneRetired }], isError: true });
    const nope = await run.answered(run.call('show_pane', { pane: 'nope' }, 'toolu_nope'));
    expect(nope.result!.content![0]!.text).toBe(TOOL_ERRORS.unknownPane('nope'));
    const noTarget = await run.answered(run.call('show_pane', { pane: 'file' }, 'toolu_file'));
    expect(noTarget.result!.content![0]!.text).toBe(TOOL_ERRORS.targetRequired('file'));
    expect(run.shows).toHaveLength(2); // no refusal reached a window

    await until(() => run.maws().length === 4, 'the pane events');
    expect(run.maws()).toMatchObject([
      { kind: 'maws.pane.shown', toolUseId: 'toolu_term', requestId: terminal, pane: 'terminal', target: null, opened, error: null },
      { kind: 'maws.pane.shown', toolUseId: 'toolu_tasks', pane: 'tasks', target: 'release', opened: null, error: TOOL_ERRORS.paneUnavailable('tasks') },
      { kind: 'maws.pane.shown', toolUseId: 'toolu_art', pane: 'artifact', target: 'launch-plan', opened: null, error: TOOL_ERRORS.artifactPaneRetired },
      { kind: 'maws.pane.shown', toolUseId: 'toolu_file', pane: 'file', target: null, opened: null, error: TOOL_ERRORS.targetRequired('file') }, // admitted, refused by the host after
    ]);
    run.transport.exit(0);
    await run.session.exited;
    expect(run.rebuilt()).toEqual(run.events);
  });

  it('a show_pane no window answers fails with the timeout error after PANE_ANSWER_MS', async () => {
    const run = await mawsSession();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const id = run.call('show_pane', { pane: 'terminal' });
    for (let i = 0; i < 1000 && run.shows.length === 0; i++) await vi.advanceTimersByTimeAsync(0); // the frame's way in, at no time
    expect(run.shows).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(PANE_ANSWER_MS - 1);
    expect(run.answerOf(id)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    expect((await run.answered(id)).result).toEqual({ content: [{ type: 'text', text: 'show_pane: no MAWS window answered within 8 s' }], isError: true });
    await until(() => run.maws().length === 1, 'the pane event');
    expect(run.maws()[0]).toMatchObject({ kind: 'maws.pane.shown', opened: null, error: TOOL_ERRORS.paneTimeout });
    run.transport.exit(0);
    await run.session.exited;
  });

  it('a call the engine withdrew, and one in flight at exit, are answered with nothing', async () => {
    const run = await mawsSession();
    const withdrawn = run.call('show_pane', { pane: 'terminal' });
    const atExit = run.call('show_pane', { pane: 'terminal' });
    await until(() => run.shows.length === 2, 'both pane requests');
    run.transport.push({ type: 'control_cancel_request', request_id: withdrawn });
    await until(() => run.session.status().pendingRequests === 1, 'the withdrawal');
    expect(run.session.answerPane(withdrawn, { ok: true, opened: { kind: 'panel-tool', toolId: 'terminal', tabId: 't', title: 'Terminal' } })).toBe('not_pending');
    run.transport.exit(1);
    await run.session.exited;
    await new Promise((r) => setTimeout(r, 10));
    expect(run.answerOf(withdrawn)).toBeUndefined();
    expect(run.answerOf(atExit)).toBeUndefined();
    expect(run.maws()).toEqual([]);
    expect(run.session.status().pendingRequests).toBe(0);
  });

  // E1 review: an interrupted turn abandons the call through MCP's `notifications/cancelled` (the engine's MCP client,
  // the official SDK's request abort handler), naming the call's JSON-RPC id; no fixture records it, so the frame is
  // built in the envelope pass3/p1-sdk-mcp-roundtrip records for every notification (seq 10)
  it('a show_pane the engine abandoned with notifications/cancelled settles at once, answered with nothing', async () => {
    const run = await mawsSession();
    const id = run.mcp({ id: 42, method: 'tools/call', params: { name: 'show_pane', arguments: { pane: 'terminal' }, _meta: { 'claudecode/toolUseId': 'toolu_pane', progressToken: 42 } } });
    await until(() => run.shows.length === 1, 'the pane request');
    expect(run.session.status().pendingRequests).toBe(1);
    const note = run.mcp({ method: 'notifications/cancelled', params: { requestId: 42, reason: 'AbortError: This operation was aborted' } });
    await until(() => run.session.status().pendingRequests === 0, 'the abandoned call settled', PANE_ANSWER_MS / 8); // not the 8 s timeout
    expect(run.session.answerPane(id, { ok: true, opened: { kind: 'panel-tool', toolId: 'terminal', tabId: 't', title: 'Terminal' } })).toBe('not_pending');
    expect(JSON.stringify(await run.answered(note))).toBe('{"jsonrpc":"2.0","result":{},"id":0}');
    run.transport.exit(0);
    await run.session.exited;
    expect(run.answerOf(id)).toBeUndefined();
    expect(run.maws()).toEqual([]);
    expect(run.rebuilt()).toEqual(run.events);
  });
});

// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, M1; A1 and A2's host half): the launch spec's set
// decides what the session's `maws` server lists and the instructions it answers at initialize; a call of a tool the set
// leaves out is an unknown tool naming what the session has; the read MAWS attaches to a message that links an artifact
// is made with Artifacts off too (D10). Each tool listed is described as in every session (D9).
describe('a session’s set of MAWS’s tools (board ticket 421)', () => {
  const INIT = { id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-code', version: '2.1.290' } } };
  const set = (over: Partial<MawsToolSet>): MawsToolSet => ({ ...FULL_MAWS_TOOL_SET, ...over });
  const ARTIFACTS_OFF = withArtifacts(FULL_MAWS_TOOL_SET, false);
  const served = async (mawsTools: MawsToolSet | undefined) => {
    const run = await mawsSession({}, {}, mawsTools === undefined ? {} : { mawsTools });
    const instructions = ((await run.answered(run.mcp(INIT))).result as { instructions: string }).instructions;
    const tools = (await run.answered(run.mcp({ id: 1, method: 'tools/list' }))).result!.tools as { name: string }[];
    run.transport.exit(0);
    await run.session.exited;
    return { instructions, tools, names: tools.map((tool) => tool.name) };
  };

  it('a spec with no set, or the full set, lists every tool with the whole paragraph', async () => {
    for (const mawsTools of [undefined, FULL_MAWS_TOOL_SET]) expect(await served(mawsTools)).toEqual({ instructions: MAWS_SERVER_INSTRUCTIONS, tools: mawsToolList(), names: [...MAWS_TOOL_NAMES] });
  });

  it('each switch off alone removes exactly its group, each tool left listed as in every session', async () => {
    const cases: [MawsToolSet, string[]][] = [
      [set({ documents: false }), ['artifact_edit', 'artifact_comments', 'artifact_reply', 'artifact_resolve']],
      [set({ dashboards: false }), ['artifact_dataset']],
      [set({ auxiliary: false }), ['show_pane']],
      [set({ question: 'engine' }), ['ask']],
    ];
    for (const [mawsTools, gone] of cases) {
      const { instructions, tools, names } = await served(mawsTools);
      expect(names, JSON.stringify(mawsTools)).toEqual(MAWS_TOOL_NAMES.filter((name) => !gone.includes(name)));
      expect(tools).toEqual(mawsToolList().filter((tool) => names.includes(tool.name)));
      expect(instructions).toBe(MAWS_SERVER_INSTRUCTIONS);
    }
  });

  // The question sheet's C7 (the flip): the status says the set the launch lists by, the full set included, so Session
  // info reads what the launch is served rather than the record's set
  it('the status carries the set the launch lists by: a spec’s, or the full set for a spec with none', async () => {
    for (const [mawsTools, expected] of [[undefined, FULL_MAWS_TOOL_SET], [set({ question: 'engine' }), set({ question: 'engine' })], [ARTIFACTS_OFF, ARTIFACTS_OFF]] as const) {
      const run = await mawsSession({}, {}, mawsTools === undefined ? {} : { mawsTools });
      const names = ((await run.answered(run.mcp({ id: 1, method: 'tools/list' }))).result!.tools as { name: string }[]).map((tool) => tool.name);
      const status = run.session.status();
      expect(status.mawsTools, JSON.stringify(mawsTools)).toEqual(expected);
      expect(names).toEqual(listedTools(status.mawsTools!));
      run.transport.exit(0);
      await run.session.exited;
    }
  });

  it('Artifacts off lists no artifact tool and gives no sentence about artifacts; the file sentences stay', async () => {
    const { instructions, names } = await served(ARTIFACTS_OFF);
    expect(names).toEqual(['ask', 'show_pane']);
    expect(instructions).toBe(MAWS_FILE_INSTRUCTIONS);
    expect(instructions).not.toMatch(/artifact/i);
  });

  it('Dashboards on with Documents off binds data and edits no blocks; everything off lists nothing', async () => {
    const bindOnly = await served(set({ documents: false }));
    expect(bindOnly.names).toContain('artifact_dataset');
    expect(bindOnly.names).not.toContain('artifact_edit');
    const none = await served({ ...ARTIFACTS_OFF, auxiliary: false, question: 'engine' });
    expect(none).toEqual({ instructions: MAWS_FILE_INSTRUCTIONS, tools: [], names: [] });
  });

  it('a call of a tool the set leaves out is an unknown tool naming the tools the session has', async () => {
    const run = await mawsSession({}, {}, { mawsTools: { ...ARTIFACTS_OFF, question: 'engine' } });
    for (const name of ['artifact_create', 'ask']) {
      const refused = await run.answered(run.call(name, name === 'ask' ? { questions: [{ question: 'Which?', modality: 'text' }] } : { title: 'Tide table', content: '<p>x</p>' }));
      expect(refused.result, name).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.unknownTool(name, ['show_pane']) }], isError: true });
    }
    expect(TOOL_ERRORS.unknownTool('ask', ['show_pane'])).toBe('unknown tool "ask"; the maws server has show_pane');
    run.transport.exit(0);
    await run.session.exited;
  });

  it('a message that links an artifact still carries its read with Artifacts off (D10)', async () => {
    const documents = openDocuments(userData, () => {})!;
    try {
      const page = await documents.store.create({ kind: 'html', title: 'Tide table', content: { bytes: Buffer.from('<p>Low tide at 06:10.</p>'), name: 'index.html' } }, { kind: 'human' });
      const run = await mawsSession({}, { artifacts: () => documents.store }, { mawsTools: ARTIFACTS_OFF });
      await run.session.send(`Check [the tide table](maws-artifact:${page.id}).`);
      const users = () => run.transport.writes.filter((f): f is Extract<StdinFrame, { type: 'user' }> => f.type === 'user');
      await until(() => users().length === 1, 'the message with its linked read');
      const blocks = users()[0]!.message.content as unknown as { text: string }[];
      expect(linkedReadOf(blocks[1]!.text)).toMatchObject({ artifactId: page.id, title: 'Tide table' });
      run.transport.exit(0);
      await run.session.exited;
    } finally {
      documents.close();
    }
  });
});

// E1 M2: the ask lifecycle (residue 12's claim, write, commit; G6's table in host memory)
describe('ask on an EngineSession (scripted)', () => {
  const QUESTIONS = [
    { question: 'Which colour?', header: 'Colour', modality: 'choice', options: [{ label: 'Red' }, { label: 'Blue' }] },
    { id: 'title', question: 'What should the title be?', modality: 'text' },
    { question: 'Which folder?', modality: 'folder' },
  ];
  const HELD = [{ ...QUESTIONS[0], id: 'q1' }, QUESTIONS[1], { ...QUESTIONS[2], id: 'q3' }];
  const ANSWERS: AskAnswer[] = [
    { id: 'q1', question: 'Which colour?', status: 'answered', value: ['Blue'] },
    { id: 'title', question: 'What should the title be?', status: 'skipped' },
    { id: 'q3', question: 'Which folder?', status: 'decide_for_me' },
  ];
  const isAnswerTo = (id: RequestId) => (frame: StdinFrame) => frame.type === 'control_response' && (frame as { response: { request_id: string } }).response.request_id === id;
  const metaOf = (rows: JournalRow[], event: string) => rows.filter((r) => r.direction === 'meta' && (r.frame as { event?: string }).event === event);

  it('a blocking ask holds its call until answered, then answers the AskResult (a skip has no value) and yields opened, answered', async () => {
    const run = await mawsSession();
    const id = run.call('ask', { blocking: true, title: 'Setup', questions: QUESTIONS }, 'toolu_ask');
    await until(() => run.session.asks().length === 1, 'the pending ask');
    expect(run.session.asks()).toEqual([{ askId: 'toolu_ask', toolUseId: 'toolu_ask', requestId: id, blocking: true, title: 'Setup', context: null, questions: HELD, openedAt: expect.any(String) }]);
    expect(run.session.status().pendingRequests).toBe(1); // the call in flight, counted once
    expect(run.answerOf(id)).toBeUndefined();
    expect(run.maws()).toMatchObject([{ kind: 'maws.ask.opened', askId: 'toolu_ask', toolUseId: 'toolu_ask', requestId: id, blocking: true, title: 'Setup', context: null, questions: HELD }]);

    expect(await run.session.answerAsk('nope', ANSWERS)).toBe('not_pending');
    expect(await run.session.answerAsk('toolu_ask', ANSWERS)).toBe('delivered');
    const rpc = await run.answered(id);
    expect(rpc).toEqual({ jsonrpc: '2.0', id: expect.any(Number), result: { content: [{ type: 'text', text: JSON.stringify({ status: 'answered', askId: 'toolu_ask', answers: ANSWERS }, null, 2) }] } });
    expect(await run.session.answerAsk('toolu_ask', ANSWERS)).toBe('not_pending'); // answered once
    expect(run.session.asks()).toEqual([]);
    await until(() => run.session.status().pendingRequests === 0, 'the call settled');
    await until(() => run.maws().length === 2, 'the answered event');
    expect(run.maws()[1]).toMatchObject({ kind: 'maws.ask.answered', askId: 'toolu_ask', toolUseId: 'toolu_ask', answers: ANSWERS, delivery: 'result' });
    expect(run.transport.writes.filter(isAnswerTo(id))).toHaveLength(1); // the call's own settling wrote nothing more
    run.transport.exit(0);
    await run.session.exited;
    expect(run.rebuilt()).toEqual(run.events);
  });

  it('an async ask answers {status: asked} at once; its answers go as a next steer, then maws_ask_answered', async () => {
    const run = await mawsSession();
    const id = run.call('ask', { blocking: false, questions: [QUESTIONS[0]] }, 'toolu_async');
    const ack = await run.answered(id);
    expect(JSON.parse(ack.result!.content![0]!.text)).toEqual({ status: 'asked', askId: 'toolu_async' });
    expect(run.session.asks()).toMatchObject([{ askId: 'toolu_async', blocking: false }]);
    await until(() => run.session.status().pendingRequests === 1, 'the async ask counted');
    const answers = [ANSWERS[0]!];
    expect(await run.session.answerAsk('toolu_async', answers)).toBe('delivered');
    const steer = run.transport.writes.find((w) => w.type === 'user') as { message: { content: string }; priority: string; uuid: string };
    expect(steer.priority).toBe('next');
    expect(steer.message.content).toBe(askSteerText('toolu_async', [HELD[0]!] as never, answers));
    // board ticket 711: the user-role message holds no text the model wrote: the question's header, its words and the
    // label picked neither on its line nor in its block, where the answer's question is empty and the pick is its place;
    // the event keeps the answers as given
    expect(steer.message.content.split('\n')[1]).toBe('1. option 2'); // the label picked, by its place
    for (const words of ['Colour', 'Which colour?', 'Blue']) expect(steer.message.content).not.toContain(words);
    const rows = run.journal.rows;
    const steerRow = rows.find((r) => r.direction === 'out' && (r.frame as { type?: string }).type === 'user')!;
    const [meta] = metaOf(rows, 'maws_ask_answered');
    expect(meta!.frame).toEqual({ event: 'maws_ask_answered', askId: 'toolu_async', toolUseId: 'toolu_async', answers });
    expect(meta!.seq).toBe(steerRow.seq - 1); // the steer write's preface: journaled only with a successful write, just before its row
    expect(run.session.asks()).toEqual([]);
    expect(run.session.status().pendingRequests).toBe(0);
    expect(run.maws().map((e) => e.kind)).toEqual(['maws.ask.opened', 'maws.ask.answered']);
    expect(run.maws()[1]).toMatchObject({ askId: 'toolu_async', answers, delivery: 'steer' });
    run.transport.exit(0);
    await run.session.exited;
    expect(run.rebuilt()).toEqual(run.events);
  });

  // P2-C3 (the P2 spec's Decision Log 35; pass3/p2-c3-subagent-ask): the subagent's tool use arrives in an assistant
  // frame under its parent before the call, so the host holds its async ask as a blocking one
  it("a subagent's async ask is held as a blocking one: no acknowledgement, its answers (with a note) in its own result, nothing steered; live and on rebuild", async () => {
    const run = await mawsSession();
    const toolUse = (id: string, parent: string | null) =>
      run.transport.push({ type: 'assistant', message: { id: `msg_${id}`, model: 'm', role: 'assistant', content: [{ type: 'tool_use', id, name: 'mcp__maws__ask', input: { blocking: false, questions: [QUESTIONS[0]] } }] }, parent_tool_use_id: parent, session_id: 's', uuid: `a-${id}` });
    toolUse('toolu_sub', 'toolu_agent');
    const id = run.call('ask', { blocking: false, questions: [QUESTIONS[0]] }, 'toolu_sub');
    await until(() => run.session.asks().length === 1, 'the subagent’s ask');
    expect(run.session.asks()).toMatchObject([{ askId: 'toolu_sub', blocking: true }]);
    expect(run.answerOf(id)).toBeUndefined(); // no {status: 'asked'}: the call waits
    expect(run.maws()).toMatchObject([{ kind: 'maws.ask.opened', askId: 'toolu_sub', blocking: true }]);

    const answers: AskAnswer[] = [{ ...ANSWERS[0]!, note: 'the darker blue' }];
    expect(await run.session.answerAsk('toolu_sub', answers)).toBe('delivered');
    const rpc = await run.answered(id);
    expect(JSON.parse(rpc.result!.content![0]!.text)).toEqual({ status: 'answered', askId: 'toolu_sub', answers });
    expect(run.transport.writes.filter((w) => w.type === 'user')).toEqual([]); // nothing into the main conversation
    expect(metaOf(run.journal.rows, 'maws_ask_answered')).toEqual([]);
    await until(() => run.maws().length === 2, 'the answered event');
    expect(run.maws()[1]).toMatchObject({ kind: 'maws.ask.answered', askId: 'toolu_sub', answers, delivery: 'result' });

    // the main conversation's own async ask beside it is unchanged
    toolUse('toolu_main', null);
    const ack = await run.answered(run.call('ask', { blocking: false, questions: [QUESTIONS[0]] }, 'toolu_main'));
    expect(JSON.parse(ack.result!.content![0]!.text)).toEqual({ status: 'asked', askId: 'toolu_main' });
    expect(run.session.asks()).toMatchObject([{ askId: 'toolu_main', blocking: false }]);
    run.transport.exit(0);
    await run.session.exited;
    expect(run.rebuilt()).toEqual(run.events);
  });

  it('refuses answers that do not fit the questions before any claim, writing nothing', async () => {
    const run = await mawsSession();
    run.call('ask', { blocking: true, questions: QUESTIONS }, 'toolu_bad');
    await until(() => run.session.asks().length === 1, 'the pending ask');
    await expect(run.session.answerAsk('toolu_bad', ANSWERS.slice(1))).rejects.toThrow(AskAnswerMismatch);
    await expect(run.session.answerAsk('toolu_bad', ANSWERS.slice(1))).rejects.toThrow('ask toolu_bad: no answer for question q1');
    expect(run.transport.writes.filter((w) => w.type === 'control_response')).toEqual([]);
    expect(await run.session.answerAsk('toolu_bad', ANSWERS)).toBe('delivered'); // still pending, still answerable
    run.transport.exit(0);
    await run.session.exited;
  });

  it('a second submit while the first is being written is not_pending', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let holding: RequestId | null = null;
    const run = await mawsSession({ holdWrite: (frame) => (holding !== null && isAnswerTo(holding)(frame) ? held : null) });
    holding = run.call('ask', { blocking: true, questions: QUESTIONS }, 'toolu_twice');
    await until(() => run.session.asks().length === 1, 'the pending ask');
    const first = run.session.answerAsk('toolu_twice', ANSWERS);
    expect(await run.session.answerAsk('toolu_twice', ANSWERS)).toBe('not_pending');
    expect(run.session.asks()).toHaveLength(1); // listed while being answered
    release();
    expect(await first).toBe('delivered');
    run.transport.exit(0);
    await run.session.exited;
  });

  it.each([true, false])('a refused write (blocking %s) is write_failed with the ask still listed and no answered row; a retry delivers', async (blocking) => {
    let failing = true;
    let askRequest: RequestId | null = null;
    const isAnswerWrite = (frame: StdinFrame) => (blocking ? askRequest !== null && isAnswerTo(askRequest)(frame) : frame.type === 'user');
    const run = await mawsSession({ failWrite: (frame) => failing && isAnswerWrite(frame) });
    askRequest = run.call('ask', { blocking, questions: QUESTIONS }, 'toolu_retry');
    await until(() => run.session.asks().length === 1, 'the pending ask');
    expect(await run.session.answerAsk('toolu_retry', ANSWERS)).toBe('write_failed');
    expect(run.session.asks()).toMatchObject([{ askId: 'toolu_retry' }]);
    expect(metaOf(run.journal.rows, 'maws_ask_answered')).toEqual([]);
    expect(run.maws().map((e) => e.kind)).toEqual(['maws.ask.opened']);
    failing = false;
    expect(await run.session.answerAsk('toolu_retry', ANSWERS)).toBe('delivered');
    await until(() => run.maws().length === 2, 'the answered event');
    expect(run.maws()[1]).toMatchObject({ kind: 'maws.ask.answered', delivery: blocking ? 'result' : 'steer' });
    run.transport.exit(0);
    await run.session.exited;
    expect(run.rebuilt()).toEqual(run.events);
  });

  // M2 fix wave: the answer reached the engine but its journal row could not be written (disk full): never `delivered`,
  // never retryable (a retry would deliver the answers twice); the session ends the process through its journal-failure
  // path, and the exit cancels the ask
  it.each([true, false])('a live journal failure on the answer (blocking %s) is write_failed, not retryable, and the session ends', async (blocking) => {
    const run = await mawsSession();
    const askRequest = run.call('ask', { blocking, questions: QUESTIONS }, 'toolu_disk');
    await until(() => run.session.asks().length === 1, 'the pending ask');
    run.journal.failOnce = (direction, frame) =>
      blocking ? direction === 'out' && isAnswerTo(askRequest)(frame as StdinFrame) : direction === 'meta' && (frame as { event?: string }).event === 'maws_ask_answered';
    expect(await run.session.answerAsk('toolu_disk', ANSWERS)).toBe('write_failed');
    expect(await run.session.answerAsk('toolu_disk', ANSWERS)).toBe('not_pending'); // claimed: no second delivery
    expect(metaOf(run.journal.rows, 'transport_error').map((r) => r.frame)).toContainEqual({ event: 'transport_error', code: 'journal_failed', message: 'journal write failed: ENOSPC: no space left on device' });
    expect(metaOf(run.journal.rows, 'maws_ask_answered')).toEqual([]);
    expect(run.logs.some((m) => m.includes('journal write failed') && m.includes('ending the process'))).toBe(true);
    run.transport.exit(0);
    await run.session.exited;
    expect(run.session.asks()).toEqual([]);
    expect(run.maws().map((e) => e.kind)).toEqual(['maws.ask.opened', 'maws.ask.cancelled']); // never answered
    expect(run.rebuilt()).toEqual(run.events);
  });

  it('an exit during an answer is write_failed, then every pending ask is cancelled before the exit row', async () => {
    let holding: RequestId | null = null;
    let reached = false;
    const run = await mawsSession({ holdWrite: (frame) => (holding !== null && isAnswerTo(holding)(frame) ? ((reached = true), new Promise<void>(() => {})) : null) });
    holding = run.call('ask', { blocking: true, questions: QUESTIONS }, 'toolu_exit');
    run.call('ask', { blocking: false, questions: QUESTIONS }, 'toolu_later');
    await until(() => run.session.asks().length === 2, 'both asks');
    const answering = run.session.answerAsk('toolu_exit', ANSWERS);
    await until(() => reached, 'the answer on its way to the pipe');
    run.transport.exit(1);
    await run.session.exited;
    expect(await answering).toBe('write_failed');
    expect(run.session.asks()).toEqual([]);
    const rows = run.journal.rows;
    const cancelled = metaOf(rows, 'maws_ask_cancelled');
    expect(cancelled.map((r) => r.frame)).toEqual([
      { event: 'maws_ask_cancelled', askId: 'toolu_exit', toolUseId: 'toolu_exit', reason: 'exit' },
      { event: 'maws_ask_cancelled', askId: 'toolu_later', toolUseId: 'toolu_later', reason: 'exit' },
    ]);
    const exitRow = metaOf(rows, 'exit')[0]!;
    expect(cancelled.every((r) => r.seq < exitRow.seq)).toBe(true);
    expect(run.maws().filter((e) => e.kind === 'maws.ask.cancelled')).toMatchObject([{ askId: 'toolu_exit', reason: 'exit' }, { askId: 'toolu_later', reason: 'exit' }]);
    expect(run.answerOf(holding)).toBeUndefined();
    expect(run.rebuilt()).toEqual(run.events);
  });

  it('an ask the engine withdrew is cancelled (withdrawn) and answered with nothing', async () => {
    const run = await mawsSession();
    const id = run.call('ask', { blocking: true, questions: QUESTIONS }, 'toolu_gone');
    await until(() => run.session.asks().length === 1, 'the pending ask');
    run.transport.push({ type: 'control_cancel_request', request_id: id });
    await until(() => run.session.asks().length === 0, 'the withdrawal');
    expect(await run.session.answerAsk('toolu_gone', ANSWERS)).toBe('not_pending');
    expect(metaOf(run.journal.rows, 'maws_ask_cancelled').map((r) => r.frame)).toEqual([{ event: 'maws_ask_cancelled', askId: 'toolu_gone', toolUseId: 'toolu_gone', reason: 'withdrawn' }]);
    await until(() => run.maws().length === 2, 'the cancelled event');
    expect(run.maws()[1]).toMatchObject({ kind: 'maws.ask.cancelled', askId: 'toolu_gone', reason: 'withdrawn' });
    run.transport.exit(0);
    await run.session.exited;
    expect(run.answerOf(id)).toBeUndefined();
    expect(run.rebuilt()).toEqual(run.events);
  });

  it('a refused ask call answers an error, holds nothing and yields no maws event; without _meta the askId is the request id', async () => {
    const run = await mawsSession();
    const refused = await run.answered(run.call('ask', { blocking: true, questions: [{ question: 'Q?', modality: 'choice' }] }));
    expect(refused.result!.isError).toBe(true);
    expect(refused.result!.content![0]!.text).toMatch(/^ask: invalid arguments: /);
    expect(run.session.asks()).toEqual([]);
    expect(run.maws()).toEqual([]);
    const bare = run.mcp({ id: 99, method: 'tools/call', params: { name: 'ask', arguments: { blocking: false, questions: [QUESTIONS[1]] } } });
    expect(JSON.parse((await run.answered(bare)).result!.content![0]!.text)).toEqual({ status: 'asked', askId: bare });
    expect(run.maws()).toMatchObject([{ kind: 'maws.ask.opened', askId: bare, toolUseId: null }]);
    run.transport.exit(0);
    await run.session.exited;
    expect(run.rebuilt()).toEqual(run.events);
  });
});

// Board ticket 420 (the tool-choice plan's A10): a live call without `blocking` is refused with the one sentence that
// names it; the normaliser, reading the call as records are read, opens its ask and the refusal closes it, so the row reads
// as the call's error; asked again with `blocking: false`, the call returns at once and the ask waits for its answer
describe('ask with blocking required on an EngineSession (scripted, board ticket 420)', () => {
  const QUESTIONS = [{ question: 'Which colour?', modality: 'choice', options: [{ label: 'Red' }, { label: 'Blue' }] }];

  it('a call without blocking is refused with the sentence and holds nothing; asked again with false it is acknowledged and waits', async () => {
    const run = await mawsSession();
    const refused = await run.answered(run.call('ask', { questions: QUESTIONS }, 'toolu_bare'));
    expect(refused.result).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.askBlockingRequired }], isError: true });
    expect(run.session.asks()).toEqual([]);
    expect(run.session.brokerItems()).toEqual([]);
    const again = await run.answered(run.call('ask', { blocking: false, questions: QUESTIONS }, 'toolu_again'));
    expect(JSON.parse(again.result!.content![0]!.text)).toEqual({ status: 'asked', askId: 'toolu_again' });
    expect(run.session.asks()).toMatchObject([{ askId: 'toolu_again', blocking: false }]);
    expect(run.maws().map((e) => [e.kind, (e as { askId?: string }).askId, (e as { blocking?: boolean }).blocking])).toEqual([
      ['maws.ask.opened', 'toolu_bare', true], // as a record without it reads; its refusal closes it
      ['maws.ask.opened', 'toolu_again', false],
    ]);
    run.transport.exit(0);
    await run.session.exited;
    expect(run.rebuilt()).toEqual(run.events);
  });
});

// E1 M4b (the architect's ruling 1): a blocking ask waits on the human as an AskUserQuestion does, so it is a `question`
// attention item published with the broker's list (Overview card, Needs-you, notifier) until it is answered or
// cancelled, and `session.pendingRequest` answers its `maws.ask.opened` event for the card. (P2-C2: an async ask is an
// `async_input` item, below.)
describe('a blocking ask as a question attention item (scripted)', () => {
  const QUESTIONS = [{ question: 'Which colour?', modality: 'choice', options: [{ label: 'Red' }, { label: 'Blue' }] }];
  const ANSWERS: AskAnswer[] = [{ id: 'q1', question: 'Which colour?', status: 'answered', value: ['Blue'] }];

  // The session wired to a SessionStream as `registerEngineIpc` wires it, with every published list kept.
  async function attended() {
    const run = await mawsSession();
    const published: AttentionItem[][] = [];
    const stream = new SessionStream({ appSessionId: run.session.status().appSessionId, launchId: 'L', sessionId: null, journalPath: join(userData, 'L.jsonl'), emit: () => true });
    run.session.on('events', (events) => stream.events(events));
    run.session.on('brokerItems', (items) => {
      published.push(items);
      stream.brokerItems(items);
    });
    return { ...run, published, stream, last: () => published.at(-1) ?? [] };
  }

  it('is pending while the ask waits, with its summary and request, and retires once answered', async () => {
    const run = await attended();
    const id = run.call('ask', { blocking: true, title: 'Setup', questions: QUESTIONS }, 'toolu_att');
    await until(() => run.session.asks().length === 1, 'the pending ask');
    const { appSessionId } = run.session.status();
    const openedAt = run.session.asks()[0]!.openedAt;
    const item: AttentionItem = {
      id: `${appSessionId}:${id}` as AttentionId, appSessionId, sessionId: run.session.status().engineSessionId as SessionId, kind: 'question',
      request: { requestId: id, toolUseId: 'toolu_att' as ToolUseId, taskId: null, agentId: null }, summary: 'Setup', createdAt: openedAt, state: 'pending', stateChangedAt: openedAt, expiresAt: null,
    };
    expect(run.last()).toEqual([item]);
    expect(run.session.brokerItems()).toEqual([item]); // what a reload reads
    const opened = run.maws().find((e) => e.kind === 'maws.ask.opened');
    expect(run.stream.pendingRequest(id)).toEqual(opened);

    expect(await run.session.answerAsk('toolu_att', ANSWERS)).toBe('delivered');
    expect(run.last()).toEqual([]);
    expect(run.session.brokerItems()).toEqual([]);
    expect(run.stream.pendingRequest(id)).toBeNull();
    run.transport.exit(0);
    await run.session.exited;
  });

  // P2-C2 (the P2 spec's Decision Log 32, reversing E1's "an async ask is none"): a question that can wait raises the
  // `async_input` item a need-input mark raised, retired when its answer is committed or the ask is cancelled.
  it('an async ask is an async_input item while it waits, retired once its answer is committed; an exit counts it no lost question', async () => {
    const run = await attended();
    const id = run.call('ask', { blocking: false, title: 'Later', questions: QUESTIONS }, 'toolu_later');
    await until(() => run.last().length === 1, 'the async ask’s item');
    const { appSessionId } = run.session.status();
    expect(run.last()).toEqual([expect.objectContaining({
      id: `${appSessionId}:${id}`, kind: 'async_input', summary: 'Later', state: 'pending',
      request: { requestId: id, toolUseId: 'toolu_later', taskId: null, agentId: null },
    })]);
    expect(run.last()[0]).not.toHaveProperty('anchor'); // anchored to the ask by its request, never to a mark
    expect(run.stream.pendingRequest(id)).toEqual(run.maws().find((e) => e.kind === 'maws.ask.opened'));
    expect(await run.session.answerAsk('toolu_later', ANSWERS)).toBe('delivered');
    expect(run.last()).toEqual([]);
    expect(run.stream.pendingRequest(id)).toBeNull();

    run.call('ask', { blocking: false, questions: QUESTIONS }, 'toolu_cut');
    await until(() => run.last().length === 1, 'the second async ask’s item');
    run.transport.exit(1);
    await run.session.exited;
    expect(run.last()).toEqual([]); // cancelled with the process
    expect(run.session.brokerItems()).toEqual([]);
  });

  it('summarises an untitled ask by its first question, and retires when the engine withdraws it or the process ends', async () => {
    const run = await attended();
    const gone = run.call('ask', { blocking: true, questions: QUESTIONS }, 'toolu_gone');
    run.call('ask', { blocking: true, questions: QUESTIONS }, 'toolu_exit');
    await until(() => run.session.asks().length === 2, 'both asks');
    expect(run.last().map((i) => [i.request.toolUseId, i.summary, i.state])).toEqual([['toolu_gone', 'Which colour?', 'pending'], ['toolu_exit', 'Which colour?', 'pending']]);
    run.transport.push({ type: 'control_cancel_request', request_id: gone });
    await until(() => run.session.asks().length === 1, 'the withdrawal');
    expect(run.last().map((i) => i.request.toolUseId)).toEqual(['toolu_exit']);
    expect(run.stream.pendingRequest(gone)).toBeNull();
    run.transport.exit(1);
    await run.session.exited;
    expect(run.last()).toEqual([]);
    expect(run.session.brokerItems()).toEqual([]);
  });

  // E1 review: the user interrupts the turn while a blocking ask waits. The engine's MCP client drops the call and says
  // so with `notifications/cancelled` naming its JSON-RPC id (no control_cancel_request); the ask is withdrawn exactly as
  // a withdrawn control request withdraws it, so nobody can answer it and no one sees an answer the model never got.
  it('a blocking ask abandoned by notifications/cancelled is cancelled (withdrawn): item gone, nothing written, rebuild equal', async () => {
    const run = await attended();
    const id = run.mcp({ id: 7, method: 'tools/call', params: { name: 'ask', arguments: { blocking: true, title: 'Setup', questions: QUESTIONS }, _meta: { 'claudecode/toolUseId': 'toolu_int', progressToken: 7 } } });
    await until(() => run.session.asks().length === 1, 'the pending ask');
    expect(run.last().map((i) => [i.kind, i.request.toolUseId])).toEqual([['question', 'toolu_int']]);
    expect(run.session.status().pendingRequests).toBe(1);
    run.mcp({ method: 'notifications/cancelled', params: { requestId: 999, reason: 'not a call' } }); // names no call: nothing
    const note = run.mcp({ method: 'notifications/cancelled', params: { requestId: 7, reason: 'AbortError: This operation was aborted' } });
    await until(() => run.session.asks().length === 0, 'the withdrawal');
    expect(run.last()).toEqual([]);
    expect(run.session.brokerItems()).toEqual([]);
    expect(run.stream.pendingRequest(id)).toBeNull();
    await until(() => run.session.status().pendingRequests === 0, 'the call settled');
    const writes = run.transport.writes.length;
    expect(await run.session.answerAsk('toolu_int', ANSWERS)).toBe('not_pending');
    expect(run.transport.writes.length).toBe(writes); // a later Submit writes nothing
    const cancelled = run.journal.rows.filter((r) => r.direction === 'meta' && (r.frame as { event?: string }).event === 'maws_ask_cancelled');
    expect(cancelled.map((r) => r.frame)).toEqual([{ event: 'maws_ask_cancelled', askId: 'toolu_int', toolUseId: 'toolu_int', reason: 'withdrawn' }]);
    expect(JSON.stringify(await run.answered(note))).toBe('{"jsonrpc":"2.0","result":{},"id":0}'); // the notification's own request
    run.transport.exit(0);
    await run.session.exited;
    expect(run.answerOf(id)).toBeUndefined();
    expect(run.maws().map((e) => e.kind)).toEqual(['maws.ask.opened', 'maws.ask.cancelled']);
    expect(run.maws()[1]).toMatchObject({ kind: 'maws.ask.cancelled', askId: 'toolu_int', toolUseId: 'toolu_int', reason: 'withdrawn' });
    expect(run.rebuilt()).toEqual(run.events);
  });

  // M5 fix: exit parity with an AskUserQuestion. The broker confirmed the ask's permission at its tools/call, so it is
  // no longer the broker's loss; the blocking ask, still published, is counted (and named) as a question lost. An async
  // ask (P2-C2: an `async_input` item while it waits) is not counted.
  it('a blocking ask pending at the exit is lost attention on the exit row and the process.exited event; an async one is not', async () => {
    const run = await attended();
    run.transport.push({ type: 'control_request', request_id: 'perm-1', request: { subtype: 'can_use_tool', tool_name: 'mcp__maws__ask', input: { questions: QUESTIONS }, tool_use_id: 'toolu_lost' } });
    await until(() => run.last().length === 1, 'the permission');
    expect(await run.session.answer('perm-1' as RequestId, { kind: 'permission', decision: 'allow', scope: 'once' })).toBe('delivered');
    run.call('ask', { blocking: true, questions: QUESTIONS }, 'toolu_lost');
    run.call('ask', { blocking: false, questions: QUESTIONS }, 'toolu_async');
    await until(() => run.session.asks().length === 2, 'both asks');
    expect(run.last().map((i) => [i.kind, i.state])).toEqual([['permission', 'confirmed'], ['question', 'pending'], ['async_input', 'pending']]); // P2-C2: the async ask's item
    run.transport.exit(1);
    expect((await run.session.exited).lostAttentionCount).toBe(1);
    const exitRow = run.journal.rows.find((r) => r.direction === 'meta' && (r.frame as { event?: string }).event === 'exit')!;
    expect(exitRow.frame).toMatchObject({ event: 'exit', reason: 'crash', lostAttentionCount: 1, lostAskCount: 1 });
    expect(run.events.at(-1)).toMatchObject({ kind: 'process.exited', reason: 'crash', lostAttentionCount: 1, lostAskCount: 1 });
    expect(run.rebuilt()).toEqual(run.events);
  });

  it('an exit with no blocking ask pending writes no lostAskCount', async () => {
    const run = await attended();
    await run.answered(run.call('ask', { blocking: false, questions: QUESTIONS }, 'toolu_async'));
    run.transport.exit(1);
    expect((await run.session.exited).lostAttentionCount).toBe(0);
    const exitRow = run.journal.rows.find((r) => r.direction === 'meta' && (r.frame as { event?: string }).event === 'exit')!;
    expect(exitRow.frame).not.toHaveProperty('lostAskCount');
    expect(run.events.at(-1)).not.toHaveProperty('lostAskCount');
  });
  // P2-C2: E1's 'an async ask is no attention item' is reversed (Decision Log 32); the async_input case above.
});

// E2 start (E2 execution document, M1 step 5; P3-A M6: over the artifact store, `artifact_publish` for the retired
// update; P3-L M6b: no X12 mirror): the artifact tools on the same scripted session: the store's write,
// `maws.delivery.artifact` live and on rebuild, the refusals, the capture bridge, the turn version
describe('the artifact tools on an EngineSession (scripted)', () => {
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
  const json = (rpc: Rpc) => JSON.parse(rpc.result!.content!.find((b) => (b as { type?: string }).type === 'text')!.text) as Record<string, unknown>;
  let documents: Documents;
  beforeEach(() => {
    documents = openDocuments(userData, () => {})!;
  });
  afterEach(() => documents.close());
  const withStore = (session: Partial<EngineSessionOptions> = {}) => mawsSession({}, { artifacts: () => documents.store, ...session });

  it('create and publish write the store and yield maws.delivery.artifact, live and on rebuild; a refusal yields nothing', async () => {
    writeFileSync(join(cwd, 'dashboard.html'), '<h1 style="color:red">HELLO_E2</h1>');
    const run = await withStore();
    const appSessionId = run.session.status().appSessionId;
    const create = run.call('artifact_create', { id: 'dash', html_path: 'dashboard.html', title: 'Dashboard' }, 'toolu_create');
    const created = json(await run.answered(create));
    expect(created).toMatchObject({ status: 'created', id: 'dash', version: 1, title: 'Dashboard', externalReferences: 0 });
    const deliverableId = created.deliverableId as string;
    expect(created.artifactId).toBe(deliverableId);
    expect(existsSync(join(userData, 'deliverables'))).toBe(false);

    const publish = run.call('artifact_publish', { artifact: 'dash', baseRevision: created.revision, files: { 'index.html': '<h1 style="color:blue">HELLO_E2</h1>' } }, 'toolu_publish');
    const published = json(await run.answered(publish));
    expect(published).toMatchObject({ status: 'published', id: 'dash', deliverableId, version: 2, title: 'Dashboard', changed: ['index.html'] });
    expect(documents.store.listVersions(deliverableId).map((v) => v.actor)).toEqual([{ kind: 'session', appSessionId }, { kind: 'session', appSessionId }]);

    const listed = json(await run.answered(run.call('artifact_list', {}, 'toolu_list')));
    expect(listed).toMatchObject({ status: 'listed', artifacts: [{ id: deliverableId, handle: 'dash', kind: 'html', title: 'Dashboard', lastEditor: { by: 'this session' } }] });
    const refused = await run.answered(run.call('artifact_publish', { artifact: 'nope', baseRevision: 1, files: { 'index.html': 'x' } }, 'toolu_nope'));
    expect(refused.result).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.noArtifact('artifact_publish', 'nope') }], isError: true });
    const invalid = await run.answered(run.call('artifact_create', { id: 'dash', html_path: 'dashboard.html' }, 'toolu_invalid'));
    expect(invalid.result!.isError).toBe(true);

    await until(() => run.maws().length === 2, 'the artifact events');
    await new Promise((r) => setTimeout(r, 20)); // nothing more arrives for the list, the refusal or the invalid call
    // P3-L M6b fix wave 2: each names the revision its call wrote, the version's stable identity beside E2's ordinal
    expect(run.maws()).toMatchObject([
      { kind: 'maws.delivery.artifact', toolUseId: 'toolu_create', requestId: create, action: 'create', artifactId: 'dash', deliverableId, version: 1, title: 'Dashboard', revision: created.revision },
      { kind: 'maws.delivery.artifact', toolUseId: 'toolu_publish', requestId: publish, action: 'update', artifactId: 'dash', deliverableId, version: 2, title: 'Dashboard', revision: published.revision },
    ]);
    run.transport.exit(0);
    await run.session.exited;
    expect(run.rebuilt()).toEqual(run.events);
  });

  it('answers unavailable when the host has no artifact store, and writes no file artifact (P3-L M6b: no X12 record stands in)', async () => {
    const run = await mawsSession({}, { artifacts: () => null });
    const refused = await run.answered(run.call('artifact_list', {}));
    expect(refused.result!.isError).toBe(true);
    expect(refused.result!.content![0]!.text).toContain('"reason":"unavailable"');
    // board ticket 848: send_file's own refusal left with it; a file artifact is artifact_create's
    const file = await run.answered(run.call('artifact_create', { kind: 'file', path: 'hello.txt', title: 'hello.txt' }));
    expect(file.result!.isError).toBe(true);
    expect(file.result!.content![0]!.text).toContain('"reason":"unavailable"');
    expect(existsSync(join(userData, 'deliverables'))).toBe(false);
  });

  it('artifact_screenshot asks main through maws.artifact.capture and answers the image block first; a second answer is not_pending', async () => {
    writeFileSync(join(cwd, 'dashboard.html'), '<h1>HELLO_E2</h1>');
    const run = await withStore();
    const appSessionId = run.session.status().appSessionId;
    const created = json(await run.answered(run.call('artifact_create', { id: 'dash', html_path: 'dashboard.html', title: 'Dashboard' })));
    const deliverableId = created.deliverableId;
    const shot = run.call('artifact_screenshot', { id: 'dash' }, 'toolu_shot');
    await until(() => run.captures.length === 1, 'the capture request');
    expect(run.captures).toEqual([{ appSessionId, requestId: shot, artifactId: deliverableId, revision: created.revision, width: 1280, height: 800 }]);
    expect(run.session.status().pendingRequests).toBe(1);
    expect(run.session.answerCapture(shot, { ok: true, png: PNG, width: 1280, height: 800, consoleErrors: [] })).toBe('delivered');
    expect(run.session.answerCapture(shot, { ok: true, png: PNG, width: 1280, height: 800, consoleErrors: [] })).toBe('not_pending');
    const rpc = await run.answered(shot);
    expect(rpc.result!.content![0]).toEqual({ type: 'image', data: PNG, mimeType: 'image/png' });
    expect(json(rpc)).toMatchObject({ status: 'captured', id: 'dash', deliverableId, title: 'Dashboard', version: 1, width: 1280, height: 800, consoleErrors: [] });
    // a refusal from main
    const failed = run.call('artifact_screenshot', { id: 'dash' });
    await until(() => run.captures.length === 2, 'the second capture request');
    run.session.answerCapture(failed, { ok: false, error: 'screenshot too large (5000000 bytes); ask for a smaller size' });
    expect((await run.answered(failed)).result).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.captureFailed('screenshot too large (5000000 bytes); ask for a smaller size') }], isError: true });
    expect(run.maws()).toMatchObject([{ kind: 'maws.delivery.artifact', action: 'create' }]); // a screenshot makes no event
    run.transport.exit(0);
    await run.session.exited;
    expect(run.rebuilt()).toEqual(run.events);
  });

  // P5 O5 M4 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, Interfaces §F): the capture and export bridges ask a
  // client that answers render requests, app or no app; show_pane keeps the app's presence
  it('with no app attached but a client that renders, artifact_screenshot and artifact_export sends its request; show_pane is appNotOpen', async () => {
    writeFileSync(join(cwd, 'dashboard.html'), '<h1>HELLO_E2</h1>');
    const run = await withStore({ appAttached: () => false, rendersAnswered: () => true });
    await run.answered(run.call('artifact_create', { id: 'dash', html_path: 'dashboard.html', title: 'Dashboard' }));
    const shot = run.call('artifact_screenshot', { id: 'dash' });
    await until(() => run.captures.length === 1, 'the capture request, sent with no app');
    run.session.answerCapture(shot, { ok: false, error: 'the render service could not start on mini: no display' });
    expect((await run.answered(shot)).result).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.captureFailed('the render service could not start on mini: no display') }], isError: true });
    const pane = await run.answered(run.call('show_pane', { pane: 'terminal' }));
    expect(pane.result).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.appNotOpen('show_pane') }], isError: true });
    run.transport.exit(0);
    await run.session.exited;
  });

  it('with neither an app nor a client that renders, artifact_screenshot is appNotOpen and nothing is sent', async () => {
    writeFileSync(join(cwd, 'dashboard.html'), '<h1>HELLO_E2</h1>');
    const run = await withStore({ appAttached: () => false, rendersAnswered: () => false });
    await run.answered(run.call('artifact_create', { id: 'dash', html_path: 'dashboard.html', title: 'Dashboard' }));
    const refused = await run.answered(run.call('artifact_screenshot', { id: 'dash' }));
    expect(refused.result).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.appNotOpen('artifact_screenshot') }], isError: true });
    expect(run.captures).toEqual([]);
    run.transport.exit(0);
    await run.session.exited;
  });

  it('a screenshot the engine withdrew, and one pending at exit, are answered with nothing', async () => {
    writeFileSync(join(cwd, 'dashboard.html'), '<h1>HELLO_E2</h1>');
    const run = await withStore();
    await run.answered(run.call('artifact_create', { id: 'dash', html_path: 'dashboard.html', title: 'Dashboard' }));
    const withdrawn = run.call('artifact_screenshot', { id: 'dash' });
    const atExit = run.call('artifact_screenshot', { id: 'dash' });
    await until(() => run.captures.length === 2, 'both capture requests');
    run.transport.push({ type: 'control_cancel_request', request_id: withdrawn });
    await until(() => run.session.status().pendingRequests === 1, 'the withdrawal');
    expect(run.session.answerCapture(withdrawn, { ok: true, png: PNG, width: 1, height: 1, consoleErrors: [] })).toBe('not_pending');
    run.transport.exit(1);
    await run.session.exited;
    await new Promise((r) => setTimeout(r, 10));
    expect(run.answerOf(withdrawn)).toBeUndefined();
    expect(run.answerOf(atExit)).toBeUndefined();
    expect(run.session.answerCapture(atExit, { ok: true, png: PNG, width: 1, height: 1, consoleErrors: [] })).toBe('not_pending');
  });

  // P2-E1 start (2026-10-09): the artifact scope reaches the tools through the session's option (D10)
  it("a side thread's publish of its parent's page, after its read, adds the page's version, its event naming the owner live and on rebuild", async () => {
    const parent = 'app-parent' as AppSessionId;
    const page = await documents.store.create({ kind: 'html', title: 'Dashboard', handle: 'dash', content: { bytes: Buffer.from('<h1>HELLO_E2</h1>') } }, { kind: 'session', appSessionId: parent });
    const run = await withStore({ artifactScope: [parent] });
    const read = json(await run.answered(run.call('artifact_read', { artifact: 'dash' }, 'toolu_read')));
    const publish = run.call('artifact_publish', { artifact: 'dash', baseRevision: read.revision, files: { 'index.html': '<h1>v2</h1>' } }, 'toolu_publish');
    expect(json(await run.answered(publish))).toMatchObject({ status: 'published', id: 'dash', deliverableId: page.id, version: 2, title: 'Dashboard', ownerAppSessionId: parent });
    expect(documents.store.listVersions(page.id)).toHaveLength(2);
    const own = run.call('artifact_create', { id: 'own', content: '<p>own</p>', title: 'Own' }, 'toolu_own');
    await run.answered(own);
    await until(() => run.maws().length === 2, 'the artifact events');
    const [published, created] = run.maws();
    expect(published).toMatchObject({ kind: 'maws.delivery.artifact', toolUseId: 'toolu_publish', action: 'update', artifactId: 'dash', deliverableId: page.id, version: 2, ownerAppSessionId: parent });
    expect(created).toMatchObject({ kind: 'maws.delivery.artifact', toolUseId: 'toolu_own', action: 'create', artifactId: 'own' });
    expect(created).not.toHaveProperty('ownerAppSessionId');
    run.transport.exit(0);
    await run.session.exited;
    expect(run.rebuilt()).toEqual(run.events);
  });
  // P2-E1 end

  it("a turn's end writes one turn version per document the session edited, and the process's end closes its replicas", async () => {
    const run = await withStore();
    const appSessionId = run.session.status().appSessionId;
    const created = json(await run.answered(run.call('artifact_create', { kind: 'design', title: 'Site', files: { 'a.html': 'A' } })));
    const artifactId = created.artifactId as string;
    await run.answered(run.call('artifact_publish', { artifact: artifactId, baseRevision: created.revision, files: { 'a.html': 'A2' } }));
    expect(documents.store.listVersions(artifactId).filter((v) => v.kind === 'turn')).toEqual([]);
    run.transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', origin: { kind: 'human' } });
    await until(() => documents.store.listVersions(artifactId).some((v) => v.kind === 'turn'), 'the turn version');
    expect(documents.store.listVersions(artifactId).find((v) => v.kind === 'turn')).toMatchObject({ actor: { kind: 'session', appSessionId }, summary: '1 edit' }); // the publish: a create names no artifact to its op ledger before it exists
    const replica = documents.service.replica(appSessionId, artifactId);
    run.transport.exit(0);
    await run.session.exited;
    expect(replica.closed).toBe(true);
  });
});
// E2 end

// UX wave U10b (M10; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md, §E.4, A8's third sentence): a Space's
// instructions in the artifact tools' answers, through the session's real tool server. An answer about a Space carries
// them the first time the session meets the Space, and again only once the text has changed or the session's context
// was compacted (the recorded compact_boundary frame of pass3/compact); the read MAWS makes for an artifact a message
// links, and a held legacy dashboard's raw read, neither carry them nor count as given. The texts and names are invented.
describe('a Space’s instructions in the artifact tools’ answers on an EngineSession (scripted)', () => {
  const json = (rpc: Rpc) => {
    expect(rpc.result!.isError, rpc.result!.content![0]!.text).toBeUndefined();
    return JSON.parse(rpc.result!.content!.find((b) => (b as { type?: string }).type === 'text')!.text) as Record<string, unknown>;
  };
  const NOTES = 'Write dates as 14 March.\nUse metres.';
  let documents: Documents;
  beforeEach(() => {
    documents = openDocuments(userData, () => {})!;
  });
  afterEach(() => documents.close());
  const withStore = (spec: Partial<LaunchSpec> = {}) => mawsSession({}, { artifacts: () => documents.store }, spec);
  const ask = async (run: Awaited<ReturnType<typeof withStore>>, name: string, args: Record<string, unknown>) => json(await run.answered(run.call(name, args)));
  const space = async (name: string, text?: string) => {
    const made = await documents.store.createSpace({ name });
    if (text !== undefined) await documents.store.setSpaceInstructions(made.id, text);
    return made;
  };
  const given = (made: { id: string; name: string }, text: string) => ({ spaceId: made.id, name: made.name, text });
  // the engine's frame as the probe recorded it, restamped with this session's id
  const compaction = (): Record<string, unknown> => ({
    ...(loadJournal('pass3', 'compact').map((row) => row.frame as Record<string, unknown>).find((frame) => frame.subtype === 'compact_boundary')!),
    session_id: launchSpec().sessionId,
  });
  const finish = async (run: Awaited<ReturnType<typeof withStore>>) => {
    run.transport.exit(0);
    await run.session.exited;
  };

  it('create in a Space, then a read in the same Space, gives the instructions once', async () => {
    const notes = await space('Field notes', NOTES);
    const run = await withStore();
    const created = await ask(run, 'artifact_create', { title: 'Tide table', content: '<p>Low tide at 06:10.</p>', space: 'Field notes' });
    expect(ArtifactCreateResultSchema.parse(created).spaceInstructions).toEqual(given(notes, NOTES));
    const read = await ask(run, 'artifact_read', { artifact: created.artifactId as string });
    expect(ArtifactReadResultSchema.parse(read)).not.toHaveProperty('spaceInstructions');
    expect(await ask(run, 'artifact_describe_type', { kind: 'html', artifact: created.artifactId as string })).not.toHaveProperty('spaceInstructions');
    expect(await ask(run, 'artifact_create', { title: 'Second page', content: '<p>x</p>', space: notes.id })).not.toHaveProperty('spaceInstructions');
    await finish(run);
  });

  it('a change of the text gives them again at the next answer; the same text saved again does not', async () => {
    const notes = await space('Field notes', NOTES);
    const run = await withStore();
    const created = await ask(run, 'artifact_create', { title: 'Tide table', content: '<p>Low tide at 06:10.</p>', space: 'Field notes' });
    expect(created.spaceInstructions).toEqual(given(notes, NOTES));
    await documents.store.setSpaceInstructions(notes.id, NOTES); // saved again, unchanged
    expect(await ask(run, 'artifact_read', { artifact: created.artifactId as string })).not.toHaveProperty('spaceInstructions');
    await documents.store.setSpaceInstructions(notes.id, 'Write dates as 14 March.\nUse metres and Celsius.');
    expect((await ask(run, 'artifact_read', { artifact: created.artifactId as string })).spaceInstructions).toEqual(given(notes, 'Write dates as 14 March.\nUse metres and Celsius.'));
    expect(await ask(run, 'artifact_read', { artifact: created.artifactId as string })).not.toHaveProperty('spaceInstructions');
    await finish(run);
  });

  it('the recorded compaction frame, fed to the session, gives them again at the next answer, and so does one marked historical', async () => {
    const notes = await space('Field notes', NOTES);
    const run = await withStore();
    const created = await ask(run, 'artifact_create', { title: 'Tide table', content: '<p>Low tide at 06:10.</p>', space: 'Field notes' });
    expect(created.spaceInstructions).toEqual(given(notes, NOTES));
    expect(await ask(run, 'artifact_read', { artifact: created.artifactId as string })).not.toHaveProperty('spaceInstructions');
    // the boundary and the next call arrive together, in this order: the call answers after the boundary was seen
    run.transport.push(compaction());
    const after = run.call('artifact_read', { artifact: created.artifactId as string });
    expect(json(await run.answered(after)).spaceInstructions).toEqual(given(notes, NOTES));
    expect(run.events.filter((e) => e.kind === 'boundary.compaction')).toMatchObject([{ trigger: 'manual', preTokens: 28986, historical: false }]);
    expect(await ask(run, 'artifact_read', { artifact: created.artifactId as string })).not.toHaveProperty('spaceInstructions');
    run.transport.push({ ...compaction(), historical: true });
    expect((await ask(run, 'artifact_describe_type', { kind: 'html', space: 'Field notes' })).spaceInstructions).toEqual(given(notes, NOTES));
    await finish(run);
  });

  it('two Spaces are tracked apart', async () => {
    const notes = await space('Field notes', NOTES);
    const lab = await space('Lab', 'Cite each run by its number.');
    const run = await withStore();
    const page = await ask(run, 'artifact_create', { title: 'Tide table', content: '<p>x</p>', space: 'Field notes' });
    expect(page.spaceInstructions).toEqual(given(notes, NOTES));
    const memo = await ask(run, 'artifact_create', { kind: 'document', title: 'Run log', content: '# Run log', space: 'Lab' });
    expect(memo.spaceInstructions).toEqual(given(lab, 'Cite each run by its number.'));
    await documents.store.setSpaceInstructions(lab.id, 'Cite each run by its number and date.');
    expect(await ask(run, 'artifact_read', { artifact: page.artifactId as string })).not.toHaveProperty('spaceInstructions'); // Field notes is unchanged
    expect((await ask(run, 'artifact_read', { artifact: memo.artifactId as string })).spaceInstructions).toEqual(given(lab, 'Cite each run by its number and date.'));
    await finish(run);
  });

  it('a Space with no text adds no field, and neither does an artifact in no Space', async () => {
    await space('Scratch');
    const run = await withStore();
    const scratch = await ask(run, 'artifact_create', { title: 'Sketch', content: '<p>x</p>', space: 'Scratch' });
    expect(scratch).toMatchObject({ spaceName: 'Scratch' });
    expect(scratch).not.toHaveProperty('spaceInstructions');
    expect(await ask(run, 'artifact_read', { artifact: scratch.artifactId as string })).not.toHaveProperty('spaceInstructions');
    expect(await ask(run, 'artifact_describe_type', { kind: 'document', space: 'Scratch' })).not.toHaveProperty('spaceInstructions');
    const loose = await ask(run, 'artifact_create', { kind: 'document', title: 'Loose note' });
    expect(loose).not.toHaveProperty('spaceInstructions');
    expect(await ask(run, 'artifact_describe_type', { kind: 'document' })).not.toHaveProperty('spaceInstructions');
    await finish(run);
  });

  it('a linked read neither carries them nor marks them given', async () => {
    const notes = await space('Field notes', NOTES);
    const page = await documents.store.create({ kind: 'html', title: 'Tide table', spaceId: notes.id, content: { bytes: Buffer.from('<p>Low tide at 06:10.</p>'), name: 'index.html' } }, { kind: 'human' });
    const run = await withStore();
    await run.session.send(`Check [the tide table](maws-artifact:${page.id}).`);
    const users = () => run.transport.writes.filter((f): f is Extract<StdinFrame, { type: 'user' }> => f.type === 'user');
    await until(() => users().length === 1, 'the message with its linked read');
    const blocks = users()[0]!.message.content as unknown as { text: string }[];
    expect(linkedReadOf(blocks[1]!.text)).toMatchObject({ artifactId: page.id, title: 'Tide table' }); // the read went out with the message
    expect(blocks[1]!.text).not.toContain('spaceInstructions');
    expect(blocks[1]!.text).not.toContain('Use metres.');
    expect((await ask(run, 'artifact_read', { artifact: page.id })).spaceInstructions).toEqual(given(notes, NOTES)); // the agent's own read is the first
    await finish(run);
  });

  it('a session a member who does not own the machine drives receives them as any session does (F4, pinned as intended)', async () => {
    const notes = await space('Field notes', NOTES);
    const page = await documents.store.create({ kind: 'html', title: 'Tide table', spaceId: notes.id, content: { bytes: Buffer.from('<p>x</p>'), name: 'index.html' } }, { kind: 'human' });
    // spawned for a remote member who is not among the machine's owners (P5 O12 M11's launchedBy), and driven by them
    const run = await withStore({ launchedBy: { appSessionId: launchSpec().appSessionId, member: 'member-guest', device: 'device-guest', opId: 'op-0123456789abcdef', proofFile: '/p/app-s.json' } });
    expect((await ask(run, 'artifact_read', { artifact: page.id })).spaceInstructions).toEqual(given(notes, NOTES));
    expect((await ask(run, 'artifact_create', { kind: 'document', title: 'Notes', space: notes.id }))).not.toHaveProperty('spaceInstructions');
    await finish(run);
  });

  it('every path of the three tools carries them: the document and dashboard creates, the document read and a version read, describe by artifact and by space', async () => {
    const notes = await space('Field notes', NOTES);
    const lab = await space('Lab', 'Cite each run by its number.');
    const desk = await space('Desk', 'Keep it short.');
    const run = await withStore();
    const memo = await ask(run, 'artifact_create', { kind: 'document', title: 'Memo', content: '# Memo\n\nLow tide at 06:10.', space: 'Field notes' });
    expect(memo.spaceInstructions).toEqual(given(notes, NOTES));
    const board = await ask(run, 'artifact_create', { kind: 'dashboard', title: 'Runs', space: 'Lab' });
    expect(board.spaceInstructions).toEqual(given(lab, 'Cite each run by its number.'));
    const deck = await ask(run, 'artifact_create', { kind: 'presentation', title: 'Deck', space: 'Desk' });
    expect(deck.spaceInstructions).toEqual(given(desk, 'Keep it short.'));
    await documents.store.setSpaceInstructions(notes.id, 'Use metres.');
    await documents.store.setSpaceInstructions(lab.id, 'Cite each run.');
    await documents.store.setSpaceInstructions(desk.id, 'Keep it shorter.');
    expect((await ask(run, 'artifact_read', { artifact: memo.artifactId as string })).spaceInstructions).toEqual(given(notes, 'Use metres.')); // the document read
    expect((await ask(run, 'artifact_read', { artifact: board.artifactId as string })).spaceInstructions).toEqual(given(lab, 'Cite each run.')); // a dashboard read as a document
    expect((await ask(run, 'artifact_describe_type', { kind: 'presentation', artifact: deck.artifactId as string })).spaceInstructions).toEqual(given(desk, 'Keep it shorter.'));
    const version = (await documents.store.createVersion(memo.artifactId as string, { kind: 'named', actor: { kind: 'human' }, label: 'first' }))!;
    await documents.store.setSpaceInstructions(notes.id, 'Use metres and Celsius.');
    expect((await ask(run, 'artifact_read', { artifact: memo.artifactId as string, version })).spaceInstructions).toEqual(given(notes, 'Use metres and Celsius.')); // a retained version's read
    await documents.store.setSpaceInstructions(lab.id, 'Cite each run by its date.');
    const described = ArtifactDescribeTypeResultSchema.parse(await ask(run, 'artifact_describe_type', { kind: 'dashboard', space: 'lab' })); // a name in another case
    expect(described).toMatchObject({ home: 'Lab', spaceInstructions: given(lab, 'Cite each run by its date.') });
    expect(described).not.toHaveProperty('artifactId');
    await finish(run);
  });

  it('a replayed create answers what it recorded and marks nothing', async () => {
    const notes = await space('Field notes', NOTES);
    const run = await withStore();
    const first = json(await run.answered(run.call('artifact_create', { kind: 'document', title: 'Memo', space: 'Field notes' }, 'toolu_memo')));
    expect(first.spaceInstructions).toEqual(given(notes, NOTES));
    run.transport.push(compaction()); // nothing is marked given now
    const replayed = json(await run.answered(run.call('artifact_create', { kind: 'document', title: 'Memo', space: 'Field notes' }, 'toolu_memo')));
    expect(replayed).toEqual(first); // the recorded answer, instructions included
    expect((await ask(run, 'artifact_read', { artifact: first.artifactId as string })).spaceInstructions).toEqual(given(notes, NOTES)); // the replay marked nothing
    const page = json(await run.answered(run.call('artifact_create', { title: 'Page', content: '<p>x</p>', space: 'Field notes' }, 'toolu_page')));
    expect(page).not.toHaveProperty('spaceInstructions');
    await documents.store.setSpaceInstructions(notes.id, 'Use metres.');
    expect(json(await run.answered(run.call('artifact_create', { title: 'Page', content: '<p>x</p>', space: 'Field notes' }, 'toolu_page')))).toEqual(page); // the generic create's replay: as recorded
    expect((await ask(run, 'artifact_read', { artifact: page.artifactId as string })).spaceInstructions).toEqual(given(notes, 'Use metres.'));
    await finish(run);
  });

  // the branch review of U10b-4: what an answer carries counts as given only once the server hands that answer to the
  // engine. A call the engine withdrew while it ran still does its store work, but its answer is dropped, so the next
  // answer about the Space carries the instructions; an answer the engine has marks them given once.
  it('a call withdrawn after its store work marks nothing: the next answer carries them, and that answer marks them once', async () => {
    const notes = await space('Field notes', NOTES);
    const brand = await documents.store.create({ kind: 'design_system', title: 'Brand' }, { kind: 'human' });
    await documents.store.setDefaults({ owner: brand.id, spaces: {} });
    const held: (() => void)[] = []; // the governing system's guide, held open per ask
    documents.store.registerDesignSystemContext(() => new Promise((resolve) => held.push(() => resolve('# DESIGN of Brand'))));
    const run = await withStore();
    const withdraw = async (id: RequestId) => {
      await until(() => held.length === 1, `${id} holding on its design system`);
      run.transport.push({ type: 'control_cancel_request', request_id: id });
      await run.answered(run.mcp({ method: 'notifications/initialized' })); // read after the withdrawal, so that was read too
      expect(run.session.status().pendingRequests).toBe(1); // still running: its tool reads no signal
      held.shift()!();
      await until(() => run.session.status().pendingRequests === 0, `${id} settled`);
      expect(run.answerOf(id)).toBeUndefined();
    };
    await withdraw(run.call('artifact_create', { kind: 'document', title: 'Memo', content: '# Memo', space: 'Field notes' }));
    const [memo] = documents.store.list({ kind: 'document' });
    expect(memo).toMatchObject({ title: 'Memo', spaceId: notes.id }); // the store work was done
    await withdraw(run.call('artifact_describe_type', { kind: 'document', space: 'Field notes' }));
    expect((await ask(run, 'artifact_read', { artifact: memo!.id })).spaceInstructions).toEqual(given(notes, NOTES));
    expect(await ask(run, 'artifact_read', { artifact: memo!.id })).not.toHaveProperty('spaceInstructions');
    await finish(run);
  });

  it('a held legacy dashboard’s raw read neither carries them nor marks them given', async () => {
    const notes = await space('Field notes', NOTES);
    const run = await withStore();
    const appSessionId = run.session.status().appSessionId;
    const preE2 = (doc: Parameters<NonNullable<Parameters<Documents['store']['create']>[0]['initial']>>[0]) => {
      doc.get('files').setAttr('index.html', '<p>old</p>'); // a dashboard made from files before E2
    };
    const legacy = await documents.store.create({ kind: 'dashboard', title: 'Old board', spaceId: notes.id, initial: preE2 }, { kind: 'session', appSessionId });
    const read = await ask(run, 'artifact_read', { artifact: legacy.id });
    expect(read).toMatchObject({ artifactId: legacy.id, files: { 'index.html': '<p>old</p>' }, held: [{ path: 'index.html' }] });
    expect(read).not.toHaveProperty('spaceInstructions');
    expect((await ask(run, 'artifact_describe_type', { kind: 'dashboard', artifact: legacy.id })).spaceInstructions).toEqual(given(notes, NOTES));
    await finish(run);
  });
});

// The app-replay pattern (surface-replay.test.ts): the app's own handshake through the replay transport, surface reads
// on, the recorded prompt sent and the recorded permission allowed through the session, ended where the probe's own
// writes begin (seq 96, its notifications/tools/list_changed), which the app never makes.
describe('an app replay of pass3/p1-sdk-mcp-roundtrip (E0a Q1)', () => {
  it('handshakes the maws server, lists every maws tool and answers the probe-only echo_file as an unknown tool', async () => {
    const fixture = loadJournal('pass3', 'p1-sdk-mcp-roundtrip');
    const spec = launchSpec({ appSessionId: 'replay-p1-sdk-mcp' as never, sessionId: null, model: null, replay: 'pass3/p1-sdk-mcp-roundtrip' });
    const plan = buildLaunch(spec, { PATH: '/usr/bin', HOME: '/Users/x' }, { relayUrl: RELAY_URL, bin: ENGINE_BIN, engineVersion: FIXTURE_ENGINE_VERSION, spawnerPid: 4242 });
    const journal = new MemoryJournal();
    const events: SessionEvent[] = [];
    const recorded = (seq: number) => fixture.find((r) => r.seq === seq)!.frame as { request_id: string; request: { message: { id?: number } }; message: { content: string } };
    let transport!: ReplayTransport;
    const session: EngineSession = new EngineSession({
      spec, plan, journal, log: () => {},
      spawn: () =>
        (transport = replayEngine(appReplayHandshake(fixture, spec.trust), {
          prelude: handshakePrelude(),
          surfaceReads: true,
          onHold: (row: JournalRow) => {
            if (row.seq === 17) void session.start().then(() => session.send(recorded(17).message.content));
            else if (row.seq === 65) void session.answer(recorded(63).request_id as RequestId, { kind: 'permission', decision: 'allow', scope: 'once' });
            else if (row.seq === 96) transport.kill('SIGTERM'); // the probe's own notification: E0a's, not the app's
          },
        })),
    });
    session.on('events', (batch) => events.push(...batch));
    await session.start();
    await session.exited;

    const meta = journal.rows.filter((r) => r.direction === 'meta').map((r) => r.frame as { event: string });
    expect(meta.filter((m) => m.event === 'replay_mismatch')).toEqual([]);
    expect(journal.rows.some((r) => r.direction === 'meta' && (r.frame as { event: string }).event === 'exit')).toBe(true);
    // the host's initialize matched seq 4 (the projection put the app's own sdkMcpServers in the recording's place)
    const initOut = journal.rows.find((r) => r.direction === 'out' && (r.frame as StdinFrame & { request?: { subtype?: string } }).request?.subtype === 'initialize')!;
    expect((initOut.frame as { request: Record<string, unknown> }).request.sdkMcpServers).toEqual(['maws']);
    // the host's own answers to seqs 5, 10, 13 and 71 (the replay matched each against seqs 6, 11, 14 and 72)
    const answerTo = (seq: number) => (journal.rows.find((r) => r.direction === 'out' && (r.frame as { type: string; response?: { request_id?: string } }).response?.request_id === recorded(seq).request_id)?.frame as { response: { response: { mcp_response: Rpc } } } | undefined)?.response.response.mcp_response;
    expect(answerTo(5)).toEqual({ jsonrpc: '2.0', id: 0, result: { protocolVersion: '2025-11-25', capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'maws', version: 'unknown' }, instructions: MAWS_SERVER_INSTRUCTIONS } });
    expect(answerTo(10)).toEqual({ jsonrpc: '2.0', result: {}, id: 0 });
    expect(answerTo(13)).toEqual({ jsonrpc: '2.0', id: 1, result: { tools: mawsToolList() } });
    expect(answerTo(71)).toEqual({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: TOOL_ERRORS.unknownTool('echo_file', MAWS_TOOL_NAMES) }], isError: true } });
    // the engine's init, as recorded: its own tool and the sdk server; no mcp_message frame is unknown any more
    const init = events.find((e): e is Extract<SessionEvent, { kind: 'session.init' }> => e.kind === 'session.init')!;
    expect(init.tools).toContain('mcp__maws__echo_file');
    expect(init.mcpServers).toContainEqual({ name: 'maws', status: 'connected', source: 'sdk' });
    expect(events.filter((e) => e.kind === 'frame.unknown')).toEqual([]);
    expect(events.filter((e) => e.kind.startsWith('maws.'))).toEqual([]); // echo_file is not a maws tool
    // the model saw the host's refusal as its tool result (the recording's own text: the replay returns recorded frames)
    expect(events.some((e) => e.kind === 'tool.result' && e.toolUseId === 'toolu_01EThqbUucMRpM9sLzabT5Vs')).toBe(true);
  });
});

// E4c start: the six browser tools left the `maws` server on 2026-10-08 (P1 A-54; the in-app browser spec's acceptance 12):
// the session lists none of them, and a call naming one is the server's unknown tool, with nothing asked of main.
describe('the removed browser tools on an EngineSession (scripted)', () => {
  it('lists no browser_* tool, and answers a call to one as an unknown tool without asking main', async () => {
    const run = await mawsSession();
    const listed = await run.answered(run.mcp({ id: 1, method: 'tools/list' }));
    expect((listed.result!.tools as { name: string }[]).filter((tool) => tool.name.startsWith('browser_'))).toEqual([]);
    const act = await run.answered(run.call('browser_act', { tabId: 'b_0123456789ab', action: 'click', target: 'e12' }, 'toolu_click'));
    expect(act.result).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.unknownTool('browser_act', MAWS_TOOL_NAMES) }], isError: true });
    expect(run.shows).toEqual([]);
    expect(run.captures).toEqual([]);
    run.transport.exit(0);
    await run.session.exited;
  });
});
// E4c end
