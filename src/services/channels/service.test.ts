// The machine's channels service (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, M1's Decisions,
// "The channels service is the board's service in small"; Interfaces, "The machine's side"): its three calls against a
// scripted sminos (test/support/fake-sminos-fleet.mjs), launched from a plugin's `bin/sminos` beside its manifest, with
// a scratch SMINOS_HOME. The door's rules (its token, its set, its exits) are the words service's test's, over the same
// `sminosDoor` (../words/service.test.ts).
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createChannelsService, type ChannelsService } from './service';
import { knownShell } from '../../../test/support/known-shell';

const FAKE = join(__dirname, '..', '..', '..', 'test', 'support', 'fake-sminos-fleet.mjs');
const PARENT = '6d000000-0000-4000-8000-0000000000ee';
const CHANNEL = 'c0ffee00-0000-4000-8000-000000000001';

let root: string;
let files: string;
let command: string;
let service: ChannelsService | null = null;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-channels-'));
  files = join(root, 'files');
  const plugin = join(root, 'plugin');
  command = join(plugin, 'bin', 'sminos');
  for (const where of [join(plugin, 'bin'), join(plugin, '.claude-plugin'), join(files, 'channels'), join(root, 'sminos')]) mkdirSync(where, { recursive: true });
  writeFileSync(command, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  chmodSync(command, 0o755);
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: '1.84.0' }));
});
afterEach(() => {
  service?.stop();
  service = null;
  rmSync(root, { recursive: true, force: true });
});

const runs = (): Array<{ argv: string[]; home: string; parent: string | null; input: string | null }> => {
  try {
    return readFileSync(join(files, 'runs.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as never);
  } catch {
    return [];
  }
};

function make(): ChannelsService {
  service = createChannelsService({
    home: Promise.resolve(join(root, 'sminos')),
    shell: knownShell({ PATH: process.env.PATH ?? '/usr/bin:/bin', FAKE_SMINOS_FLEET: files, CLAUDE_CODE_SESSION_ID: PARENT }),
    env: { MAWS_SMINOS_CLI: command },
    configHome: Promise.resolve(join(root, 'claude')),
    locate: { underTest: true },
  });
  return service;
}

describe('show', () => {
  it('runs `channel show <id> --json` with the scratch home and without the parent session’s variables, and answers what it printed, uninterpreted', async () => {
    const shown = { id: CHANNEL, name: 'work', members: [{ session: 'x' }], future: { anything: 1 } };
    writeFileSync(join(files, 'channels', `${CHANNEL}.json`), JSON.stringify(shown));
    expect(await make().show(CHANNEL)).toEqual({ ok: true, shown });
    expect(runs()).toEqual([{ argv: ['channel', 'show', CHANNEL, '--json'], home: join(root, 'sminos'), parent: null, input: null }]);
  });

  it('runs nothing for an id an argument parser could take for an option', async () => {
    expect(await make().show('--all')).toEqual({ ok: false });
    expect(await make().show('')).toEqual({ ok: false });
    expect(runs()).toEqual([]);
  });
});

describe('act', () => {
  const LINE = JSON.stringify({ v: 1, key: 'k1', act: 'pin', channel: CHANNEL, machine: 'vm-a.test' });
  /** The token `doorSet` answers for the installed sminos, which an admission proved. */
  const TOKEN = 'sminos 1.84.0';

  it('writes the one line to `channel act` on standard input and answers the exit and the output, unread', async () => {
    writeFileSync(join(files, 'act.json'), JSON.stringify({ stdout: 'whatever the door says\n' }));
    expect(await make().act(LINE, TOKEN, () => true)).toEqual({ started: true, timedOut: false, code: 0, stdout: 'whatever the door says\n' });
    expect(runs()).toEqual([{ argv: ['channel', 'act'], home: join(root, 'sminos'), parent: null, input: `${LINE}\n` }]);
  });
});

describe('doorSet', () => {
  it('answers the set and its acts, with the installed sminos’s version as the token', async () => {
    writeFileSync(join(files, 'door.json'), JSON.stringify({ set: 1, acts: ['add', 'remove', 'pin', 'unpin', 'retire', 'create'] }));
    expect(await make().doorSet()).toEqual({ is: 'set', set: 1, acts: ['add', 'remove', 'pin', 'unpin', 'retire', 'create'], token: 'sminos 1.84.0' });
    expect(runs().map((run) => run.argv)).toEqual([['channel', 'act', '--set']]);
  });
});
