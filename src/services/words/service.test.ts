// The machine's words service (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, M4's "The door's client is
// a service of the spine's"): `sminos words act` and its `--set`, against the scripted door (test/support/fake-sminos-cli.mjs)
// launched from a plugin's `bin/sminos` beside its manifest, with a scratch SMINOS_HOME, from a login shell that keeps a
// session's variable. The door's every exit is passed through unread.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWordsService, type WordsService } from './service';

const FAKE = join(__dirname, '..', '..', '..', 'test', 'support', 'fake-sminos-cli.mjs');
const PARENT = '6d000000-0000-4000-8000-0000000000ee';
const KEY = 'd0e50000-0000-4000-8000-000000000001';
const SESSION = '6a1f0c2e-3b4d-4e5f-8a6b-7c8d9e0f1a2b';
const line = (text = 'go on', proof = 'AAAA') => JSON.stringify({ v: 1, key: KEY, act: 'reply', session: SESSION, text, press: { at: '2026-12-04T09:00:12.345Z', proof } });

let root: string;
let command: string;
let service: WordsService | null = null;
let logged: string[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-words-'));
  const plugin = join(root, 'plugin');
  command = join(plugin, 'bin', 'sminos');
  for (const where of [join(plugin, 'bin'), join(plugin, '.claude-plugin'), join(root, 'sminos')]) mkdirSync(where, { recursive: true });
  writeFileSync(command, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  chmodSync(command, 0o755);
  version('1.93.0');
  logged = [];
});
afterEach(() => {
  service?.stop();
  service = null;
  rmSync(root, { recursive: true, force: true });
});

const version = (v: string) => writeFileSync(join(root, 'plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: v }));
const knobs = (k: Record<string, unknown>) => writeFileSync(join(root, 'door.json'), JSON.stringify(k));
const runs = (): Array<{ args: string[]; stdin: string; parent?: string | null }> =>
  existsSync(join(root, 'runs.jsonl'))
    ? readFileSync(join(root, 'runs.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as never)
    : [];

function make(named: string | null = command, timing: { actMs?: number; setMs?: number } = {}): WordsService {
  service = createWordsService({
    home: Promise.resolve(join(root, 'sminos')),
    shell: Promise.resolve({ PATH: process.env.PATH ?? '/usr/bin:/bin', FAKE_SMINOS_LOG: join(root, 'runs.jsonl'), FAKE_SMINOS_DOOR: join(root, 'door.json'), CLAUDE_CODE_SESSION_ID: PARENT }),
    env: named === null ? {} : { MAWS_SMINOS_CLI: named },
    configHome: Promise.resolve(join(root, 'claude')),
    locate: { underTest: true },
    log: (l) => void logged.push(l),
    timing,
  });
  return service;
}

describe('doorSet', () => {
  it('answers the set and its acts, with the installed sminos’s version as the token, and asks once a token', async () => {
    const door = make();
    expect(await door.doorSet()).toEqual({ is: 'set', set: 1, acts: ['reply'], token: 'sminos 1.93.0' });
    expect(await door.doorSet()).toMatchObject({ is: 'set', set: 1 });
    expect(runs().map((r) => r.args)).toEqual([['words', 'act', '--set']]);
    version('1.94.0');
    expect(await door.doorSet()).toMatchObject({ is: 'set', token: 'sminos 1.94.0' });
    expect(runs()).toHaveLength(2);
  });

  it('answers none where no sminos is installed, and where `--set` exits 2 (a sminos with no door); unknown where it fails', async () => {
    expect(await make(null).doorSet()).toEqual({ is: 'none', token: 'not-installed' });
    knobs({ words: 'none' });
    expect(await make().doorSet()).toEqual({ is: 'none', token: 'sminos 1.93.0' });
    knobs({ words: 'fail' });
    expect(await make().doorSet()).toEqual({ is: 'unknown' });
    expect(logged.join('\n')).toContain('`sminos words act --set` answered no set: exit 1');
  });
});

describe('doorSet, telling absence from what could not be read', () => {
  /** The service finding sminos by the plugin registry under the scratch config home, as an installed MAWS does. */
  const byRegistry = (): WordsService => {
    service = createWordsService({
      home: Promise.resolve(join(root, 'sminos')),
      shell: Promise.resolve({ PATH: process.env.PATH ?? '/usr/bin:/bin', FAKE_SMINOS_LOG: join(root, 'runs.jsonl') }),
      env: {},
      configHome: Promise.resolve(join(root, 'claude')),
      locate: { underTest: false, systemRoot: join(root, 'system') },
      log: (l) => void logged.push(l),
    });
    return service;
  };
  const registry = (text: string) => {
    mkdirSync(join(root, 'claude', 'plugins'), { recursive: true });
    writeFileSync(join(root, 'claude', 'plugins', 'installed_plugins.json'), text);
  };

  it('answers none where no registry is there, or one that names no sminos; a wait (unknown) where the registry cannot be read; and the set once it reads', async () => {
    const door = byRegistry();
    expect(await door.doorSet()).toEqual({ is: 'none', token: 'not-installed' });
    registry(JSON.stringify({ version: 2, plugins: {} }));
    expect(await door.doorSet()).toEqual({ is: 'none', token: 'not-installed' });
    registry('{"version": 2, "plugins": '); // torn mid-write
    expect(await door.doorSet()).toEqual({ is: 'unknown' });
    registry(JSON.stringify({ version: 3, plugins: {} })); // a shape this build does not read
    expect(await door.doorSet()).toEqual({ is: 'unknown' });
    expect(runs()).toEqual([]);
    registry(JSON.stringify({ version: 2, plugins: { 'sminos@market': [{ scope: 'user', installPath: join(root, 'plugin') }] } }));
    writeFileSync(join(root, 'claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'sminos@market': true } }));
    expect(await door.doorSet()).toEqual({ is: 'set', set: 1, acts: ['reply'], token: 'sminos 1.93.0' });
  });

  it('answers a wait (unknown) for a command named that is not absolute, or that does not resolve', async () => {
    expect(await make('sminos').doorSet()).toEqual({ is: 'unknown' });
    expect(await make(join(root, 'nowhere', 'sminos')).doorSet()).toEqual({ is: 'unknown' });
    expect(runs()).toEqual([]);
  });

  it('takes a `--set` line naming a set below 1 for no answer: a wait (unknown), never kept', async () => {
    knobs({ wordsSet: '{"v":1,"door":"words","set":0,"acts":["reply"]}\n' });
    const door = make();
    expect(await door.doorSet()).toEqual({ is: 'unknown' });
    knobs({});
    expect(await door.doorSet()).toMatchObject({ is: 'set', set: 1 });
  });
});

describe('act', () => {
  const TOKEN = 'sminos 1.93.0';

  it('writes the one line to `words act` with no session variable set, and answers the exit and the output, unread', async () => {
    const ran = await make().act(line(), TOKEN, () => true);
    expect(ran).toMatchObject({ started: true, timedOut: false, code: 0 });
    const verdict = JSON.parse((ran as { stdout: string }).stdout) as Record<string, unknown>;
    expect(verdict).toMatchObject({ v: 1, key: KEY, act: 'reply', verdict: 'applied', delivery: 'running' });
    expect(runs()).toEqual([{ args: ['words', 'act'], stdin: `${line()}\n`, parent: null }]);
  });

  it('answers the kept verdict for the same line again whatever its `press` holds, and `key-reused` for another line', async () => {
    knobs({ wordsVerdict: { delivery: 'held', hold: 'lane' } });
    const door = make();
    const first = (await door.act(line(), TOKEN, () => true)) as { stdout: string };
    knobs({ wordsVerdict: { delivery: 'waking' } });
    const again = (await door.act(line('go on', 'BBBB'), TOKEN, () => true)) as { stdout: string };
    expect(again.stdout).toBe(first.stdout);
    expect(JSON.parse(first.stdout)).toMatchObject({ verdict: 'applied', delivery: 'held', hold: 'lane' });
    const other = (await door.act(line('other words'), TOKEN, () => true)) as { stdout: string };
    expect(JSON.parse(other.stdout)).toMatchObject({ verdict: 'refused', reason: 'key-reused' });
  });

  it.each([1, 75])('passes exit %i through', async (exit) => {
    knobs({ wordsAct: { exit } });
    expect(await make().act(line(), TOKEN, () => true)).toEqual({ started: true, timedOut: false, code: exit, stdout: '' });
  });

  it('runs nothing at a token that is not the installed sminos’s, nor where the launch look says no, nor once stopped', async () => {
    expect(await make().act(line(), 'sminos 1.92.0', () => true)).toEqual({ started: false });
    let asked = 0;
    expect(await make().act(line(), TOKEN, () => (asked += 1) < 0)).toEqual({ started: false });
    expect(asked).toBe(1);
    const stopped = make();
    stopped.stop();
    expect(await stopped.act(line(), TOKEN, () => true)).toEqual({ started: false });
    expect(await stopped.doorSet()).toEqual({ is: 'unknown' });
    expect(runs()).toEqual([]);
    expect(logged.join('\n')).not.toContain('go on');
  });

  it('answers a timeout, and a run that could not start', async () => {
    // a barrier never written: the run keeps the reply and waits to print until it is ended
    service = createWordsService({
      home: Promise.resolve(join(root, 'sminos')),
      shell: Promise.resolve({ PATH: process.env.PATH ?? '/usr/bin:/bin', FAKE_SMINOS_PRINT_BARRIER: join(root, 'barrier') }),
      env: { MAWS_SMINOS_CLI: command },
      configHome: Promise.resolve(join(root, 'claude')),
      locate: { underTest: true },
      timing: { actMs: 600 },
    });
    expect(await service.act(line(), TOKEN, () => true)).toEqual({ started: true, timedOut: true, code: null, stdout: '' });
    expect(await make(join(root, 'nowhere', 'sminos')).act(line(), 'not-installed', () => true)).toEqual({ started: false });
  });
});
