// Launches made up from a seed, for the light form's proof (src/shared/host/light-launch.test.ts): the X1 events of a
// session that works, asks, starts agents and background tasks, is interrupted, rewound and restarted, in the orders the
// engine brings them. What outlives its cause is the point: an act leaves its later part (a task's end, an answer, an
// interrupted turn's result) to come at any time after it, in whatever turn then runs. Long texts and short ones both
// stand wherever a text can, so a reader that takes a fact from a text meets it cut.
import { peerEventsOf } from '@shared/engine/peer-envelope';
import { SessionEventSchema, type EventKind, type SessionEvent } from '@shared/graph/events';
import { askSteerText } from '@shared/maws/ask';
import type { AskQuestion } from '@shared/maws/tools';
import { ASYNC_RESULT } from '@shared/sheet/form';

type Payload = Record<string, unknown>; // held to the event's schema as it is made
interface Lane { agentId: string | null; parentToolUseId: string | null }

const MAIN: Lane = { agentId: null, parentToolUseId: null };
const USAGE = { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, thinkingTokens: null };
const SHEET = 'mcp__sminos__AskUserQuestion';
const MARKERS = ['[Request interrupted by user]', '[Request interrupted by user for tool use]'];

/** mulberry32: the same numbers from the same seed, everywhere. */
export function numbers(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The events of one launch, `acts` things long. `huge`, the length of its largest results. */
export function launchOf(seed: number, { acts = 60, huge = 4000 }: { acts?: number; huge?: number } = {}): SessionEvent[] {
  const random = numbers(seed);
  const chance = (p: number) => random() < p;
  const below = (n: number) => Math.floor(random() * n);
  const one = <T>(list: readonly T[]): T => list[below(list.length)]!;

  const events: SessionEvent[] = [];
  let seq = 0;
  let nth = 0; // of the row's events
  let clock = Date.parse('2026-12-26T10:00:00.000Z');
  let ids = 0;
  const id = (what: string) => `${what}-${(ids += 1)}`;
  const row = () => {
    seq += 1;
    nth = 0;
    clock += 1 + below(3000);
  };
  const emit = (kind: EventKind, payload: Payload, lane: Lane = MAIN) => {
    events.push(SessionEventSchema.parse({ id: `app:launch:${seq}:${nth}`, sessionId: 'session', at: new Date(clock).toISOString(), seq, ...lane, kind, ...payload }));
    nth += 1;
  };

  // A text: mostly a sentence, sometimes longer than a head by a word or by far; its own, so no two read alike
  const said = (start: string, length = chance(0.4) ? 200 + below(1200) : 5 + below(60)): string => {
    let text = `${start} ${id('t')}`;
    while (text.length < length) text += chance(0.1) ? '\n' : ` ${one(['build', 'the', 'reader', 'of', 'things', 'passed', '한국어', '🙂🙃', 'src/a/b.ts:12', '"quoted"', '(+3)'])}`;
    return text;
  };

  // What comes later, and may outlive the turn that caused it
  const later: (() => void)[] = [];
  const after = (act: () => void) => void later.push(act);

  let turn: { uuid: string | null } | null = null; // the turn the engine runs
  let waiting: string[] = []; // prompts written and not started
  const uuids: string[] = []; // every message uuid, for what names an old one
  const calls: string[] = [];
  const agents: { taskId: string; name: string; running: boolean; call: string }[] = [];
  let questions = 0; // of the sheet
  let exited = false;

  const message = () => {
    const uuid = id('m');
    uuids.push(uuid);
    return uuid;
  };
  const userMessage = (content: unknown, extra: Payload = {}) =>
    emit('user.message', { messageUuid: message(), content, isReplay: false, isSynthetic: false, origin: 'human', bash: null, ...extra });

  const prompt = () => {
    row();
    const uuid = message();
    const content = chance(0.05) ? `<local-command-caveat>${said('Usage', one([50, 600]))}</local-command-caveat>${'\n'.repeat(300)}Why this?\n<local-command-stdout>1</local-command-stdout>` : chance(0.2) ? [{ type: 'text', text: said('Look at this') }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(below(2000)) } }] : said('Please');
    emit('user.message', { messageUuid: uuid, content, isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    waiting.push(uuid);
    if (turn === null || chance(0.5)) begin();
    else if (chance(0.3)) dropWaiting();
  };
  const dropWaiting = () => {
    const uuid = waiting.pop();
    if (uuid === undefined) return;
    row();
    emit('command.lifecycle', { commandUuid: uuid, state: one(['cancelled', 'discarded'] as const) });
  };
  // The engine starts a waiting prompt: a turn, or a step of the running one
  const begin = () => {
    const uuid = waiting.shift();
    if (uuid === undefined) return;
    row();
    emit('command.lifecycle', { commandUuid: uuid, state: 'started' });
    if (turn !== null) return;
    turn = { uuid };
    emit('turn.started', { userMessageUuid: uuid, origin: 'human' });
  };
  // MAWS's artifact tools: what an artifact is called is read from an earlier result
  const artifacts: string[] = [];
  const artifact = () => {
    const known = artifacts.length > 0 && chance(0.6);
    if (!known) artifacts.push(`00000000-0000-4000-8000-${String((ids += 1)).padStart(12, '0')}`);
    const artifactId = one(artifacts);
    if (known) return result(use('mcp__maws__artifact_edit', { artifact: artifactId, baseRevision: 1, ops: [{ op: 'replace', text: said('new') }] }), JSON.stringify({ status: 'edited', artifactId, revision: 2 }));
    const read = { status: 'read', artifactId, kind: 'document', files: { 'a.md': said('# A', 900) }, json: { blocks: Array.from({ length: below(400) }, (_, n) => ({ id: `b-${n}`, text: 'short', style: { size: n } })) }, title: said('Notes', chance(0.2) ? 600 : 20), revision: 1, versions: [] };
    result(use('mcp__maws__artifact_read', { artifact: artifactId }), JSON.stringify(read, null, 2));
  };
  // A message to several sessions, whose result has a line for each: one may not have got it
  const tell = () => {
    const to = Array.from({ length: 1 + below(20) }, () => `@project/${id('reader')}`);
    const toolUseId = use('MessageAgent', { to, message: said('Hello all', 600) });
    result(toolUseId, to.map((one) => `${one}: ${chance(0.9) ? 'sent' : 'not sent: no such session'}`).join('\n'));
  };
  const engineTurn = (origin: string) => {
    if (turn !== null) return;
    if (chance(0.5)) init();
    turn = { uuid: null };
    emit('turn.started', { userMessageUuid: null, origin });
  };
  const end = (extra: Payload = {}, uuid = turn?.uuid ?? null) => {
    emit('turn.ended', {
      result: 'success', isError: false, terminalReason: 'completed', resultText: said('Done.'), durationMs: 1000, numTurns: 1, costUsd: 0.01, usage: USAGE, permissionDenials: [], errors: [],
      userMessageUuids: uuid === null ? [] : [uuid], origin: uuid === null ? 'task-notification' : 'human', resultIndex: null, isEchoReceipt: false, ...extra,
    });
    emit('usage.sample', { costUsd: 0.01, usage: USAGE, modelUsage: { claude: { inputTokens: 1 } }, source: 'result' });
  };
  const finishTurn = () => {
    if (turn === null) return;
    row();
    if (chance(0.1)) end({ result: 'error_during_execution', isError: true, terminalReason: 'api_error' });
    else end();
    turn = null;
    if (chance(0.7)) begin();
  };
  // A Stop: its marker closes the turn now, and the turn's own end comes at any time after, a next turn running or not
  const interrupt = () => {
    if (turn === null) return;
    const { uuid } = turn;
    row();
    userMessage([{ type: 'text', text: one(MARKERS) }], { origin: 'interrupt-marker' });
    turn = null;
    const late = () => {
      row();
      end({ result: 'error_during_execution', isError: true, terminalReason: 'aborted_streaming', resultText: null }, uuid);
    };
    if (uuid !== null && chance(0.7)) after(late);
    else if (chance(0.5)) late();
    if (chance(0.5)) prompt();
  };

  const complete = (api: string, index: number, block: Record<string, unknown>, lane: Lane, extra: Payload = {}) => {
    const uuid = message();
    emit('assistant.block.complete', { messageUuid: uuid, apiMessageId: api, blockIndex: index, block, model: 'claude', supersedes: [], aborted: false, userMessageUuids: [], ...extra }, lane);
    return uuid;
  };
  // A block of the model's: its pieces, then its whole; or cut off, with no whole, or with one that comes late
  const block = (type: 'text' | 'thinking') => {
    const api = id('msg');
    const text = said(type === 'text' ? 'Here is' : 'Let me think about');
    const size = Math.ceil(text.length / (1 + below(8)));
    const delta = (piece: string) => {
      row();
      emit('assistant.block.delta', { apiMessageId: api, blockIndex: 0, blockType: type, textDelta: type === 'text' ? piece : null, thinkingDelta: type === 'thinking' ? piece : null, inputJsonDelta: null, userMessageUuid: turn?.uuid ?? null, toolUseId: null, toolName: null });
    };
    const pieces = text.match(new RegExp(`[^]{1,${size}}`, 'g'))!;
    if (type === 'thinking') delta('');
    const whole = () => {
      row();
      complete(api, 0, type === 'text' ? { type, text } : { type, thinking: text, signature: 'S'.repeat(400) }, MAIN, type === 'thinking' ? { thinkingDurationMs: below(20_000) } : {});
    };
    const cut = chance(0.35) ? below(pieces.length) : null;
    for (const [n, piece] of pieces.entries()) {
      if (n === cut) {
        // the engine writes what it has of the block, marked so, before the marker or not at all
        const flushed = chance(0.4);
        if (flushed) {
          row();
          complete(api, 0, type === 'text' ? { type, text: pieces.slice(0, n).join('') } : { type, thinking: pieces.slice(0, n).join(''), signature: '' }, MAIN, { aborted: true });
        }
        interrupt();
        if (flushed) return;
        if (chance(0.3)) delta(piece); // one on its way when the Stop came
        if (chance(0.5)) after(whole);
        return;
      }
      delta(piece);
      if (chance(0.03)) steer();
      if (chance(0.05)) due();
    }
    whole();
  };

  const use = (toolName: string, input: unknown, lane: Lane = MAIN): string => {
    const toolUseId = id('toolu');
    const api = id('msg');
    row();
    if (lane === MAIN && chance(0.5)) for (const part of [JSON.stringify(input).slice(0, 300), '}']) emit('assistant.block.delta', { apiMessageId: api, blockIndex: 0, blockType: 'tool_use', textDelta: null, thinkingDelta: null, inputJsonDelta: part, userMessageUuid: null, toolUseId, toolName }, lane);
    const messageUuid = complete(api, 0, { type: 'tool_use', id: toolUseId, name: toolName, input }, lane);
    emit('tool.use', { toolUseId, toolName, input, apiMessageId: api, messageUuid }, lane);
    calls.push(toolUseId);
    return toolUseId;
  };
  const result = (toolUseId: string, content: unknown, structured: unknown = null, extra: Payload = {}, lane: Lane = MAIN) => {
    row();
    emit('tool.result', { toolUseId, content, isError: false, structured, spillPath: null, denial: null, safeguard: 'not_evaluated', messageUuid: message(), ...extra }, lane);
  };
  const hook = (hookEvent: string, answer: Record<string, unknown> | null) => {
    const hookId = id('hook');
    row();
    emit('hook.started', { hookId, hookName: `${hookEvent}:check`, hookEvent });
    emit('hook.finished', { hookId, hookName: `${hookEvent}:check`, hookEvent, outcome: 'success', exitCode: 0, stdout: answer === null ? said('ok') : JSON.stringify(answer), stderr: '' });
  };

  // A call that answers in its turn, or is refused, or waits for a permission that may be answered long after
  const call = () => {
    const [name, input, structured] = one([
      ['Bash', { command: said('pnpm test'), description: said('Run', 20) }, { stdout: said('ok'), stderr: '', interrupted: false }],
      ['Read', { file_path: `/Users/me/${'folder with a long name/'.repeat(below(14))}file.ts` }, { type: 'text', file: { content: said('import') } }],
      ['Edit', { file_path: '/repo/a.ts', old_string: said('old'), new_string: said('new') }, { filePath: '/repo/a.ts', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: Array.from({ length: below(60) }, () => `+${said('line', 10)}`) }] }],
      ['Grep', { pattern: 'x' }, { mode: 'files_with_matches', filenames: Array.from({ length: below(60) }, (_, n) => `src/file-${n}.ts`) }],
      ['mcp__plugin_cua_cua_repl__js', { code: said('await') }, null],
      ['SendMessage', { to: 'someone', message: said('Hello') }, { success: false, message: said('No such agent') }],
    ] as const);
    const toolUseId = use(name, input);
    if (chance(0.3)) hook('PreToolUse', chance(0.5) ? { continue: true, additionalContext: said('note', 900) } : null);
    if (chance(0.2)) emit('tool.safeguard', { toolUseId, verdict: 'not_flagged', lane: 'server' });
    const finish = () => {
      if (chance(0.2)) emit('tool.progress', { toolUseId, toolName: name, elapsedSeconds: 3, taskId: null, heartbeat: true });
      if (chance(0.1)) return result(toolUseId, said('The user doesn’t want to proceed'), null, { isError: true, denial: 'user-rejected' });
      const large = chance(0.06) ? huge : undefined;
      result(toolUseId, chance(0.5) ? said('Output', large) : [{ type: 'text', text: said('Output', large) }], structured, { isError: chance(0.1), ...(large !== undefined && { spillPath: `/tmp/${'spill/'.repeat(60)}out.txt` }) });
      if (chance(0.2)) hook('PostToolUse', { decision: chance(0.3) ? 'block' : undefined, reason: said('because', 700) });
    };
    if (chance(0.75)) return finish();
    request('permission.requested', { toolUseId, toolName: name, displayName: null, input, description: said('Wants to run'), decisionReasonType: null, suggestions: [], blockedPath: null }, (requestId) => {
      emit('permission.resolved', { requestId, toolUseId, behavior: 'allow', message: null, updatedInput: input, updatedPermissions: [], resolvedBy: 'user' });
      finish();
    });
  };
  // A request to the person: answered at once, later, or never
  const request = (kind: EventKind, payload: Payload, resolve: (requestId: string) => void) => {
    const requestId = id('req');
    row();
    emit(kind, { requestId, ...payload });
    const answer = () => {
      row();
      resolve(requestId);
    };
    if (chance(0.4)) answer();
    else if (chance(0.8)) after(answer);
  };

  const question = () => {
    const asked = Array.from({ length: 1 + below(3) }, () => ({ question: said('Which one'), header: 'Which', options: [{ label: said('This', 10), description: said('It is'), preview: null }, { label: 'That', description: null, preview: null }], multiSelect: false }));
    const answers = Object.fromEntries(asked.map((q) => [q.question, q.options[0]!.label]));
    const words = asked.map((q) => `"${q.question}"="${answers[q.question]}"`).join(', ');
    // a plugin's in place of the engine's: its result, or a message after it, is all that says what was answered
    if (chance(0.5)) {
      const waits = chance(0.5);
      const call = use(SHEET, { questions: asked, async: !waits });
      if (waits) return result(call, words);
      result(call, ASYNC_RESULT);
      return after(() => arrive([{ class: 'answer', tool: 'sminos', call, summary: words, answers: null, dismissed: false }]));
    }
    const toolUseId = use('AskUserQuestion', { questions: asked });
    request('question.requested', { toolUseId, questions: asked }, (requestId) => {
      emit('question.answered', { requestId, toolUseId, answers });
      result(toolUseId, `Your questions have been answered: ${words}.`, { questions: asked, answers });
    });
  };
  // MAWS's own ask, whose answer is its result, or comes as a message of the person's
  const ask = () => {
    const asked: AskQuestion[] = [{ id: 'which', header: 'Which', question: said('Which way'), modality: 'choice', options: [{ label: said('Left', 150).slice(0, 200) }, { label: 'Right' }] } as AskQuestion];
    const answers = [{ id: 'which', question: asked[0]!.question, status: 'answered' as const, value: ['Right'], note: said('since') }];
    const blocking = chance(0.3);
    const toolUseId = use('mcp__maws__ask', { blocking, context: said('Because'), questions: asked });
    row();
    emit('maws.ask.opened', { askId: toolUseId, toolUseId, requestId: id('req'), blocking, title: null, context: said('Because'), questions: asked });
    if (blocking) return result(toolUseId, JSON.stringify({ status: 'answered', askId: toolUseId, answers }));
    result(toolUseId, JSON.stringify({ status: 'asked', askId: toolUseId }));
    if (chance(0.2)) return;
    after(() => {
      row();
      if (chance(0.8)) emit('maws.ask.answered', { askId: toolUseId, toolUseId, answers, delivery: 'steer' });
      const uuid = message();
      emit('user.message', { messageUuid: uuid, content: askSteerText(toolUseId, asked, answers as never), isReplay: false, isSynthetic: false, origin: 'human', bash: null });
      if (turn === null) {
        turn = { uuid };
        emit('turn.started', { userMessageUuid: uuid, origin: 'human' });
      } else emit('command.lifecycle', { commandUuid: uuid, state: 'started' });
    });
  };
  // The question sheet: asked and revised by calls, answered or dismissed by a delivery
  const sheet = () => {
    const entry = (extra = {}) => ({ header: 'Sheet', question: said('Should it'), options: [{ label: said('Yes', 280) }, { label: 'No' }], ...extra });
    if (questions === 0 || chance(0.5)) {
      questions += 2;
      result(use(SHEET, { ask: [entry(), entry()] }), `Added q${questions - 1}, q${questions}.\n${said('They stay on the sheet', 600)}`);
    } else if (chance(0.7)) result(use(SHEET, { ask: [entry({ id: `q${questions}` })] }), `Revised q${questions} (revision 2).`);
    else result(use(SHEET, { withdraw: [`q${questions}`] }), `Withdrew q${questions}.`);
    const n = 1 + below(questions);
    if (chance(0.6)) after(() => arrive([{ class: 'sheet', deliveries: [{ v: 1, keys: ['delivery-key'], answered: chance(0.7) ? [{ id: `q${n}`, revision: 1, picks: [1], text: said('I think', 400), images: [] }] : [], dismissed: [`q${1 + below(questions)}`] }] }]));
  };
  const plan = () => {
    const input = { plan: said('# Plan', 900) };
    const toolUseId = use('ExitPlanMode', input);
    request('plan.requested', { toolUseId, plan: input.plan, input }, (requestId) => {
      emit('plan.resolved', { requestId, toolUseId, outcome: 'implement', feedback: null });
      result(toolUseId, said('User has approved your plan', 500), { plan: input.plan });
    });
  };

  // What the engine tells the agent from outside its turn, in the running turn or one of its own
  const arrive = (arrival: Record<string, unknown>[], content = said('<task-notification>')) => {
    row();
    engineTurn('task-notification');
    userMessage(content, { isSynthetic: true, origin: 'task-notification', arrival });
    if (turn?.uuid === null && chance(0.3)) finishTurn();
  };
  const taskEnd = (taskId: string, toolUseId: string, status: string, summary: string) => {
    if (chance(0.3)) emit('task.updated', { taskId, patch: { status: status === 'stopped' ? 'killed' : status, endTime: clock } });
    emit('task.notification', { taskId, toolUseId, status, summary, outputFile: `/private/tmp/${'a-long-folder/'.repeat(20)}${taskId}.output`, reason: null, arrivals: true });
    if (chance(0.7)) arrive([{ class: 'task', taskId, toolUseId, runId: null, outcome: status, summary, durationMs: 1200, outputFile: null, detail: chance(0.5) ? said('The last words') : null }]);
  };
  const shell = () => {
    const command = said('sleep 100');
    const taskId = id('b');
    const monitor = chance(0.3);
    const toolUseId = use(monitor ? 'Monitor' : 'Bash', { command, description: said('Watch', chance(0.3) ? 400 : 10), run_in_background: true });
    row();
    emit('task.started', { taskId, toolUseId, taskType: 'local_bash', description: command, isBackground: true, workflowName: null });
    result(toolUseId, `${chance(0.3) ? said('Output so far', 900) : ''}\nCommand running in background with ID: ${taskId}. Output is being written to: /private/tmp/${'a-long-folder/'.repeat(20)}${taskId}.output. You will be notified.`, { stdout: '', stderr: '', interrupted: false, backgroundTaskId: taskId });
    if (chance(0.85)) after(() => { row(); taskEnd(taskId, toolUseId, one(['completed', 'failed', 'stopped']), `Background command "${command}" completed (exit code 0)`); });
  };

  const startAgent = (taskId: string, name: string, toolUseId: string, lane: Lane = MAIN) => {
    row();
    emit('subagent.started', { taskId, toolUseId, description: name, subagentType: 'general-purpose', isBackground: true, spawnDepth: 1, prompt: said('Your task', 800) }, lane);
  };
  const agent = () => {
    const name = said('Agent', chance(0.4) ? 400 : 20);
    const taskId = id('a');
    const toolUseId = use('Agent', { description: name, prompt: said('Your task', 800), subagent_type: 'general-purpose' });
    startAgent(taskId, name, toolUseId);
    result(toolUseId, [{ type: 'text', text: `Async agent launched successfully.\nagentId: ${taskId}` }], { isAsync: true, status: 'async_launched', agentId: taskId, description: name });
    const it = { taskId, name, running: true, call: toolUseId };
    agents.push(it);
    work(it);
  };
  // An agent's own work, seen from its parent, until it ends; and what its end brings
  const work = (it: (typeof agents)[number]) => {
    const lane: Lane = { agentId: it.taskId, parentToolUseId: it.call };
    const step = () => {
      const toolUseId = use(one(['Bash', 'Read']), { command: said('ls') }, lane);
      result(toolUseId, said('Output'), null, {}, lane);
      if (chance(0.3)) {
        const nested = { taskId: id('a'), name: said('Nested', 20) };
        const child = use('Agent', { description: nested.name, prompt: said('Go') }, lane);
        startAgent(nested.taskId, nested.name, child, lane);
        after(() => { row(); emit('subagent.finished', { taskId: nested.taskId, status: 'completed', summary: said('Nested result'), outputFile: null, reason: null, usage: { totalTokens: 9, toolUses: 1, durationMs: 5 } }, lane); });
      }
      emit('subagent.progress', { taskId: it.taskId, description: said('Reading'), usage: { totalTokens: below(1000), toolUses: 1, durationMs: 10 }, lastToolName: 'Read', summary: chance(0.5) ? said('So far') : null });
    };
    if (chance(0.6)) step();
    if (chance(0.5)) after(() => it.running && step());
    if (chance(0.85)) after(() => {
      it.running = false;
      row();
      const status = one(['completed', 'completed', 'failed', 'stopped']);
      const handback = status === 'completed' && chance(0.6);
      const summary = handback ? `This agent's report was delivered to you as a message from "${it.taskId}" (its SubagentHandback call).` : chance(0.4) ? said('It found') : `Agent "${it.name}" ${status === 'completed' ? 'finished' : status === 'failed' ? 'failed' : 'was stopped'}`;
      emit('subagent.finished', { taskId: it.taskId, status, summary, outputFile: null, reason: null, usage: { totalTokens: 90, toolUses: 1, durationMs: 50 } });
      if (chance(0.3)) emit('subagent.finished', { taskId: it.taskId, status, summary: `Agent "${it.name}" finished`, outputFile: null, reason: null }); // said again, with nothing in it
      if (!handback) return void (chance(0.6) && arrive([{ class: 'task', taskId: it.taskId, toolUseId: it.call, runId: null, outcome: status, summary, durationMs: 50, outputFile: null, detail: said('What it found', 700) }]));
      const opens = chance(0.3) ? `# Findings:\n<details ${'x'.repeat(below(700))}>\n` : '';
      const body = `[Subagent hand-back] ${'The subagent has finished its work and hands it back. '.repeat(3)}The report follows:\n${`${opens}${said('Report', 900)}`.split('\n').map((line) => `  ${line}`).join('\n')}`;
      fromElsewhere(`Another Claude session sent a message:\n<agent-message from="${it.taskId}">\n${body}\n</agent-message>\n\nThis came from another Claude session.`, () => ({ kind: 'subagent.message', payload: { direction: 'from_child', fromAgentId: it.taskId, toAgentId: null, text: body } }));
    });
  };
  const fromElsewhere = (content: string, companion: (uuid: string) => { kind: EventKind; payload: Payload }) => {
    row();
    engineTurn('peer');
    const uuid = message();
    emit('user.message', { messageUuid: uuid, content, isReplay: false, isSynthetic: true, origin: 'peer', bash: null });
    const { kind, payload } = companion(uuid);
    emit(kind, payload);
  };
  const peer = () => {
    // sminos's own lines before the words: its receipt, and who sent it and whose session that is
    const lines = chance(0.6) ? `[sminos receipt ${'0'.repeat(24)}.${'0'.repeat(16)} attempt 1]\n[sminos chat project 1234abcd:7 from ${'a-long-alias-'.repeat(1 + below(16))}, owned by person, someone → @you]\n` : '';
    const content = `Another Claude session sent a message:\n<cross-session-message from="uds:/tmp/peer.sock" from-name="peer">\n${lines}${said('Have you seen', chance(0.5) ? 900 : 100)}\n</cross-session-message>\n\nReply with SendMessage.`;
    fromElsewhere(content, (messageUuid) => {
      const { kind, ...payload } = peerEventsOf(content, messageUuid as never)!;
      return { kind, payload };
    });
  };
  // An agent that ended is told something, which starts it again under its own id
  const again = () => {
    const it = agents.find((each) => !each.running);
    if (it === undefined) return agent();
    const toolUseId = use('SendMessage', { to: it.taskId, message: said('One more thing') });
    startAgent(it.taskId, it.name, toolUseId);
    result(toolUseId, JSON.stringify({ success: true, message: said('Agent resumed') }), { success: true, message: 'Agent resumed' });
    Object.assign(it, { running: true, call: toolUseId });
    work(it);
  };

  const steer = () => {
    row();
    const uuid = message();
    emit('user.message', { messageUuid: uuid, content: said('Also'), isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    waiting.push(uuid);
  };
  const init = () => {
    const names = (of: string) => Array.from({ length: 40 }, (_, n) => `${of}-${n}`);
    emit('session.init', { cwd: '/repo', model: 'claude', permissionMode: 'default', tools: names('tool'), slashCommands: names('command'), agents: [], skills: names('skill'), plugins: [], mcpServers: [{ name: 'maws', status: 'connected' }], capabilities: [], engineVersion: '2.1.330', outputStyle: null });
    emit('session.commands', { commands: names('command').map((name) => ({ name, description: `What ${name} does`, argumentHint: null, builtin: true })) });
    for (const end of ['One.', 'Two.']) emit('plugin.load_issue', { plugin: 'a', level: 'warning', message: `${'The same long beginning of a warning. '.repeat(12)}${end}` });
  };
  // A rewind to any message of the person's, however far back
  const rewind = () => {
    const target = events.flatMap((event) => (event.kind === 'user.message' && event.origin === 'human' ? [event.messageUuid!] : []));
    if (target.length === 0) return;
    if (turn !== null) finishTurn();
    row();
    emit('boundary.rewind', { targetMessageUuid: one(target), precedingAssistantUuid: null, prefillText: said('Please') });
    turn = null;
    waiting = [];
  };
  const other = () => {
    row();
    one<() => unknown>([
      () => emit('plugin.status', { plugin: one(['a', 'b']), text: chance(0.3) ? '' : said('status') }),
      () => emit('plugin.log', { plugin: 'a', text: said('log') }),
      () => emit('notice.posted', { level: 'info', text: said('Notice'), key: null }),
      () => emit('error.raised', { scope: 'turn', message: said('Trouble'), code: null, toolUseId: calls.length > 0 && chance(0.5) ? one(calls) : null, taskId: null, requestId: null }),
      () => emit('api.retry', { attempt: 1, maxRetries: 3, retryDelayMs: 100, errorStatus: 529, error: said('overloaded') }),
      () => emit('context.sample', { totalTokens: 1, maxTokens: 2, percentage: 50, autoCompactThreshold: null, isAutoCompactEnabled: true, model: 'claude' }),
      () => emit('boundary.compaction', { trigger: 'auto', preTokens: 10, postTokens: 5, logicalParentUuid: null, historical: false }),
      () => emit('tasks.snapshot', { tasks: agents.filter((it) => it.running).map((it) => ({ taskId: it.taskId, taskType: 'local_agent', description: it.name, ambient: false })) }),
      () => calls.length > 0 && emit('tool.summary', { toolUseIds: [one(calls)], summary: said('Read the files') }),
      () => uuids.length > 0 && emit('boundary.retraction', { retractedMessageUuids: [one(uuids)], reason: 'refusal', fallbackModel: 'claude' }),
      () => complete(id('msg'), 0, { type: 'text', text: said('Instead') }, MAIN, { supersedes: uuids.length > 0 ? [one(uuids)] : [] }),
      () => userMessage(`<local-command-stdout>${said('Usage', 700)}</local-command-stdout>`, { origin: 'local-command' }),
      () => hook('UserPromptSubmit', { decision: 'block', reason: said('Not now', 600) }),
      () => arrive([{ class: 'schedule', prompt: said('Check the build', 600) }]),
      () => arrive([{ class: 'plugin', name: 'a', text: said('From a plugin', 600) }]),
    ])();
  };
  // Requests to the plugin surface gather while nothing else happens
  const asks = () => {
    for (let n = below(12); n >= 0; n -= 1) {
      row();
      emit('plugin.ask', { requestId: id('req'), ask: 'prompt_read', plugin: 'a', text: null, mode: null });
    }
  };
  const exit = () => {
    row();
    emit('process.exited', { code: 1, signal: null, reason: one(['crash', 'stop', 'unknown'] as const), lostAttentionCount: 0, budget: null });
    exited = true;
  };
  const due = () => {
    const act = later.splice(below(later.length), 1)[0];
    act?.();
  };

  row();
  init();
  prompt();
  for (let n = 0; n < acts && !exited; n += 1) {
    if (later.length > 0 && chance(0.35)) due();
    const act = one([call, call, call, artifact, artifact, tell, () => block('text'), () => block('text'), () => block('thinking'), agent, again, shell, question, ask, sheet, plan, steer, other, other, other, asks, peer, finishTurn, prompt, interrupt]);
    // work of the model's needs a turn
    if (turn === null && ![other, asks, peer, prompt].includes(act)) prompt();
    act();
    if (chance(0.03)) rewind();
    if (chance(0.02)) {
      row();
      emit('boundary.reset', { newConversationId: id('conversation'), trigger: 'clear' });
    }
    if (n > acts / 2 && chance(0.01)) exit();
  }
  if (!exited && chance(0.3)) exit();
  return events;
}

// One launch with every member of X1. Insertion order matters: an answer arrives after
// the call, a late progress report after a different turn started, and so on. The total
// map and the schema check catch a new kind and an obsolete specimen respectively.
export function everyKind(): SessionEvent[] {
  const hook = { hookId: 'hook', hookEvent: 'PreToolUse', hookName: 'check' };
  const request = { requestId: 'request', toolUseId: 'call' };
  const ask = { askId: 'ask', toolUseId: 'ask' };
  const task = { taskId: 'work', toolUseId: 'task-call' };
  const agent = { taskId: 'agent' };
  const maws = { requestId: 'maws', toolUseId: 'maws' };
  const cases: Record<EventKind, Payload> = {
    'session.started': { cwd: '/start', engineVersion: null, resumedFrom: null, forked: false },
    'session.init': { cwd: '/current', model: 'm', permissionMode: 'default', tools: [], slashCommands: [], agents: [], skills: [], plugins: [], mcpServers: [], capabilities: [], engineVersion: '1', outputStyle: null },
    'session.state': { state: 'running' }, 'session.commands': { commands: [] },
    'user.message': { messageUuid: 'human', content: 'Please check', origin: 'human', isReplay: false, isSynthetic: false, bash: null },
    'command.lifecycle': { commandUuid: 'human', state: 'started' },
    'turn.started': { userMessageUuid: 'human', origin: 'human' },
    'assistant.block.delta': { apiMessageId: 'api', blockIndex: 0, blockType: 'text', textDelta: 'Some', thinkingDelta: null, inputJsonDelta: null, userMessageUuid: 'human' },
    'assistant.block.complete': { apiMessageId: 'api', blockIndex: 0, messageUuid: 'reply', block: { type: 'text', text: 'Some work' }, model: 'm', supersedes: [], aborted: false, userMessageUuids: ['human'] },
    'tool.use': { toolUseId: 'call', toolName: 'Bash', input: { command: 'echo hi' }, apiMessageId: 'api', messageUuid: 'use' },
    'hook.started': hook,
    'hook.callback_requested': { requestId: 'cb', callbackId: 'callback', hookEvent: 'PreToolUse', toolUseId: 'call', input: {} },
    'hook.callback_resolved': { requestId: 'cb', callbackId: 'callback', response: {} },
    'hook.finished': { ...hook, outcome: 'success', exitCode: 0, stdout: '', stderr: '' },
    'permission.requested': { ...request, toolName: 'Bash', displayName: null, input: {}, description: null, decisionReasonType: null, suggestions: [], blockedPath: null },
    'permission.resolved': { ...request, behavior: 'allow', message: null, updatedInput: null, updatedPermissions: [], resolvedBy: 'user' },
    'tool.progress': { toolUseId: 'call', toolName: 'Bash', elapsedSeconds: 1, taskId: null, heartbeat: false },
    'tool.safeguard': { toolUseId: 'call', verdict: 'flagged', lane: 'server' },
    'tool.result': { toolUseId: 'call', content: 'hi', isError: false, structured: {}, spillPath: null, denial: null, safeguard: 'not_evaluated', messageUuid: 'result' },
    'tool.summary': { toolUseIds: ['call'], summary: 'Read' },
    'question.requested': { requestId: 'q', toolUseId: 'question', questions: [] },
    'question.answered': { requestId: 'q', toolUseId: 'question', answers: {} },
    'plan.requested': { requestId: 'p', toolUseId: 'plan', plan: 'the plan', input: {} },
    'plan.resolved': { requestId: 'p', toolUseId: 'plan', outcome: 'implement', feedback: null },
    'dialog.requested': { requestId: 'd', dialogKind: 'dialog', payload: {}, toolUseId: null },
    'dialog.resolved': { requestId: 'd', behavior: 'completed', result: {} },
    'elicitation.requested': { requestId: 'e', mcpServerName: 'server', elicitationId: 'form', mode: 'form', payload: {} },
    'elicitation.resolved': { requestId: 'e', action: 'accept', content: {} },
    'subagent.started': { ...agent, toolUseId: 'agent-call', description: 'Reader', subagentType: null, isBackground: true, spawnDepth: 1, prompt: 'Read' },
    'subagent.progress': { ...agent, description: 'Reading', usage: { totalTokens: 12, toolUses: 1, durationMs: 300 }, lastToolName: 'Read', summary: null },
    'subagent.message': { direction: 'from_child', fromAgentId: 'agent', toAgentId: null, text: 'report' },
    'task.started': { ...task, taskType: 'local_workflow', description: 'Work', isBackground: true, workflowName: 'Job' },
    'tasks.snapshot': { tasks: [{ taskId: 'work', taskType: 'local_workflow', description: 'Work', ambient: false }] },
    'workflow.progress': { taskId: 'work', workflowName: 'Job', progress: [] },
    'task.updated': { taskId: 'work', patch: { description: 'Updated' } },
    'maws.ask.opened': { ...ask, requestId: 'open', title: 'Question', context: null, blocking: false, questions: [] },
    'maws.ask.answered': { ...ask, answers: [], delivery: 'steer' },
    'maws.ask.cancelled': { askId: 'withdrawn', toolUseId: null, reason: 'withdrawn' },
    'maws.delivery.file': { ...maws, deliverables: [], caption: null, urgency: 'normal' },
    'maws.pane.shown': { ...maws, pane: 'file', target: null, opened: null, error: null },
    'maws.delivery.artifact': { ...maws, action: 'create', artifactId: 'notes', deliverableId: 'id', version: 1, title: 'Notes' },
    'maws.browser.action': { ...maws, tool: 'browser_tabs', action: 'list', tabId: null, target: null, url: null, title: null, ms: 10, deliverableId: null, error: null, waitedFor: null, waitedMs: null },
    'peer.message': { messageUuid: 'peer', from: 'peer', fromSession: null, fromName: 'Alex', fromMode: null, fromPlugin: null, hopChain: [], text: 'Hello', midTurn: true, lineage: 'peer', replyable: true },
    'side.thread.opened': { childAppSessionId: 'child', childEngineSessionId: null, anchor: null, openedBy: 'btw' },
    'side.thread.summarised': { childAppSessionId: 'child', text: 'Done', isError: false, turns: 1 },
    'plugin.toast': { plugin: 'plugin', text: 'Notice', timeoutMs: 4000 },
    'plugin.status': { plugin: 'plugin', text: 'Working' },
    'plugin.log': { plugin: 'plugin', text: 'Running' },
    'plugin.load_issue': { plugin: 'plugin', message: 'Missing', level: 'warning' },
    'plugin.invalidate': { event: 'event' },
    'plugin.panes': { panes: [], shownId: null, focusedId: null, focusRequestedId: null },
    'plugin.scroll': { component: 'component', instanceId: 'instance', offset: 1, followEnd: false },
    'plugin.focus': { component: 'component', instanceId: 'instance', plugin: 'plugin', key: 'key' },
    'plugin.ask': { requestId: 'ephemeral', ask: 'prompt_read', plugin: 'plugin', text: null, mode: null },
    'error.raised': { scope: 'task', message: 'Issue', code: null, toolUseId: null, taskId: 'work', requestId: null },
    'api.retry': { attempt: 1, maxRetries: 3, retryDelayMs: 500, errorStatus: 503, error: 'busy' },
    'notice.posted': { level: 'info', text: 'Info', key: null },
    'frame.unknown': { frameType: 'unknown', subtype: null },
    'queue.transition': { action: 'release', queueId: 'queue', messageUuid: 'waiting', reason: null },
    'boundary.compaction': { trigger: 'auto', preTokens: 15, postTokens: 8, logicalParentUuid: 'reply', historical: false },
    'boundary.retraction': { retractedMessageUuids: ['reply'], reason: 'fallback', fallbackModel: null },
    'turn.ended': { result: 'success', isError: false, terminalReason: null, resultText: null, durationMs: 2000, numTurns: 1, costUsd: 1, usage: USAGE, permissionDenials: [], errors: [], userMessageUuids: ['human'], origin: 'human', resultIndex: 1, isEchoReceipt: false },
    'usage.sample': { costUsd: 1, usage: USAGE, modelUsage: {}, source: 'result' },
    'context.sample': { totalTokens: 22, maxTokens: 100, percentage: 22, autoCompactThreshold: null, isAutoCompactEnabled: true, model: 'm' },
    'subagent.finished': { ...agent, status: 'completed', summary: 'Read', outputFile: null, reason: null },
    'task.notification': { ...task, status: 'failed', summary: 'Failed', outputFile: null, reason: null },
    'boundary.rewind': { targetMessageUuid: 'human', precedingAssistantUuid: null, prefillText: 'Again' },
    'boundary.reset': { newConversationId: 'next', trigger: 'clear' },
    'session.reconnect': { phase: 'reconnected', attempt: 1, maxAttempts: 1, trigger: 'host_restart', reason: null },
    'process.exited': { code: 0, signal: null, reason: 'quit', lostAttentionCount: 0, budget: null },
  };
  return Object.entries(cases).map(([kind, payload], n) => SessionEventSchema.parse({
    id: `app:launch:${n + 1}:0`, sessionId: 'session', at: new Date(1_800_000_000_000 + n * 200).toISOString(), seq: n + 1, ...MAIN, kind, ...payload,
  }));
}

// A block with a hole between the witness and the visible deltas.
export function streamingTurn(): SessionEvent[] {
  const events = everyKind();
  const at = events.findIndex((e) => e.kind === 'assistant.block.delta');
  return [
    ...events.slice(0, at),
    ...['Some', ' missing', ' more', ' work'].map((textDelta) => ({ ...events[at], textDelta })),
    { ...events[at + 1], block: { type: 'text', text: 'Some missing more work' } },
  ].map((e, n) => SessionEventSchema.parse({ ...e, seq: n + 1, id: `app:launch:${n + 1}:0` }));
}

// Things that live across several turns, including references carried in text alone.
export function acrossTurns(scenario: 'across' | 'grant' | 'plain' | 'exit' | 'refused' | 'sent' | 'unsent' | 'artifact' | 'withdrawn' | 'failure' = 'across'): SessionEvent[] {
  const samples = new Map(everyKind().map((e) => [e.kind, e]));
  const out: SessionEvent[] = [];
  let seq = 0;
  const event = (kind: EventKind, over: Payload = {}, same = false) => {
    if (!same) seq++;
    out.push(SessionEventSchema.parse({ ...samples.get(kind), ...over, seq, id: `app:launch:${seq}:${same ? 1 : 0}`, at: new Date(1_800_000_000_000 + out.length * 200).toISOString() }));
  };
  const begin = (uuid: string, extra = {}) => {
    event('user.message', { messageUuid: uuid, content: 'Prompt ' + uuid, ...extra });
    event('command.lifecycle', { commandUuid: uuid });
    event('turn.started', { userMessageUuid: uuid }, true);
  };
  const end = (uuid: string) => event('turn.ended', { userMessageUuids: [uuid] });
  const use = (id: string, toolName: string, input: unknown) => {
    event('assistant.block.complete', { apiMessageId: id, messageUuid: id + '-use', block: { type: 'tool_use', id, name: toolName, input } });
    event('tool.use', { toolUseId: id, toolName, input, apiMessageId: id, messageUuid: id + '-use' }, true);
  };
  const result = (id: string, content: string, rest = {}) => event('tool.result', { toolUseId: id, content, messageUuid: id + '-result', ...rest });
  event('session.init');
  event('plugin.status');
  event('plugin.panes');
  begin('one');
  if (scenario !== 'across') {
    const tool = 'mcp__to-human__message';
    const block = (id: string) => {
      use(id, 'Bash', { command: 'echo hi' });
      result(id, 'Blocked', { denial: 'automode-blocked', isError: true });
    };
    if (scenario === 'failure') {
      use('fails', 'Bash', { command: 'npm test' });
      result('fails', 'Exit code 1\nTypeError: x is undefined', { isError: true });
      event('assistant.block.complete');
      end('one');
      event('notice.posted');
      return out;
    }
    if (scenario === 'withdrawn') {
      event('assistant.block.complete');
      use('sent', tool, { text: 'Taken back' });
      result('sent', 'ok');
      event('boundary.retraction', { retractedMessageUuids: ['sent-use'] });
      end('one');
      begin('two');
      event('notice.posted');
      return out;
    }
    if (scenario === 'grant') {
      block('original');
      end('one');
      begin('approve', { arrival: [{ class: 'consent', kind: 'command', subject: 'echo hi' }] });
      end('approve');
      begin('again');
      block('repeat');
      end('again');
    } else {
      if (scenario === 'artifact') {
        use('read', 'mcp__maws__artifact_read', { artifact: 'notes' });
        result('read', JSON.stringify({ artifactId: 'notes', title: 'Shopping list' }));
      } else if (scenario === 'plain') event('assistant.block.complete');
      else if (scenario === 'exit') {
        use('child', 'Agent', { name: 'reader', description: 'Read', prompt: 'Read' });
        event('subagent.started', { toolUseId: 'child' });
        result('child', 'Started');
        event('task.started');
      } else {
        if (scenario === 'sent') {
          use('sent', tool, { text: 'I started' });
          result('sent', 'ok');
        }
        use('bad', tool, { text: 'Not sent' });
        if (scenario !== 'unsent') result('bad', 'Failed', { isError: true });
        use('blank', tool, { text: '' });
        result('blank', 'Failed', { isError: true });
      }
      end('one');
    }
    begin('two');
    event('elicitation.requested');
    event('plugin.log');
    event('elicitation.resolved');
    if (scenario === 'exit') event('process.exited');
    if (scenario === 'artifact') use('edit', 'mcp__maws__artifact_edit', { artifact: 'notes', ops: [] });
    event('notice.posted');
    return out;
  }
  use('create', 'CronCreate', { cron: '0 * * * *', prompt: 'Check' });
  result('create', 'Scheduled recurring job job-a (every hour). Session-only (not written to disk, dies when Claude exits).');
  use('blocked', 'Bash', { command: 'test -f sample' });
  result('blocked', 'Blocked', { denial: 'automode-blocked', isError: true });
  use('child', 'Agent', { name: 'reader', description: 'Read', prompt: 'Read' });
  event('subagent.started', { toolUseId: 'child' });
  result('child', 'Started');
  event('peer.message');
  use('ask', 'mcp__maws__ask', { questions: [], blocking: false });
  event('maws.ask.opened');
  result('ask', '{"status":"asked","askId":"ask"}');
  const entry = { header: 'Which', question: 'Pick', options: [{ label: 'Left' }, { label: 'Right' }] };
  use('sheet', SHEET, { ask: [entry] });
  result('sheet', 'Added q1.');
  use('message', 'mcp__to-human__message', { text: 'I started' });
  result('message', 'ok');
  end('one');
  begin('two');
  use('revise', SHEET, { ask: [{ ...entry, id: 'q1', question: 'Which now?' }] });
  result('revise', 'Revised q1 (revision 2).');
  event('subagent.progress');
  use('peer-send', 'SendMessage', { to: 'peer', message: 'Hi' });
  result('peer-send', 'Sent');
  event('permission.requested');
  end('two');
  begin('three');
  event('permission.resolved');
  event('subagent.finished');
  event('user.message', { messageUuid: 'report', origin: 'peer', isSynthetic: true, content: 'Another Claude session sent a message:\n<agent-message from="agent">\n[Subagent hand-back] The report follows:\n  Read the file.\n</agent-message>' });
  event('user.message', { messageUuid: 'delivery', isSynthetic: true, arrival: [{ class: 'sheet', deliveries: [{ v: 1, keys: ['example1'], answered: [{ id: 'q1', revision: 2, picks: [2], text: 'Right', images: [] }], dismissed: [] }] }] });
  event('maws.ask.answered');
  event('user.message', { messageUuid: 'answer', content: askSteerText('ask', [], []) });
  event('command.lifecycle', { commandUuid: 'answer' });
  event('plugin.status', { text: 'Updated' });
  end('three');
  begin('four');
  use('send', 'SendMessage', { to: 'reader', message: 'Again' });
  result('send', 'Sent');
  event('notice.posted');
  end('four');
  begin('five');
  event('boundary.retraction', { retractedMessageUuids: ['message-use'] });
  event('boundary.rewind', { targetMessageUuid: 'four' });
  begin('again');
  event('assistant.block.complete');
  return out;
}
