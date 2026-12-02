// Board 940, M0 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, "M0"; findings-uxwave-940-bg-move.txt):
// what ← ("for agents") and its neighbours did on engine 2.1.333, read from the fixture sets the rig made
// (bg-move/scenarios.py, `fixtures`). Each test holds a fixture to a fact the design rests on, from the files alone:
// nothing here imports from src/, since `summarize` reads no `continued-in` row until M1 (A11's second half).
//
// A set is <name>/run.json (the run's timeline, its registry, job and transcript samples, the bridges' streams and
// answers, the stub's requests; times in ms after the first move) and, beside it, the scratch config's files under
// config/ (projects/, jobs/, tasks/), the folder's work/.claude/ and sminos/sheet/, paths rewritten to /scratch/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const dir = new URL('./fixtures/uxwave/bg-move/', import.meta.url);
const read = (path) => readFileSync(new URL(path, dir), 'utf8');
const exists = (path) => existsSync(new URL(path, dir));
const list = (path) => (exists(path) ? readdirSync(new URL(path, dir)).sort() : []);
const runOf = (set) => JSON.parse(read(`${set}/run.json`));
const PROJECT = 'config/projects/-scratch-work';
const rowsOf = (set, sid) => read(`${set}/${PROJECT}/${sid}.jsonl`).trim().split('\n').map((line) => JSON.parse(line));
const transcripts = (set) => list(`${set}/${PROJECT}/`).filter((name) => name.endsWith('.jsonl')).map((name) => name.slice(0, -6));
const conversation = (rows) => rows.filter((row) => typeof row.uuid === 'string');
const continuedIn = (rows) => rows.filter((row) => row.type === 'continued-in');
const after = (rows, row) => rows.slice(rows.indexOf(row) + 1);
const KIB64 = 64 * 1024;

// The registry's records in a sample, as a list.
const records = (sample) => Object.values(sample.registry).filter((record) => typeof record === 'object');
const firstSample = (run, pred) => run.samples.find((sample) => pred(sample)) ?? null;
// a stream line with the recorder's time of arrival as `t` (the bridge's own stamp is `sent`)
const stream = (run, name) => run.streams[name].lines.map((entry) => ({ ...(entry.line ?? {}), sent: entry.line?.t, t: entry.t, closed: entry.closed }));
const moved = (lines) => lines.filter((line) => line.type === 'session' && line.phase === 'moved');

// Every conversation row of X is in Y, in X's order, its uuid, parentUuid and timestamp unchanged; `except` names
// X's uuids that are not (asserted by the caller), and `relinked` the rows of Y whose parent skips one of them.
function heldInOrder(x, y, { except = [], relinked = {} } = {}) {
  const inY = new Map(conversation(y).map((row, i) => [row.uuid, { row, i }]));
  let last = -1;
  for (const row of conversation(x)) {
    if (except.includes(row.uuid)) {
      assert.ok(!inY.has(row.uuid), `${row.uuid} is not in Y`);
      continue;
    }
    const found = inY.get(row.uuid);
    assert.ok(found, `X's ${row.type} ${row.uuid} is in Y`);
    assert.ok(found.i > last, `${row.uuid} keeps its place`);
    last = found.i;
    assert.equal(found.row.parentUuid, relinked[row.uuid] ?? row.parentUuid, `${row.uuid}'s parent`);
    assert.equal(found.row.timestamp, row.timestamp, `${row.uuid}'s timestamp`);
    assert.equal(found.row.type, row.type);
  }
}

// X's one `continued-in` row names Y under X's own id, and no row with a uuid follows it.
function seam(x, ids) {
  const rows = continuedIn(x);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sessionId, ids.x);
  assert.equal(rows[0].continuedInSessionId, ids.y);
  const past = after(x, rows[0]);
  assert.deepEqual(conversation(past), [], 'no conversation row past the seam');
  return { row: rows[0], past };
}

const idsOf = (run) => ({ x: run.old, y: run.successor });

// The watcher's record (run.watch, every few ms inside a move's window): each entry names the facts that appeared and
// went between the poll `prev` and the poll `t`, so a fact was first on disk after `prev` and by `t`. `facts` replays
// it into the state after each entry.
function facts(run) {
  const state = new Set();
  return run.watch.map((entry) => {
    for (const fact of entry.gone) state.delete(fact);
    for (const fact of entry.appeared) state.add(fact);
    return { ...entry, state: new Set(state) };
  });
}
const firstSeen = (run, pred) => facts(run).find((entry) => entry.t > -100 && entry.appeared.some(pred)) ?? null;
// the first entry after which no fact matches `pred`, having matched before it
const firstWithout = (run, pred) => facts(run).find((entry, i, all) => i > 0 && entry.t > -100
  && [...all[i - 1].state].some(pred) && ![...entry.state].some(pred)) ?? null;
const recordOf = (sid) => (fact) => fact.startsWith(`record:${sid}:`);
const timeline = (run, what) => run.timeline.filter((entry) => entry.what === what);

test('plain: one continued-in row in X names Y, and only bookkeeping follows it (A11, first half)', () => {
  const run = runOf('plain');
  const ids = idsOf(run);
  const x = rowsOf('plain', ids.x);
  const { past } = seam(x, ids);
  assert.ok(past.every((row) => ['cost-state', 'last-prompt'].includes(row.type)), JSON.stringify(past.map((row) => row.type)));
  // the seam is in the tail window a summary reads
  const text = read(`plain/${PROJECT}/${ids.x}.jsonl`);
  const at = text.indexOf('"type":"continued-in"');
  assert.ok(Buffer.byteLength(text) - Buffer.byteLength(text.slice(0, at)) < KIB64);
});

test('plain: Y repeats X\'s whole chain, uuids, parents and timestamps unchanged, and goes on from X\'s leaf (A11, first half)', () => {
  const run = runOf('plain');
  const ids = idsOf(run);
  const x = rowsOf('plain', ids.x);
  const y = rowsOf('plain', ids.y);
  heldInOrder(x, y);
  // the copied rows are Y's: `sessionId` rewritten, `sessionKind: 'bg'` added
  const xs = new Set(conversation(x).map((row) => row.uuid));
  const copied = conversation(y).filter((row) => xs.has(row.uuid));
  assert.ok(copied.every((row) => row.sessionId === ids.y && row.sessionKind === 'bg'));
  // the first new row hangs from X's leaf
  const first = conversation(y).find((row) => !xs.has(row.uuid));
  assert.equal(first.parentUuid, conversation(x).at(-1).uuid);
  // Y names X in no top-level `sessionId`. Of the copied rows' other id fields, `session_id` is kept as X wrote it,
  // and each copied assistant row gains `requestSessionId: X`, which X's own row does not carry
  assert.ok(y.every((row) => row.sessionId === undefined || row.sessionId === ids.y));
  const inY = new Map(y.map((row) => [row.uuid, row]));
  for (const row of conversation(x)) {
    assert.equal(inY.get(row.uuid).session_id, row.session_id);
    if (row.type !== 'assistant') continue;
    assert.equal(row.requestSessionId, undefined);
    assert.equal(inY.get(row.uuid).requestSessionId, ids.x);
  }
  assert.ok(y.filter((row) => row.session_id === ids.x || row.requestSessionId === ids.x).every((row) => xs.has(row.uuid)));
  // Y's head is bookkeeping, and its root row is in its first 64 KiB
  const text = read(`plain/${PROJECT}/${ids.y}.jsonl`);
  const root = text.split('\n').findIndex((line) => line.includes('"uuid":'));
  assert.ok(Buffer.byteLength(text.split('\n').slice(0, root).join('\n')) < KIB64);
});

// The moves made with the session idle, and those a running tool or a request still waiting on the model delayed.
const IDLE = ['plain', 'plain-r2', 'plain-r3', 'again', 'agent', 'race', 'sidecars', 'long', 'exit-ctrlc', 'exit-hup',
  'remove-ctrlx', 'remove-stop', 'stopped-early', 'sheet', 'busy-stream', 'busy-stream-r2'];
const DELAYED = ['busy-tool', 'queued', 'busy-wait', 'busy-wait-r2'];
const EXITS = ['exit-ctrlc', 'exit-hup'];

for (const set of [...IDLE, ...DELAYED]) {
  test(`${set}: the registry at the move, as first seen: the job's state and the parked record, the continued-in row, the worker`, () => {
    const run = runOf(set);
    const ids = idsOf(run);
    const job = ids.y.slice(0, 8);
    const jobSeen = firstSeen(run, (f) => f === `job:${job}:${ids.y}:working` || f.startsWith(`job:${job}:${ids.y}:`));
    const parked = firstSeen(run, (f) => f === `record:${ids.x}:interactive:parked=${job}`);
    const row = firstSeen(run, (f) => f === `continued-in:${ids.x}:${ids.y}`);
    const worker = firstSeen(run, (f) => f === `record:${ids.y}:bg:job=${job}`);
    const spare = firstSeen(run, (f) => f.includes(':spare'));
    // the job's state naming Y is never first seen after the parked record: in the same poll, or the one before
    assert.ok(jobSeen.t <= parked.t, `${jobSeen.t} ${parked.t}`);
    if (DELAYED.includes(set)) assert.ok(parked.t > 5000, `${parked.t}`);
    else assert.ok(parked.t < 300, `${parked.t}`);
    assert.ok(parked.t < row.t && row.t < worker.t, `${parked.t} ${row.t} ${worker.t}`);
    assert.ok(spare && !spare.appeared.find((f) => f.includes(':spare')).startsWith(`record:${ids.y}:`));
    // the records' own stamps: the job was created before the parked record was last written
    const sample = firstSample(run, (s) => records(s).some((r) => r.parkedJobId === job) && typeof s.jobs[job] === 'object');
    assert.ok(Date.parse(sample.jobs[job].createdAt) <= records(sample).find((r) => r.parkedJobId === job).updatedAt);
    // the parked record keeps X's id and the job, until its process ends (only the exit sets end it)
    const gone = firstWithout(run, recordOf(ids.x));
    assert.equal(Boolean(gone), EXITS.includes(set));
    for (const entry of facts(run).filter((e) => e.t >= parked.t && (!gone || e.t < gone.t))) {
      assert.ok(entry.state.has(`record:${ids.x}:interactive:parked=${job}`), `${entry.t}`);
    }
  });
}

test('plain: Y has no transcript until its first prompt', () => {
  const run = runOf('plain');
  const ids = idsOf(run);
  const sent = run.answers.find((answer) => answer.to === ids.y).t;
  const born = firstSample(run, (s) => s.transcripts[ids.y] !== undefined).t;
  assert.ok(born > sent, `${born} > ${sent}`);
  assert.ok(run.samples.filter((s) => s.t < sent).every((s) => s.transcripts[ids.y] === undefined));
});

test('plain: the old bridge says moved, names the successor, refuses a deliver with code moved; /status does not change', () => {
  const run = runOf('plain');
  const ids = idsOf(run);
  const lines = moved(stream(run, 'old'));
  assert.equal(lines[0].successor, undefined);
  const named = lines.find((line) => line.successor);
  assert.equal(named.successor, ids.y);
  assert.ok(lines.some((line) => line.socket?.endsWith(`/bridge/${ids.y}.sock`)));
  assert.ok(lines[0].t > 0 && lines[0].t < 6000, `${lines[0].t}`);
  const refused = run.answers.find((answer) => answer.to === ids.x && answer.t > 0).answer;
  assert.deepEqual([refused.ok, refused.code, refused.successor], [false, 'moved', ids.y]);
  const entered = run.answers.find((answer) => answer.to === ids.y).answer;
  assert.equal(entered.ok, true);
  // the old bridge's /status after the move: ready, the old session, nothing about the move
  assert.equal(run.status.old.session, ids.x);
  assert.equal(run.status.old.ready, true);
  assert.equal(run.status.old.moved, undefined);
});

const SLASH = ['slash', 'slash-r2', 'slash-r3', 'sheet-slash'];
for (const set of SLASH) {
  test(`${set}: /background writes the continued-in row, then the terminal exits; no record is ever parked`, () => {
    const run = runOf(set);
    const ids = idsOf(run);
    const x = rowsOf(set, ids.x);
    const { past } = seam(x, ids);
    assert.ok(past.every((row) => ['cost-state', 'last-prompt', 'file-history-snapshot'].includes(row.type)));
    heldInOrder(x, rowsOf(set, ids.y));
    assert.ok(run.samples.every((s) => records(s).every((r) => r.parkedJobId === undefined)));
    assert.ok(facts(run).every((e) => [...e.state].every((f) => !f.includes(':parked='))));
    // first seen: the job's state naming Y, then the row, then X's record gone, then the worker's record. In the
    // first state without X's record, the row and the job's state are already there.
    const job = ids.y.slice(0, 8);
    const gone = firstWithout(run, recordOf(ids.x));
    // the positive observation the handoff rule rests on: within one poll, X's registry record was read after the row
    // had been seen, and it still existed. So the row was on disk while X was still registered.
    const live = firstSeen(run, (f) => f === `continued-in-while-registered:${ids.x}:${ids.y}`);
    assert.ok(live, 'the row was seen with X still registered');
    assert.ok(live.t < gone.t, `${live.t} ${gone.t}`);
    assert.ok(gone.state.has(`continued-in:${ids.x}:${ids.y}`));
    assert.ok([...gone.state].some((f) => f.startsWith(`job:${job}:${ids.y}:`)));
    const worker = firstSeen(run, (f) => f === `record:${ids.y}:bg:job=${job}`);
    assert.ok(gone.t < worker.t, `${gone.t} ${worker.t}`);
    // the old bridge goes with the process
    assert.match(run.statuses.old.status.error, /No such file/);
  });
}

test('slash: the old bridge\'s stream ends with its process, and a deliver finds no socket', () => {
  const run = runOf('slash');
  const ids = idsOf(run);
  assert.ok(stream(run, 'old').some((line) => line.closed !== undefined && line.t > 0));
  assert.match(run.answers.find((answer) => answer.to === ids.x && answer.t > 0).error, /No such file/);
});

test('busy-tool: a tool running at the move delays it to the tool\'s end; the worker carries the turn on, so Y is born with no prompt', () => {
  const run = runOf('busy-tool');
  const ids = idsOf(run);
  const { terminalEnd, workerTurns } = completed(run);
  assert.match(terminalEnd.line, /stop=tool_use/, 'the terminal\'s part of the turn ends at the tool');
  assert.match(workerTurns.at(-1).line, /^turn \d+ end .*stop=end_turn/, 'the worker ends it');
  const x = rowsOf('busy-tool', ids.x);
  const y = rowsOf('busy-tool', ids.y);
  const notice = x.find((row) => row.type === 'system' && row.content === 'Backgrounding after the current tool finishes…');
  assert.ok(notice);
  const parked = firstSample(run, (s) => records(s).some((r) => r.parkedJobId));
  assert.ok(parked.t > 3000, `${parked.t}`);
  seam(x, ids);
  heldInOrder(x, y);
  // the turn's next step ran in the worker: Y holds a reply and the turn's end, written before anything was sent to Y
  const firstSend = run.answers.find((answer) => answer.to === ids.y).t;
  assert.ok(firstSample(run, (s) => s.transcripts[ids.y] !== undefined).t < firstSend);
  const xs = new Set(conversation(x).map((row) => row.uuid));
  const carried = conversation(y).filter((row) => !xs.has(row.uuid));
  assert.equal(carried[0].type, 'assistant');
  assert.equal(carried[0].parentUuid, conversation(x).at(-1).uuid);
  assert.ok(carried.some((row) => row.subtype === 'turn_duration'));
});

// The point after which a delayed move's rows are judged (spec M0, question 4): the turn running at the move has
// ended in the debug log of the process that finished it, no turn the worker began is still open, and five seconds
// passed with no write to either transcript (scenarios.py, `completion`).
const completed = (run) => {
  const [entry] = timeline(run, 'completion');
  assert.equal(entry?.proven, true, 'the run reached its stated point of completion');
  return entry;
};

for (const set of ['busy-wait', 'busy-wait-r2']) {
  test(`${set}: a request waiting on the model at the move delays it to the reply; the reply is X's, its stop-hook summary X's alone, and that turn has no turn_duration anywhere`, () => {
    const run = runOf(set);
    const ids = idsOf(run);
    const { terminalEnd, workerTurns } = completed(run);
    assert.match(terminalEnd.line, /^turn \d+ end .*stop=end_turn/);
    assert.deepEqual(workerTurns, [], 'the worker ran no turn of its own before the prompt sent to Y');
    assert.deepEqual(timeline(run, 'streaming'), [], 'no part of the reply was sent before the move');
    const x = rowsOf(set, ids.x);
    const y = rowsOf(set, ids.y);
    const notice = x.find((row) => row.type === 'system' && row.content === 'Backgrounding after the current tool finishes…');
    assert.ok(notice);
    const { row: marker } = seam(x, ids);
    const reply = x.slice(x.indexOf(notice), x.indexOf(marker)).find((row) => row.type === 'assistant');
    assert.equal(reply.message.content[0].text, 'slow ok');
    const summary = x.slice(x.indexOf(notice), x.indexOf(marker)).find((row) => row.subtype === 'stop_hook_summary');
    const child = x.find((row) => row.parentUuid === summary.uuid);
    heldInOrder(x, y, { except: [summary.uuid], relinked: { [child.uuid]: summary.parentUuid } });
    // no turn_duration between the turn's prompt and the next prompt, in either file
    const prompt = conversation(x).filter((row) => row.type === 'user' && typeof row.message?.content === 'string').at(-1);
    for (const rows of [x, y]) {
      const from = rows.findIndex((row) => row.uuid === prompt.uuid);
      const next = rows.findIndex((row, i) => i > from && row.type === 'user' && typeof row.message?.content === 'string');
      assert.deepEqual(rows.slice(from, next === -1 ? undefined : next).filter((row) => row.subtype === 'turn_duration'), []);
    }
  });
}

for (const set of ['busy-stream', 'busy-stream-r2']) {
  test(`${set}: a reply partly streamed at the move does not delay it; X keeps no part of it, and the worker resumes the interrupted reply in Y`, () => {
    const run = runOf(set);
    const ids = idsOf(run);
    const [streaming] = timeline(run, 'streaming');
    assert.ok(streaming.sentBefore > 1, 'the first part was sent well before the move');
    const parked = firstSeen(run, (f) => f.startsWith(`record:${ids.x}:interactive:parked=`));
    assert.ok(parked.t < 300, `${parked.t}`);
    const { terminalEnd, workerTurns } = completed(run);
    assert.match(terminalEnd.line, /stop=null/, 'the terminal\'s turn ends cut off');
    assert.ok(workerTurns.some((turn) => /^turn \d+ end /.test(turn.line)));
    const x = rowsOf(set, ids.x);
    const y = rowsOf(set, ids.y);
    const { row: marker } = seam(x, ids);
    // X's last conversation rows are the prompt and its attachments: no assistant row, no turn end
    const lastPrompt = conversation(x).filter((row) => row.type === 'user' && typeof row.message?.content === 'string').at(-1);
    assert.equal(lastPrompt.message.content, 'STREAM 8');
    const since = conversation(x.slice(x.indexOf(lastPrompt), x.indexOf(marker)));
    assert.ok(since.every((row) => ['user', 'attachment'].includes(row.type)), JSON.stringify(since.map((row) => row.type)));
    heldInOrder(x, y);
    // Y goes on from X's leaf with the engine's resume of an interrupted reply, which quotes the part streamed
    const xs = new Set(conversation(x).map((row) => row.uuid));
    const added = conversation(y).filter((row) => !xs.has(row.uuid));
    assert.equal(added[0].parentUuid, conversation(x).at(-1).uuid);
    assert.deepEqual([added[0].type, added[0].subtype], ['system', 'informational']);
    assert.equal(added[0].content, 'Continuing an interrupted response. Text before the interruption:\n\nSTREAMED begun');
    assert.equal(added[1].isMeta, true);
    assert.match(added[1].message.content, /<interrupted-output>\nSTREAMED begun\n<\/interrupted-output>/);
    const turn = added.slice(0, added.findIndex((row) => row.subtype === 'turn_duration') + 1);
    assert.ok(turn.some((row) => row.type === 'assistant'));
    assert.ok(turn.at(-1).subtype === 'turn_duration', 'the resumed turn ends in Y');
  });
}

test('agent: a background agent running at the move is resumed by the worker under its id; Y links its file and copies its meta', () => {
  const run = runOf('agent');
  const ids = idsOf(run);
  // Y's transcript is born at the worker's first turn, here the one the agent's end starts, before anything is sent
  // to Y: it is first seen after the agent's release, and its first row of its own is the agent's notification
  const born = firstSeen(run, (f) => f === `transcript:${ids.y}`);
  assert.ok(born.t > timeline(run, 'agent-release')[0].t, `${born.t}`);
  assert.ok(born.t < run.answers.find((answer) => answer.to === ids.y).t);
  const xUuids = new Set(conversation(rowsOf('agent', ids.x)).map((row) => row.uuid));
  const own = conversation(rowsOf('agent', ids.y)).find((row) => !xUuids.has(row.uuid));
  assert.match(own.message.content, /^<task-notification>/);
  seam(rowsOf('agent', ids.x), ids);
  heldInOrder(rowsOf('agent', ids.x), rowsOf('agent', ids.y));
  const xAgents = list(`agent/${PROJECT}/${ids.x}/subagents/`);
  const yAgents = list(`agent/${PROJECT}/${ids.y}/subagents/`);
  const file = xAgents.find((name) => name.endsWith('.jsonl'));
  assert.ok(yAgents.includes(`${file}.symlink.json`), 'a link, not a copy');
  const link = JSON.parse(read(`agent/${PROJECT}/${ids.y}/subagents/${file}.symlink.json`)).symlink;
  assert.ok(link.endsWith(`/${ids.x}/subagents/${file}`), link);
  assert.ok(yAgents.includes(file.replace('.jsonl', '.meta.json')), 'its meta is copied');
  // its rows after the move are written through the link into X's file, under Y's session id
  const rows = read(`agent/${PROJECT}/${ids.x}/subagents/${file}`).trim().split('\n').map((line) => JSON.parse(line));
  const cut = rows.findIndex((row) => JSON.stringify(row.message?.content ?? '').includes('[Request interrupted by user]'));
  assert.ok(cut > 0);
  assert.ok(rows.slice(0, cut + 1).every((row) => row.sessionId === ids.x));
  assert.ok(rows.slice(cut + 1).length > 0 && rows.slice(cut + 1).every((row) => row.sessionId === ids.y));
});

test('race: a deliver the old bridge took as the move began settles refused with code moved, once; later ones are refused up front', () => {
  const run = runOf('race');
  const ids = idsOf(run);
  const answers = run.answers.filter((answer) => answer.to === ids.x && answer.t > 0).sort((a, b) => a.key.seq - b.key.seq);
  assert.deepEqual(answers[0].answer.result, { submitted: true });
  for (const later of answers.slice(1)) assert.deepEqual([later.answer.ok, later.answer.code], [false, 'moved']);
  assert.equal(answers.at(-1).answer.successor, ids.y);
  const fates = stream(run, 'old').filter((line) => line.type === 'delivered' && line.key?.seq === answers[0].key.seq);
  assert.deepEqual(fates.map((line) => line.outcome), ['submitted', 'refused']);
  assert.equal(fates[1].code, 'moved');
  // nothing it carried entered anywhere
  for (const sid of transcripts('race')) assert.ok(!read(`race/${PROJECT}/${sid}.jsonl`).includes('MKRACE'), sid);
});

test('queued: a deliver taken while a turn runs is entered at once (a held note); the note is copied and released in Y', () => {
  const run = runOf('queued');
  const ids = idsOf(run);
  const outcomes = stream(run, 'old').filter((line) => line.type === 'delivered').map((line) => [line.outcome, line.t < 0]);
  assert.deepEqual(outcomes, [['submitted', true], ['entered', true]]);
  const note = (rows) => rows.filter((row) => row.attachment?.type === 'plugin_note' && JSON.stringify(row.attachment).includes('MKQUEUED'));
  const [held] = note(rowsOf('queued', ids.x));
  assert.deepEqual(held.attachment.content, []);
  const inY = note(rowsOf('queued', ids.y));
  assert.ok(inY.some((row) => row.uuid === held.uuid));
  assert.ok(inY.some((row) => row.attachment.content.join('').includes('MKQUEUED')));
  assert.ok(run.stub.some((request) => request.kind === 'main' && request.t > 0 && request.markers.includes('MKQUEUED')));
});

test('sidecars: the fork copies none of X\'s finished agents, spills or title file; Y re-states the custom title; the task list is copied to Y\'s own', () => {
  const run = runOf('sidecars');
  const ids = idsOf(run);
  const xDir = list(`sidecars/${PROJECT}/${ids.x}/`);
  assert.deepEqual(xDir, ['custom-title.json', 'subagents', 'tool-results']);
  const xAgents = list(`sidecars/${PROJECT}/${ids.x}/subagents/`);
  const yAgents = list(`sidecars/${PROJECT}/${ids.y}/subagents/`);
  assert.ok(xAgents.length > 0 && xAgents.every((name) => !yAgents.includes(name) && !yAgents.includes(`${name}.symlink.json`)));
  assert.deepEqual(list(`sidecars/${PROJECT}/${ids.y}/`), ['subagents']);
  // a copied agent row of Y's own agent carries Y's id
  const own = yAgents.find((name) => name.endsWith('.jsonl'));
  assert.ok(read(`sidecars/${PROJECT}/${ids.y}/subagents/${own}`).trim().split('\n').map((l) => JSON.parse(l)).every((row) => row.sessionId === ids.y));
  // titles: X's custom-title row is restated in Y (its first row) under Y's id
  const y = rowsOf('sidecars', ids.y);
  assert.deepEqual(y[0], { type: 'custom-title', customTitle: 'probe-custom-title', sessionId: ids.y });
  // tasks: the worker's list is Y's own, holding a copy of X's task, then its own
  const task = (sid, n) => JSON.parse(read(`sidecars/config/tasks/${sid}/${n}.json`));
  // (each list's folder also holds the engine's empty `.lock`)
  const taskFiles = (sid) => list(`sidecars/config/tasks/${sid}/`).filter((n) => n.endsWith('.json'));
  assert.deepEqual(taskFiles(ids.x), ['1.json']);
  assert.deepEqual(taskFiles(ids.y), ['1.json', '2.json']);
  assert.deepEqual(task(ids.y, 1), task(ids.x, 1));
  assert.equal(task(ids.y, 2).subject, 'probe task after the move');
  const copied = firstSample(run, (s) => s.tasks.includes(`tasks/${ids.y}/1.json`));
  assert.ok(copied.t < 1000, `${copied.t}`);
  // a durable job made before the move keeps X as its creator
  const [job] = JSON.parse(read('sidecars/work/.claude/scheduled_tasks.json')).tasks;
  assert.equal(job.createdBySessionId, ids.x);
});

// The transcripts whose typed prompts (string content) begin with `words`
const holding = (set, words) => transcripts(set).filter((sid) => rowsOf(set, sid)
  .some((row) => row.type === 'user' && typeof row.message?.content === 'string' && row.message.content.startsWith(words)));
const noContinuedIn = (set) => {
  for (const sid of transcripts(set)) assert.deepEqual(continuedIn(rowsOf(set, sid)), [], sid);
};

test('others: /branch, /clear typed, and `claude -p --resume X` with and without --fork-session each make what they make; none writes a continued-in row', () => {
  const run = runOf('others');
  const x = run.old;
  assert.deepEqual(timeline(run, 'cli').map((entry) => [entry.argv.includes('--fork-session'), entry.code]), [[false, 0], [true, 0]]);
  // /branch: a new session the terminal goes on in, forked from X
  const [branch] = holding('others', 'MKBRANCH');
  assert.notEqual(branch, x);
  assert.ok(rowsOf('others', branch).some((row) => row.forkedFrom?.sessionId === x));
  // /clear: another new session, holding the next typed prompt
  const [cleared] = holding('others', 'MKCLEAR hello after clear');
  assert.ok(![x, branch].includes(cleared));
  // -p --resume X: the prompt lands in X itself; with --fork-session, in a new session that holds X's history
  const [forked] = holding('others', 'MKFORK');
  assert.ok(holding('others', 'MKRESUME').includes(x));
  assert.ok(![x, branch, cleared].includes(forked));
  assert.deepEqual(transcripts('others').sort(), [x, branch, cleared, forked].sort());
  noContinuedIn('others');
});

test('forks: /fork copies X into a new background session at once; --bg --resume of an idle X runs it under its own id; neither writes a continued-in row', () => {
  const run = runOf('forks');
  const x = run.old;
  // the terminal keeps X after /fork: its next prompt lands in X
  assert.deepEqual(holding('forks', 'MKAFTERFORK'), [x]);
  // the copy: a background job of its own, whose parent transcript is X's, its rows copied under its id
  const jobs = list('forks/config/jobs/').filter((name) => !name.endsWith('.json'));
  const copy = transcripts('forks').find((sid) => sid !== x && jobs.includes(sid.slice(0, 8)));
  assert.ok(copy, 'a transcript for the fork\'s job');
  assert.ok(exists(`forks/config/jobs/${copy.slice(0, 8)}/parent-transcript.jsonl`));
  assert.ok(rowsOf('forks', copy).some((row) => row.sessionKind === 'bg'));
  const [cleared] = holding('forks', 'MKCLEARED');
  assert.deepEqual(transcripts('forks').sort(), [x, copy, cleared].sort());
  // `claude --bg --resume X` with X idle: exit 0, a job under X's own id, X in the background under its own id
  assert.deepEqual(timeline(run, 'cli').map((entry) => [entry.argv[0], entry.code]), [['--bg', 0]]);
  assert.ok(jobs.includes(x.slice(0, 8)));
  const bg = records(run.samples.at(-1)).filter((r) => r.kind === 'bg' && !r.spare).map((r) => r.sessionId);
  assert.ok(bg.includes(x));
  noContinuedIn('forks');
});

test('again: ← pressed again after the return changes nothing on disk; a prompt typed after either return reaches Y', () => {
  const run = runOf('again');
  const ids = idsOf(run);
  const again = run.timeline.find((entry) => entry.what === 'move-again').t;
  const shape = (s) => JSON.stringify({
    registry: records(s).map((r) => [r.sessionId, r.kind, r.parkedJobId ?? null, r.jobId ?? null, r.spare ?? false]).sort(),
    jobs: Object.fromEntries(Object.entries(s.jobs).map(([k, v]) => [k, v.sessionId])),
    continued: Object.fromEntries(Object.entries(s.transcripts).map(([k, v]) => [k, v.continuedIn])),
  });
  const before = run.samples.filter((s) => s.t < again).at(-1);
  for (const s of run.samples.filter((s) => s.t >= again)) assert.equal(shape(s), shape(before), `${s.t}`);
  for (const [text, holders] of Object.entries(run.holders)) assert.deepEqual(holders, [ids.y], text);
});

for (const set of ['remove-ctrlx', 'remove-stop']) {
  test(`${set}: the job removed (ctrl+x stops it, as \`claude stop\` does): the worker\'s record goes, the terminal stays parked on X; typing then starts a new session, and Esc revives the job under Y`, () => {
    const run = runOf(set);
    const ids = idsOf(run);
    const job = ids.y.slice(0, 8);
    const removed = run.timeline.find((entry) => entry.what === 'remove').t;
    const stopped = firstSample(run, (s) => s.t > removed && s.jobs[job]?.state === 'stopped');
    assert.ok(!records(stopped).some((r) => r.sessionId === ids.y && r.kind === 'bg'));
    assert.ok(records(stopped).some((r) => r.sessionId === ids.x && r.parkedJobId === job));
    const [typedAfterRemoval, typedAfterReturn] = Object.entries(run.holders);
    assert.equal(typedAfterRemoval[1].length, 1);
    assert.ok(![ids.x, ids.y].includes(typedAfterRemoval[1][0]), 'a new session');
    assert.deepEqual(typedAfterReturn[1], [ids.y]);
    const end = run.samples.at(-1);
    assert.ok(records(end).some((r) => r.sessionId === ids.y && r.kind === 'bg' && r.jobId === job));
    assert.ok(records(end).some((r) => r.sessionId === ids.x && r.parkedJobId === job));
    for (const sid of transcripts(set)) assert.ok(!rowsOf(set, sid).some((row) => row.type === 'continued-in' && row.sessionId !== ids.x), sid);
  });
}

test('stopped-early: a job stopped before any prompt reached it leaves no transcript and the terminal parked; the return revives it under Y', () => {
  const run = runOf('stopped-early');
  const ids = idsOf(run);
  const job = ids.y.slice(0, 8);
  const stop = run.timeline.find((entry) => entry.what === 'cli').t;
  const stopped = firstSample(run, (s) => s.t > stop && s.jobs[job]?.state === 'stopped');
  assert.ok(!records(stopped).some((r) => r.sessionId === ids.y && r.kind === 'bg'));
  assert.ok(records(stopped).some((r) => r.sessionId === ids.x && r.parkedJobId === job));
  assert.equal(stopped.transcripts[ids.y], undefined);
  const back = run.timeline.find((entry) => entry.what === 'returned').t;
  const revived = firstSample(run, (s) => s.t > stop && records(s).some((r) => r.sessionId === ids.y && r.kind === 'bg' && r.jobId === job));
  assert.ok(revived.t < back + 2000, `${revived.t}`);
  assert.equal(revived.transcripts[ids.y], undefined, 'revived before any transcript');
  for (const [text, holders] of Object.entries(run.holders)) assert.deepEqual(holders, [ids.y], text);
});

test('long: Y moves all of X\'s file-history snapshots to its head, so a long session\'s Y has no conversation row in its first 64 KiB', () => {
  const run = runOf('long');
  const ids = idsOf(run);
  const x = rowsOf('long', ids.x);
  const y = rowsOf('long', ids.y);
  seam(x, ids);
  heldInOrder(x, y);
  const text = read(`long/${PROJECT}/${ids.y}.jsonl`);
  const lines = text.split('\n');
  const root = lines.findIndex((line) => line.includes('"uuid":'));
  const head = y.slice(0, root);
  assert.ok(Buffer.byteLength(lines.slice(0, root).join('\n')) > KIB64, 'the head alone is past 64 KiB');
  const snapshots = (rows) => rows.filter((row) => row.type === 'file-history-snapshot').length;
  assert.ok(snapshots(head) >= snapshots(x), `${snapshots(head)} >= ${snapshots(x)}`);
  assert.ok(head.every((row) => row.uuid === undefined));
  // X's own root is at its start
  assert.ok(Buffer.byteLength(read(`long/${PROJECT}/${ids.x}.jsonl`).split('\n').slice(0, x.findIndex((row) => row.uuid)).join('\n')) < KIB64);
});

test('sheet: a question open at the move stays on X\'s sheet record; Y gets an empty record; an answer given on X\'s is applied and never taken', () => {
  const run = runOf('sheet');
  const ids = idsOf(run);
  const at = (what) => run.timeline.find((entry) => entry.what === what).sheets;
  const asked = at('asked')[ids.x];
  assert.deepEqual(asked.questions.map((q) => q.id), ['q1']);
  const moved = at('moved');
  assert.deepEqual(moved[ids.x].questions.map((q) => q.id), ['q1']);
  assert.deepEqual(moved[ids.y]?.questions ?? [], []);
  const answer = run.timeline.find((entry) => entry.what === 'sminos' && entry.argv[1] === 'answer');
  assert.equal(JSON.parse(answer.out).results[0].verdict, 'applied');
  const last = at('prompted-successor');
  assert.deepEqual(last[ids.x].pending.map((p) => [p.id, p.picks, p.taken]), [['q1', ['Alpha'], false]]);
  assert.deepEqual(last[ids.y].pending, []);
  assert.deepEqual(last[ids.y].questions, []);
  // the record's files, as exported, say the same
  assert.ok(JSON.parse(read(`sheet/sminos/sheet/${ids.x}/state.json`)).pending.length === 1);
});


// Each watched bridge's GET /status at the run's end: the old bridge of a terminal still running answers ready for X
// (nothing in it says the session moved); a terminal that exited answers nothing; the successor's answers ready for Y.
const GONE = new Set(['exit-ctrlc', 'exit-hup', 'slash', 'slash-r2', 'slash-r3', 'sheet-slash', 'others']);
test('every set: each watched bridge\'s /status at the end', () => {
  for (const set of list('').filter((name) => !name.startsWith('.') && name !== 'stream-json-background')) {
    const run = runOf(set);
    const { old, new: successor } = run.statuses;
    if (GONE.has(set)) assert.match(old.status.error, /No such file/, set);
    else assert.deepEqual([old.status.session, old.status.ready, old.status.moved], [run.old, true, undefined], set);
    if (successor) assert.deepEqual([successor.status.session, successor.status.ready], [run.successor, true], set);
  }
});

test('sheet-slash: with /background the question stays open on X\'s record; an answer given there is queued, applied by no process; Y\'s record starts empty', () => {
  const run = runOf('sheet-slash');
  const ids = idsOf(run);
  const at = (what) => run.timeline.find((entry) => entry.what === what).sheets;
  assert.deepEqual(at('asked')[ids.x].questions.map((q) => q.id), ['q1']);
  assert.deepEqual(at('moved')[ids.x].questions.map((q) => q.id), ['q1']);
  assert.deepEqual(at('moved')[ids.y]?.questions ?? [], []);
  const answer = run.timeline.find((entry) => entry.what === 'sminos' && entry.argv[1] === 'answer');
  assert.deepEqual(JSON.parse(answer.out).results.map((r) => r.state), ['queued']);
  const last = at('prompted-successor');
  assert.deepEqual(last[ids.x].questions.map((q) => q.id), ['q1']);
  assert.deepEqual(last[ids.x].pending, []);
  // q2 on Y's record is the stub's script asking again in Y's turn (its prompt history holds RUN-ASK): no carried q1
  assert.ok(last[ids.y].questions.every((q) => q.id !== 'q1'));
  for (const sid of transcripts('sheet-slash')) assert.ok(!read(`sheet-slash/${PROJECT}/${sid}.jsonl`).includes('Alpha"]'), sid);
});

test('stream-json-background: /background sent to `claude -p` (stream-json input, or the text prompt of --resume) is refused as unavailable; nothing moves', () => {
  const run = runOf('stream-json-background');
  const { 'stream-json': streamed, text } = run.probes;
  for (const probe of [streamed, text]) {
    const results = probe.lines.map((entry) => entry.line).filter((line) => line?.type === 'result');
    assert.equal(results.at(-1).result, '/background isn\'t available in this environment.');
    assert.equal(results.at(-1).num_turns, 0);
    assert.equal(probe.code, 0);
  }
  // the stream-json process ran on until its input closed, then exited by itself
  assert.equal(timeline(run, 'stream-json-stdin-closed')[0].running, true);
  assert.equal(streamed.exitedByItself, true);
  // no row, no job, no background record, ever
  for (const sid of transcripts('stream-json-background')) assert.deepEqual(continuedIn(rowsOf('stream-json-background', sid)), [], sid);
  assert.deepEqual(list('stream-json-background/config/jobs/'), []);
  assert.ok(facts(run).every((entry) => [...entry.state].every((f) => !f.startsWith('job:') && !/^record:[^:]+:bg/.test(f))));
});
