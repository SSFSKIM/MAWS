// The machine's channels service (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, M1's Decisions,
// "The channels service is the board's service in small"; Interfaces, "The machine's side"): its three calls against a
// scripted sminos (test/support/fake-sminos-fleet.mjs), launched from a plugin's `bin/sminos` beside its manifest, with
// a scratch SMINOS_HOME. The door's every exit is passed through unread.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createChannelsService, type ChannelsService } from './service';

const FAKE = join(__dirname, '..', '..', '..', 'test', 'support', 'fake-sminos-fleet.mjs');
const PARENT = '6d000000-0000-4000-8000-0000000000ee';
const CHANNEL = 'c0ffee00-0000-4000-8000-000000000001';

let root: string;
let files: string;
let command: string;
let service: ChannelsService | null = null;
let logged: string[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-channels-'));
  files = join(root, 'files');
  const plugin = join(root, 'plugin');
  command = join(plugin, 'bin', 'sminos');
  for (const where of [join(plugin, 'bin'), join(plugin, '.claude-plugin'), join(files, 'channels'), join(root, 'sminos')]) mkdirSync(where, { recursive: true });
  writeFileSync(command, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  chmodSync(command, 0o755);
  version('1.84.0');
  logged = [];
});
afterEach(() => {
  service?.stop();
  service = null;
  rmSync(root, { recursive: true, force: true });
});

const version = (v: string) => writeFileSync(join(root, 'plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: v }));
const knobs = (k: Record<string, unknown>) => writeFileSync(join(files, 'knobs.json'), JSON.stringify(k));
const runs = (): Array<{ argv: string[]; home: string; parent: string | null; input: string | null }> => {
  try {
    return readFileSync(join(files, 'runs.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as never);
  } catch {
    return [];
  }
};

function make(named: string | null = command, timing: { showMs?: number; actMs?: number; setMs?: number } = {}): ChannelsService {
  service = createChannelsService({
    home: Promise.resolve(join(root, 'sminos')),
    shell: Promise.resolve({ PATH: process.env.PATH ?? '/usr/bin:/bin', FAKE_SMINOS_FLEET: files, CLAUDE_CODE_SESSION_ID: PARENT }),
    env: named === null ? {} : { MAWS_SMINOS_CLI: named },
    configHome: Promise.resolve(join(root, 'claude')),
    locate: { underTest: true },
    log: (line) => void logged.push(line),
    timing,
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

  it('answers that it could not be had for an exit, an object it cannot read, a timeout or no command, and logs no word sminos said', async () => {
    expect(await make().show(CHANNEL)).toEqual({ ok: false }); // exit 4: no such channel
    knobs({ show: { stdout: '[1]' } });
    expect(await make().show(CHANNEL)).toEqual({ ok: false });
    knobs({ show: { stdout: 'not json' } });
    expect(await make().show(CHANNEL)).toEqual({ ok: false });
    knobs({ show: { sleepMs: 5_000 } });
    expect(await make(command, { showMs: 300 }).show(CHANNEL)).toEqual({ ok: false });
    expect(await make(null).show(CHANNEL)).toEqual({ ok: false });
    expect(logged.join('\n')).not.toMatch(/no such channel|not json|\[1\]/);
    expect(logged.some((line) => line.includes('exit 4'))).toBe(true);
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

  it.each([1, 2, 3, 75])('passes exit %i through with its output', async (code) => {
    knobs({ act: { code, stdout: `said ${code}` } });
    expect(await make().act(LINE, TOKEN, () => true)).toEqual({ started: true, timedOut: false, code, stdout: `said ${code}` });
  });

  it('answers a timeout, and a run that could not start', async () => {
    knobs({ act: { sleepMs: 5_000 } });
    expect(await make(command, { actMs: 300 }).act(LINE, TOKEN, () => true)).toEqual({ started: true, timedOut: true, code: null, stdout: '' });
    expect(await make(null).act(LINE, TOKEN, () => true)).toEqual({ started: false });
    expect(await make(join(root, 'nowhere', 'sminos')).act(LINE, TOKEN, () => true)).toEqual({ started: false });
  });
});

describe('act at the door its admission proved (M3)', () => {
  const LINE = JSON.stringify({ v: 1, key: 'k1', act: 'add', channel: CHANNEL, thread: '7d000000-0000-4000-8000-000000000001', session: '5e550000-0000-4000-8000-000000000001' });

  it('runs nothing where the installed sminos changed since its set was read: a rollback to set 2 is not the door of set 3', async () => {
    writeFileSync(join(files, 'door.json'), JSON.stringify({ set: 3, acts: ['add', 'remove', 'pin', 'unpin', 'retire', 'create'] }));
    const door = make();
    const proved = await door.doorSet();
    expect(proved).toMatchObject({ is: 'set', set: 3, token: 'sminos 1.84.0' });
    version('1.83.0'); // rolled back between the judgment and the run
    writeFileSync(join(files, 'door.json'), JSON.stringify({ set: 2, acts: ['add', 'remove', 'pin', 'unpin', 'retire', 'create'] }));
    expect(await door.act(LINE, (proved as { token: string }).token, () => true)).toEqual({ started: false });
    expect(runs().map((run) => run.argv)).toEqual([['channel', 'act', '--set']]);
    // and the door read again is the one that runs
    const again = await door.doorSet();
    expect(again).toMatchObject({ is: 'set', set: 2, token: 'sminos 1.83.0' });
    writeFileSync(join(files, 'act.json'), JSON.stringify({ stdout: 'ran\n' }));
    expect(await door.act(LINE, (again as { token: string }).token, () => true)).toEqual({ started: true, timedOut: false, code: 0, stdout: 'ran\n' });
  });

  it('runs nothing where the caller’s launch look, asked once the command is found, says no (MAWS #1074)', async () => {
    writeFileSync(join(files, 'door.json'), JSON.stringify({ set: 3, acts: ['add', 'remove', 'pin', 'unpin', 'retire', 'create'] }));
    const door = make();
    const { token } = (await door.doorSet()) as { token: string };
    let asked = 0;
    expect(await door.act(LINE, token, () => (asked += 1) < 0)).toEqual({ started: false });
    expect(asked).toBe(1);
    expect(runs().map((run) => run.argv)).toEqual([['channel', 'act', '--set']]);
  });

  it('runs nothing for a token no installed door has', async () => {
    expect(await make().act(LINE, 'not-installed', () => true)).toEqual({ started: false });
    expect(await make(null).act(LINE, 'not-installed', () => true)).toEqual({ started: false });
    expect(runs()).toEqual([]);
  });
});

describe('doorSet', () => {
  it('answers the set and its acts, with the installed sminos’s version as the token', async () => {
    writeFileSync(join(files, 'door.json'), JSON.stringify({ set: 1, acts: ['add', 'remove', 'pin', 'unpin', 'retire', 'create'] }));
    expect(await make().doorSet()).toEqual({ is: 'set', set: 1, acts: ['add', 'remove', 'pin', 'unpin', 'retire', 'create'], token: 'sminos 1.84.0' });
    expect(runs().map((run) => run.argv)).toEqual([['channel', 'act', '--set']]);
  });

  it('asks the door once a token: the same sminos answers again without a run, a changed one is asked', async () => {
    const door = make();
    expect(await door.doorSet()).toMatchObject({ is: 'set', set: 2 });
    expect(await door.doorSet()).toMatchObject({ is: 'set', set: 2 });
    expect(runs()).toHaveLength(1);
    version('1.85.0');
    writeFileSync(join(files, 'door.json'), JSON.stringify({ set: 3, acts: ['add'] }));
    expect(await door.doorSet()).toEqual({ is: 'set', set: 3, acts: ['add'], token: 'sminos 1.85.0' });
    expect(runs()).toHaveLength(2);
  });

  it('answers none where no sminos is installed, and where `--set` exits 2', async () => {
    expect(await make(null).doorSet()).toEqual({ is: 'none', token: 'not-installed' });
    knobs({ set: { code: 2, stderr: 'invalid choice' } });
    expect(await make().doorSet()).toEqual({ is: 'none', token: 'sminos 1.84.0' });
  });

  it('answers a wait (unknown), not none, where the plugin registry cannot be read; none where it reads and names no sminos', async () => {
    service = createChannelsService({
      home: Promise.resolve(join(root, 'sminos')),
      shell: Promise.resolve({ PATH: process.env.PATH ?? '/usr/bin:/bin', FAKE_SMINOS_FLEET: files }),
      env: {},
      configHome: Promise.resolve(join(root, 'claude')),
      locate: { underTest: false, systemRoot: join(root, 'system') },
      log: (line) => void logged.push(line),
    });
    const registry = (text: string) => {
      mkdirSync(join(root, 'claude', 'plugins'), { recursive: true });
      writeFileSync(join(root, 'claude', 'plugins', 'installed_plugins.json'), text);
    };
    registry('{"version": 2, "plugins": '); // torn mid-write, as a plugin update leaves it for a moment
    expect(await service.doorSet()).toEqual({ is: 'unknown' });
    registry(JSON.stringify({ version: 2, plugins: {} }));
    expect(await service.doorSet()).toEqual({ is: 'none', token: 'not-installed' });
    expect(runs()).toEqual([]);
  });

  it('answers unknown for any other exit, an answer it cannot read (one with no `v`, or another `v`, among them), and a timeout; none of them is kept', async () => {
    const door = make(command, { setMs: 300 });
    for (const knob of [{ code: 1 }, { code: 75 }, { stdout: '{"v":1,"door":"channel-act","set":"2","acts":[]}' }, { stdout: '{"v":1,"door":"other","set":2,"acts":[]}' }, { stdout: '{"door":"channel-act","set":2,"acts":["add"]}' }, { stdout: '{"v":2,"door":"channel-act","set":2,"acts":["add"]}' }, { stdout: 'no' }, { sleepMs: 5_000 }]) {
      knobs({ set: knob });
      expect(await door.doorSet()).toEqual({ is: 'unknown' });
    }
    expect(runs()).toHaveLength(8); // each asked again: none was kept
  });

  it('marks a sminos whose manifest does not read by its command’s file, which an update moves', async () => {
    rmSync(join(root, 'plugin', '.claude-plugin', 'plugin.json'));
    const door = make();
    const first = await door.doorSet();
    expect(first).toMatchObject({ is: 'set', set: 2 });
    const token = (first as { token: string }).token;
    expect(token).not.toContain('1.84.0');
    utimesSync(command, new Date(), new Date(Date.now() + 60_000));
    const second = await door.doorSet();
    expect((second as { token: string }).token).not.toBe(token);
    expect(runs()).toHaveLength(2);
  });
});

describe('stop', () => {
  it('runs nothing once stopped', async () => {
    const stopped = make();
    stopped.stop();
    expect(await stopped.show(CHANNEL)).toEqual({ ok: false });
    expect(await stopped.act('{}', 'sminos 1.84.0', () => true)).toEqual({ started: false });
    expect(await stopped.doorSet()).toEqual({ is: 'unknown' });
    expect(runs()).toEqual([]);
  });
});
