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
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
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

const [verb, op, flag, session, ...rest] = process.argv.slice(2);
if (verb !== 'sheet' || flag !== '--session' || !session) die(2, 'usage: sminos sheet put|show --session <id>');
const option = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
const judged = option('--keeper') === undefined ? null : { keeper: option('--keeper'), keeperGen: Number(option('--keeper-gen')) };
if (op === 'show') die(3, `no sheet: ${session} has no question sheet on this machine`);
if (op !== 'put') die(2, `usage: sminos sheet put|show --session <id>`);

const input = readFileSync(0, 'utf8');
if (env.FAKE_SMINOS_EXIT) die(Number(env.FAKE_SMINOS_EXIT), `stand-in door: exit ${env.FAKE_SMINOS_EXIT}, as FAKE_SMINOS_EXIT asks`);
if (env.FAKE_SMINOS_BARRIER) while (!existsSync(env.FAKE_SMINOS_BARRIER)) await sleep(20);

const home = env.SMINOS_HOME;
if (!home) die(1, 'stand-in door: no SMINOS_HOME');
const sheet = join(home, 'sheet');
if (!existsSync(sheet)) die(3, `no sheet: ${session} has no question sheet on this machine`);
const readState = (dir) => {
  try {
    return JSON.parse(readFileSync(join(sheet, dir, 'state.json'), 'utf8'));
  } catch {
    return null;
  }
};
// The record the session asked keeps or kept, else its own
const storage =
  readdirSync(sheet, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== session && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(entry.name)) // a record's, never a staged `.next` or a lock
    .map((entry) => entry.name)
    .find((dir) => {
      const state = readState(dir);
      return state !== null && (state.keeper === session || (state.formerKeepers ?? []).includes(session));
    }) ?? session;
const record = join(sheet, storage);
if (readState(storage) === null) die(3, `no sheet: ${session} has no question sheet on this machine`);

const lines = input.split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line));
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

if (env.FAKE_SMINOS_RESULTS) process.stdout.write(readFileSync(env.FAKE_SMINOS_RESULTS, 'utf8'));
else process.stdout.write(`${JSON.stringify({ session, results: stamped.map((line) => ({ key: line.key, state: 'queued' })) })}\n`);

function stage(keys, inboxLength) {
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
  const temporary = join(record, `.state.${process.pid}.json`);
  writeFileSync(temporary, `${JSON.stringify(state, null, 1)}\n`, { mode: 0o600 });
  renameSync(temporary, join(record, 'state.json'));
  rmSync(next, { recursive: true });
}
