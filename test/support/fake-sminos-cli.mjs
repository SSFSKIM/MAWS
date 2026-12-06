#!/usr/bin/env node
// The stand-in door (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §E): a test's `sminos`, named in
// MAWS_SMINOS_CLI by unit tests and e2e launches, so that no test reaches an installed sminos. It answers the
// locator's probe (`sheet show`) with exit 3, as the real command does for a session with no sheet. For `sheet put` it
// validates nothing: it appends the inbox lines on standard input to `<SMINOS_HOME>/sheet/<session>/inbox.jsonl` with
// `at` and, for more than one line, one `batch`, and prints `queued` for each. It never applies a line: §4.2's table has
// one implementation, the tool's.
//
// Its knobs, read from its environment (the login shell's, as MAWS runs the command):
// - FAKE_SMINOS_RAN: a file it appends its own path to at every start, so a test can say which executable ran, or none.
// - FAKE_SMINOS_EXIT: a `put` exits with that code and a line on standard error, appending nothing.
// - FAKE_SMINOS_RESULTS: a file a `put` prints, as it is, in place of the `queued` results.
// - FAKE_SMINOS_BARRIER: a `put` waits, before it appends, until that file exists: two windows' Sends are then both in
//   flight, each seen at the barrier, before either is appended.
// - The staged outcome: when `<SMINOS_HOME>/sheet/<session>.next/` exists it holds a fixture's `after` `state.json` and
//   `keys.json`, that fixture's own keys in inbox order. Each inbox line appended takes the place of the next of those
//   keys; once every place is taken, the record's `state.json` is replaced by the staged one, each of the fixture's keys
//   replaced by the key that took its place and `inbox.offset` set to the inbox's real length, and the staging is
//   removed. It replays a fixture's `after`; it computes no verdict.
// - The question sheet's C8 (§T5): the session a `put` names may be a record's keeper or former keeper, found by the
//   record that names it (the real door keeps a pointer); a record that fell back exits 5 with the real door's sentence,
//   and one whose keeper or generation is not what `--keeper` and `--keeper-gen` say exits 6 with the record's pair,
//   checked first, each appending nothing. The result names the session asked.
// - The set's version 4 (the hosted store's H4, docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, "Test
//   support"): `sheet version` prints `{"set": 4}`, and with `--session` what the set's `examples/door/version-session.json`
//   prints for the record the address names (exit 3 for none). A put whose lines all carry `press` appends them to the
//   record's `press.jsonl`, never to the inbox, with the door's `at` (and a `.incarnation` minted first where there is
//   none); one whose lines mix the two, and a press's put on a record that holds no question, no pending outcome and no
//   closed entry, or one naming an image that is no regular file of the record, exit 2 with nothing printed or
//   appended. A press's put prints each key's verdict as the record holds it, `laterVerdicts` first, else `queued`, and
//   its staged outcome is replayed as the inbox's is, `press.offset` set to the press file's length.
// - FAKE_SMINOS_DOOR: a JSON file read at every start where it exists: `version`, `earlier` (exit 2 and nothing
//   printed, as a door of before the set's version 4 answers), `silent` (it never answers) or the set it names; `running`
//   and `startSet`, what `version --session` says of the keeper's process; `put`, `{exit?, stdout?}`: a put exits `exit`
//   with `stdout` printed and nothing appended, or, with `stdout` alone, appends and then prints `stdout` as it is.
// - FAKE_SMINOS_LOG: a file it appends one JSON line to at every run, `{args, stdin}`.
// - FAKE_SMINOS_PRINT_BARRIER: a put waits, after its append and before its print, until that file exists.
// - The words door (the hosted store's H5, docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, "Test
//   support"; the words set's README, pinned in src/shared/message-store/words/): `words act --set` prints the set's
//   line (or FAKE_SMINOS_DOOR's `wordsSet`, as it is), or exits 2 where its `words` is `none` (a sminos with no door) and
//   1 where it is `fail`.
//   `words act` logs `{args, stdin, parent}` to FAKE_SMINOS_LOG (`parent`: the session variable the run kept, which must
//   be none), and exits 3 where it kept one, as the real door refuses a caller that is a session. `wordsAct: {exit,
//   stdout}` prints `stdout` (where given) and exits `exit` (0 where not given) before anything is kept: a lock held (75),
//   no answer (1), or what a door of no set would print. Else each line's key is kept once, in `<SMINOS_HOME>/words/kept.json`
//   with the signed line (the line less `press`) and the verdict: a key held answers its kept verdict for the same
//   signed line, whatever `press` holds, and `key-reused` for another; a new key takes FAKE_SMINOS_DOOR's `wordsVerdict`
//   (`{delivery}`, `{delivery: 'held', hold}`, or `{refused: <words>}`; `running` where none). A run waits at
//   FAKE_SMINOS_PRINT_BARRIER after it keeps and before it prints, so a suite can end the daemon between the two; while it
//   waits there, the file FAKE_SMINOS_DIE names, once written, ends it with nothing printed (exit 137, as a run killed
//   with its daemon), and is removed as it goes.
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout } from 'node:timers';

const env = process.env;
if (env.FAKE_SMINOS_RAN) appendFileSync(env.FAKE_SMINOS_RAN, `${process.argv[1]}\n`);

const die = (code, text) => {
  process.stderr.write(`${text}\n`);
  process.exit(code);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const args = process.argv.slice(2);
const knobs = (() => {
  try {
    return env.FAKE_SMINOS_DOOR ? JSON.parse(readFileSync(env.FAKE_SMINOS_DOOR, 'utf8')) : {};
  } catch {
    return {};
  }
})();
const logRun = (stdin) => {
  if (env.FAKE_SMINOS_LOG) appendFileSync(env.FAKE_SMINOS_LOG, `${JSON.stringify({ args, stdin })}\n`);
};
const home = env.SMINOS_HOME;
const sheet = home ? join(home, 'sheet') : null;
const readState = (dir) => {
  try {
    return JSON.parse(readFileSync(join(sheet, dir, 'state.json'), 'utf8'));
  } catch {
    return null;
  }
};
// The record an address keeps or kept, else its own
const storageOf = (session) =>
  readdirSync(sheet, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== session && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(entry.name)) // a record's, never a staged `.next` or a lock
    .map((entry) => entry.name)
    .find((dir) => {
      const state = readState(dir);
      return state !== null && (state.keeper === session || (state.formerKeepers ?? []).includes(session));
    }) ?? session;

if (args[0] === 'words') await words();

if (args[0] === 'sheet' && args[1] === 'version') {
  logRun('');
  if (knobs.version === 'earlier') die(2, "usage: sminos sheet {put,show} ...\nsminos sheet: error: argument op: invalid choice: 'version'");
  if (knobs.version === 'silent') {
    await sleep(600_000);
    process.exit(1);
  }
  const set = typeof knobs.version === 'number' ? knobs.version : 4;
  if (args.length === 2) {
    process.stdout.write(`${JSON.stringify({ set })}\n`);
    process.exit(0);
  }
  const asked = args[3];
  if (args[2] !== '--session' || !asked || args.length !== 4) die(2, 'usage: sminos sheet version [--session <id>]');
  if (sheet === null || !existsSync(sheet)) die(3, `no sheet: ${asked} has no question sheet on this machine`);
  const storage = storageOf(asked);
  const state = readState(storage);
  if (state === null) die(3, `no sheet: ${asked} has no question sheet on this machine`);
  const keeper = state.keeper ?? state.session;
  process.stdout.write(`${JSON.stringify({ keeper, running: knobs.running === true, session: storage, set, startSet: knobs.startSet === undefined ? set : knobs.startSet })}\n`);
  process.exit(0);
}

const [verb, op, flag, session, ...rest] = args;
if (verb !== 'sheet' || flag !== '--session' || !session) die(2, 'usage: sminos sheet put|show --session <id>');
const option = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
const judged = option('--keeper') === undefined ? null : { keeper: option('--keeper'), keeperGen: Number(option('--keeper-gen')) };
if (op === 'show') {
  logRun('');
  die(3, `no sheet: ${session} has no question sheet on this machine`);
}
if (op !== 'put') die(2, `usage: sminos sheet put|show --session <id>`);

const input = readFileSync(0, 'utf8');
logRun(input);
if (env.FAKE_SMINOS_EXIT) die(Number(env.FAKE_SMINOS_EXIT), `stand-in door: exit ${env.FAKE_SMINOS_EXIT}, as FAKE_SMINOS_EXIT asks`);
if (knobs.put?.exit !== undefined) {
  if (knobs.put.stdout !== undefined) process.stdout.write(knobs.put.stdout);
  die(knobs.put.exit, `stand-in door: exit ${knobs.put.exit}, as FAKE_SMINOS_DOOR asks`);
}
if (env.FAKE_SMINOS_BARRIER) while (!existsSync(env.FAKE_SMINOS_BARRIER)) await sleep(20);

if (!home) die(1, 'stand-in door: no SMINOS_HOME');
if (!existsSync(sheet)) die(3, `no sheet: ${session} has no question sheet on this machine`);
const storage = storageOf(session);
const record = join(sheet, storage);
if (readState(storage) === null) die(3, `no sheet: ${session} has no question sheet on this machine`);

const lines = input.split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line));
const pressed = lines.filter((line) => line.press !== undefined).length;
if (pressed !== 0 && pressed !== lines.length) die(2, "sheet put: a call's lines all carry press, or none does; nothing appended");
const isPress = pressed > 0;
const at = new Date().toISOString();
const batch = lines.length > 1 ? randomUUID().replaceAll('-', '') : undefined;
const stamped = lines.map((line) => ({ ...line, at, ...(batch === undefined ? {} : { batch }) }));

// One writer at a time, as the real door holds the record's lock: the judged pair and the fallback are read, and the
// append and the places it takes are made, under it, so a keeper change between two puts is seen by the later one.
const lock = join(sheet, `${storage}.fake-lock`);
for (;;) {
  try {
    mkdirSync(lock);
    break;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    await sleep(10);
  }
}
let refusal = null;
try {
  const recorded = readState(storage);
  const keeper = recorded?.keeper ?? recorded?.session;
  const keeperGen = recorded?.keeperGen ?? 0;
  if (recorded === null) refusal = { code: 3, message: `no sheet: ${session} has no question sheet on this machine` };
  else if (judged !== null && (judged.keeper !== keeper || judged.keeperGen !== keeperGen)) {
    refusal = { code: 6, out: { session, keeper, keeperGen }, message: `sheet put: ${session}'s sheet is kept by another session now; nothing appended` };
  } else if (recorded.fallback) {
    const { successor, why } = recorded.fallback;
    refusal = { code: 5, out: { session, fallback: { successor, why } }, message: `sheet put: ${session}'s conversation moved on to ${successor}; its sheet takes no more answers` };
  } else if (isPress && !holdsAnything(recorded)) {
    refusal = { code: 2, message: `sheet put: ${session}'s sheet holds no question, no pending outcome and no closed entry; a press is not taken; nothing appended` };
  } else if (isPress && !imagesHeld(stamped)) {
    refusal = { code: 2, message: 'sheet put: an image is not a regular file of the record; nothing appended' };
  } else if (isPress) {
    const incarnation = join(record, '.incarnation');
    if (!existsSync(incarnation)) writeFileSync(incarnation, `${randomBytes(16).toString('hex')}\n`, { mode: 0o600 });
    const file = join(record, 'press.jsonl');
    appendFileSync(file, stamped.map((line) => `${JSON.stringify(line)}\n`).join(''), { mode: 0o600 });
    const inbox = join(record, 'inbox.jsonl');
    stage(stamped.map((line) => line.key), existsSync(inbox) ? statSync(inbox).size : 0, statSync(file).size);
  } else {
    const inbox = join(record, 'inbox.jsonl');
    appendFileSync(inbox, stamped.map((line) => `${JSON.stringify(line)}\n`).join(''), { mode: 0o600 });
    stage(stamped.map((line) => line.key), statSync(inbox).size);
  }
} finally {
  rmdirSync(lock);
}
if (refusal !== null) {
  if (refusal.out) process.stdout.write(`${JSON.stringify(refusal.out)}\n`);
  die(refusal.code, refusal.message);
}
if (env.FAKE_SMINOS_PRINT_BARRIER) while (!existsSync(env.FAKE_SMINOS_PRINT_BARRIER)) await sleep(20);

if (knobs.put?.stdout !== undefined) process.stdout.write(knobs.put.stdout);
else if (env.FAKE_SMINOS_RESULTS) process.stdout.write(readFileSync(env.FAKE_SMINOS_RESULTS, 'utf8'));
else if (isPress) {
  // each key's verdict as the record it appended to holds it now, `laterVerdicts` first, else queued
  const now = readState(storage) ?? {};
  const verdictOf = (key) => (Object.hasOwn(now.laterVerdicts ?? {}, key) ? now.laterVerdicts[key] : Object.hasOwn(now.verdicts ?? {}, key) ? now.verdicts[key] : null);
  const results = stamped.map((line) => {
    const verdict = verdictOf(line.key);
    return verdict === null ? { key: line.key, state: 'queued' } : { ...verdict, key: line.key, state: verdict.verdict };
  });
  process.stdout.write(`${JSON.stringify({ session, results })}\n`);
} else process.stdout.write(`${JSON.stringify({ session, results: stamped.map((line) => ({ key: line.key, state: 'queued' })) })}\n`);

// A press's call is taken only by a record that holds a question, a pending outcome or a closed entry (C10's J14).
function holdsAnything(state) {
  return (state.questions ?? []).length > 0 || (state.pending ?? []).length > 0 || Object.keys(state.closed ?? {}).length > 0;
}

// Each image a press's line names is a regular file of the record, as the door checks before it appends.
function imagesHeld(pressLines) {
  return pressLines.every((line) =>
    (line.images ?? []).every((image) => {
      try {
        return lstatSync(join(record, image)).isFile();
      } catch {
        return false;
      }
    }),
  );
}

function stage(keys, inboxLength, pressLength) {
  const next = join(sheet, `${storage}.next`);
  if (!existsSync(next)) return;
  const fixtureKeys = JSON.parse(readFileSync(join(next, 'keys.json'), 'utf8'));
  const takenPath = join(next, 'taken.json');
  const taken = existsSync(takenPath) ? JSON.parse(readFileSync(takenPath, 'utf8')) : [];
  for (const key of keys) if (taken.length < fixtureKeys.length) taken.push(key);
  writeFileSync(takenPath, JSON.stringify(taken));
  if (taken.length < fixtureKeys.length) return;
  const placed = new Map(fixtureKeys.map((key, i) => [key, taken[i]]));
  const swap = (value) => {
    if (typeof value === 'string') return placed.get(value) ?? value;
    if (Array.isArray(value)) return value.map(swap);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [placed.get(key) ?? key, swap(inner)]));
  };
  const state = swap(JSON.parse(readFileSync(join(next, 'state.json'), 'utf8')));
  state.inbox = { ...state.inbox, offset: inboxLength };
  if (pressLength !== undefined) state.press = { skipped: 0, ...state.press, offset: pressLength };
  const temporary = join(record, `.state.${process.pid}.json`);
  writeFileSync(temporary, `${JSON.stringify(state, null, 1)}\n`, { mode: 0o600 });
  renameSync(temporary, join(record, 'state.json'));
  rmSync(next, { recursive: true });
}

// The words door: one verdict line a line, a key kept once (above, in the knobs' list).
async function words() {
  if (args[1] !== 'act' || args.length > 3 || (args.length === 3 && args[2] !== '--set')) die(2, 'usage: sminos words act [--set]');
  if (args[2] === '--set') {
    logRun('');
    if (knobs.words === 'none') die(2, "usage: sminos ...\nsminos: error: argument verb: invalid choice: 'words'");
    if (knobs.words === 'fail') die(1, 'stand-in door: the set could not be read, as FAKE_SMINOS_DOOR asks');
    process.stdout.write(knobs.wordsSet ?? '{"v":1,"door":"words","set":1,"acts":["reply"]}\n');
    process.exit(0);
  }
  const parent = env.CLAUDE_CODE_SESSION_ID ?? null;
  const input = parent === null ? readFileSync(0, 'utf8') : '';
  if (env.FAKE_SMINOS_LOG) appendFileSync(env.FAKE_SMINOS_LOG, `${JSON.stringify({ args, stdin: input, parent })}\n`);
  if (parent !== null) die(3, 'sminos words act: a session may not run the door; nothing read');
  if (knobs.wordsAct !== undefined) {
    if (knobs.wordsAct.stdout !== undefined) process.stdout.write(knobs.wordsAct.stdout);
    if ((knobs.wordsAct.exit ?? 0) === 0) process.exit(0);
    die(knobs.wordsAct.exit, `stand-in door: exit ${knobs.wordsAct.exit}, as FAKE_SMINOS_DOOR asks`);
  }
  if (!home) die(1, 'stand-in door: no SMINOS_HOME');
  const dir = join(home, 'words');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'kept.json');
  const kept = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const out = [];
  for (const text of input.split('\n').filter((line) => line.trim() !== '')) {
    const signed = JSON.parse(text);
    delete signed.press; // the digest covers the signed line alone
    const held = kept[signed.key];
    if (held !== undefined) {
      out.push(held.signed === JSON.stringify(signed) ? held.verdict : { v: 1, key: signed.key, act: 'reply', verdict: 'refused', reason: 'key-reused', words: 'this key was sent before with another line: nothing was applied; a new act takes a new key' });
      continue;
    }
    const set = knobs.wordsVerdict ?? {};
    const verdict =
      set.refused !== undefined
        ? { v: 1, key: signed.key, act: 'reply', verdict: 'refused', words: set.refused }
        : set.delivery === 'held'
          ? { v: 1, key: signed.key, act: 'reply', verdict: 'applied', delivery: 'held', hold: set.hold ?? 'lane', words: `recorded and held (held:${set.hold ?? 'lane'})` }
          : { v: 1, key: signed.key, act: 'reply', verdict: 'applied', delivery: set.delivery ?? 'running', words: set.delivery === 'waking' ? "recorded: its session is stopped, and is woken for this once this machine's endpoint has passed it" : "recorded: its session runs, and gets this once this machine's endpoint has passed it" };
    kept[signed.key] = { signed: JSON.stringify(signed), verdict };
    out.push(verdict);
  }
  writeFileSync(`${file}.tmp`, JSON.stringify(kept));
  renameSync(`${file}.tmp`, file);
  if (env.FAKE_SMINOS_PRINT_BARRIER) {
    while (!existsSync(env.FAKE_SMINOS_PRINT_BARRIER)) {
      if (env.FAKE_SMINOS_DIE && existsSync(env.FAKE_SMINOS_DIE)) {
        rmSync(env.FAKE_SMINOS_DIE);
        process.exit(137);
      }
      await sleep(20);
    }
  }
  process.stdout.write(out.map((verdict) => `${JSON.stringify(verdict)}\n`).join(''));
  process.exit(0);
}
