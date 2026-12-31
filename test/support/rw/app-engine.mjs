// A replay provider, not MAWS's in-process replay transport. The checkout's ordinary
// engine host launches this over its real pipes. Template rows follow latency-engine-stub.mjs.
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { setInterval, clearInterval, setTimeout } from 'node:timers';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { OWN_ENTRYPOINT } from '../../../src/shared/engine/entrypoint.ts';
import { slugOf } from '../../../src/engine-host/fs/paths.ts';
import { record, streamText } from './app.ts';

const [root, ...args] = process.argv.slice(2);
const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../../spikes/protocol-probe/fixtures');
const cache = new Map();
function rows(name) {
  if (!cache.has(name)) {
    const lines = readFileSync(join(fixtures, name + '.jsonl'), 'utf8').trim().split('\n');
    cache.set(name, lines.map(line => JSON.parse(line)));
  }
  return cache.get(name);
}
function get(seq, name = 'queue-and-interrupt') {
  return globalThis.structuredClone(rows(name).find(row => row.seq === seq).frame);
}
if (args.includes('--version')) {
  process.stdout.write(get(203).claude_code_version + ' (Claude Code)\n');
  process.exit(0);
}
const option = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : null;
const session = option('--session-id') ?? option('--resume');
if (!/^[a-f0-9-]{36}$/i.test(session)) throw new Error('expected an isolated engine session');
const prefix = join(root, session);
const launch = randomUUID();
const clock = () => Number(process.hrtime.bigint() / 1000n) / 1000;
const armed = () => existsSync(prefix + '.armed') ? JSON.parse(readFileSync(prefix + '.armed', 'utf8')) : {};
function trace(kind, extra = {}) {
  const event = { kind, at: clock(), launch, ...extra };
  appendFileSync(prefix + '.trace', JSON.stringify(event) + '\n');
}
trace('launch');
const config = process.env.CLAUDE_CONFIG_DIR;
// Never fall back to the account's store, including on a miswired benchmark launch.
if (config && (config === root || (existsSync(join(root, 'rw-profile')) && config === readFileSync(join(root, 'rw-profile'), 'utf8')))) {
  mkdirSync(join(config, 'projects', slugOf(process.cwd())), { recursive: true });
} else throw new Error('replay requires an isolated profile');
const version = get(203).claude_code_version;
const transcript = join(config, 'projects', slugOf(process.cwd()), session + '.jsonl');
// Starts are serialized in the fixture, but resumes need not be.
const owner = prefix + '.owner';
if (!existsSync(owner)) writeFileSync(owner, readFileSync(join(root, 'rw-starting')), { flag:'wx' });
const app = readFileSync(owner, 'utf8');
const presence = join(config, 'sessions', process.pid + '.json');
mkdirSync(dirname(presence), { recursive: true });
const startedAt = Date.now();
function publish(status) {
  writeFileSync(presence + '.tmp', JSON.stringify({ pid: process.pid, sessionId: session, kind:'interactive', name:app, nameSource:'user', entrypoint:OWN_ENTRYPOINT, startedAt, updatedAt:Date.now(), cwd: process.cwd(), status }));
  renameSync(presence + '.tmp', presence);
}
publish('idle');
process.once('exit', () => rmSync(presence, { force:true }));
process.once('SIGTERM', () => process.exit(0));
let parentUuid = existsSync(transcript) ? JSON.parse(readFileSync(transcript, 'utf8').trimEnd().split('\n').at(-1)).uuid : null;
function lineOf(frame) {
  const line = { type: frame.type, message: frame.message, uuid: frame.uuid, parentUuid, sessionId: session, cwd: process.cwd(),
    entrypoint:OWN_ENTRYPOINT, isSidechain: false, userType: 'external', timestamp: new Date().toISOString(), version };
  parentUuid = frame.uuid;
  return JSON.stringify(line) + '\n';
}
function persist(frame) { appendFileSync(transcript,lineOf(frame)); }

// A live launch's journal is read from its first event. Only messages
// preceding that launch belong to the engine's older-history cursor.
// Stage those ancestors before initialization; never replay them on stdout.
const historyFile = join(root,'rw-history');
const history = existsSync(historyFile) ? JSON.parse(readFileSync(historyFile,'utf8')) : null;
let staged;
if (history?.app===app && parentUuid===null) {
  staged=history.ordinal;
  const answer=get(228).message;
  const batch=[];
  for (let i=0;i<32768-32;i++) {
    const text=record(staged,i);
    const uuid=randomUUID();
    const frame=i%2===0 ? {type:'user',uuid,message:{role:'user',content:text}} :
      {type:'assistant',uuid,message:{...answer,id:'msg_'+uuid,stop_reason:'end_turn',content:[{type:'text',text}]}};
    batch.push(lineOf(frame));
    if (batch.length===256 || i===32768-33) {
      appendFileSync(transcript,batch.join(''),{mode:0o600});
      batch.length=0;
    }
  }
}
const controls = {
  initialize: ['init', 50], set_max_thinking_tokens: ['p4/p4-tool-summaries-thinking-edits', 100],
  get_status: ['pass2/auto-unrouted', 56], get_context_usage: ['reads', 56], get_usage: ['reads', 52],
  get_settings: ['reads', 59], list_permission_rules: ['reads', 62], get_hooks_listing: ['reads', 65],
  get_memory_dialog: ['reads', 68], get_skills_dialog: ['reads', 71], get_sandbox_dialog: ['reads', 74],
  get_workspace_diff: ['reads', 80], export_conversation: ['reads', 83], list_models: ['pass2/auto-unrouted', 32],
  set_permission_mode: ['permission-roundtrip', 283],
};
const write = frame => process.stdout.write(JSON.stringify(frame) + '\n');
let stopCallback;
let user;
let request;
let tool;
let message;
let pendingStream;
let work;
const calls = new Set();
function emit(seq, name) {
  const f = get(seq, name);
  f.session_id = session;
  if (f.uuid) f.uuid = randomUUID();
  if (f.user_message_uuid) f.user_message_uuid = user.uuid;
  if (f.user_message_uuids) f.user_message_uuids = [user.uuid];
  if (f.timestamp) f.timestamp = new Date().toISOString();
  if (f.type === 'command_lifecycle') f.command_uuid = user.uuid;
  if (f.subtype === 'init') f.cwd = process.cwd();
  if (f.event?.message) f.event.message.id = message;
  if (typeof f.event?.index === 'number') f.event.index = 0;
  if (seq === 205) Object.assign(f, { uuid: user.uuid, message: user.message });
  return f;
}
function textBlock(text, lastSeed = false) {
  const reply = emit(228);
  reply.message.id = message;
  reply.message.content = [{ type: 'text', text }];
  reply.request_id = randomUUID();
  // Publish the expected leaf before the write that can announce it. Only
  // the private observer sees this path; the paired trace gets a boolean fact.
  if (lastSeed && history?.awaitListing) {
    writeFileSync(historyFile+'.new',JSON.stringify({...history,engine:session,launch,transcript,leafUuid:reply.uuid}));
    renameSync(historyFile+'.new',historyFile);
  }
  persist(reply);
  write(reply);
  message = 'msg_' + randomUUID();
}
function finish(text, interrupted = false) {
  clearInterval(work);
  if (stopCallback) write({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'hook_callback', callback_id: stopCallback,
    input: { hook_event_name: 'Stop', session_id: session, stop_hook_active: false, last_assistant_message: text, background_tasks: [], session_crons: [] } } });
  if (interrupted) {
    const row = emit(197);
    persist(row);
    write(row);
    write(emit(198));
  } else {
    write({ ...emit(232), result: text });
    write(emit(234));
  }
  request = null;
  user = null;
  publish('idle');
}
function delta(text) {
  const f = emit(227);
  f.event.delta.text = text;
  write(f);
}
function stream() {
  const path = prefix + '.emit';
  writeFileSync(path, '');
  let count = 0;
  let all = '';
  const watcher = watch(path, () => {
    watcher.close();
    // Anchor once, never pace through 5,360 control-channel round trips.
    const start = performance.now();
    function next() {
      const index = count++;
      const text = streamText(pendingStream.number, index);
      const barrier = pendingStream.barriers[index];
      if (barrier) trace('receive', { barrier, index });
      delta(text);
      if (barrier) trace('snapshot', { barrier, index });
      all += text;
      if (count < 5360) {
        setTimeout(next, Math.max(0, Math.ceil(start + count * 10 - performance.now())));
        return;
      }
      textBlock(all);
      for (const seq of [229, 230, 231]) write(emit(seq));
      finish(all);
    }
    next();
  });
  trace('stream-ready');
}
function ask(ordinal,since) {
  // The request id deliberately recurs across launches; only the original launch owns the approval.
  request = 'rw-permission-' + ordinal;
  tool = 'toolu_' + randomUUID();
  const input = { command: record(ordinal, 0), description: 'Review the generated record' };
  const use = emit(47, 'permission-roundtrip');
  use.message.id = message;
  Object.assign(use.message.content[0], { id: tool, input });
  persist(use); // as the engine: a call, its result and an interruption are rows of the conversation
  write(use);
  const prompt = get(49, 'permission-roundtrip');
  prompt.request_id = request;
  Object.assign(prompt.request, { tool_use_id: tool, input, description: input.description });
  write(prompt);
  publish('waiting');
  trace('pending', { barrier: armed().barrier, since:clock()-since });
}
function child(ordinal) {
  for (const seq of [169, 172, 174, 332, 335]) {
    const f = emit(seq, 'subagent');
    if (seq === 332) f.message.content[0].text = Array.from({ length: 4 }, (_, i) => record(ordinal, i)).join('');
    write(f);
  }
}
function command(frame) {
  const since = clock();
  const content = frame.message.content;
  const text = typeof content === 'string' ? content : content.map(block => block.text ?? '').join('');
  const [, instruction, number, size] = text.split(' ');
  const ordinal = Number(number);
  const fixture = text.startsWith('rw ');
  const { barrier, expected } = armed();
  // The composer drops the marker's last LF. Like the terminal producer,
  // witness that unique input independently of the exact-text violation.
  const normalized = !fixture && typeof expected === 'string' && expected === text + '\n';
  const matched = !fixture && (text === expected || normalized);
  const steering = !!user;
  if (!fixture) trace(matched ? 'receive' : 'unexpected', { barrier, ...(normalized && { normalized: true }) });
  if (steering) {
    if (matched && frame.priority === 'next') trace('admit', { barrier });
    const queued = { ...emit(201), command_uuid: frame.uuid };
    write(queued);
    if (matched && frame.priority === 'next') trace('steered', { barrier });
    return;
  }
  user = frame;
  publish('busy');
  persist(frame);
  message = 'msg_' + randomUUID();
  write(emit(201));
  if (matched) trace('admit', { barrier });
  write(emit(202));
  if (matched) trace('entered', { barrier });
  for (const seq of [203, 204, 205]) write(emit(seq));
  if (fixture && instruction === 'ask') return ask(ordinal,since);
  if (fixture && instruction === 'fresh') {
    if (!barrier) throw new Error('not armed');
    const marker = 'RW current '+barrier;
    textBlock(marker);
    trace('page',{barrier,index:-1,since:clock()-since});
    return finish(marker);
  }
  if (fixture && (instruction === 'work' || instruction === 'stream')) {
    write(emit(206));
    write(emit(226));
    if (instruction === 'work') {
      delta('RW working');
      let next = 0;
      // `rw work 1` writes prose at an answer's own pace. The other's digits make one unbroken paragraph, which the window
      // reads anew at each piece: past 20 KB that alone keeps a busy Mac's window from everything else
      const words = ['the ', 'work ', 'goes ', 'on, ', 'and ', 'each ', 'part ', 'is ', 'read ', 'as ', 'it ', 'comes. '];
      const piece = ordinal === 1 ? (i) => (i % 80 === 79 ? '\n\n' : words[i % words.length]) : (i) => streamText(0, i);
      // RW12: numbered lines inside continuing prose, so a restored view has
      // to draw work done after the route changed, not just a still-live Stop.
      const prefix = ordinal === 2 ? createHash('sha256') : null;
      work = setInterval(() => {
        if (!prefix) return delta(piece(next++));
        const line = next % 40 === 0;
        const text = line ? '\n\nStation-' + next + '-online ' : words[next % words.length];
        prefix.update(text.replace(/\s/g, ''));
        if (line) trace('line', { index: next, prefixHash: prefix.copy().digest('hex') });
        delta(text);
        next++;
      }, 10);
    } else {
      pendingStream = { number: ordinal, barriers: armed().markers };
      stream();
    }
    return;
  }
  if (fixture && instruction === 'tool') {
    // MAWS's own tool at work for as long as `<session>.tool` stands: one call after another, each begun before the last
    // one ends. `show_pane` waits its while where an app is attached and none of its windows answers
    let made = 0;
    const next = () => {
      if (existsSync(prefix + '.tool')) {
        const id = 'rw-tool-' + randomUUID();
        calls.add(id);
        return write({ type: 'control_request', request_id: id, request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: ++made, method: 'tools/call',
          params: { name: 'show_pane', arguments: { pane: 'terminal' }, _meta: { 'claudecode/toolUseId': 'toolu_' + randomUUID() } } } } });
      }
      if (calls.size > 0) return;
      textBlock('RW tool done');
      finish('RW tool done');
    };
    next();
    work = setInterval(next, 1_500);
    return;
  }
  if (fixture && instruction === 'gap') {
    write(emit(206));
    write(emit(226));
    for (let i = 0; i < 5360; i++) delta(streamText(ordinal, i));
    textBlock(Array.from({ length: 5360 }, (_, i) => streamText(ordinal, i)).join(''));
    for (const seq of [229, 230, 231]) write(emit(seq));
    finish('RW gap');
    trace('burst-finished');
    return;
  }
  if (fixture && instruction === 'copy') {
    // As permission-roundtrip's denied Bash call (145). No command runs. Each place that must disappear
    // from a saved conversation has its own witness; only the description and surrounding prose may stay.
    const id = 'toolu_' + randomUUID();
    const input = { command: 'echo RW12omitCommand', description: 'Inspect the sample', nested: [{ value: 'RW12omitInput' }] };
    const use = emit(47, 'permission-roundtrip');
    use.message.id = message;
    Object.assign(use.message.content[0], { id, input });
    use.wire_tool_inputs = { [id]: input };
    persist(use);
    write(use);
    const denied = emit(145, 'permission-roundtrip');
    Object.assign(denied.message.content[0], { tool_use_id: id, content: 'Permission denied: RW12omitResult' });
    denied.tool_result_meta[0].id = id;
    denied.tool_use_result = { details: [{ output: 'RW12omitDetails' }] };
    persist(denied);
    write(denied);
    message = 'msg_' + randomUUID();
    const reply = 'The sample was refused.\n\n~~~\nRW12omitFence\nsecond line\n~~~\n\nRW12retainedReply';
    textBlock(reply);
    return finish(reply);
  }
  if (fixture && instruction === 'seed') {
    const long=Number(size)===32768;
    if (long ? staged!==ordinal : Number(size)!==32) throw new Error('unstaged seed');
    const offset = long ? 32768-32 : Number(text.split(' ')[4] ?? 0);
    staged=undefined;
    for (let i = 0; i < 32; i++) textBlock(record(ordinal, offset + i),long && i===31);
    finish('RW seeded');
    trace('seeded');
    return;
  }
  if (fixture && instruction === 'child') child(ordinal);
  const reply = fixture ? 'RW ready' : matched ? 'RW entered' : 'RW unexpected input';
  textBlock(reply);
  finish(reply);
}
function input(frame) {
  if (frame.type === 'user') return command(frame);
  if (frame.type === 'control_response' && frame.response?.request_id?.startsWith('rw-permission-') && frame.response.request_id !== request) {
    trace('misdirected', { barrier: armed().barrier });
    return;
  }
  if (frame.type === 'control_response' && request && frame.response?.request_id === request) {
    const { barrier } = armed();
    const decision = frame.response.response?.behavior;
    trace('answer', { barrier, decision });
    if (decision !== 'allow' && decision !== 'deny') return;
    trace('admit', { barrier });
    const result = emit(53, 'permission-roundtrip');
    Object.assign(result.message.content[0], { tool_use_id: tool, content: decision === 'allow' ? 'RW allowed' : 'RW denied', is_error: decision === 'deny' });
    persist(result);
    write(result);
    trace('settled', { barrier });
    // A reply after a tool result starts another assistant message. Reusing
    // the call's id would turn this into block 1 of the original message.
    message = 'msg_' + randomUUID();
    textBlock('RW settled');
    return finish('RW settled');
  }
  if (frame.type === 'control_response') calls.delete(frame.response?.request_id);
  if (frame.type !== 'control_request') return;
  const { subtype } = frame.request;
  const reply = response => write({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } });
  if (subtype === 'end_session') return process.exit(0);
  if (subtype === 'interrupt') {
    const { barrier } = armed();
    trace('stop', { barrier });
    if (user) trace('admit', { barrier });
    reply({ still_queued: [], cancelled: [] });
    if (user) {
      finish('', true);
      trace('interrupted', { barrier });
    }
    return;
  }
  if (subtype === 'initialize') stopCallback = frame.request.hooks?.Stop?.[0]?.hookCallbackIds?.[0];
  if (subtype === 'mcp_status') return reply({ mcpServers: [] });
  if (!Object.hasOwn(controls, subtype)) throw new Error('unrecorded control');
  const [name, seq] = controls[subtype];
  const id = get(seq, name).request_id;
  const answer = rows(name).find(row => row.direction === 'in' && row.frame.type === 'control_response' && row.frame.response.request_id === id);
  const data = answer.frame.response.response;
  reply(subtype === 'set_permission_mode' ? { ...data, mode: frame.request.mode } : data);
}
const reader = createInterface({ input: process.stdin });
reader.on('line', line => input(JSON.parse(line)));
reader.on('close', () => process.exit(0));
