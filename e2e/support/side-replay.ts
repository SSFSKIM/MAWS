// E3's replay journals and disk seeds (E3 execution document, M5): each launch the side spec makes runs on a journal
// built here behind C3's handshake prelude, as C7's `c7-replay.ts` builds its turns, but under a session id of the
// case's own, so a parent, its side thread and a promoted thread bind distinct ids (M3's replay seam pins the id the
// journal's spawn row and `system/init` name). The frames are the probes' own, re-addressed: the init of
// `pass2/auto-routed`, the assistant text and result of `pass2/bash-context-echoed`, a tool call and its result of
// `pass3/steer-next`, and the side questions of
// `pass3/p1-side-question-session` copied whole. The replay matches a `user` write by type and a control request by
// its request, so what MAWS writes as a prompt is its own, and `rename_session` is recorded exactly as `finishBinding`
// writes it. `seedTranscript` writes what the engine itself would leave in its store.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { REPO_ROOT } from './launch';

type Row = { seq: number; direction: 'in' | 'out' | 'meta'; at: string; frame: Record<string, unknown> };
type Frame = Record<string, unknown>;

const FIXTURES = 'spikes/protocol-probe/fixtures';
const rowsOf = (path: string): Row[] =>
  readFileSync(join(REPO_ROOT, path), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Row);
const frameOf = (path: string, seq: number): Frame => rowsOf(path).find((r) => r.seq === seq)!.frame;

// Every string equal to a key of `swap` becomes its value, at any depth.
function swapped<T>(value: T, swap: Record<string, string>): T {
  if (typeof value === 'string') return (swap[value] ?? value) as T;
  if (Array.isArray(value)) return value.map((entry) => swapped(entry, swap)) as T;
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, swapped(entry, swap)])) as T;
  return value;
}

const AUTO_ROUTED = `${FIXTURES}/pass2/auto-routed.jsonl`;
const ECHOED = `${FIXTURES}/pass2/bash-context-echoed.jsonl`;
const STEER_NEXT = `${FIXTURES}/pass3/steer-next.jsonl`;
const SIDE_QUESTIONS = `${FIXTURES}/pass3/p1-side-question-session.jsonl`;
const MAWS_ARTIFACTS = `${FIXTURES}/pass3/p1-maws-artifacts.jsonl`; // P2-E1 (M5)
const SUBAGENT = `${FIXTURES}/subagent.jsonl`; // a background agent's call, its own rows and its end
const QUEUE_INTERRUPT = `${FIXTURES}/queue-and-interrupt.jsonl`; // the UX wave, U9: an interrupted turn's end

// The recorded ids each borrowed frame carries, re-addressed to the journal's.
const RECORDED = {
  init: { session: '9d753242-8280-4bb4-a144-501cf423d6a1', cwd: '/private/tmp/maws-probe2-Gcfvti' },
  echoed: { session: 'fd4c2f15-a381-402d-a125-a0f08a713e9c', prompt: 'a37362a6-a117-4985-b0f9-cae7bfad6114' },
  steer: { session: '4e220cb8-9e75-4d8a-b1a9-c37655666eac', prompt: 'fe091b0d-b28b-41a8-aed3-39585769623d' },
  side: { session: '9aa9686c-27a8-44cc-a068-58c1fe15f3ac' },
  // P2-E1 (M5): the recording's `artifact_update` call (seq 357 to 369): its session, tool use and the engine's two requests
  maws: { session: '2269c353-97d9-4e4f-a868-5aab4cf2b0c4', toolUse: 'toolu_01DDpRYFhNCCo2pJdJN3gNmg', permission: '7da4b64b-8f26-49fb-a725-9797b1f5bf38', call: '068847a0-9b35-4703-af19-3952813273c6' },
  // the recording's first background agent: its start (seq 169 to 174), its Read (223 to 225), a reply of its own (332)
  // and its end (333 to 335)
  // the UX wave, U9: the recording's interrupted turn (its prompt at seq 4, its end at seq 197 and 198)
  interrupted: { session: '5f314089-07b2-4c5e-b250-248619107e38', prompt: 'a5bf8381-f5c0-4394-88a8-4b04c12e4911' },
  agent: { session: '9a1d4262-0b43-46ad-acb9-5982f31d209c', toolUse: 'toolu_01CYiK6ncgQLFUQ2iqC1b4oB', id: 'ad286defbc77bc090', description: 'Read and report one.txt content', read: 'toolu_01WHcNPsuUXRb5uAumPGpTyF' },
} as const;

const AT = '2026-10-06T12:00:00.000Z';

// The prelude's `get_status` answer (replay-handshake.jsonl seq 5) without the relay's rows (`Anthropic base URL`, `Auth token`).
export const PRELUDE_STATUS_ANSWER = 5; // P2-C M6: also e2e/support/to-human-replay.ts's
export function directStatus(frame: Frame): Frame {
  type Status = { response: { response: { sections: { title: string; rows: { label: string; value: string }[] }[] } } };
  const status = structuredClone(frame) as unknown as Status;
  for (const section of status.response.response.sections) section.rows = section.rows.filter((row) => row.label !== 'Anthropic base URL' && row.label !== 'Auth token');
  return status as unknown as Frame;
}

export class SideJournal {
  private readonly rows: Row[] = [];
  private minted = 0;
  private initialised = false;

  // `sessionId` is what the seam pins (the spawn row) and the engine reports (`system/init`); `cwd` the init's directory.
  // P5 O7 M9: `sessionRows`, rows every `get_status` answer adds to its Session section (an Anthropic login's `Login` and
  // `Organization`, as `pass2/auto-unrouted` records them), so a machine-route session names what its machine reports.
  constructor(
    readonly sessionId: string,
    private readonly cwd: string,
    private readonly sessionRows: readonly { label: string; value: string }[] = [],
    private readonly launch = 0, // RW10 G2: which launch of the session this is: no two of them say a message under one uuid
    private readonly says: Frame = {}, // RW10 G10: what its `system/init` says in place of the recorded one's
  ) {
    // the prelude, its `get_status` answered as a direct session's (no custom base URL), so the session verifies
    // `direct`: no mismatch notice, and a fork of it is direct too, never meeting the relay pre-check
    for (const row of rowsOf('test/fixtures/engine/replay-handshake.jsonl')) this.push(row.direction, row.seq === PRELUDE_STATUS_ANSWER ? this.statusAnswer(row.frame) : row.frame);
    this.push('meta', { event: 'spawn', args: ['--session-id', sessionId], note: 'E3 M5: the pin the replay seam reads' });
  }

  private statusAnswer(frame: Frame): Frame {
    type Status = { response: { response: { sections: { title: string; rows: { label: string; value: string }[] }[] } } };
    const status = directStatus(frame) as unknown as Status;
    const session = status.response.response.sections.find((section) => section.title === 'Session')!;
    session.rows.push(...this.sessionRows);
    return status as unknown as Frame;
  }

  // The host reads `get_status` again after each human turn's result (its gateway check), answered the same way.
  private status(): void {
    const requestId = this.uuid();
    const answer = this.statusAnswer(rowsOf('test/fixtures/engine/replay-handshake.jsonl').find((r) => r.seq === PRELUDE_STATUS_ANSWER)!.frame) as { response: Frame };
    this.push('out', { type: 'control_request', request_id: requestId, request: { subtype: 'get_status' } });
    this.push('in', { ...answer, response: { ...answer.response, request_id: requestId } });
  }

  private push(direction: Row['direction'], frame: Frame): void {
    this.rows.push({ seq: this.rows.length + 1, direction, at: AT, frame });
  }

  // A uuid of this journal's own (its last hex digit is the session id's, so two journals never mint the same one).
  private uuid(): string {
    this.minted += 1;
    return `f${this.sessionId.at(-1)}e3${String(this.launch).padStart(4, '0')}-0000-4000-8000-${String(this.minted).padStart(12, '0')}`;
  }

  // A human prompt the replay holds at until MAWS writes one (matched by type), then the engine's `started`; the first
  // carries the session's `system/init` after its `started`, as the engine sends it.
  prompt(): string {
    const uuid = this.uuid();
    this.push('out', { type: 'user', uuid, message: { role: 'user', content: '(written by MAWS)' }, parent_tool_use_id: null, origin: { kind: 'human' } });
    this.started(uuid);
    if (!this.initialised) {
      this.initialised = true;
      // the session's own mode (C10's e2e writes `defaultMode: default`), so the host has no mode to correct
      const init = swapped(frameOf(AUTO_ROUTED, 9), { [RECORDED.init.session]: this.sessionId, [RECORDED.init.cwd]: this.cwd });
      this.push('in', { ...init, permissionMode: 'default', ...this.says });
    }
    return uuid;
  }

  // The probe's shell command, replayed output, echo and receipt, after this session's own init.
  bash(): void {
    const swap = { [RECORDED.echoed.session]: this.sessionId, '/private/tmp/maws-probe2-Jy7ian': this.cwd };
    for (const row of rowsOf(ECHOED)) {
      if (row.seq >= 5 && row.seq <= 14 && row.seq !== 12) this.push(row.direction, swapped(row.frame, swap));
    }
  }

  started(uuid: string): void {
    this.push('in', { type: 'command_lifecycle', command_uuid: uuid, state: 'started', uuid: this.uuid(), session_id: this.sessionId });
  }

  completed(uuid: string): void {
    this.push('in', { type: 'command_lifecycle', command_uuid: uuid, state: 'completed', uuid: this.uuid(), session_id: this.sessionId });
  }

  // The assistant's text and the turn's `result` carrying it (what main's summary tap reads as `resultText`). P5 O7 M2:
  // with `deltas`, the text streams first as the engine's partial messages (`pass2/auto-routed` seq 36 to 38's
  // `stream_event`s: the message's start, its text block's start, one `text_delta` per chunk), then the whole message
  // and its block's stop.
  // `between` writes what comes after the deltas and before the whole message (a held read, which keeps the partial text
  // on screen until the test lets the engine go on).
  reply(prompt: string, text: string, deltas: readonly string[] = [], between: () => void = () => undefined): void {
    const swap = { [RECORDED.echoed.session]: this.sessionId, [RECORDED.echoed.prompt]: prompt };
    const recorded = swapped(frameOf(ECHOED, 26), swap) as Frame & { message: Frame };
    // a streamed message has an id of its own, so its deltas join it and no earlier reply of the journal (whose
    // recorded id the unstreamed replies share)
    const assistant = deltas.length === 0 && this.launch === 0 ? recorded : { ...recorded, message: { ...recorded.message, id: `msg_e2e${this.uuid().replace(/-/g, '')}` } };
    if (deltas.length > 0) {
      const stream = (event: Frame) => this.push('in', { type: 'stream_event', event, session_id: this.sessionId, parent_tool_use_id: null, uuid: this.uuid() });
      stream({ type: 'message_start', message: { ...assistant.message, content: [], stop_reason: null } });
      stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      for (const chunk of deltas) stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: chunk } });
      between();
    }
    this.push('in', { ...assistant, uuid: this.uuid(), message: { ...assistant.message, content: [{ type: 'text', text }] } });
    if (deltas.length > 0) this.push('in', { type: 'stream_event', event: { type: 'content_block_stop', index: 0 }, session_id: this.sessionId, parent_tool_use_id: null, uuid: this.uuid() });
    const result = swapped(frameOf(ECHOED, 30), swap);
    this.push('in', { ...result, result: text, uuid: this.uuid(), user_message_uuid: prompt, user_message_uuids: [prompt] });
    this.status();
  }

  // One whole turn: the prompt, the reply (streamed first when `deltas` are given), the result and `completed`.
  turn(text: string, deltas: readonly string[] = []): string {
    const uuid = this.prompt();
    this.reply(uuid, text, deltas);
    this.completed(uuid);
    return uuid;
  }

  // RW10 G3: a turn that ends in an error, `why` its result: the recorded end (`pass2/bash-context-echoed` seq 30), failed.
  failedTurn(why: string): string {
    const prompt = this.prompt();
    const result = swapped(frameOf(ECHOED, 30), { [RECORDED.echoed.session]: this.sessionId, [RECORDED.echoed.prompt]: prompt });
    this.push('in', { ...result, result: why, is_error: true, subtype: 'error_during_execution', terminal_reason: 'model_error', uuid: this.uuid(), user_message_uuid: prompt, user_message_uuids: [prompt] });
    this.status();
    this.completed(prompt);
    return prompt;
  }

  // The UX wave, U9 (A11): a turn that streams `deltas` and then runs until MAWS stops it. The replay holds at the plain
  // stop's interrupt as the engine host writes it (`queue-and-interrupt.jsonl` seq 190 with `reason: 'user-cancel'` and
  // nothing of the engine's queue cancelled), answered as seq 192 is with nothing queued; then the engine ends the turn as
  // it ends an interrupted one: the "[Request interrupted by user]" row (seq 197), the turn's `error_during_execution`
  // result (seq 198), and the prompt's `cancelled` (seq 200). Answers the prompt's uuid.
  stoppedTurn(deltas: readonly string[]): string {
    const prompt = this.prompt();
    const recorded = swapped(frameOf(ECHOED, 26), { [RECORDED.echoed.session]: this.sessionId, [RECORDED.echoed.prompt]: prompt }) as Frame & { message: Frame };
    const stream = (event: Frame) => this.push('in', { type: 'stream_event', event, session_id: this.sessionId, parent_tool_use_id: null, uuid: this.uuid() });
    stream({ type: 'message_start', message: { ...recorded.message, id: `msg_e2e${this.uuid().replace(/-/g, '')}`, content: [], stop_reason: null } });
    stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    for (const chunk of deltas) stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: chunk } });
    this.read({ subtype: 'interrupt', reason: 'user-cancel', cancel_queued: false }, { still_queued: [], cancelled: [] });
    const swap = { [RECORDED.interrupted.session]: this.sessionId, [RECORDED.interrupted.prompt]: prompt };
    this.push('in', { ...swapped(frameOf(QUEUE_INTERRUPT, 197), swap), uuid: this.uuid(), timestamp: AT });
    this.push('in', { ...swapped(frameOf(QUEUE_INTERRUPT, 198), swap), uuid: this.uuid(), user_message_uuid: prompt, user_message_uuids: [prompt] });
    this.status();
    this.push('in', { type: 'command_lifecycle', command_uuid: prompt, state: 'cancelled', uuid: this.uuid(), session_id: this.sessionId });
    return prompt;
  }

  // `finishBinding`'s write for a side thread, exactly (the host adds `source: 'host'`), and the engine's success.
  rename(title: string): void {
    const requestId = this.uuid();
    this.push('out', { type: 'control_request', request_id: requestId, request: { subtype: 'rename_session', title, source: 'host' } });
    this.push('in', { type: 'control_response', response: { subtype: 'success', request_id: requestId } });
  }

  // P2-E1 (M2): a tool call the engine asks permission for, allowed: the assistant's `tool_use` (seq 38's frame, its
  // tool, id and input swapped), the engine's `can_use_tool` and the host's `allow` the replay holds at (the shapes of
  // `pass3/p1-maws-artifacts` seq 154 and 157; the replay compares the response's request id and behaviour), then the
  // tool's result (seq 44's frame). Answers the tool use id. RW5: `asked: false` leaves out the permission round.
  permission(prompt: string, toolName: string, input: Record<string, unknown>, output = 'ok', { asked = true }: { asked?: boolean } = {}): string {
    const toolUseId = `toolu_e1${this.sessionId.at(-1)}${String(this.minted + 1).padStart(6, '0')}`;
    const call = swapped(frameOf(STEER_NEXT, 38), { [RECORDED.steer.session]: this.sessionId, [RECORDED.steer.prompt]: prompt }) as Frame & { message: Frame };
    const use = { type: 'tool_use', id: toolUseId, name: toolName, input, caller: { type: 'direct' } };
    this.push('in', { ...call, uuid: this.uuid(), message: { ...call.message, content: [use] }, wire_tool_inputs: { [toolUseId]: input } });
    const requestId = this.uuid();
    if (asked) {
      this.push('in', { type: 'control_request', request_id: requestId, request: { subtype: 'can_use_tool', tool_name: toolName, display_name: toolName, input, tool_use_id: toolUseId } });
      this.push('out', { type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { behavior: 'allow' } } });
    }
    const result = swapped(frameOf(STEER_NEXT, 44), { [RECORDED.steer.session]: this.sessionId }) as Frame & { message: Frame };
    this.push('in', { ...result, uuid: this.uuid(), message: { role: 'user', content: [{ tool_use_id: toolUseId, type: 'tool_result', content: output, is_error: false }] }, tool_use_result: { stdout: output, stderr: '', interrupted: false, isImage: false, noOutputExpected: false } });
    return toolUseId;
  }

  // P2-E1 (M5): a call of the `maws` server's tool `name`, asked and allowed as `permission` asks, then served by the
  // engine host itself: the assistant's `tool_use` of `mcp__maws__<name>` (seq 357), the engine's `can_use_tool` (seq
  // 359) and the host's `allow` (seq 363), the engine's `mcp_message` `tools/call` (seq 366) and the host's answer the
  // replay holds at (seq 367; matched by its request id only, so what the host answers is its own), then the engine's
  // `tool_result` carrying `answer` as the tool's JSON text (seq 369). Answers the tool use id. P3-A (M6): `asked: false`
  // leaves out the permission round (the engine runs a tool a rule allows without asking).
  mawsToolCall(name: string, input: Record<string, unknown>, answer: Record<string, unknown>, options: { asked?: boolean } = {}): string {
    const toolUseId = `toolu_e1${this.sessionId.at(-1)}${String(this.minted + 1).padStart(6, '0')}`;
    const swap = { [RECORDED.maws.session]: this.sessionId, [RECORDED.maws.toolUse]: toolUseId, [RECORDED.maws.permission]: this.uuid(), [RECORDED.maws.call]: this.uuid() };
    const tool = `mcp__maws__${name}`;
    // the recording's labels ("Update artifact", "Artifact Update") name its own tool; another tool's frames go without
    const labelled = name === 'artifact_update';
    const { tool_use_meta: meta, ...assistant } = swapped(frameOf(MAWS_ARTIFACTS, 357), swap) as Frame & { message: Frame & { content: Frame[] } };
    this.push('in', { ...assistant, ...(labelled && { tool_use_meta: meta }), uuid: this.uuid(), message: { ...assistant.message, content: [{ ...assistant.message.content[0]!, name: tool, input }] } });
    if (options.asked ?? true) {
      const ask = swapped(frameOf(MAWS_ARTIFACTS, 359), swap) as Frame & { request: Frame };
      const { display_name: displayName, ...request } = ask.request;
      this.push('in', { ...ask, request: { ...request, ...(labelled && { display_name: displayName }), tool_name: tool, input, permission_suggestions: [{ type: 'addRules', rules: [{ toolName: tool }], behavior: 'allow', destination: 'localSettings' }] } });
      this.push('out', swapped(frameOf(MAWS_ARTIFACTS, 363), swap));
    }
    const call = swapped(frameOf(MAWS_ARTIFACTS, 366), swap) as Frame & { request: Frame & { message: Frame & { params: Frame } } };
    this.push('in', { ...call, request: { ...call.request, message: { ...call.request.message, params: { ...call.request.message.params, name, arguments: input } } } });
    this.push('out', swapped(frameOf(MAWS_ARTIFACTS, 367), swap));
    const text = JSON.stringify(answer, null, 2);
    const result = swapped(frameOf(MAWS_ARTIFACTS, 369), swap);
    this.push('in', { ...result, uuid: this.uuid(), message: { role: 'user', content: [{ tool_use_id: toolUseId, type: 'tool_result', content: [{ type: 'text', text }] }] }, tool_use_result: [{ type: 'text', text }] });
    return toolUseId;
  }

  // A background agent the turn starts, as `subagent.jsonl` records its first, re-addressed to `agentId` and
  // `description`: the assistant's `Agent` call (seq 169), the engine's `background_tasks_changed` and `task_started`
  // (171, 172), and the call's async launch naming the agent (174). The handle writes the agent's own work under the
  // call, its Read of a file (223, its progress 224, its result 225) and its replies (332's frame), and its end (333 with
  // no task left running, 334, 335).
  agent(agentId: string, description: string): { toolUseId: string; read(): void; text(text: string): void; completed(summary: string): void } {
    const toolUseId = `toolu_e1${this.sessionId.at(-1)}${String(this.minted + 1).padStart(6, '0')}`;
    const swap = { [RECORDED.agent.session]: this.sessionId, [RECORDED.agent.toolUse]: toolUseId, [RECORDED.agent.id]: agentId, [RECORDED.agent.description]: description };
    const frame = (seq: number) => ({ ...swapped(frameOf(SUBAGENT, seq), swap), uuid: this.uuid() }) as unknown as Frame & { message: Frame & { content: Frame[] } };
    const call = frame(169);
    this.push('in', { ...call, wire_tool_inputs: { [toolUseId]: call.message.content[0]!.input } }); // keyed by the call's id
    this.push('in', frame(171));
    this.push('in', frame(172));
    const launched = frame(174);
    this.push('in', { ...launched, message: { role: 'user', content: [{ tool_use_id: toolUseId, type: 'tool_result', content: [{ type: 'text', text: `Async agent launched successfully.\nagentId: ${agentId}` }] }] } });
    return {
      toolUseId,
      read: () => {
        const readId = `toolu_e1${this.sessionId.at(-1)}${String(this.minted + 1).padStart(6, '0')}`;
        for (const seq of [223, 224, 225]) this.push('in', swapped(frame(seq), { [RECORDED.agent.read]: readId }));
      },
      text: (text) => {
        const reply = frame(332);
        this.push('in', { ...reply, message: { ...reply.message, id: `msg_e2e${this.uuid().replace(/-/g, '')}`, content: [{ type: 'text', text }] } });
      },
      completed: (summary) => {
        this.push('in', { ...frame(333), tasks: [] });
        this.push('in', frame(334));
        this.push('in', { ...frame(335), summary });
      },
    };
  }

  // Rows of `pass3/p1-side-question-session`, whole, under this journal's session id (their request ids are remapped by
  // the transport).
  sideQuestions(seqs: number[]): void {
    const rows = rowsOf(SIDE_QUESTIONS);
    for (const seq of seqs) {
      const row = rows.find((r) => r.seq === seq)!;
      this.push(row.direction, swapped(row.frame, { [RECORDED.side.session]: this.sessionId }));
    }
  }

  // P5 O7 M2: a hold: the engine waits at a `get_context_usage` (reads.jsonl seq 56 and 57) until the test asks one
  // (`session.getContextUsage {detail: 'summary'}`), as to-human-replay.ts holds its steer.
  holdAtContextUsage(): void {
    const reads = rowsOf(`${FIXTURES}/reads.jsonl`);
    const request = reads.find((r) => r.seq === 56)!.frame.request as Frame;
    const response = (reads.find((r) => r.seq === 57)!.frame.response as { response: Frame }).response;
    this.read(request, response);
  }

  // P2-A (2026-10-09): a read MAWS asks (a widget's, after its Load now) and the engine's answer, e.g. `get_skills_dialog`.
  read(request: Frame, response: Frame): void {
    const requestId = this.uuid();
    this.push('out', { type: 'control_request', request_id: requestId, request });
    this.push('in', { type: 'control_response', response: { subtype: 'success', request_id: requestId, response } });
  }

  // RW10 G10: the engine's models, as its handshake lists them, for the next `count` that ask
  models(count: number): void {
    const initialized = rowsOf('test/fixtures/engine/replay-handshake.jsonl').map((r) => r.frame as { response?: { response?: { models?: unknown } } }).find((frame) => frame.response?.response?.models !== undefined)!;
    for (let k = 0; k < count; k += 1) this.read({ subtype: 'list_models' }, { models: initialized.response!.response!.models });
  }

  // RW10 G10: the same, answered with an error (a checked `mcp_call`'s only answer)
  refused(request: Frame, error: string): void {
    const requestId = this.uuid();
    this.push('out', { type: 'control_request', request_id: requestId, request });
    this.push('in', { type: 'control_response', response: { subtype: 'error', request_id: requestId, error } });
  }

  // RW10 G10: the engine goes into Plan and asks for its plan's approval, which the replay holds at (the frames of
  // e2e/requests.spec.ts's `planJournal`); approved, it is in the mode `then`.
  plan(plan: string, then: string): void {
    const mode = (permissionMode: string) => this.push('in', { type: 'system', subtype: 'status', status: null, permissionMode, uuid: this.uuid(), session_id: this.sessionId });
    mode('plan');
    const requestId = this.uuid();
    this.push('in', { type: 'control_request', request_id: requestId, request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', display_name: 'ExitPlanMode', input: { plan }, tool_use_id: `toolu_plan_${this.minted}` } });
    this.push('out', { type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { behavior: 'allow' } } });
    mode(then);
  }

  write(dir: string, name: string): string {
    const path = join(dir, `${name}.jsonl`);
    writeFileSync(path, this.rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    return path;
  }
}

// The two side questions the fixture asked (seq 88 and 95), as the person types them.
export const SIDE_QUESTION = 'What word did I ask you to remember? Answer with just the word.';
export const SIDE_FOLLOW_UP = 'Repeat that word in lowercase letters, nothing else.';
export const SIDE_QUESTION_ROWS = [88, 91, 92];
export const SIDE_FOLLOW_UP_ROWS = [95, 96, 97];

// ---- the engine's store, as the engine leaves it ------------------------------------------------------------------------

export type TranscriptRecord = Record<string, unknown>;

// The engine's project directory name for a working directory (`/a/b.c` → `-a-b-c`).
export const slugOf = (directory: string) => directory.replace(/[^a-zA-Z0-9]/g, '-');

export function seedTranscript(configHome: string, directory: string, sessionId: string, records: TranscriptRecord[]): string {
  const path = join(configHome, 'projects', slugOf(directory), `${sessionId}.jsonl`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, records.map((record) => JSON.stringify(record)).join('\n') + '\n');
  return path;
}

/**
 * RW6: goes on with the transcript of a replayed session as the engine would. The replay writes its first prompt alone, so
 * what its engine host states of the conversation (its last row in the transcript) would never be said. From here each
 * message the host's journal holds is added, a moment after it. Answers what ends it. RW10 G3: `entrypoint` `sdk-ts` is
 * the one the engine writes for MAWS; by the replay's own, `sdk-cli`, the lists take the session for a program's.
 */
export function goOnWithTranscript(at: { userData: string; configHome: string; directory: string; app: string; sessionId: string; entrypoint?: 'sdk-ts' }): () => void {
  const entrypoint = at.entrypoint ?? 'sdk-cli';
  const path = join(at.configHome, 'projects', slugOf(at.directory), `${at.sessionId}.jsonl`);
  const journals = join(at.userData, 'engine-host', 'journal', at.app);
  const add = () => {
    if (!existsSync(path) || !existsSync(journals)) return; // the replay writes the first prompt
    let text = readFileSync(path, 'utf8');
    if (!text.endsWith('\n')) return; // the replay is writing it
    if (entrypoint === 'sdk-ts' && text.includes('"entrypoint":"sdk-cli"')) writeFileSync(path, (text = text.replaceAll('"entrypoint":"sdk-cli"', '"entrypoint":"sdk-ts" ')));
    const written = text.trim().split('\n').map((line) => String((JSON.parse(line) as Frame).uuid));
    const held = new Set(written);
    let parent = written.at(-1) ?? null;
    for (const name of readdirSync(journals)) {
      if (!name.endsWith('.jsonl')) continue;
      // a line still being written ends without its newline
      for (const line of readFileSync(join(journals, name), 'utf8').split('\n').slice(0, -1)) {
        const { frame, at: timestamp } = JSON.parse(line) as Row;
        const { type, uuid, message } = frame ?? {};
        if ((type !== 'user' && type !== 'assistant') || typeof uuid !== 'string' || held.has(uuid) || (frame.parent_tool_use_id ?? null) !== null) continue;
        held.add(uuid);
        // a file has the reply whole, with why it ended, which the stream says after it
        const last = entrypoint === 'sdk-ts' && type === 'assistant' && Array.isArray((message as Frame).content) && ((message as Frame).content as Frame[]).every((block) => block.type === 'text');
        appendFileSync(path, `${JSON.stringify({ parentUuid: parent, isSidechain: false, type, message: last ? { ...(message as Frame), stop_reason: 'end_turn' } : message, uuid, timestamp, userType: 'external', entrypoint, cwd: at.directory, sessionId: at.sessionId, version: '2.1.291' })}\n`);
        parent = uuid;
      }
    }
  };
  const adding = setInterval(add, 100);
  return () => clearInterval(adding);
}

// A transcript's records in the engine's shape, chained by `parentUuid`, under `sessionId` in `cwd`; `at(k)` stamps the
// k-th record a second apart from `start`.
export function transcript(base: { sessionId: string; cwd: string; start: number }) {
  const records: TranscriptRecord[] = [];
  let parent: string | null = null;
  const stamp = () => new Date(base.start + records.length * 1000).toISOString();
  const add = (fields: TranscriptRecord) => {
    const uuid = String(fields.uuid);
    records.push({ parentUuid: parent, isSidechain: false, cwd: base.cwd, sessionId: base.sessionId, version: '2.1.291', timestamp: stamp(), userType: 'external', entrypoint: 'sdk-ts', ...fields });
    parent = uuid;
  };
  return {
    records,
    // a record copied from another transcript (a fork's history), its own uuid, parent and time kept
    copy(record: TranscriptRecord) {
      records.push({ ...record, sessionId: base.sessionId });
      parent = String(record.uuid);
    },
    user(uuid: string, content: unknown) {
      add({ type: 'user', uuid, message: { role: 'user', content }, origin: { kind: 'human' }, promptSource: 'sdk' });
    },
    text(uuid: string, text: string) {
      add({ type: 'assistant', uuid, message: { id: `msg-${uuid}`, type: 'message', role: 'assistant', model: 'claude-haiku-4-5-20251001', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } });
    },
    toolCall(uuid: string, id: string, command: string) {
      add({ type: 'assistant', uuid, message: { id: `msg-${uuid}`, type: 'message', role: 'assistant', model: 'claude-haiku-4-5-20251001', content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } } });
    },
    toolResult(uuid: string, id: string, output: string) {
      add({ type: 'user', uuid, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: output, is_error: false }] }, toolUseResult: { stdout: output, stderr: '', interrupted: false } });
    },
    // A `next` steer as the engine records it (M0's finding, `p1-side-thread-live.jsonl` seq 157; W1's
    // `w1-steer-next-disk.jsonl` line 32): no user record, a `queued_command` attachment after the tool's result.
    steer(uuid: string, sourceUuid: string, prompt: unknown) {
      add({ type: 'attachment', uuid, attachment: { type: 'queued_command', prompt, source_uuid: sourceUuid, commandMode: 'prompt', origin: { kind: 'human' }, timestamp: stamp(), humanTurn: true } });
    },
    turnEnd(uuid: string) {
      add({ type: 'system', subtype: 'turn_duration', uuid, durationMs: 1000, isMeta: false });
    },
  };
}

// ---- a screenshot ------------------------------------------------------------------------------------------------------

// A `width` × `height` PNG of one colour (8-bit RGB), so a drawn attachment is visible in the evidence shots.
export function solidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const line = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => rgb).flat())]);
  return rgbPng(width, height, Buffer.concat(Array.from({ length: height }, () => line)));
}

// RGB scanlines, each prefixed by its filter byte.
export function rgbPng(width: number, height: number, pixels: Buffer): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
