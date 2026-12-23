// The local-latency bench's engine (P5 O1, M1; e2e/local-latency.spec.ts): a real child process MAWS's engine host
// launches as a live session's engine through MAWS_E2E_ENGINE_BIN, by way of the wrapper test/support/latency-engine.ts
// writes, which names this Node, the samples file and MAWS_LATENCY_STUB_VERSION. It is a process, not the replay
// transport, so the bench crosses the engine's pipe, the stretch O16's session host will sit on.
//
//   latency-engine-stub.mjs <samples.jsonl> [engine arguments…]
//
// `--version` answers the pinned version. Otherwise it reads stream-json on stdin and answers each `control_request`
// from CONTROLS, the engine's recorded answer for that subtype with the host's own request_id. CONTROLS holds what
// `Session` sends from launch to ready for the bench's launch (src/engine-host/session.ts: initialize; then
// set_max_thinking_tokens; the gateway check's get_status; ready's get_context_usage and mcp_status (ticket 619: no
// servers, as the engine answers a launch that configures none, unless MAWS_LATENCY_STUB_MCP_SERVERS names some); no
// grant reapply or surface attach for a `default`-mode direct launch with no resume, whose initialize answer advertises
// no surface; an `auto` launch's fallback, `set_permission_mode`, answered with the mode asked), what it sends after each
// human turn (get_status, get_context_usage), and the other reads
// spikes/protocol-probe/fixtures/reads.jsonl recorded. A subtype it does not hold is one stderr line and exit 70, so a
// missing answer is a launch failure, not a hang. `end_session` ends the process, as the engine's answer to it is its
// exit; so does stdin's end.
//
// Each `user` message is one successful text turn, TURN's rows of queue-and-interrupt.jsonl with its recorded deltas
// replaced: 300 `content_block_delta` text deltas, one every 10 ms, the k-th carrying `⟦t<turn>:<k>⟧ `, and the
// completed `assistant` frame's text (and the result's) the concatenation of those 300, since the renderer replaces the
// streamed buffer with the completed block. The recorded user uuid becomes the host's, the recorded session id the
// launch's `--session-id`, the recorded cwd the process's, and every other recorded identity (frame uuids, the message
// id, the request id) a fresh one per turn, as the replay transport maps ids (src/engine-host/replay-transport.ts). Just
// before each delta is written it reads `performance.timeOrigin + performance.now()`, and appends `{turn, k, writtenAt}`
// to the samples file once the delta is on its way. P5 O7 M7: also `wallAt`, the wall clock's millisecond read with it
// (Date.now), the clock the endpoint stamps its pongs with, so the live remote bench reads a write on the machine's own
// clock (test/support/remote-latency.ts's live clock) rather than this process's monotonic one, which a slewing
// wall clock leaves behind.
//
// P5 O17 M7: `mcp_status` is answered only when MAWS_LATENCY_STUB_MCP_SERVERS names the servers (a JSON array of
// mcp_status entries): the cua engine stub runs this engine in its own process and names its connector there, as the
// engine names `cua serve`, so O16's descendant veto reads the connector as registered infrastructure. P5 O17 M8's scene
// 6: with MAWS_LATENCY_STUB_STOP_HOOK=1 each turn calls the host's Stop hook (the callback its initialize registered)
// before its result, with no crons and no background tasks, as the engine's Stop does, so the host reads the session's
// work as known after a turn (an adopted session's included).
//
// Ticket 851, M5 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, D14): the prestart measure's engine. With
// MAWS_LATENCY_STUB_INIT_MS it answers `initialize` that many milliseconds after reading it, as the engine answers it
// only once its boot and its SessionStart hooks are done (W1); the controls read meanwhile are answered after it, in the
// order they came. With MAWS_LATENCY_STUB_STARTS_FILE every process start but a `--version` probe appends one line, its
// pid, its clock's read, its session id, its folder and its arguments, so engine starts are counted outside the journal,
// a start the host never journaled (a hidden prestart it ended) included.
//
// Performance under load, M1 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Interfaces §B, the stub's
// contract): with MAWS_LATENCY_STUB_LOAD naming a stream profile file it is the load scene's engine. Its initialize
// answer is the pinned engine's that advertises `ui_surface_v1`, so the host attaches the surface; it answers the
// attach, the roster read, each transcript site's render (as no plugin hooks it, the props handed back) and the detach
// from recorded rows, and while attached with `ui_prompt_read` among the attach's answers it asks the composer's text
// every MAWS_LATENCY_STUB_PROMPT_MS (30 s), as the engine does, counting the answers; like the engine under
// `--replay-user-messages` it echoes every control answer it is sent. A prompt `load:<profile>:<seconds>` (and
// `:noappend`) plays test/support/load-profile.mjs's plan of that profile as the pinned engine's own frames, each shaped
// on a recorded row of p4/p4-tool-summaries-thinking-edits.jsonl (the prompt's echo on queue-and-interrupt.jsonl's; a
// `ping`, which no fixture records, on a stream row's envelope); any other prompt is answered as above. On disk it
// appends the prompt and each completed message as a transcript record to `<the store's projects>/<the folder's slug>/
// <session id>.jsonl` (src/engine-host/fs/paths.ts's own functions, imported through Node's type stripping, which the
// wrapper switches on and quiets), a resume continuing the chain, and writes each tool round's file (load-profile's
// toolFileOf) into its folder; a `:noappend` directive appends no record and writes its tool files as ever. A tool result
// carries the image where load-profile's carriesImage places it in the directive. Its counts file is one per process,
// `<MAWS_LATENCY_STUB_COUNTS_FILE>/<session id>-<pid>.json` (one wrapper serves every session), written atomically at
// start, on each new token the driver writes to `<counts>/request` (polled every 200 ms; echoed as `ack`), at each
// directive's result and at exit (`exited`), under the process's `launch` id, which its starts-file line also carries;
// its fields are load-profile.d.mts's LoadCounts. MAWS_LATENCY_STUB_NO_SAMPLES=1 writes no samples file.
//
// The mod client repair's U5 (e2e/mod-client.spec.ts): MAWS_LATENCY_STUB_SURFACE names a module whose default export is
// asked every control request first, `initialize` included; what it returns is the answer (test/support/client-surface.mjs).
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { clearInterval, setInterval, setTimeout } from 'node:timers';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { carriesImage, kindOf, parseDirective, planDirective, readProfiles, toolFileOf } from './load-profile.mjs';

const MARKERS_PER_TURN = 300;
const PACE_MS = 10;
const marker = (turn, k) => `⟦t${turn}:${k}⟧ `;

const [samplesPath, ...args] = process.argv.slice(2);
if (args.length === 1 && args[0] === '--version') {
  if (!process.env.MAWS_LATENCY_STUB_VERSION) {
    process.stderr.write('latency engine stub: no MAWS_LATENCY_STUB_VERSION\n');
    process.exit(64);
  }
  process.stdout.write(`${process.env.MAWS_LATENCY_STUB_VERSION} (Claude Code)\n`);
  process.exit(0);
}
if (!samplesPath) {
  process.stderr.write('latency engine stub: no samples file\n');
  process.exit(64);
}

const INIT_MS = Number(process.env.MAWS_LATENCY_STUB_INIT_MS ?? 0);
if (!Number.isFinite(INIT_MS) || INIT_MS < 0) {
  process.stderr.write(`latency engine stub: MAWS_LATENCY_STUB_INIT_MS is not a delay: ${process.env.MAWS_LATENCY_STUB_INIT_MS}\n`);
  process.exit(64);
}

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '../../spikes/protocol-probe/fixtures');
const journals = new Map();
const rowsOf = (fixture) => {
  if (!journals.has(fixture)) journals.set(fixture, readFileSync(join(FIXTURES, fixture), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)));
  return journals.get(fixture);
};
const rowAt = (fixture, seq) => {
  const row = rowsOf(fixture).find((r) => r.seq === seq);
  if (!row) throw new Error(`${fixture} has no seq ${seq}`);
  return row;
};

// Each subtype's answer: the fixture and the seq of the recorded request, whose success response is played.
const CONTROLS = {
  initialize: ['init.jsonl', 50], // no `capabilities`, so no surface attach; current_permission_mode default
  set_max_thinking_tokens: ['p4/p4-tool-summaries-thinking-edits.jsonl', 100], // Session always sends it after initialize
  get_status: ['pass2/auto-unrouted.jsonl', 56], // a direct launch's: no Anthropic base URL row, so the check reads `direct`
  get_context_usage: ['reads.jsonl', 56],
  get_usage: ['reads.jsonl', 52],
  get_settings: ['reads.jsonl', 59],
  list_permission_rules: ['reads.jsonl', 62],
  get_hooks_listing: ['reads.jsonl', 65],
  get_memory_dialog: ['reads.jsonl', 68],
  get_skills_dialog: ['reads.jsonl', 71],
  get_sandbox_dialog: ['reads.jsonl', 74],
  get_workspace_diff: ['reads.jsonl', 80],
  export_conversation: ['reads.jsonl', 83],
  list_models: ['pass2/auto-unrouted.jsonl', 32], // P5 O7 M7: a remote pane's `session.listModels` (the remote bench)
  // perf-under-load M1: the auto-mode fallback's, which a launch in `auto` sends when initialize reports another mode (the
  // load scene's resumed sessions: a discovered record's mode is `auto`); answered with the mode asked, as the engine does
  set_permission_mode: ['permission-roundtrip.jsonl', 283],
};
const recordedAnswer = (subtype, [fixture, seq]) => {
  const request = rowAt(fixture, seq).frame;
  if (request.type !== 'control_request' || request.request.subtype !== subtype) throw new Error(`${fixture} seq ${seq} is not a ${subtype} request`);
  const response = rowsOf(fixture).find((r) => r.direction === 'in' && r.frame.type === 'control_response' && r.frame.response.request_id === request.request_id);
  if (!response || response.frame.response.subtype !== 'success') throw new Error(`${fixture} records no success answer to seq ${seq}`);
  return response.frame.response;
};
const answers = new Map(Object.entries(CONTROLS).map(([subtype, at]) => [subtype, recordedAnswer(subtype, at)]));
answers.set('mcp_status', { subtype: 'success', response: { mcpServers: process.env.MAWS_LATENCY_STUB_MCP_SERVERS ? JSON.parse(process.env.MAWS_LATENCY_STUB_MCP_SERVERS) : [] } }); // P5 O17 M7; ticket 619: asked at ready

// One text turn of queue-and-interrupt.jsonl (seq 199 is its prompt): queued, started, init, status, the user echo,
// message_start, the text block (its recorded delta at 227 replaced; the thinking block at 207-225 left out, so the text
// block's index 1 becomes 0), the assistant frame, the block's stop, message_delta, message_stop, the result and the
// prompt's completed lifecycle.
const TURN_FIXTURE = 'queue-and-interrupt.jsonl';
const TURN = { prompt: 199, before: [201, 202, 203, 204, 205, 206, 226], delta: 227, after: [228, 229, 230, 231, 232, 234] };
const recordedPrompt = rowAt(TURN_FIXTURE, TURN.prompt).frame;
const clone = (value) => JSON.parse(JSON.stringify(value));
const turnRows = (seqs) => seqs.map((seq) => clone(rowAt(TURN_FIXTURE, seq).frame));
const recordedSession = rowAt(TURN_FIXTURE, TURN.before[0]).frame.session_id;

// The launch's session id: the pinned `--session-id`, else a resume's.
const argOf = (flag) => {
  const at = args.indexOf(flag);
  return at >= 0 ? args[at + 1] : undefined;
};
const sessionId = argOf('--session-id') ?? argOf('--resume') ?? recordedSession;
const LAUNCH = randomUUID(); // this process's identity in the starts file and its counts, which a reused pid cannot share
if (process.env.MAWS_LATENCY_STUB_STARTS_FILE) {
  appendFileSync(process.env.MAWS_LATENCY_STUB_STARTS_FILE, `${JSON.stringify({ pid: process.pid, launch: LAUNCH, at: performance.timeOrigin + performance.now(), sessionId: argOf('--session-id') ?? argOf('--resume') ?? null, cwd: process.cwd(), args })}\n`);
}
const NO_SAMPLES = process.env.MAWS_LATENCY_STUB_NO_SAMPLES === '1';
const load = process.env.MAWS_LATENCY_STUB_LOAD ? await startLoad(process.env.MAWS_LATENCY_STUB_LOAD) : null;

function rewrite(value, ids) {
  if (typeof value === 'string') return ids.get(value) ?? value;
  if (Array.isArray(value)) return value.map((entry) => rewrite(entry, ids));
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, rewrite(entry, ids)]));
  return value;
}

const surface = process.env.MAWS_LATENCY_STUB_SURFACE ? (await import(pathToFileURL(process.env.MAWS_LATENCY_STUB_SURFACE).href)).default : null;
const write = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);
const now = () => performance.timeOrigin + performance.now();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

// P5 O7 M7: a resumed launch (the engine host parked the session, the next prompt started it again) numbers its turns on
// from the samples file's last, so a marker is never written twice in one bench run
const writtenTurns = () => {
  try {
    return Math.max(0, ...readFileSync(samplesPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line).turn).filter(Number.isInteger));
  } catch {
    return 0;
  }
};
let turns = writtenTurns();
async function playTurn(user) {
  const turn = ++turns;
  const before = turnRows(TURN.before);
  const after = turnRows(TURN.after);
  const deltaTemplate = clone(rowAt(TURN_FIXTURE, TURN.delta).frame);
  // The recorded identities of this turn, each mapped to the host's or a fresh one.
  const ids = new Map([[recordedPrompt.uuid, user.uuid], [recordedSession, sessionId]]);
  for (const frame of [...before, ...after, deltaTemplate]) {
    if (typeof frame.uuid === 'string' && frame.uuid !== recordedPrompt.uuid) ids.set(frame.uuid, randomUUID());
    if (typeof frame.request_id === 'string') ids.set(frame.request_id, `req_bench${randomUUID().replaceAll('-', '')}`);
    const message = frame.message ?? frame.event?.message;
    if (typeof message?.id === 'string') ids.set(message.id, `msg_bench${randomUUID().replaceAll('-', '')}`);
  }
  const text = Array.from({ length: MARKERS_PER_TURN }, (_, k) => marker(turn, k + 1)).join('');
  const stamp = new Date().toISOString();
  const finish = (frame) => {
    const out = rewrite(frame, ids);
    if (typeof out.timestamp === 'string') out.timestamp = stamp;
    if (out.type === 'system' && out.subtype === 'init') out.cwd = process.cwd();
    if (out.type === 'user') out.message = user.message; // the echo of what the host wrote
    if (out.type === 'stream_event' && typeof out.event.index === 'number') out.event.index = 0;
    if (out.type === 'assistant') out.message.content = [{ type: 'text', text }];
    if (out.type === 'result') out.result = text;
    return out;
  };
  if (load) load.record(true, { type: 'user', message: user.message, uuid: user.uuid, timestamp: stamp });
  for (const frame of before) write(finish(frame));
  const start = performance.now();
  for (let k = 1; k <= MARKERS_PER_TURN; k += 1) {
    await sleep(start + (k - 1) * PACE_MS - performance.now());
    const delta = finish({ ...deltaTemplate, uuid: randomUUID(), event: { ...deltaTemplate.event, delta: { type: 'text_delta', text: marker(turn, k) } } });
    const writtenAt = now();
    const wallAt = Date.now();
    write(delta);
    if (!NO_SAMPLES) appendFileSync(samplesPath, `${JSON.stringify({ turn, k, writtenAt, wallAt })}\n`);
  }
  for (const frame of after) {
    if (frame.type === 'result' && process.env.MAWS_LATENCY_STUB_STOP_HOOK === '1' && stopCallback !== null) {
      write({ type: 'control_request', request_id: `stub-stop-${turn}`, request: { subtype: 'hook_callback', callback_id: stopCallback, input: { hook_event_name: 'Stop', session_id: sessionId, stop_hook_active: false, last_assistant_message: text, background_tasks: [], session_crons: [] } } });
    }
    const out = finish(frame);
    if (load && out.type === 'assistant') load.record(true, { type: 'assistant', message: out.message, requestId: out.request_id, uuid: out.uuid, timestamp: out.timestamp });
    write(out);
  }
  if (load) load.plainTurns += 1;
}

// Turns play one after another, in the order their prompts arrived; control answers go out in the order asked, behind
// initialize's delay.
let playing = Promise.resolve();
let answering = Promise.resolve();
let stopCallback = null; // P5 O17 M8: the Stop hook's callback id, from the latest initialize
function onFrame(frame) {
  if (frame.type === 'control_request') {
    const subtype = frame.request?.subtype;
    if (subtype === 'end_session') process.exit(0);
    if (subtype === 'initialize') stopCallback = frame.request.hooks?.Stop?.[0]?.hookCallbackIds?.[0] ?? stopCallback;
    const own = surface?.(frame.request);
    const recorded = own ? { subtype: 'success', response: own } : load && subtype === 'ui_render' ? load.render(frame.request) : answers.get(subtype);
    const answer = recorded && subtype === 'set_permission_mode' ? { ...recorded, response: { ...recorded.response, mode: frame.request.mode } } : recorded;
    if (!answer) {
      process.stderr.write(`latency engine stub: no recorded answer for control_request ${subtype}\n`);
      process.exit(70);
    }
    const respond = () => write({ type: 'control_response', response: { ...answer, request_id: frame.request_id } });
    answering = answering.then(() => (subtype === 'initialize' && INIT_MS > 0 ? sleep(INIT_MS) : undefined)).then(respond);
    if (load && subtype === 'ui_attach') answering = answering.then(() => load.attached(frame.request));
    if (load && subtype === 'ui_detach') load.detached();
    return;
  }
  if (load && frame.type === 'control_response') {
    load.answered(frame);
    return;
  }
  if (frame.type === 'user') {
    const directive = load ? parseDirective(textOf(frame.message?.content)) : null;
    playing = playing.then(() => (directive ? load.play(frame, directive) : playTurn(frame)));
  }
  // anything else the host writes (an answer, a cancel) needs nothing from this engine
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    if (line) onFrame(JSON.parse(line));
  }
});
process.stdin.on('end', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));

// A prompt's text: its string, or its text blocks joined
function textOf(content) {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.filter((block) => block?.type === 'text').map((block) => block.text).join('') : '';
}

// Performance under load, M1: the load mode's state and its parts (the header says what each does)
async function startLoad(profilePath) {
  const fail = (message) => {
    process.stderr.write(`latency engine stub: ${message}\n`);
    process.exit(64);
  };
  if (!process.env.CLAUDE_CONFIG_DIR) fail('load mode writes the transcript under CLAUDE_CONFIG_DIR, which is not set');
  const countsDir = process.env.MAWS_LATENCY_STUB_COUNTS_FILE;
  if (!countsDir) fail('load mode has no MAWS_LATENCY_STUB_COUNTS_FILE');
  const promptMs = Number(process.env.MAWS_LATENCY_STUB_PROMPT_MS ?? 30_000);
  if (!Number.isFinite(promptMs) || promptMs <= 0) fail(`MAWS_LATENCY_STUB_PROMPT_MS is not a period: ${process.env.MAWS_LATENCY_STUB_PROMPT_MS}`);
  const { resolveStorePaths, slugOf } = await import('../../src/engine-host/fs/paths.ts');
  const profiles = readProfiles(profilePath);
  const cwd = realpathSync(process.cwd());
  const transcript = join(resolveStorePaths(process.env).projects, slugOf(cwd), `${sessionId}.jsonl`);
  mkdirSync(dirname(transcript), { recursive: true });
  mkdirSync(countsDir, { recursive: true });
  const countsFile = join(countsDir, `${sessionId}-${process.pid}.json`);
  const version = process.env.MAWS_LATENCY_STUB_VERSION;

  // The surface's recorded answers: the pinned engine's initialize that advertises it, attach, detach and the roster
  // read; a render of a site no plugin hooks; the engine's composer ask
  for (const [subtype, at] of Object.entries({ initialize: ['p4/p4-ux1c-mod-controls.jsonl', 3], ui_attach: ['p4/p4-ux1c-mod-controls.jsonl', 5], ui_detach: ['p4/p4-ux1c-mod-controls.jsonl', 17], ui_panes: ['pass3/mods-surface-prompt-access.jsonl', 11] })) answers.set(subtype, recordedAnswer(subtype, at));
  const unhooked = recordedAnswer('ui_render', ['pass3/mods-surface-transcript-unhooked.jsonl', 9]);
  const promptAsk = rowAt('pass3/mods-surface-prompt-access.jsonl', 22).frame.request;

  const state = {
    frames: {},
    directives: [],
    prompts: { asked: 0, answered: 0 },
    baseBytes: existsSync(transcript) ? statSync(transcript).size : 0,
    appended: 0,
    toolWrites: 0,
    images: 0,
    plainTurns: 0,
    ack: null, // the last request token answered
    exited: false,
  };
  let lastUuid = lastUuidOf(transcript); // a resume continues the chain
  let image = null;
  let askTimer = null;
  const asks = new Set();

  const writeCounts = () => {
    const { frames, directives, prompts, baseBytes, appended, toolWrites, images, plainTurns, ack, exited } = state;
    const body = { sessionId, pid: process.pid, launch: LAUNCH, at: Date.now(), frames, directives, prompts, transcript, transcriptBytes: baseBytes + appended, transcriptAppended: appended, toolWrites, images, plainTurns, ack, exited };
    const temp = `${countsFile}.tmp`;
    writeFileSync(temp, JSON.stringify(body));
    renameSync(temp, countsFile);
  };
  const record = (append, fields) => {
    if (!append) return;
    const line = `${JSON.stringify({ parentUuid: lastUuid, isSidechain: false, userType: 'external', cwd, sessionId, version, ...fields })}\n`;
    appendFileSync(transcript, line);
    lastUuid = fields.uuid;
    state.appended += Buffer.byteLength(line);
  };

  // Each kind's recorded row, and the recorded identities its rows carry (mapped to this launch's and the prompt's)
  const P4 = 'p4/p4-tool-summaries-thinking-edits.jsonl';
  const ROW = {
    queued: 103, started: 104, completed: 163, init: 105, status: 106, message_start: 107, thinking_tokens: 109,
    start: { thinking: 108, text: 155, tool_use: 59 }, delta: { thinking_delta: 110, text_delta: 156, input_json_delta: 60 },
    assistant: { thinking: 153, text: 157, tool_use: 75 }, stop: 154, message_delta: { tool_use: 23, end_turn: 159 }, message_stop: 160,
    tool_result: 80, result: 161,
  };
  const p4Session = rowAt(P4, ROW.init).frame.session_id;
  const p4Prompts = [...new Set([rowAt(P4, ROW.status).frame, rowAt(P4, 9).frame].flatMap((f) => f.user_message_uuids))];
  const echoRow = rowAt(TURN_FIXTURE, 205).frame; // the prompt's echo under --replay-user-messages
  const fresh = (prefix) => `${prefix}${randomUUID().replaceAll('-', '')}`;
  const shaped = (d, seq, set) => {
    const frame = rewrite(clone(rowAt(P4, seq).frame), d.ids);
    if (typeof frame.uuid === 'string') frame.uuid = randomUUID();
    if (typeof frame.timestamp === 'string') frame.timestamp = new Date().toISOString();
    if ('api_message_id' in frame) frame.api_message_id = d.messageId;
    set?.(frame);
    return frame;
  };
  const emit = (frame) => {
    write(frame);
    const kind = kindOf(frame);
    state.frames[kind] = (state.frames[kind] ?? 0) + 1;
  };

  const DELTA = 'stream_event:content_block_delta:';
  function frameOf(step, d) {
    switch (step.kind) {
      case 'command_lifecycle':
        return shaped(d, ROW[step.state]);
      case 'system:init': // the recording's folders become this launch's; it has no messaging socket
        return shaped(d, ROW.init, (f) => {
          Object.assign(f, { cwd: process.cwd(), original_cwd: process.cwd(), memory_paths: { auto: `${join(dirname(transcript), 'memory')}/` } });
          delete f.messaging_socket_path;
        });
      case 'system:status':
        return shaped(d, ROW.status);
      case 'system:thinking_tokens':
        return shaped(d, ROW.thinking_tokens, (f) => Object.assign(f, { estimated_tokens: step.tokens, estimated_tokens_delta: step.delta }));
      case 'stream_event:message_start':
        d.messageId = fresh('msg_load');
        d.requestId = fresh('req_load');
        return shaped(d, ROW.message_start, (f) => (f.event.message.id = d.messageId));
      case 'stream_event:content_block_start':
        if (step.block === 'tool_use') d.toolId = fresh('toolu_load');
        return shaped(d, ROW.start[step.block], (f) => {
          f.event.index = step.index;
          if (step.block === 'tool_use') Object.assign(f.event.content_block, { id: d.toolId, name: 'Bash' });
        });
      case `${DELTA}thinking_delta`:
      case `${DELTA}text_delta`:
      case `${DELTA}input_json_delta`: {
        const type = step.kind.slice(DELTA.length);
        const field = { thinking_delta: 'thinking', text_delta: 'text', input_json_delta: 'partial_json' }[type];
        return shaped(d, ROW.delta[type], (f) => Object.assign(f.event, { index: step.index, delta: { ...f.event.delta, [field]: step.text } }));
      }
      case 'assistant': {
        const content = { thinking: { type: 'thinking', thinking: step.text, signature: SIGNATURE }, text: { type: 'text', text: step.text }, tool_use: { type: 'tool_use', id: d.toolId, name: 'Bash', input: step.input, caller: { type: 'direct' } } }[step.block];
        const frame = shaped(d, ROW.assistant[step.block], (f) => Object.assign(f, { request_id: d.requestId, message: { ...f.message, id: d.messageId, content: [content] } }));
        record(d.entry.append, { type: 'assistant', message: frame.message, requestId: frame.request_id, uuid: frame.uuid, timestamp: frame.timestamp });
        return frame;
      }
      case 'stream_event:content_block_stop':
        return shaped(d, ROW.stop, (f) => (f.event.index = step.index));
      case 'stream_event:message_delta':
        return shaped(d, ROW.message_delta[step.stopReason]);
      case 'stream_event:message_stop':
        return shaped(d, ROW.message_stop);
      case 'stream_event:ping': // no fixture records one: a stream row's envelope with the API's ping event
        return shaped(d, ROW.message_stop, (f) => {
          f.event = { type: 'ping' };
          if (d.messageId === null) delete f.api_message_id;
        });
      case 'user':
        return step.echo ? echo(d) : toolResult(step, d);
      case 'result':
        return shaped(d, ROW.result, (f) => (f.result = step.text));
      default:
        throw new Error(`no frame for a plan step of kind ${step.kind}`);
    }
  }
  function echo(d) {
    const frame = rewrite(clone(echoRow), d.ids);
    Object.assign(frame, { message: d.user.message, uuid: d.user.uuid, timestamp: new Date().toISOString() });
    record(d.entry.append, { type: 'user', message: d.user.message, uuid: d.user.uuid, timestamp: frame.timestamp });
    return frame;
  }
  function toolResult(step, d) {
    d.toolResults += 1;
    const withImage = carriesImage(d.toolResults, profiles.realistic.imageEvery);
    const { text, file } = step.toolResult;
    image ??= withImage ? pngBase64(profiles.realistic.imageBase64Bytes) : null;
    const content = withImage ? [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: image } }, { type: 'text', text }] : text;
    const frame = shaped(d, ROW.tool_result, (f) => {
      f.message = { ...f.message, content: [{ tool_use_id: d.toolId, type: 'tool_result', content, is_error: false }] };
      f.tool_use_result = { stdout: text, stderr: '', interrupted: false, isImage: withImage, noOutputExpected: false };
      f.tool_result_meta = f.tool_result_meta.map((meta) => ({ ...meta, id: d.toolId }));
    });
    if (withImage) state.images += 1;
    // the tool file is the workload's (the files watch, Review), written whether or not the transcript is appended to
    const path = join(cwd, toolFileOf(sessionId));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file);
    state.toolWrites += 1;
    record(d.entry.append, { type: 'user', message: frame.message, toolUseResult: frame.tool_use_result, uuid: frame.uuid, timestamp: frame.timestamp });
    return frame;
  }

  // A reader's request: a new token in `<counts>/request`, polled every 200 ms (no signal, so no pid is ever named),
  // answered by rewriting the counts with the token as `ack`, so the reader knows the file is this answer
  const request = join(countsDir, 'request');
  setInterval(() => {
    let token;
    try {
      token = readFileSync(request, 'utf8').trim();
    } catch {
      return; // no request yet
    }
    if (token === '' || token === state.ack) return;
    state.ack = token;
    writeCounts();
  }, 200).unref();
  process.on('exit', () => {
    state.exited = true;
    writeCounts();
  });
  writeCounts();

  return {
    get plainTurns() {
      return state.plainTurns;
    },
    set plainTurns(n) {
      state.plainTurns = n;
    },
    record,
    // A render of a transcript site: no plugin hooks it, so the engine hands back the props it was asked with
    render: (request) => ({ ...unhooked, response: { ...unhooked.response, props: request.props ?? {} } }),
    attached(request) {
      if (askTimer !== null || !Array.isArray(request.answers) || !request.answers.includes('ui_prompt_read')) return;
      askTimer = setInterval(() => {
        const id = randomUUID();
        asks.add(id);
        state.prompts.asked += 1;
        write({ type: 'control_request', request_id: id, request: { ...promptAsk, surface: request.surface, client_id: request.client_id } });
      }, promptMs);
    },
    detached() {
      clearInterval(askTimer);
      askTimer = null;
    },
    answered(frame) {
      if (asks.delete(frame.response?.request_id)) state.prompts.answered += 1;
      write(frame); // the engine's echo of an answer
    },
    // One directive: every step of one time written together, at its time from the start
    async play(user, { profile, seconds, append }) {
      let plan;
      try {
        plan = planDirective(profiles, profile, seconds, { sessionId });
      } catch (error) {
        process.stderr.write(`latency engine stub: ${error instanceof Error ? error.message : String(error)}\n`);
        process.exit(65);
      }
      const entry = { profile, seconds, startedAt: Date.now(), endedAt: null, playedSeconds: 0, append };
      state.directives.push(entry);
      const d = { user, entry, toolResults: 0, messageId: null, requestId: null, toolId: null, ids: new Map([[p4Session, sessionId], [recordedSession, sessionId], [recordedPrompt.uuid, user.uuid], ...p4Prompts.map((id) => [id, user.uuid])]) };
      const start = performance.now();
      for (let i = 0; i < plan.steps.length;) {
        const { at } = plan.steps[i];
        const wait = start + at - performance.now();
        if (wait > 0) await sleep(wait);
        for (; i < plan.steps.length && plan.steps[i].at === at; i += 1) emit(frameOf(plan.steps[i], d));
        entry.playedSeconds = at / 1000;
      }
      entry.endedAt = Date.now();
      writeCounts();
    },
  };
}

const SIGNATURE = Buffer.from('synthetic thinking signature for the load scene').toString('base64');
// The uuid of a transcript's last record that has one, read from its end (a long file is never read whole)
function lastUuidOf(path) {
  if (!existsSync(path)) return null;
  const fd = openSync(path, 'r');
  try {
    let end = fstatSync(fd).size;
    let tail = Buffer.alloc(0);
    while (end > 0) {
      const start = Math.max(0, end - 65_536);
      const chunk = Buffer.alloc(end - start);
      readSync(fd, chunk, 0, chunk.length, start);
      tail = Buffer.concat([chunk, tail]);
      end = start;
      const lines = tail.toString('utf8').split('\n');
      for (const line of (start === 0 ? lines : lines.slice(1)).reverse()) {
        if (line.trim() === '') continue;
        const uuid = JSON.parse(line).uuid;
        if (typeof uuid === 'string') return uuid;
      }
    }
    return null;
  } finally {
    closeSync(fd);
  }
}
// A valid PNG of incompressible pixels, stored, whose base64 is at least `chars` long
function pngBase64(chars) {
  const width = 512;
  const rowBytes = width * 3 + 1;
  const height = Math.max(1, Math.ceil(Math.ceil((chars * 3) / 4) / rowBytes));
  const raw = Buffer.alloc(rowBytes * height);
  let x = 0x2545f491;
  for (let i = 0; i < raw.length; i += 1) {
    if (i % rowBytes === 0) continue; // each row's filter byte: none
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    raw[i] = x & 0xff;
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolour
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
