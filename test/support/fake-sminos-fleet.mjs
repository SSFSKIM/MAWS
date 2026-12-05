#!/usr/bin/env node
// The stand-in for the verbs Fleet View's sync runs (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// Test support): a test's `sminos`, named in MAWS_SMINOS_CLI (or launched from a plugin's `bin/sminos`), over files the
// suite writes in the directory FAKE_SMINOS_FLEET names. Every run appends `{ argv, home, parent, input }` to its
// `runs.jsonl` (`parent`: the parent session's id the run kept, which must be none). M1's: it answers each verb from
// files and knobs and decides nothing; M4 grows the door's ledger and barriers.
//
// - `list --org --json`: `listing.json`, else `[]`.
// - `channel show <id> --json`: `channels/<id>.json` as written, else exit 4 (sminos's word for no such channel).
// - `channel act --set`: `{"v":1,"door":"channel-act","set":<set>,"acts":[…]}` with `door.json`'s `set` and `acts`
//   (set 2 and the six acts where it has none).
// - `channel act`: reads its standard input, and prints `act.stdout` (none where unset).
// - `knobs.json`, by verb (`list`, `show`, `set`, `act`): `{ code, stdout, stderr, sleepMs }`, each replacing what the verb
//   would have done; `sleepMs` keeps the process alive that long and prints nothing.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout } from 'node:timers';

const dir = process.env.FAKE_SMINOS_FLEET;
const args = process.argv.slice(2);
const read = (name, fallback) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : fallback);
const knobs = JSON.parse(read('knobs.json', '{}'));

const verb =
  args[0] === 'list' ? 'list'
  : args[0] === 'channel' && args[1] === 'show' ? 'show'
  : args[0] === 'channel' && args[1] === 'act' && args.includes('--set') ? 'set'
  : args[0] === 'channel' && args[1] === 'act' ? 'act'
  : 'other';

function answer(input) {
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
    case 'act':
      return void process.stdout.write(JSON.parse(read('act.json', '{}')).stdout ?? '');
    default:
      process.exitCode = 2;
  }
}

if (verb === 'act') {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => (input += chunk));
  process.stdin.on('end', () => answer(input));
} else answer(null);
