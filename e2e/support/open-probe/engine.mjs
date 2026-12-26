// THROWAWAY (rw5-open-probe, never landed). The engine of the open probe: a real child process the engine host launches,
// speaking stream-json on stdio, its frames shaped on spikes/protocol-probe/fixtures as test/support/rw/app-engine.mjs's
// are. What a prompt says is what it plays:
//   (seed <k> asks=<a> big=<bytes> mark=<text>)  one finished turn of an agent's work with that many plugin requests in it;
//                     `mark=-` on all but the last, which ends in the marker, its last result `big` bytes long
//   (say <token>)     a one-line answer at once
//   (hold <token>)    a text that streams until it is interrupted
//   (stream <token> <seconds>)  a text of 90 characters each 20 ms, for that long
// Every finished turn is one line in <dir>/<session>.done.
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const [dir, version, ...args] = process.argv.slice(2);
if (args.includes('--version')) {
  process.stdout.write(`${version} (Claude Code)\n`);
  process.exit(0);
}
const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../../spikes/protocol-probe/fixtures');
const cache = new Map();
const rows = (name) => {
  if (!cache.has(name)) cache.set(name, readFileSync(join(fixtures, `${name}.jsonl`), 'utf8').trim().split('\n').map((line) => JSON.parse(line)));
  return cache.get(name);
};
const templates = new Map();
const get = (seq, name = 'queue-and-interrupt') => {
  const key = `${name}#${seq}`;
  if (!templates.has(key)) templates.set(key, JSON.stringify(rows(name).find((row) => row.seq === seq).frame));
  return JSON.parse(templates.get(key));
};
const option = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const session = option('--session-id') ?? option('--resume');
const write = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);

const controls = {
  initialize: ['init', 50], set_max_thinking_tokens: ['p4/p4-tool-summaries-thinking-edits', 100],
  get_status: ['pass2/auto-unrouted', 56], get_context_usage: ['reads', 56], get_usage: ['reads', 52],
  get_settings: ['reads', 59], list_permission_rules: ['reads', 62], get_hooks_listing: ['reads', 65],
  get_memory_dialog: ['reads', 68], get_skills_dialog: ['reads', 71], get_sandbox_dialog: ['reads', 74],
  get_workspace_diff: ['reads', 80], export_conversation: ['reads', 83], list_models: ['pass2/auto-unrouted', 32],
  set_permission_mode: ['permission-roundtrip', 283],
};

let user = null;
let message = null;
let work = null;
function emit(seq, over = {}, name = undefined) {
  const f = get(seq, name);
  f.session_id = session;
  if (f.uuid) f.uuid = randomUUID();
  if (f.user_message_uuid) f.user_message_uuid = user.uuid;
  if (f.user_message_uuids) f.user_message_uuids = [user.uuid];
  if (f.timestamp) f.timestamp = new Date().toISOString();
  if (f.type === 'command_lifecycle') f.command_uuid = user.uuid;
  if (f.subtype === 'init') f.cwd = process.cwd();
  if (f.event?.message) f.event.message.id = message;
  if (f.request_id) f.request_id = `req_${randomUUID().replaceAll('-', '')}`;
  return Object.assign(f, over);
}
const begin = () => { message = `msg_${randomUUID().replaceAll('-', '')}`; write(emit(206)); };
const event = (body) => { const f = emit(227); f.event = body; write(f); };
const completed = (index, block) => {
  event({ type: 'content_block_stop', index });
  const f = emit(228);
  f.message.id = message;
  f.message.content = [block];
  write(f);
};
const end = (reason) => {
  const f = emit(230);
  f.event.delta.stop_reason = reason;
  write(f);
  write(emit(231));
};
const pieces = (text, size) => Array.from({ length: Math.ceil(text.length / size) }, (_, i) => text.slice(i * size, (i + 1) * size));
function text(index, words) {
  event({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
  for (const piece of pieces(words, 60)) event({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: piece } });
  completed(index, { type: 'text', text: words });
}
function call(index, tool) {
  event({ type: 'content_block_start', index, content_block: { type: 'tool_use', id: tool.id, name: tool.name, input: {} } });
  for (const piece of pieces(JSON.stringify(tool.input), 120)) event({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: piece } });
  completed(index, { type: 'tool_use', id: tool.id, name: tool.name, input: tool.input, caller: { type: 'direct' } });
}
const answered = (id, content, result) => write({
  type: 'user', message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content, is_error: false }] }, parent_tool_use_id: null,
  session_id: session, uuid: randomUUID(), timestamp: new Date().toISOString(), tool_use_result: result,
});
function start(frame) {
  user = frame;
  write(emit(201));
  write(emit(202));
  write(emit(203));
  write(emit(204));
  write(emit(205, { uuid: user.uuid, message: user.message }));
}
function finish(result, note) {
  write(emit(232, { result }));
  write(emit(234));
  user = null;
  appendFileSync(join(dir, `${session}.done`), `${note}\n`);
}

// ---- What the work says: the same for the same turn, whatever the session
let state = 1;
const draw = (n) => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 8) % n; };
const pick = (list) => list[draw(list.length)];
const PARTS = ['the outbox', 'the retry queue', 'the session index', 'the attachment store', 'the sign-in page', 'the search box', 'the export', 'the sidebar', 'the updater', 'the crash reporter', 'the settings page', 'the notification list', 'the composer', 'the file tree', 'the command palette', 'the usage meter'];
const VERBS = ['reads', 'writes', 'keeps', 'drops', 'retries', 'sorts', 'merges', 'closes', 'opens', 'counts', 'checks', 'skips'];
const THINGS = ['the last whole state', 'each entry once', 'a stale cursor', 'the older format', 'two windows at once', 'a failed read', 'the lock file', 'an empty list', 'the newest revision', 'a half-written row', 'the shared cache', 'its own timer'];
const WHENS = ['after a restart', 'before the first paint', 'when the disk is full', 'while the link is down', 'on the second try', 'in the background', 'once per launch', 'under load'];
const sentence = () => { const s = `${pick(PARTS)} ${pick(VERBS)} ${pick(THINGS)} ${pick(WHENS)}`; return `${s[0].toUpperCase()}${s.slice(1)}.`; };
const prose = (chars) => { let out = ''; while (out.length < chars) out += `${out && (draw(5) === 0 ? '\n\n' : ' ')}${sentence()}`; return out; };
const code = (bytes) => {
  let out = '';
  for (let n = 1; out.length < bytes; n += 1) out += pick([
    `  const ${pick(VERBS)}${n} = await ${pick(VERBS)}(entry.id, { limit: ${draw(900)}, after: cursor });\n`,
    `  if (${pick(VERBS)}${n} === null) return { ok: false, error: 'not_found', at: ${draw(90_000)} };\n`,
    `  // ${sentence()}\n`,
    `  for (const row of rows.slice(${draw(50)}, ${50 + draw(500)})) queue.push({ ...row, seen: true });\n`,
    '\n',
  ]);
  return out;
};
const log = (part, bytes) => {
  const name = part.replace('the ', '').replaceAll(' ', '-');
  let out = '';
  for (let n = 1; out.length < bytes; n += 1) out += ` ✓ src/${name}/${name}.test.ts > ${sentence().slice(0, -1)} (${draw(90)} ms)\n`;
  return out;
};
// tool results as an agent's come: most small, a few large (the median 1.6 KB, the mean 5 KB)
const RESULTS = [300, 900, 1500, 2200, 600, 5000, 1200, 16000, 700, 3000, 26000, 1800];
function tool(step, bytes) {
  const id = `toolu_${randomUUID().replaceAll('-', '').slice(0, 24)}`;
  const part = pick(PARTS);
  const file = join(process.cwd(), 'src', part.replace('the ', '').replaceAll(' ', '-'), `${pick(VERBS)}.ts`);
  if (step % 4 === 1) {
    const content = code(bytes);
    const lines = content.split('\n').length;
    call(1, { id, name: 'Read', input: { file_path: file, offset: 1, limit: lines } });
    return answered(id, content.split('\n').map((line, i) => `${i + 1}\t${line}`).join('\n'), { type: 'text', file: { filePath: file, content, numLines: lines, startLine: 1, totalLines: lines + draw(400) } });
  }
  if (step % 4 === 3) {
    const old = code(Math.min(1_500, bytes));
    const next = old.replaceAll('await', 'yield').replaceAll('null', 'undefined');
    call(1, { id, name: 'Edit', input: { file_path: file, old_string: old, new_string: next, replace_all: false } });
    const structuredPatch = [{ oldStart: 12, oldLines: old.split('\n').length, newStart: 12, newLines: next.split('\n').length, lines: [...old.split('\n').map((l) => `-${l}`), ...next.split('\n').map((l) => `+${l}`)] }];
    return answered(id, `The file ${file} has been updated successfully.`, { filePath: file, oldString: old, newString: next, originalFile: code(bytes), structuredPatch, userModified: false, replaceAll: false });
  }
  call(1, { id, name: 'Bash', input: { command: `pnpm vitest run src/${part.replace('the ', '').replaceAll(' ', '-')} --reporter=verbose`, description: `Run the tests of ${part}` } });
  const stdout = log(part, bytes);
  return answered(id, stdout, { stdout, stderr: '', interrupted: false, isImage: false, noOutputExpected: false });
}

let step = 0;
let asked = 0;
function seed(k, asks, big, mark) {
  state = k * 7919;
  const last = mark !== '-';
  const steps = 2 + ((k * 5) % 5); // 2 to 6 calls, 4 on average
  const each = Math.ceil(asks / steps);
  for (let s = 0; s < steps; s += 1) {
    begin();
    text(0, prose(120 + draw(320)));
    for (let a = 0; a < each; a += 1) write({ type: 'control_request', request_id: `probe-ask-${++asked}`, request: { subtype: 'ui_prompt_read' } });
    const bytes = RESULTS[step++ % RESULTS.length];
    tool(last && big > 0 && s === steps - 1 ? 0 : s, last && big > 0 && s === steps - 1 ? big : bytes);
    end('tool_use');
  }
  begin();
  const answer = `**${pick(PARTS).replace('the ', '').replace(/^./, (c) => c.toUpperCase())} is ready.**\n\n${prose(300)}\n\n- ${sentence()}\n- ${sentence()}\n- ${sentence()}\n\n${prose(200)}${last ? ` ${mark}` : ''}`;
  text(0, answer);
  end('end_turn');
  finish(answer, `seed ${k}`);
}
function stream(token, everyMs, chars, untilMs) {
  begin();
  event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
  let all = `Streaming ${token}. `;
  event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: all } });
  const from = Date.now();
  let rest = '';
  const over = () => {
    clearInterval(work);
    work = null;
    completed(0, { type: 'text', text: all });
    end('end_turn');
    finish(all, `stream ${token}`);
  };
  work = setInterval(() => {
    if (untilMs !== null && Date.now() - from >= untilMs) return over();
    if (rest.length < chars) rest += `${prose(600)}${draw(3) === 0 ? '\n\n' : ' '}`;
    const piece = rest.slice(0, chars);
    rest = rest.slice(chars);
    all += piece;
    event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } });
  }, everyMs);
}

function prompt(frame) {
  const content = frame.message.content;
  const words = typeof content === 'string' ? content : content.map((block) => block.text ?? '').join('');
  start(frame);
  let m = /\(seed (\d+) asks=(\d+) big=(\d+) mark=(\S+)\)/.exec(words);
  if (m) return seed(Number(m[1]), Number(m[2]), Number(m[3]), m[4]);
  m = /\(say (\S+)\)/.exec(words);
  if (m) {
    begin();
    const reply = `Reply ${m[1]} is here.`;
    text(0, reply);
    end('end_turn');
    return finish(reply, `say ${m[1]}`);
  }
  m = /\(hold (\S+)\)/.exec(words);
  if (m) return stream(m[1], 20, 30, null);
  m = /\(stream (\S+) (\d+)\)/.exec(words);
  if (m) return stream(m[1], 20, 90, Number(m[2]) * 1000);
  begin();
  text(0, 'I have nothing to do for that.');
  end('end_turn');
  return finish('I have nothing to do for that.', 'other');
}

function input(frame) {
  if (frame.type === 'user') return prompt(frame);
  if (frame.type !== 'control_request') return;
  const { subtype } = frame.request;
  const reply = (response) => write({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } });
  if (subtype === 'end_session') return process.exit(0);
  if (subtype === 'interrupt') {
    reply({ still_queued: [], cancelled: [] });
    if (user) {
      clearInterval(work);
      work = null;
      write(emit(197));
      write(emit(198));
      user = null;
      appendFileSync(join(dir, `${session}.done`), 'interrupted\n');
    }
    return;
  }
  if (subtype === 'mcp_status') return reply({ mcpServers: [] });
  if (!Object.hasOwn(controls, subtype)) {
    process.stderr.write(`open-probe engine: no answer for ${subtype}\n`);
    return write({ type: 'control_response', response: { subtype: 'error', request_id: frame.request_id, error: `unsupported ${subtype}` } });
  }
  const [name, seq] = controls[subtype];
  const id = get(seq, name).request_id;
  const { response } = rows(name).find((row) => row.direction === 'in' && row.frame.type === 'control_response' && row.frame.response.request_id === id).frame.response;
  reply(subtype === 'set_permission_mode' ? { ...response, mode: frame.request.mode } : response);
}
const reader = createInterface({ input: process.stdin });
reader.on('line', (line) => input(JSON.parse(line)));
reader.on('close', () => process.exit(0));
