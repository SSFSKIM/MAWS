import { mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ItemSchema } from '@shared/customized/act';
import { REPLACED_FOLDER } from '@shared/customized/act-files';
import type { SettingsItem } from '@shared/customized/act-settings';
import { applySettings, type SettingsDeps } from './apply-settings';
import { Moved, swap } from './file-swap';
import { put } from './settings-file';
import { lookAt } from './look';

const key = 'e'.repeat(64);

let root: string, home: string, folder: string, file: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'maws-settings-')));
  home = join(root, 'home');
  folder = join(home, '.claude');
  file = join(folder, 'settings.json');
  await mkdir(folder, { recursive: true });
});
afterEach(() => rm(root, { recursive: true, force: true }));
const captureEnv = async () => ({ HOME: home });
const look = async () => (await lookAt({ key, programs: [] }, { captureEnv, platform: 'linux', plugins: async () => [], manifests: async () => [], marketplaces: async () => [] })).settings;
const act = (item: SettingsItem, deps: Partial<SettingsDeps> = {}, bundle?: string) =>
  applySettings({ key, folder }, ItemSchema.parse(item) as SettingsItem, bundle, { captureEnv, platform: 'linux', ...deps }, () => false);
const contents = () => readFile(file, 'utf8');
const kept = async () => {
  const place = REPLACED_FOLDER.replace('~', home);
  const all = await readdir(place, { recursive: true, withFileTypes: true });
  return Promise.all(all.filter((each) => each.isFile()).map((each) => readFile(join(each.parentPath, each.name), 'utf8')));
};

it('edits only the chosen value, keeping spelling, quoting, nesting and bytes around it', async () => {
  const before = String.raw` { "env" : {"A.B" : "before",  "B": "keep" }, "n": 1.2300e+4, "other":[true, {"x":"\u0041"}] }` + '\r\n';
  await writeFile(file, before);
  const was = (await look()).variables[0]!.mark;
  const item = { do: 'variable-put', id: 'A.B', was, json: '"PLANTED"' } as const;
  expect(await act(item)).toEqual({ is: 'done', kept: 'folder' });
  expect(await contents()).toBe(before.replace('before', 'PLANTED'));
  expect(await kept()).toContain(before);
  expect(await act(item)).toEqual({ is: 'already' });
  await writeFile(file, before.replace('before', 'somebody'));
  expect(await act(item)).toEqual({ is: 'changed' });
  expect(await contents()).toContain('somebody');
});

it('makes parents, adds and removes just one list entry and one hook from a group', async () => {
  const id = 'sandbox.network.allowedDomains';
  expect(await act({ do: 'entry-add', id, was: 'absent', json: '"example.org"' })).toMatchObject({ is: 'done' });
  expect(JSON.parse(await contents())).toEqual({ sandbox: { network: { allowedDomains: ['example.org'] } } });
  const was = (await look()).entries[0]!.mark;
  await writeFile(file, '{"sandbox":{"network":{"allowedDomains":["x","example.org","y"]}}}');
  expect(await act({ do: 'entry-remove', id, was })).toMatchObject({ is: 'done' });
  expect(await contents()).toBe('{"sandbox":{"network":{"allowedDomains":["x","y"]}}}');
  await writeFile(file, '{"hooks":{"Stop":[{"matcher":"A","hooks":[{"command":"a"}, { "command": "b" }]}]}}');
  const [first, second] = (await look()).runs;
  expect(await act({ do: 'run-remove', id: 'hooks', on: 'Stop', was: first!.mark })).toMatchObject({ is: 'done' });
  expect(await contents()).toContain('"hooks":[{ "command": "b" }]');
  expect(await act({ do: 'run-remove', id: 'hooks', on: 'Stop', was: second!.mark })).toMatchObject({ is: 'done' });
  expect(JSON.parse(await contents())).toEqual({ hooks: { Stop: [] } });
});

it('refuses invalid, ambiguous, or unsafe files instead of repairing them', async () => {
  const item = { do: 'variable-put', id: 'A', was: 'absent', json: '"x"' } as const;
  for (const invalid of ['{', '[]', 'null', '{"n":1,}', '{"env":[]}', '{"env":{"x":true,"x":false}}']) {
    await writeFile(file, invalid);
    expect(await act(item)).toEqual({ is: 'refused', why: 'invalid' });
    expect(await contents()).toBe(invalid);
  }
  await rm(file);
  await writeFile(join(root, 'elsewhere'), '{}');
  await symlink(join(root, 'elsewhere'), file);
  expect(await act(item)).toEqual({ is: 'refused', why: 'elsewhere' });
  expect(await contents()).toBe('{}');
});

it('uses the keys this Claude Code takes, reads back even a zero-exit refusal, and never passes a hidden value', async () => {
  const lines: string[] = [];
  const config: NonNullable<SettingsDeps['config']> = async (line, _cwd, before, stage) => {
    await before();
    lines.push(line);
    if (line === '/config') return 'Usage: /config key=value [key=value ...]\n  theme=auto|dark|light\n  autoCompact=true|false\n  gitignore=true|false';
    if (line === '/config theme=dark') return 'PLANTED refused';
    if (line === '/config gitignore=false') await writeFile(join(home, '.claude.json'), '{"respectGitignore":false}');
    else await writeFile(join(stage!, 'settings.json'), '{"autoCompactEnabled":true}');
    return 'Set a choice';
  };
  const set = (id: string, value: unknown) => act({ do: 'setting-put', id, json: JSON.stringify(value), was: 'absent' }, { config });
  expect(await set('theme', 'dark')).toEqual({ is: 'refused', why: 'claude' });
  expect(await set('copyOnSelect', true)).toEqual({ is: 'refused', why: 'unknown-setting' });
  expect(await set('respectGitignore', false)).toEqual({ is: 'done' });
  expect(await set('autoCompactEnabled', true)).toMatchObject({ is: 'done' });
  expect(await set('theme', 'sk-PLANTED123456789')).toMatchObject({ is: 'refused' });
  expect(lines.filter((s) => s !== '/config')).toEqual(['/config theme=dark', '/config gitignore=false', '/config autoCompact=true']);
  expect(JSON.parse(await contents())).toEqual({ autoCompactEnabled: true });
});

it('checks what is there again when Claude Code has waited for its turn', async () => {
  const config: NonNullable<SettingsDeps['config']> = async (line, _cwd, before) => {
    if (line === '/config') return '  theme=dark|light';
    await writeFile(file, '{"theme":"auto"}');
    await before();
    throw new Error('must not start');
  };
  expect(await act({ do: 'setting-put', id: 'theme', json: '"dark"', was: 'absent' }, { config })).toEqual({ is: 'changed' });
  expect(await contents()).toBe('{"theme":"auto"}');
});

it('places only the script named by the command before adding its matcher and rechecks both marks', async () => {
  const body = 'echo ok';
  const path = 'hooks/notify.sh';
  const bundle = join(root, 'bundle');
  await writeFile(bundle, body);
  const item = { do: 'run-put', id: 'hooks', was: 'absent', on: 'Stop', source: '/other/.claude', home: '/other',
    json: JSON.stringify({ when: { matcher: 'Bash' }, handler: { type: 'command', command: 'sh /other/.claude/hooks/notify.sh' } }),
    script: { path, was: 'absent', size: body.length, program: false }, bundle: { sha256: 'a'.repeat(64), from: 0 } } as const;
  expect(await act({ ...item, script: { ...item.script, path: 'hooks/wrong' } }, {}, bundle)).toEqual({ is: 'refused', why: 'elsewhere' });
  expect(await act(item, {}, bundle)).toMatchObject({ is: 'done' });
  expect(JSON.parse(await contents())).toEqual({ hooks: { Stop: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'sh ' + join(folder, path) }] }] } });
  expect(await readFile(join(folder, path), 'utf8')).toBe(body);
  const hook = (await look()).runs[0]!;
  await writeFile(join(folder, path), 'echo another');
  expect(await act({ ...item, was: hook.mark, script: { ...item.script, was: hook.file!.mark } }, {}, bundle)).toEqual({ is: 'changed' });
  expect(await readFile(join(folder, path), 'utf8')).toBe('echo another');
});

it('rechecks the chosen script even when the same bytes were already there', async () => {
  await mkdir(join(folder, 'hooks'));
  const path = 'hooks/notify.sh';
  await writeFile(join(folder, path), 'echo somebody');
  expect(await act({ do: 'run-put', id: 'statusLine', on: null, was: 'absent',
    json: JSON.stringify({ type: 'command', command: 'sh ~/.claude/hooks/notify.sh' }),
    uses: { path, was: 'a'.repeat(22) } })).toEqual({ is: 'changed' });
  expect(await readdir(folder)).toEqual(['hooks']);
});

it('never replaces the competing writer, including after every preparation, and stops retrying', async () => {
  await writeFile(file, '{}');
  let writes = 0;
  const result = await put({ where: { home, folder, platform: 'linux' }, key, stopped: () => false }, 'settings.json', 1024,
    () => ({ bytes: Buffer.from('{"mine":true}') }), async () => {
      await writeFile(file + '.tmp', JSON.stringify({ theirs: ++writes }));
      await rename(file + '.tmp', file);
    });
  expect(result).toEqual({ is: 'refused', why: 'restless' });
  expect(writes).toBeGreaterThan(1);
  expect(JSON.parse(await contents())).toEqual({ theirs: writes });
  expect(await readdir(folder)).toEqual(['settings.json']);
});

it('never publishes over a rename in the gap, nor rolls back over it after a failed link', async () => {
  await writeFile(file, '{"old":1}');
  await writeFile(file + '.other', '{"new":2}');
  await expect(swap({
    root: folder, where: { home, platform: 'linux' }, place: file, old: true, kind: 'file',
    prepare: async (path) => writeFile(path, '{"mine":3}'), again: async () => {}, halt: () => {},
    matches: async (taken) => {
      expect(await readFile(taken, 'utf8')).toBe('{"old":1}');
      await rename(file + '.other', file);
      return true;
    },
  })).rejects.toBeInstanceOf(Moved);
  expect(await contents()).toBe('{"new":2}');
  expect(await kept()).toContain('{"old":1}');
});

it('leaves a changed script and its command alone if their destination names alias each other', async () => {
  await mkdir(join(folder, 'hooks'));
  const path = 'hooks/settings';
  await writeFile(join(folder, path), '{}');
  await symlink(join(folder, path), file);
  const bundle = join(root, 'bundle');
  await writeFile(bundle, 'echo ok');
  expect(await act({ do: 'run-put', id: 'statusLine', on: null, was: 'absent',
    json: JSON.stringify({ command: 'sh ~/.claude/hooks/settings' }),
    script: { path, was: (await lookAt({ key, programs: [], scripts: [path] }, { captureEnv, plugins: async () => [], marketplaces: async () => [], manifests: async () => [] })).scripts![0]!.file!.mark, size: 7, program: false },
    bundle: { sha256: 'a'.repeat(64), from: 0 } }, {}, bundle)).toMatchObject({ is: 'refused', why: 'alias' });
  expect(await contents()).toBe('{}');
});

it('keeps writes through an already open descriptor, and an independent after-image when a later save truncates ours', async () => {
  await writeFile(file, '{}');
  const editor = await open(file, 'r+');
  try {
    expect(await act({ do: 'variable-put', id: 'PROJECT', was: 'absent', json: '"maps"' })).toMatchObject({ is: 'done' });
    await editor.writeFile('{"editor":1}');
    await writeFile(file, '{"another":2}');
    const all = (await kept()).map((text) => JSON.parse(text));
    expect(all).toContainEqual({ editor: 1 });
    expect(all).toContainEqual({ env: { PROJECT: 'maps' } });
    expect(await contents()).toBe('{"another":2}');
  } finally { await editor.close(); }
});

// The other writer replaces by rename, without taking any lock of ours. Even when the winner
// replaces the loser's version whole, each side's exact bytes must still be recoverable.
it('races an independent writer repeatedly without losing either version', async () => {
  for (let round = 0; round < 20; round++) {
    const before = '{"old":' + round + '}';
    const theirs = '{"their":' + round + '}';
    const mine = { do: 'setting-put', id: 'mine', json: String(round), was: 'absent' } as const;
    await writeFile(file, before);
    await writeFile(file + '.other', theirs);
    const [end] = await Promise.all([act(mine), (async () => {
      await new Promise((resolve) => setTimeout(resolve, round % 7));
      await rename(file + '.other', file);
    })()]);
    expect(['done', 'changed', 'unknown']).toContain(end.is);
    const all = [await contents(), ...await kept()].map((text) => JSON.parse(text) as Record<string, number>);
    expect(all.some((v) => v.their === round)).toBe(true);
    expect(all.some((v) => v.mine === round)).toBe(true);
  }
});
