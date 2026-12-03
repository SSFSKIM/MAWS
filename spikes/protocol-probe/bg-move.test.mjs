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
const runOf = (set) => ({ ...JSON.parse(read(`${set}/run.json`)), set });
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
    // (`sheet-slash`, recorded for the sheet, holds the order alone: its watcher saw the row one poll before X's record
    // went, and the read after the row already found the record gone.)
    const live = firstSeen(run, (f) => f === (set === 'sheet-slash' ? `continued-in:${ids.x}:${ids.y}` : `continued-in-while-registered:${ids.x}:${ids.y}`));
    assert.ok(live, 'the row was seen with X still registered (sheet-slash: the row was seen)');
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

// The question sheet across a move (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M5;
// findings-qsheet-c8.txt): the `sheet` sets recorded under the sminos that follows a moved conversation. Each set's
// run.json adds the records (`sheets`), the files beside them (`files`: the pointers, the fallback's evidence, each
// record's .incarnation and captured bodies), every transcript row's sheet envelope with its keys parsed and the
// adoption's context (`evidence`, bg-move/sheetevidence.py), each process's `sheet:` debug lines (`sheetLines`, `t` in
// ms after the move) and the record's states as a watch read them every 20 ms (`watches`). A lever is credited only
// after its mark says it held: `waits` (Y's probe and module line, the exact reason) and `lever-held` (the same just
// before the lever is let go, X's record as it was at the move, and what keeps the lever still keeping it).
const MOVED_HEAD = '[sheet v1] Your question sheet, after this conversation moved to a new session.';
const UNBOUND = 'sheet: no session is bound in this process: nothing is drained or handed over from here';
const MARKER_WAIT = 'the surface mawsd does not read keepers';
const sheetRecord = (set, sid) => JSON.parse(read(`${set}/sminos/sheet/${sid}/state.json`));
const hasRecord = (set, sid) => exists(`${set}/sminos/sheet/${sid}/state.json`);
const markOf = (run, what) => timeline(run, what).at(-1);
const short = (sid) => sid.slice(0, 8);
const fileOf = (sid) => `-scratch-work/${sid}.jsonl`;
// What a row delivered to the model, as the rig's reader takes it (sheetevidence.py, `payloads`): its message's
// content (a string, or each block's text and each tool result's text) and a hook attachment's content.
function payloads(row) {
  const out = [];
  const content = row.message?.content;
  if (typeof content === 'string') out.push(content);
  else if (Array.isArray(content)) {
    for (const block of content) {
      if (!block || typeof block !== 'object') continue;
      if (typeof block.text === 'string') out.push(block.text);
      if (typeof block.content === 'string') out.push(block.content);
      else if (Array.isArray(block.content)) out.push(...block.content.filter((b) => typeof b?.text === 'string').map((b) => b.text));
    }
  }
  const att = row.attachment?.content;
  if (typeof att === 'string') out.push(att);
  else if (Array.isArray(att)) out.push(...att.filter((c) => typeof c === 'string'));
  return out;
}
const ENVELOPE = /<sheet-delivery>([\s\S]*?)<\/sheet-delivery>/g;
// Every envelope in the committed transcripts of a set (each .jsonl under config/projects/; a link the background
// host made is committed as a note, not a file), echo rows left out, one entry per occurrence.
function exportedEnvelopes(set) {
  const out = [];
  const walk = (rel) => {
    for (const name of list(`${set}/config/projects/${rel}`)) {
      const path = `${rel}${name}`;
      if (name.endsWith('.jsonl')) {
        read(`${set}/config/projects/${path}`).split('\n').forEach((line, i) => {
          if (!line.trim()) return;
          const row = JSON.parse(line);
          if (row.type === 'api-request-blob') return;
          let n = 0;
          for (const text of payloads(row)) {
            for (const m of text.matchAll(ENVELOPE)) out.push(`${path} ${i} ${n++} ${(JSON.parse(m[1]).keys ?? []).join(',')}`);
          }
        });
      } else if (!name.includes('.')) walk(`${path}/`);
    }
  };
  walk('');
  return out.sort();
}
// The evidence, read whole: a set whose transcripts could not all be read proves nothing. Its envelopes were counted
// in the live transcripts before the recorder copied them, while the engines still ran; the committed copies must
// hold exactly those envelopes, so a delivery written in between fails here instead of hiding in the set.
const exportChecked = new Set();
function evidenceOf(run) {
  assert.deepEqual(run.evidence.unreadable, [], 'every transcript row was read');
  if (!exportChecked.has(run.set)) {
    const counted = run.evidence.rows.filter((d) => !d.echo && !d.link)
      .map((d) => `${d.file} ${d.line} ${d.occurrence} ${d.keys.join(',')}`).sort();
    assert.deepEqual(exportedEnvelopes(run.set), counted, `${run.set}: the committed transcripts hold the envelopes counted`);
    exportChecked.add(run.set);
  }
  return run.evidence;
}
// A key's rows: every envelope naming it exactly, less the two kinds of repeat the engine makes of a row: its echo of
// a request (an `api-request-blob` row) and the link the background host makes to another session's agent file.
const canonical = (run, key) => evidenceOf(run).rows.filter((d) => d.keys.includes(key) && !d.echo && !d.link);
const canonicalIn = (rows) => rows.filter((d) => !d.echo && !d.link);
// The one row of a key a transcript holds, and nowhere else: "in Y's transcript once, and in no other".
function onceIn(run, key, sid) {
  const rows = canonical(run, key);
  assert.equal(rows.length, 1, `${key}: ${JSON.stringify(rows)}`);
  assert.equal(rows[0].file, sid.includes('/') ? sid : fileOf(sid));
  return rows[0];
}
const sheetLinesOf = (run, sid, needle = '') => Object.values(run.sheetLines).filter((v) => v.sessions.includes(sid))
  .flatMap((v) => v.lines).filter((l) => l.line.includes(needle)).sort((a, b) => a.t - b.t);
const keyLines = (run, sid, key) => sheetLinesOf(run, sid).filter((l) => l.line.endsWith(` key: ${key}`));
// H1: one record, under X's directory, naming Y its keeper at generation `gen` (`former`, the keepers before); Y's
// pointer; no directory of Y's.
function keptBy(set, x, y, gen = 1, former = undefined) {
  const state = sheetRecord(set, x);
  assert.equal(state.session, x);
  assert.deepEqual([state.keeper, state.keeperGen, state.formerKeepers], [y, gen, former]);
  assert.equal(read(`${set}/sminos/sheet/.keepers/${y}`), `${x}\n`);
  assert.ok(!exists(`${set}/sminos/sheet/${y}`), 'no directory of Y\'s');
  return state;
}
// Every other record is a spare's (doperpowers#710: the host starts a spare process ahead, whose start makes an empty
// record): not X's or Y's, empty, and its session one a background process of its own ran.
function othersAreSpares(run, set, x, y) {
  for (const sid of run.files.records.filter((sid) => sid !== x)) {
    assert.notEqual(sid, y);
    const state = sheetRecord(set, sid);
    assert.deepEqual([state.questions, state.pending, Object.keys(state.closed ?? {})], [[], [], []], sid);
    assert.ok(Object.values(run.sheetLines).some((v) => v.sessions.includes(sid) && !v.sessions.includes(x)
      && !v.sessions.includes(y)), `${sid}: a process of its own`);
  }
}
// A lever seen holding before what follows was credited to it.
function leverHeld(run, why, due = 'adopt') {
  const seen = timeline(run, 'waits').filter((m) => m.why === why);
  assert.ok(seen.length >= 1 && seen.every((m) => m.held && m.probe.move.waits === why), why);
  const held = timeline(run, 'lever-held').filter((m) => m.why === why);
  assert.ok(held.length >= 1, `the lever (${why}) was seen holding before its release`);
  for (const m of held) {
    assert.deepEqual([m.held, m.due, m.probe.waits, m.line, m.unchanged], [true, due, why, true, true]);
    assert.ok(Object.values(m.live).every(Boolean), JSON.stringify(m.live));
  }
  assert.ok(sheetLinesOf(run, run.successor, `waits: ${why}`).length >= 1);
  return held.at(-1);
}
const strip = ({ keeper, keeperGen, seq, ...rest }) => rest;

for (const [set, how, at] of [['sheet', '←', 'x'], ['sheet-slash', '/background', 'x'], ['sheet-under-y', '←', 'y']]) {
  test(`${set}: H1, H2, H3 (${how}, under ${at === 'x' ? 'X' : 'Y'}'s address): Y's start adopts X's record whole, its state as before but for the keeper; show and Y's context read the same q1; an answer and a line put right after it each reach Y's transcript once, in an envelope naming its key`, () => {
    const run = runOf(set);
    const ids = idsOf(run);
    // before the move: q1 (its reference body captured) and q2 open, q3 closed with its verdict, the identity minted
    const { record: before, closingKey } = markOf(run, 'populated');
    assert.deepEqual([before.state.questions.map((q) => q.id), before.state.keeper], [['q1', 'q2'], undefined]);
    assert.deepEqual([before.state.closed.q3.how, before.state.verdicts[closingKey].verdict], ['answered', 'applied']);
    assert.equal(Object.keys(before.refs).length, 1, 'q1\'s reference body');
    assert.ok(before.incarnation);
    // H1: the one record, whole: its state but for the keeper, its .incarnation and bodies as before
    keptBy(set, ids.x, ids.y);
    const { recordBefore, recordAfter } = markOf(run, 'adopted');
    assert.deepEqual(recordBefore, before);
    assert.deepEqual(strip(recordAfter.state), strip(recordBefore.state));
    assert.deepEqual([recordAfter.incarnation, recordAfter.refs], [recordBefore.incarnation, recordBefore.refs]);
    assert.equal(read(`${set}/sminos/sheet/${ids.x}/.incarnation`), before.incarnation);
    othersAreSpares(run, set, ids.x, ids.y);
    const keeper = markOf(run, 'keeper');
    assert.deepEqual([keeper.state.keeper, keeper.state.keeperGen], [ids.y, 1]);
    assert.deepEqual(sheetLinesOf(run, ids.y, 'sheet: sheet').map((l) => l.line), ['sheet: sheet (terminal): a moved conversation\'s sheet is adopted']);
    assert.equal(sheetLinesOf(run, ids.y, `is adopted: the record of ${short(ids.x)} at generation 1`).length, 1);
    // H2: the same q1 (id, revision, reference), the same closed entry, under both addresses; Y's context lists q1
    const { x: shownX, y: shownY } = run.shown;
    assert.deepEqual(shownX, shownY);
    assert.deepEqual([shownX.session, shownX.keeper, shownX.keeperGen], [ids.x, ids.y, 1]);
    const [q1] = shownX.open;
    assert.deepEqual([q1.id, q1.revision, q1.question, q1.references.length], ['q1', 1, before.state.questions[0].question, 1]);
    assert.equal(shownX.closed.q3.how, 'answered');
    const told = canonicalIn(evidenceOf(run).contexts);
    assert.deepEqual(told.map((c) => c.file), [fileOf(ids.y)]);
    assert.ok(told[0].text.startsWith(`${MOVED_HEAD}\nOpen: q1 (revision 1) "Probe" — "Which probe option should the session take?" Options: 1. Alpha; 2. Beta.\n`), told[0].text);
    // H3: under the address the run names, each door's answer naming it; each key in one envelope of Y's, for its id
    const { address, keys, doors, answerToLine } = markOf(run, 'answered');
    assert.equal(address, at === 'x' ? ids.x : ids.y);
    assert.deepEqual([doors.q1.out.session, doors.q2.out.session, doors.q2.argv], [address, address, ['sheet', 'put', '--session', address]]);
    for (const [key, id] of [[keys[0], 'q1'], [keys[1], 'q2']]) assert.ok(onceIn(run, key, ids.y).answered.includes(id), key);
    assert.ok(answerToLine.q1 > 0 && answerToLine.q2 > 0);
    const state = sheetRecord(set, ids.x);
    assert.deepEqual([state.pending, state.questions, state.closed.q1.key, state.closed.q2.how], [[], [], keys[0], 'answered']);
  });
}

test('sheet-parked: H4: a line put under X within a second of ←: X\'s parked module reads that no session is bound and drains nothing; the record, its inbox offset included, is unchanged until the state that names Y applies it; it reaches Y once, by Y\'s next turn', () => {
  const run = runOf('sheet-parked');
  const ids = idsOf(run);
  const key = run.key;
  const keeper = markOf(run, 'keeper').ms;
  assert.ok(run.put.at > 0 && run.put.at < 1000 && run.put.at < keeper, `put at ${run.put.at}, keeper at ${keeper}`);
  assert.deepEqual(run.put.out.results, [{ key, state: 'queued' }]);
  // X's debug log: the read refused, after the put and before Y's adoption, and no step of X's after it
  const fenced = sheetLinesOf(run, ids.x, UNBOUND);
  assert.equal(fenced.length, 1);
  assert.ok(fenced[0].t > run.put.at && fenced[0].t < keeper, `${fenced[0].t}`);
  // the record as a watch read it: no verdict, no keeper, the inbox offset where it was, until the applying state
  const states = run.watches.x;
  const applied = states.findIndex((s) => s.verdicts[key] === 'applied');
  assert.ok(applied > 0);
  assert.ok(states.slice(0, applied).every((s) => s.verdicts[key] === null && !s.keeper && s.offset === states[0].offset));
  assert.deepEqual([states[applied].keeper, states[applied].keeperGen, states[applied].seq], [ids.y, 1, states[0].seq + 1]);
  assert.ok(states[applied].offset > states[0].offset, 'Y drained the line');
  // the adoption's drain accepts it as a start's does: pending, waking no idle turn
  assert.deepEqual(canonicalIn(markOf(run, 'adopted').carryingKey), []);
  // no prompt of X's in any transcript: the key's one row is Y's, by Y's next turn's route
  assert.notEqual(onceIn(run, key, ids.y).kind, 'plugin');
  assert.deepEqual(sheetRecord('sheet-parked', ids.x).pending, []);
  keptBy('sheet-parked', ids.x, ids.y);
});

test('sheet-busy: H5: an answer put while a tool runs, ← during the tool: X hands it to the engine with the tool\'s result after the key and before the row; Y holds only that row\'s copy and sends nothing again', () => {
  const run = runOf('sheet-busy');
  const ids = idsOf(run);
  const key = run.key;
  const { terminalEnd } = completed(run);
  assert.match(terminalEnd.line, /stop=tool_use/);
  // the order, bracketed by the recorder's marks and the rows' own times
  const { toolCall, answered, move, handedOver, continuedIn: row } = run.order;
  assert.ok(toolCall < answered && answered < move && move < handedOver && handedOver <= row, JSON.stringify(run.order));
  assert.equal(keyLines(run, ids.x, key).length, 1, 'X\'s module says it landed');
  const rows = canonical(run, key);
  const inX = rows.filter((c) => c.file === fileOf(ids.x));
  const inY = rows.filter((c) => c.file === fileOf(ids.y));
  assert.deepEqual(inX.map((c) => [c.kind, c.pastRow]), [['tool.call', false]]);
  assert.deepEqual(inY.map((c) => c.uuid), [inX[0].uuid], 'Y\'s one row is the copy of X\'s');
  assert.equal(rows.length, 2);
  keptBy('sheet-busy', ids.x, ids.y);
  assert.deepEqual(sheetRecord('sheet-busy', ids.x).pending, []);
  assert.ok(markOf(run, 'keeper').ms > 3000);
  assert.ok(run.watches.x.every((s) => s.held.length === 0));
});

test('sheet-waits: H6 and H7: with X\'s start receipt read as an earlier module\'s, Y\'s adoption waits while X\'s terminal lives and proceeds once it ends; with the search made to fail, the outcome pending at the move is held at the seam and in no envelope until the search works', () => {
  const run = runOf('sheet-waits');
  const ids = idsOf(run);
  assert.equal(markOf(run, 'receipt').fence, false);
  const why = `an earlier module runs ${short(ids.x)}`;
  const held = leverHeld(run, why);
  assert.deepEqual(held.live, { xRegistered: true, receiptUnfenced: true });
  // the answer under X while it waits: X's parked module drains nothing; the line stays queued, no keeper named
  const queued = markOf(run, 'answered-while-waiting');
  assert.equal(queued.door.out.results[0].state, 'queued');
  assert.equal(queued.sheets[ids.x].keeper, undefined);
  assert.equal(sheetLinesOf(run, ids.x, UNBOUND).length, 1);
  // H6: the terminal ended, then the adoption, at a later pass
  const ended = markOf(run, 'terminal-ended');
  assert.equal(ended.gone, true);
  const keeper = markOf(run, 'keeper');
  assert.ok(keeper.ms > ended.t && ended.t > held.t, `${held.t} < ${ended.t} < ${keeper.ms}`);
  assert.deepEqual([keeper.state.keeper, keeper.state.keeperGen], [ids.y, 1]);
  // H7: the perl lever set before the adoption; the search exits 2; the dismissal pending at the move is held at the
  // adoption's generation, and still is after a turn of Y's that carries the queued answer and not the held key
  const perl = timeline(run, 'perl');
  assert.deepEqual(perl.map((m) => m.fails), [true, false]);
  assert.ok(perl[0].t < keeper.ms);
  assert.deepEqual(keeper.state.held, [run.dismissed]);
  assert.ok(sheetLinesOf(run, ids.y, 'before the move exited 2').length >= 1);
  assert.equal(markOf(run, 'held').seams[run.dismissed], 1);
  assert.ok(markOf(run, 'held').shown.sent.some((s) => s.key === run.dismissed));
  const still = markOf(run, 'still-held');
  assert.ok(still.q1InY > 0);
  assert.deepEqual([canonicalIn(still.carryingHeld), still.seams[run.dismissed]], [[], 1]);
  // perl working again before the seam's retry: the retry clears the hold, and Y's next turn carries it once
  const cleared = markOf(run, 'cleared');
  assert.ok(cleared.ms > perl[1].t && cleared.state.pending.includes(run.dismissed) && cleared.state.held.length === 0);
  onceIn(run, run.answered, ids.y);
  assert.equal(onceIn(run, run.dismissed, ids.y).kind, 'tool.call');
  assert.deepEqual(sheetRecord('sheet-waits', ids.x).pending, []);
  keptBy('sheet-waits', ids.x, ids.y);
});

test('sheet-agent: H8 (N29): q1, sent to the background agent about 1.5 s before ← while it waited on the model, is not delivered by the send: at the cut it goes to the main conversation, never to the agent, and reaches main once; q2, answered under Y\'s address after the adoption, reaches the agent, which goes on in Y, once and only there; the record reads neither delivered before its first landing', () => {
  const run = runOf('sheet-agent');
  const ids = idsOf(run);
  const asked = markOf(run, 'agent-asked').questions;
  assert.deepEqual(asked.map(([id, asker]) => [id, typeof asker?.agentId]), [['q1', 'string'], ['q2', 'string']]);
  const agent = asked[0][1].agentId;
  const agentFile = `-scratch-work/${ids.x}/subagents/agent-${agent}.jsonl`;
  keptBy('sheet-agent', ids.x, ids.y);
  // the precondition, before ←: q1's key recorded, pending for the agent
  const before = markOf(run, 'answered-before');
  const move = markOf(run, 'move');
  assert.ok(before.key === run.before && before.t < move.t);
  assert.deepEqual(before.sheets[ids.x].pending.map((p) => [p.key, p.recipient?.agentId]), [[run.before, agent]]);
  // the state at the move itself: q1 sent to the agent, not taken (the send is not delivery)
  assert.deepEqual(markOf(run, 'before-move').state.pending.map((p) => [p.key, p.recipient?.agentId, p.taken]),
    [[run.before, agent, false]]);
  // the first state that names Y still holds q1 pending
  const keeper = markOf(run, 'keeper');
  assert.ok(keeper.state.pending.includes(run.before));
  // and held at the seam of the adoption's generation
  assert.deepEqual([keeper.state.keeperGen, keeper.state.held.includes(run.before), keeper.state.seams[run.before]], [1, true, 1]);
  // q1, sent before the move: X's module finds the agent cut with no landing of it and gives it to the main
  // conversation (H8's second half), after ← and before the first state that names Y, by the times observed; after
  // the adoption the record holds it for main; it reaches main once, the agent never
  const cut = sheetLinesOf(run, ids.x, `the subagent ${agent} was cut: its transcript holds no landing of 1 sent answer; it goes to the main conversation`);
  assert.equal(cut.length, 1);
  assert.ok(move.t < cut[0].t && cut[0].t < keeper.ms, `${move.t} < ${cut[0].t} < ${keeper.ms}`);
  assert.deepEqual(markOf(run, 'adopted').sheets[ids.x].pending.filter((p) => p.key === run.before).map((p) => p.recipient), ['main']);
  assert.equal(onceIn(run, run.before, ids.y).answered[0], 'q1');
  // q2: once in the agent's transcript (the file under X's folder that Y links), under Y's session id, and nowhere
  // else: the main conversation never gets it (the M2b race, the agent's end settling q2 before its row was read, is gone)
  const q2 = canonical(run, run.after);
  assert.deepEqual(q2.map((d) => [d.file, d.kind, d.session]), [[agentFile, 'user', ids.y]], JSON.stringify(q2));
  // the record never read either delivered before its first landing row
  const state = sheetRecord('sheet-agent', ids.x);
  for (const [id, key] of [['q1', run.before], ['q2', run.after]]) {
    const first = canonical(run, key).map((d) => d.at).sort()[0];
    assert.ok(first && state.closed[id].deliveredAt >= first, `${id}: delivered ${state.closed[id].deliveredAt}, landed ${first}`);
    for (const s of [...run.watches.early, ...run.watches.x]) if (s.delivered?.[key]) assert.ok(s.delivered[key] >= first, key);
  }
  assert.deepEqual([state.pending, state.closed.q1.how, state.closed.q2.how], [[], 'answered', 'answered']);
});

test('sheet-resumed: H9 after an adoption: X resumed takes today\'s tool and makes no record, the record unchanged across the resume; a line put under X\'s address lands in the one record and reaches Y once, the keeper still Y', () => {
  const run = runOf('sheet-resumed');
  const ids = idsOf(run);
  assert.equal(markOf(run, 'terminal-ended').gone, true);
  const resumed = markOf(run, 'x-resumed');
  assert.equal(resumed.choice[0].line, `sheet: today: this conversation's sheet is kept by ${short(ids.y)}`);
  assert.deepEqual(resumed.recordAfter, resumed.recordBefore);
  assert.ok(resumed.recordBefore.incarnation);
  assert.equal(resumed.files.records.filter((sid) => sid === ids.x).length, 1);
  othersAreSpares(run, 'sheet-resumed', ids.x, ids.y);
  keptBy('sheet-resumed', ids.x, ids.y);
  assert.equal(markOf(run, 'answered').door.out.session, ids.x);
  assert.equal(onceIn(run, run.answered, ids.y).kind, 'plugin');
  assert.deepEqual(sheetRecord('sheet-resumed', ids.x).pending, []);
});

test('sheet-resumed-early: H9 before any adoption: with the marker taken away, X resumed takes today\'s tool, the record unchanged across the resume, and delivers nothing; Y stopped, the marker put back adopts nothing; Y adopts when it starts again, and delivers the line once', () => {
  const run = runOf('sheet-resumed-early');
  const ids = idsOf(run);
  assert.deepEqual(timeline(run, 'marker').map((m) => m.present), [true, false, true]);
  const held = leverHeld(run, MARKER_WAIT);
  assert.deepEqual(held.live, { registration: true, markerAbsent: true });
  const resumed = markOf(run, 'x-resumed');
  assert.equal(resumed.choice[0].line, `sheet: today: this conversation moved on to ${short(ids.y)}`);
  assert.deepEqual(resumed.recordAfter, resumed.recordBefore);
  const before = markOf(run, 'answered-before-adoption');
  assert.deepEqual([before.door.out.results[0].state, canonicalIn(before.carryingKey), before.sheets[ids.x].keeper], ['queued', [], undefined]);
  // Y stopped before the marker went back: with no process of Y's running, nothing adopts
  const stopped = markOf(run, 'y-stopped');
  const back = timeline(run, 'marker').at(-1);
  assert.ok(held.t < stopped.t && stopped.t < back.t && !stopped.running);
  const idle = markOf(run, 'marker-back-y-stopped');
  assert.deepEqual([idle.yRuns, idle.sheets[ids.x].keeper], [false, undefined]);
  // Y started again (resumed in a terminal of its own): that start adopts
  const start = timeline(run, 'terminal').find((m) => m.name === 'y');
  assert.deepEqual(start.args, ['--resume', ids.y]);
  const keeper = markOf(run, 'keeper');
  assert.ok(idle.t < start.t && start.t < keeper.ms, `${idle.t} < ${start.t} < ${keeper.ms}`);
  assert.deepEqual([keeper.state.keeper, keeper.state.verdicts[run.answered]], [ids.y, 'applied']);
  const yStart = run.sheetLines['debug-y.log'];
  assert.ok(yStart.sessions.includes(ids.y));
  assert.ok(yStart.lines.some((l) => l.line.startsWith(`sheet: this conversation's sheet, moved here from ${short(ids.x)}, is adopted`)), JSON.stringify(yStart.lines));
  keptBy('sheet-resumed-early', ids.x, ids.y);
  onceIn(run, run.answered, ids.y);
});

test('sheet-wake: H10: a line put under Y with the nudge dropped is delivered by Y\'s own check; one put while Y is stopped is applied and pending at Y\'s start before any route opens, starts no idle turn, and goes once with Y\'s next turn', () => {
  const run = runOf('sheet-wake');
  const ids = idsOf(run);
  const checked = markOf(run, 'checked');
  assert.ok(checked.door.argv.includes('--no-wait'));
  assert.deepEqual(checked.door.out.results, [{ key: run.checked, state: 'queued' }]);
  assert.ok(checked.keyInY > 0 && checked.keyInY < 10000, `${checked.keyInY}`);
  assert.equal(keyLines(run, ids.y, run.checked).length, 1, 'Y\'s module landed it');
  assert.equal(onceIn(run, run.checked, ids.y).kind, 'plugin');
  assert.equal(markOf(run, 'stopped').running, false);
  assert.equal(markOf(run, 'put-while-stopped').door.out.results[0].state, 'queued');
  const restarted = markOf(run, 'restarted');
  const route = timeline(run, 'route').find((m) => m.key === run.stopped);
  assert.ok(markOf(run, 'return').t < restarted.accepted && restarted.accepted < route.t);
  assert.deepEqual([restarted.state.verdicts[run.stopped], restarted.state.pending.includes(run.stopped)], ['applied', true]);
  assert.deepEqual(canonicalIn(markOf(run, 'after-start').carryingKey), [], 'no idle turn took it');
  // and no turn started at all between Y's restart and the route: the stub (the only model) got no request for a
  // conversation in that window, and the first it got after the restart is the route's own prompt
  const turns = run.stub.filter((request) => request.kind === 'main' && request.t > restarted.accepted);
  assert.ok(turns.length >= 1 && turns[0].t > route.t, JSON.stringify(turns.slice(0, 2)));
  assert.ok(turns[0].markers.includes('MKAFTERSTOP'), JSON.stringify(turns[0]));
  // Y's own debug log agrees: after the line put while Y was stopped, one turn starts in Y's process, the route's
  const putAt = sheetRecord('sheet-wake', ids.x).verdicts[run.stopped].at;
  const yTurns = Object.values(run.debugTurns).filter((v) => v.session === ids.y)
    .flatMap((v) => v.turns).filter((t) => / start$/.test(t.line) && t.at > putAt);
  assert.equal(yTurns.length, 1, JSON.stringify(yTurns));
  assert.equal(onceIn(run, run.stopped, ids.y).kind, 'tool.call');
  assert.deepEqual(sheetRecord('sheet-wake', ids.x).pending, []);
});

test('sheet-cleanup: H12: while a daemon of the version before runs, and while a surface that does not read keepers is alive, Y\'s adoption waits; H11: with X gone and its transcript deleted, the sweep, `sheet remove` naming X and a /clear in a resumed X leave the record Y keeps; a /clear in Y closes it', () => {
  const run = runOf('sheet-cleanup');
  const ids = idsOf(run);
  // H12: each lever seen holding (the earlier daemon running and its lock naming it; the registration alive and the
  // marker absent), X's record as at the move, before it was let go
  const old = markOf(run, 'old-daemon');
  assert.deepEqual([old.files['run.lock'].startsWith(`pid ${old.pid} `), old.files['sheet.json']], [true, null]);
  assert.deepEqual(leverHeld(run, 'an earlier sminos daemon runs').live, { daemonRuns: true, lockNamesIt: true });
  assert.deepEqual(leverHeld(run, MARKER_WAIT).live, { registration: true, markerAbsent: true });
  assert.deepEqual(timeline(run, 'marker').map((m) => m.present), [true, false, true]);
  const keeper = markOf(run, 'keeper');
  assert.ok(keeper.ms > timeline(run, 'marker').at(-1).t && keeper.ms > markOf(run, 'old-daemon-stopped').t);
  assert.deepEqual([keeper.state.keeper, keeper.state.keeperGen], [ids.y, 1]);
  // H11: X resumed takes today's tool; its /clear's note names X; the tick leaves the record
  assert.equal(markOf(run, 'terminal-ended').gone, true);
  assert.equal(timeline(run, 'resumed')[0].choice, `sheet: today: this conversation's sheet is kept by ${short(ids.y)}`);
  const xCleared = markOf(run, 'x-cleared');
  // each note's .json (the session it names) paired by its name with its .sheet witness (the record's identity)
  const bound = (notes, sid) => Object.entries(notes).filter(([name, n]) => name.endsWith('.json') && n.session === sid)
    .map(([name]) => notes[name.replace(/\.json$/, '.sheet')]?.witness?.endsWith(`:${run.incarnation.trim()}`));
  assert.deepEqual(bound(xCleared.notes, ids.x), [true], `X's note binds the record: ${JSON.stringify(xCleared.notes)}`);
  assert.deepEqual([xCleared.code, xCleared.sheets[ids.x].keeper], [0, ids.y]);
  assert.deepEqual(xCleared.notesAfterTick, xCleared.notes, 'the tick keeps the note while Y runs');
  // X's transcript deleted, the record's state dated past the sweep's quiet: the tick leaves it, and so does remove
  const gone = markOf(run, 'x-gone');
  assert.deepEqual([gone.transcripts.includes(ids.x), gone.transcripts.includes(ids.y), gone.xRuns], [false, true, false]);
  assert.ok(gone.stateAgeS >= 3600);
  // the delayed removal: the tick takes X's note and leaves the record Y keeps
  assert.deepEqual([markOf(run, 'swept').code, markOf(run, 'swept').sheets[ids.x].keeper, markOf(run, 'swept').notes], [0, ids.y, {}]);
  const removal = markOf(run, 'remove-x');
  assert.equal(removal.code, 2);
  assert.match(removal.out, new RegExp(`kept by ${ids.y}, which runs`));
  assert.equal(removal.sheets[ids.x].keeper, ids.y);
  // a /clear in Y closes it: Y's note names Y, its witness the record's identity; no record, no pointer
  const yCleared = markOf(run, 'y-cleared');
  assert.deepEqual(bound(yCleared.notes, ids.y), [true], `Y's note binds the record: ${JSON.stringify(yCleared.notes)}`);
  assert.deepEqual([yCleared.gone, yCleared.sheets[ids.x], yCleared.files.pointers], [true, undefined, {}]);
  assert.ok(!hasRecord('sheet-cleanup', ids.x) && !exists(`sheet-cleanup/sminos/sheet/.keepers/${ids.y}`));
});

test('sheet-log: H16 as the rig can show it: q1\'s question was written under X\'s writer; Y\'s own question, on the record it keeps, under Y\'s, its src the storage session\'s; q1\'s closing goes to q1\'s project; each event once', () => {
  const run = runOf('sheet-log');
  const ids = idsOf(run);
  const src = (id) => `sheet:${ids.x}:${id}`;
  const of = (kind, id) => run.events.filter((e) => e.kind === kind && e.src === src(id));
  const [q1] = of('question', 'q1');
  assert.ok(q1.file.endsWith(`.${ids.x}.jsonl`), q1.file);
  const [q2] = of('question', 'q2');
  assert.ok(q2.file.endsWith(`.${ids.y}.jsonl`), q2.file);
  const [closing] = of('answered', 'q1');
  assert.equal(closing.file.split('/log/')[0], q1.file.split('/log/')[0], 'the closing goes to q1\'s project');
  const counts = new Map();
  for (const e of run.events) counts.set(`${e.kind} ${e.src}`, (counts.get(`${e.kind} ${e.src}`) ?? 0) + 1);
  assert.ok([...counts.values()].every((n) => n === 1), JSON.stringify([...counts]));
  keptBy('sheet-log', ids.x, ids.y);
});

// H17's record, read through `show --json` under X's address: the fallback naming Y and why; q1 withdrawn with its
// reason; the dismissal accepted before the move and not delivered, naming Y. Both fallback sets hold a dismissal as
// the outcome pending at the move, so they show a pending dismissal reading not delivered, before and after X is
// resumed; an accepted answer reading not delivered is not in them (see the note below).
function fellBack(shown, ids, why, dismissed) {
  assert.deepEqual([shown.fallback.successor, shown.fallback.why, shown.open], [ids.y, why, []]);
  assert.deepEqual([shown.closed.q1.how, shown.closed.q1.reason], ['withdrawn', 'moved']);
  assert.deepEqual(shown.pending.map((p) => [p.key, p.taken, p.notDelivered?.successor]), [[dismissed, false, ids.y]]);
}
// The terminal's `show` of a record that fell back: it names Y, takes no more answers, has nothing open (q1 was
// withdrawn), and lists the dismissal as accepted and not delivered.
function fellBackText({ exit, text }, ids) {
  assert.equal(exit, 0);
  assert.equal(text, `the conversation moved on to ${ids.y}; this sheet takes no more answers\nno open questions\n\n`
    + 'accepted, not delivered (the conversation moved on): q2\n');
}
// A later put under X's address: refused (exit 5), naming Y and why, and nothing appended or changed.
function refusedNaming(run, ids, why) {
  const { door, before, after } = markOf(run, 'refused');
  assert.deepEqual([door.exit, door.out.fallback], [5, { successor: ids.y, why }]);
  assert.match(door.err, new RegExp(`moved on to ${ids.y}`));
  assert.deepEqual(after, before, 'nothing appended or changed');
}

test('sheet-fallback-asked: H17, Y having asked, and an earlier daemon holding the fallback: with an earlier daemon running and the marker taken away the move waits, and once Y asks it is due to fall back and still waits on each; both let go, Y\'s next pass falls back: q1 withdrawn, the dismissal not delivered, in `show` and its JSON, the same after X is resumed; a later put under X refused naming Y, appending nothing', () => {
  const run = runOf('sheet-fallback-asked');
  const ids = idsOf(run);
  assert.deepEqual(timeline(run, 'marker').map((m) => m.present), [true, false, true]);
  // the earlier daemon: running, its lock naming it, no sheet.json; the fallback due and waiting on it until it stops
  const old = markOf(run, 'old-daemon');
  assert.deepEqual([old.files['run.lock'].startsWith(`pid ${old.pid} `), old.files['sheet.json']], [true, null]);
  const daemon = leverHeld(run, 'an earlier sminos daemon runs', 'fallback');
  assert.deepEqual(daemon.live, { daemonRuns: true, lockNamesIt: true });
  assert.deepEqual([daemon.probe.due, daemon.probe.why], ['fallback', 'asked']);
  // the daemon stopped (its lock file stays, held by no one): the next wait Y's probe names is the marker's
  const stopped = markOf(run, 'old-daemon-stopped');
  const held = leverHeld(run, MARKER_WAIT, 'fallback');
  assert.ok(daemon.t < stopped.t && stopped.t < held.t, `${daemon.t} < ${stopped.t} < ${held.t}`);
  assert.deepEqual(held.live, { registration: true, markerAbsent: true });
  assert.deepEqual([held.probe.due, held.probe.why], ['fallback', 'asked']);
  const asked = markOf(run, 'y-asked').probe;
  assert.deepEqual([asked.storage, asked.open], [ids.y, 1]);
  const [fell] = markOf(run, 'fell-back').lines;
  assert.equal(fell.line, `sheet: the sheet of ${short(ids.x)} fell back (asked): 1 withdrawn, 1 not delivered`);
  assert.ok(fell.t > timeline(run, 'marker').at(-1).t);
  fellBack(markOf(run, 'fell-back').shownX, ids, 'asked', run.dismissed);
  fellBackText(markOf(run, 'fell-back').textX, ids);
  // X's terminal ended, then X resumed: today's tool, and the record reads the same, the dismissal still not delivered
  const ended = markOf(run, 'terminal-ended');
  assert.ok(ended.gone && fell.t < ended.t);
  const resumed = markOf(run, 'x-resumed');
  assert.deepEqual(resumed.choice.map((l) => l.line), [`sheet: today: this conversation moved on to ${short(ids.y)}`]);
  assert.deepEqual(resumed.shownX, markOf(run, 'fell-back').shownX, 'the same after X is resumed');
  assert.deepEqual(resumed.textX, markOf(run, 'fell-back').textX);
  refusedNaming(run, ids, 'asked');
  assert.equal(sheetRecord('sheet-fallback-asked', ids.x).keeper, undefined);
  assert.ok(hasRecord('sheet-fallback-asked', ids.y));
  assert.ok(!exists(`sheet-fallback-asked/sminos/sheet/.keepers/${ids.y}`));
  assert.deepEqual(canonical(run, run.dismissed), []);
});

test('sheet-fallback-today: H17, Y having taken today\'s tool: the move due to fall back waits on X\'s module while X lives; X ended, Y\'s next pass falls back; X resumed reads the same, in `show` and its JSON; a later put under X refused naming Y, appending nothing', () => {
  const run = runOf('sheet-fallback-today');
  const ids = idsOf(run);
  assert.equal(markOf(run, 'receipt').fence, false);
  assert.deepEqual([markOf(run, 'surface-stopped').alive, markOf(run, 'surface-stopped').marked], [false, false]);
  const held = leverHeld(run, `an earlier module runs ${short(ids.x)}`, 'fallback');
  assert.deepEqual(held.live, { xRegistered: true, receiptUnfenced: true, noRegistration: true });
  assert.equal(held.probe.why, 'today');
  const today = markOf(run, 'y-today');
  assert.deepEqual(today.choice.map((l) => l.line), ['sheet: today: no surface is alive']);
  assert.deepEqual(today.files.today, [ids.y]);
  const ended = markOf(run, 'terminal-ended');
  assert.ok(ended.gone && held.t < ended.t);
  const [fell] = markOf(run, 'fell-back').lines;
  assert.equal(fell.line, `sheet: the sheet of ${short(ids.x)} fell back (today): 1 withdrawn, 1 not delivered`);
  assert.ok(fell.t > ended.t);
  fellBack(markOf(run, 'fell-back').shownX, ids, 'today', run.dismissed);
  fellBackText(markOf(run, 'fell-back').textX, ids);
  const resumed = markOf(run, 'x-resumed');
  assert.deepEqual(resumed.choice.map((l) => l.line), [`sheet: today: this conversation moved on to ${short(ids.y)}`]);
  assert.deepEqual(resumed.shownX, markOf(run, 'fell-back').shownX, 'the same after X is resumed');
  fellBackText(resumed.textX, ids);
  refusedNaming(run, ids, 'today');
  assert.equal(sheetRecord('sheet-fallback-today', ids.x).keeper, undefined);
  assert.deepEqual(canonical(run, run.dismissed), []);
});

test('sheet-fork: H18: /fork of a session with q1 open: the fork\'s start waits for a row that never comes and starts with an empty record of its own; X\'s record (state, .incarnation, keeper) is as it was through the fork\'s passes', () => {
  const run = runOf('sheet-fork');
  const x = run.old;
  const fork = run.fork;
  assert.ok(fork && fork !== x);
  assert.deepEqual(Object.values(markOf(run, 'forked').jobs), [fork]);
  // the fork's process: its one choice a plain start's, made after MOVE_WAIT_MS from its first line; no move line
  const [proc] = Object.values(run.sheetLines).filter((v) => v.sessions.includes(fork) && !v.sessions.includes(x));
  const choices = proc.lines.filter((l) => l.line.startsWith('sheet: sheet ('));
  assert.deepEqual(choices.map((l) => l.line), ['sheet: sheet (terminal): the surface mawsd is alive and suits']);
  assert.ok(choices[0].t - proc.first >= 3000, `${choices[0].t - proc.first}`);
  assert.ok(proc.lines.every((l) => !/adopted|waits|moved here/.test(l.line)));
  // the fork's own record, empty
  const { record: after, forkRecord } = markOf(run, 'passes-over');
  assert.deepEqual([forkRecord.state.session, forkRecord.state.questions, forkRecord.state.pending], [fork, [], []]);
  // X's record as it was, read whole before /fork and after the passes, and as a watch read it every 20 ms for 70 s
  assert.deepEqual(after, markOf(run, 'fork').record);
  assert.deepEqual([after.state.questions.map((q) => q.id), after.state.keeper], [['q1'], undefined]);
  assert.deepEqual(run.watches.x.map((s) => [s.seq, s.keeper, s.keeperGen]), [[run.watches.x[0].seq, null, null]], 'one state, unchanged');
  assert.deepEqual(run.files.pointers, {});
});

test('sheet-chain: N1: /background typed after the return writes no row in Y; ← in a second terminal that resumed Y (stopped first) writes one naming Z; H19 live: with X\'s transcript gone before Z starts, Z adopts at generation 2; an answer under X\'s, Y\'s and Z\'s address, each door\'s answer naming the address, reaches Z once; Y resumed again is a predecessor', () => {
  const run = runOf('sheet-chain');
  const ids = idsOf(run);
  const z = run.third;
  const { backgroundAfterReturn: one, leftInSecond: two } = run.forms;
  // form 1 stands on an established return: the prompt typed after it landed in Y
  assert.ok(one.holders.includes(ids.y), JSON.stringify(one.holders));
  assert.deepEqual([one.rowsInY, one.registered], [[], true]);
  assert.ok(z && ![ids.x, ids.y].includes(z));
  assert.deepEqual(two.rowsInY, [z]);
  // X's transcript was gone before Z's process began
  const deleted = markOf(run, 'x-transcript-deleted');
  const [zProc] = Object.values(run.sheetLines).filter((v) => v.sessions.includes(z));
  assert.ok(deleted.gone && deleted.t < zProc.first, `${deleted.t} < ${zProc.first}`);
  assert.ok(!transcripts('sheet-chain').includes(ids.x));
  // H19: one record, the latest keeper at generation 2, Y before it
  keptBy('sheet-chain', ids.x, z, 2, [ids.y]);
  assert.equal(sheetLinesOf(run, z, `moved here from ${short(ids.y)}, is adopted: the record of ${short(ids.x)} at generation 2`).length, 1);
  const [first, ...later] = run.receipts;
  assert.deepEqual(run.receipts.map((r) => [r.address, r.session, r.id]), [[ids.x, ids.x, 'q1'], [ids.x, ids.x, 'q2'], [ids.y, ids.y, 'q3'], [z, z, 'q4']]);
  assert.equal(new Set(run.receipts.map((r) => r.key)).size, 4, 'four distinct keys');
  for (const { key, id } of later) assert.deepEqual(onceIn(run, key, z).answered, [id], key);
  // q1's answer reached Y; Z's copy of Y's conversation holds that row, and nothing sent it again
  const q1 = canonical(run, first.key);
  assert.equal(new Set(q1.map((c) => c.uuid)).size, 1);
  assert.deepEqual(q1.map((c) => c.file).sort(), [fileOf(ids.y), fileOf(z)].sort());
  assert.equal(markOf(run, 'answered-in-z').probeY.role, 'predecessor');
  const again = markOf(run, 'y-resumed');
  assert.deepEqual([again.choice[0].line, again.yRecord], [`sheet: today: this conversation's sheet is kept by ${short(z)}`, false]);
  assert.deepEqual(sheetRecord('sheet-chain', ids.x).pending, []);
});

// H20: each row of §T8 (the spec's table of what a mix of an earlier and a later sminos and MAWS does), with the
// evidence that observes each premise: a recording that sets the premise up (a lever standing in for the earlier
// part, seen holding, for the transition it holds), or the staged test that does, or an earlier recording; a row with
// none of them says so (`notVerified`). A premise is never credited from a recording where every part is this
// version's.
const T8 = [
  { row: 'before M2, both sessions', earlier: 'the `sheet` set as recorded at 9296f33e6 under the sminos before C8 (findings-uxwave-940-bg-move.txt, answer 14)' },
  { row: 'before M2 in X\'s process, this version in Y\'s: ← makes both transitions wait while X\'s terminal lives (N8)',
    rig: [{ set: 'sheet-waits', why: (run) => `an earlier module runs ${short(run.old)}`, due: 'adopt' },
      { set: 'sheet-fallback-today', why: (run) => `an earlier module runs ${short(run.old)}`, due: 'fallback' }] },
  { row: 'before M2 in X\'s process, this version in Y\'s: /background, Y adopts at its start',
    notVerified: 'no recording sets an earlier module in X under /background, and no staged test covers /background with one' },
  { row: 'an earlier daemon running: both transitions wait (N9)',
    rig: [{ set: 'sheet-cleanup', why: () => 'an earlier sminos daemon runs', due: 'adopt' },
      { set: 'sheet-fallback-asked', why: () => 'an earlier sminos daemon runs', due: 'fallback' }] },
  { row: 'an earlier MAWS, its surface alive: both transitions wait (N27)',
    rig: [{ set: 'sheet-resumed-early', why: () => MARKER_WAIT, due: 'adopt' }, { set: 'sheet-fallback-asked', why: () => MARKER_WAIT, due: 'fallback' }] },
  { row: 'an earlier MAWS started after a transition, or serving sheets with no registration alive',
    staged: 'logged, not built around (N27); MAWS\'s reader over every record of the version 3 set: src/services/sheet/reader.test.ts (M3)' },
  { row: 'an earlier door (a command configured by hand)',
    staged: 'published with the set by M1 (sheet-contract.gen.py, "what a mix does"); a door configured by hand is outside the rig' },
  { row: 'this version everywhere: the acceptance', acceptance: 'sheet' },
];
test('H20: every row of §T8 names its evidence; each premise a recording sets up holds there, its lever seen holding for that transition', () => {
  for (const entry of T8) assert.ok(entry.rig || entry.staged || entry.earlier || entry.acceptance || entry.notVerified, entry.row);
  for (const { rig } of T8.filter((entry) => entry.rig)) {
    for (const { set, why, due } of rig) leverHeld(runOf(set), why(runOf(set)), due);
  }
  const acceptance = runOf('sheet');
  keptBy('sheet', acceptance.old, acceptance.successor);
});

// Not verified here. These are the parts of the rig's clauses that no set exercises, with the staged tests the spec
// assigns them to, in doperpowers' sminos/tests at the merge the sets ran under (M1 test_sheet_moved.py; M2
// mods/sheet-move.test.ts and sheet-delivery.test.ts). This is a note for the reader, like the findings' "Not on the
// rig": no test here checks it, and none of it counts as the rig's evidence.
//   H4: M2 sheet-move.test.ts "refused as unbound between a reservation and its hop: an idle reservation and a send
//     are each let go, nothing submitted or sent".
//   H6: M1 Adoption.test_each_wait_holds_both_transitions_back.
//   H7: M2 sheet-move.test.ts "a key in a route's row before the row lands, the rest are cleared; the search stops at
//     the row" and "a seam with no transcript is no evidence: nothing is searched or settled"; sheet-delivery.test.ts
//     "a search output cut at its bound counts its whole lines: the newest rows, printed first".
//   H8: M1 Adoption.test_an_answer_queued_for_a_running_subagent_goes_to_it_at_the_adopting_start,
//     TheSeam.test_every_outcome_pending_at_the_change_is_held_for_the_main_conversation; M2b's suite for a sent
//     outcome's landing search.
//   H16: M1 TheProjection.test_after_a_move_src_names_x_the_writer_is_y_and_nothing_is_written_twice,
//     .test_a_projection_x_cut_after_its_append_is_finished_by_y_without_a_second_line,
//     .test_a_projection_paused_before_an_adoption_and_the_keepers_after_it_write_once.
//   H17, an accepted answer (with picks) the fallback leaves not delivered, and the record reading so: M1
//     test_sheet_step.py Replay.test_every_published_fixture_replays, its case `fallback-asked` (page-2601a005, an
//     answer with picks accepted after readAt, and page-2601a004, a subagent's, sent): the real step runs the
//     fallback and the record it writes must equal the published one, where each carries `notDelivered`. It checks
//     the record, not what `show` prints for it.
//   H17, an outcome held reading delivered: M2 sheet-move.test.ts "a fallback found due at a pass: the history before
//     the row is searched for every key, and the event names the keys searched and found with it".
//   H17, a subagent's outcome saying so: M1 TheProbe.test_a_record_that_fell_back and the set's fallback vectors.
//   H17, nothing withdrawn without evidence or with a call only staged: M1 WhatIsDue.test_each_case,
//     .test_a_staged_call_alone_and_an_unapplied_line_alone_are_neither.
//   H18: M2 sheet-move.test.ts "the source is waited for at most 250 ms, then the start is a fork's; a resume looks
//     once, without the wait" and "no probe for a startup or a clear, nor for a fork or a resume with no record near".

// H22: a move where N8, N9 or N27 waits changes nothing until it proceeds: in every lever set X's record was the state
// it was at the move when each lever was let go; and a session never moved (each spare, the fork) keeps a record of
// its own as any start does.
test('H22: X\'s record unchanged while a move waits, in every lever set; a session never moved keeps its own record', () => {
  for (const set of ['sheet-waits', 'sheet-resumed-early', 'sheet-cleanup', 'sheet-fallback-asked', 'sheet-fallback-today']) {
    const run = runOf(set);
    const held = timeline(run, 'lever-held');
    assert.ok(held.length >= 1, set);
    for (const m of held) assert.deepEqual([m.held, m.unchanged, m.state], [true, true, markOf(run, 'before-move').state], set);
  }
  const fork = runOf('sheet-fork');
  assert.equal(markOf(fork, 'passes-over').forkRecord.state.keeper, undefined);
});

// Each watched bridge's GET /status at the run's end: the old bridge of a terminal still running answers ready for X
// (nothing in it says the session moved), as does X resumed in a terminal of its own; a terminal that exited, or was
// ended, answers nothing; the successor's answers ready for Y.
const GONE = new Set(['exit-ctrlc', 'exit-hup', 'slash', 'slash-r2', 'slash-r3', 'sheet-slash', 'others', 'sheet-waits', 'sheet-cleanup']);
// Y stopped with `claude stop` and resumed in a terminal: the bridge watched, the background worker's, is gone
const SUCCESSOR_GONE = new Set(['sheet-cleanup', 'sheet-chain']);
test('every set: each watched bridge\'s /status at the end', () => {
  for (const set of list('').filter((name) => !name.startsWith('.') && name !== 'stream-json-background')) {
    const run = runOf(set);
    const { old, new: successor } = run.statuses;
    if (GONE.has(set)) assert.match(old.status.error, /No such file/, set);
    else assert.deepEqual([old.status.session, old.status.ready, old.status.moved], [run.old, true, undefined], set);
    if (SUCCESSOR_GONE.has(set)) assert.match(successor.status.error, /No such file/, set);
    else if (successor) assert.deepEqual([successor.status.session, successor.status.ready], [run.successor, true], set);
  }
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
