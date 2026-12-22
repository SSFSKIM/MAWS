#!/usr/bin/env node
// The stand-in for the verbs Fleet View's sync runs (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// Test support): a test's `sminos`, named in MAWS_SMINOS_CLI (or launched from a plugin's `bin/sminos`), over files the
// suite writes in the directory FAKE_SMINOS_FLEET names. Every run appends `{ argv }` to `starts.jsonl` as it starts,
// before it reads anything (so a run that never got its input still counts), and `{ argv, home, parent, input }` to its
// `runs.jsonl` once it has its input (`parent`: the parent session's id the run kept, which must be none). M1's verbs
// answer from files and knobs and decide nothing; M4's door keeps a ledger.
//
// - `list --org --json`: `listing.json`, else `[]`.
// - `channel show <id> --json`: `channels/<id>.json` as written, else exit 4 (sminos's word for no such channel).
// - `channel act --set`: `{"v":1,"door":"channel-act","set":<set>,"acts":[…]}` with `door.json`'s `set` and `acts`
//   (set 2 and the six acts where it has none).
// - `channel act`, where `act.json` is written: reads its standard input, and prints `act.json`'s `stdout` (M1's).
// - `channel act` otherwise: the door of set 3 over a ledger (`ledger.json`, by line key). A key it holds answers its
//   first verdict again for the same line and `key-reused` for another, before anything is read. A new line waits at
//   the barrier `hold-before` (while that file exists, having written `at-before` with the line's key), is resolved
//   against `listing.json` as it is then, and is refused, in words naming only the line's ids, where the thread's
//   session (the one local row, not ended, whose `thread` it is) is not the line's; a retire takes that row out of
//   `listing.json`, or is refused in `door.json`'s `refuseRetire` words where set. The verdict is kept, a key the door
//   applied is appended to `applied.jsonl`, and the run waits at `hold-after` (writing `at-after`) before it prints, so a
//   suite can end the daemon between the application and the verdict's arrival. Its verdicts are the pinned set's
//   examples' shapes.
// - `knobs.json`, by verb (`list`, `show`, `set`, `act`): `{ code, stdout, stderr, sleepMs }`, each replacing what the verb
//   would have done; `sleepMs` keeps the process alive that long and prints nothing.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout } from 'node:timers';

const dir = process.env.FAKE_SMINOS_FLEET;
const args = process.argv.slice(2);
const read = (name, fallback) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : fallback);
/** A file written whole or not at all: the suite reads these while a run may write them. */
const write = (name, text) => {
  writeFileSync(join(dir, `${name}.tmp`), text);
  renameSync(join(dir, `${name}.tmp`), join(dir, name));
};
const knobs = JSON.parse(read('knobs.json', '{}'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

appendFileSync(join(dir, 'starts.jsonl'), `${JSON.stringify({ argv: args })}\n`);

const verb =
  args[0] === 'list' ? 'list'
  : args[0] === 'channel' && args[1] === 'show' ? 'show'
  : args[0] === 'channel' && args[1] === 'act' && args.includes('--set') ? 'set'
  : args[0] === 'channel' && args[1] === 'act' ? 'act'
  : 'other';

/** Waits while the barrier file `name` exists, having said where it waits and for which key. */
async function barrier(name, key) {
  if (!existsSync(join(dir, `hold-${name}`))) return;
  write(`at-${name}`, key);
  while (existsSync(join(dir, `hold-${name}`))) await sleep(20);
}

/** The door of set 3 for one line (the header says how). */
async function door(input) {
  const text = input.replace(/\n$/, '');
  let line;
  try {
    line = JSON.parse(text);
  } catch {
    process.exitCode = 2;
    return;
  }
  const { key, act } = line;
  const ledger = JSON.parse(read('ledger.json', '{}'));
  const printed = (verdict) => process.stdout.write(`${JSON.stringify(verdict)}\n`);
  const kept = ledger[key];
  if (kept !== undefined) {
    return void printed(kept.line === text ? kept.verdict : { v: 1, key, act, verdict: 'refused', reason: 'key-reused', words: 'this key was sent before with another line: nothing was applied; a new act takes a new key' });
  }
  await barrier('before', key);
  const verdict = resolve(line);
  ledger[key] = { line: text, verdict };
  write('ledger.json', JSON.stringify(ledger));
  if (verdict.verdict !== 'refused') appendFileSync(join(dir, 'applied.jsonl'), `${key}\n`);
  await barrier('after', key);
  printed(verdict);
}

function resolve(line) {
  const { key, act } = line;
  const head = { v: 1, key, act };
  const request = createHash('sha256').update(key).digest('hex').slice(0, 32);
  if (act === 'pin' || act === 'unpin') return { ...head, verdict: 'applied', channel: line.channel, words: `${line.machine} is in the pool, added by hand` };
  const rows = JSON.parse(read('listing.json', '[]'));
  const index = rows.findIndex((r) => r.local === true && r.thread === line.thread && r.state !== 'retired' && r.state !== 'gone');
  const held = index < 0 ? null : rows[index];
  if (held === null || held.session !== line.session) {
    return { ...head, verdict: 'refused', words: `thread ${String(line.thread).slice(0, 8)} went on in another session since session ${String(line.session).slice(0, 8)}, which the ${act} was asked for: nothing was written` };
  }
  if (act === 'retire') {
    const refuse = JSON.parse(read('door.json', '{}')).refuseRetire;
    if (typeof refuse === 'string') return { ...head, verdict: 'refused', words: refuse };
    rows.splice(index, 1);
    write('listing.json', JSON.stringify(rows));
    return { ...head, verdict: 'applied', words: `retired ${String(held.alias)}` };
  }
  const channel = act === 'create' ? `c0ffee00-0000-8000-8000-${request.slice(0, 12)}` : line.channel;
  return { ...head, verdict: 'applied', channel, request, words: act === 'create' ? `made ${line.name}` : `${act === 'add' ? 'in' : 'out of'} the channel` };
}

async function answer(input) {
  appendFileSync(join(dir, 'runs.jsonl'), `${JSON.stringify({ argv: args, home: process.env.SMINOS_HOME ?? null, parent: process.env.CLAUDE_CODE_SESSION_ID ?? null, input })}\n`);
  const knob = knobs[verb];
  if (knob?.sleepMs) return void setTimeout(() => {}, knob.sleepMs);
  if (knob !== undefined) {
    if (knob.stderr) process.stderr.write(knob.stderr);
    process.stdout.write(knob.stdout ?? '');
    process.exitCode = knob.code ?? 0;
    return;
  }
  switch (verb) {
    case 'list':
      return void process.stdout.write(read('listing.json', '[]'));
    case 'show': {
      const shown = read(join('channels', `${args[2]}.json`), null);
      if (shown === null) {
        process.stderr.write('no such channel\n');
        process.exitCode = 4;
        return;
      }
      return void process.stdout.write(shown);
    }
    case 'set': {
      const door = JSON.parse(read('door.json', '{}'));
      return void process.stdout.write(`${JSON.stringify({ v: 1, door: 'channel-act', set: door.set ?? 2, acts: door.acts ?? ['add', 'remove', 'pin', 'unpin', 'retire', 'create'] })}\n`);
    }
    case 'act': {
      const scripted = read('act.json', null);
      if (scripted !== null) return void process.stdout.write(JSON.parse(scripted).stdout ?? '');
      return door(input);
    }
    default:
      process.exitCode = 2;
  }
}

// The daemon may be gone before a held run prints (a suite's kill): its pipe is then closed, which is no fault here.
process.stdout.on('error', () => {});

if (verb === 'act') {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => (input += chunk));
  process.stdin.on('end', () => void answer(input));
} else void answer(null);
