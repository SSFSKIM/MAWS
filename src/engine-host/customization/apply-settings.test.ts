import { spawnSync } from 'node:child_process';
import { buildSync } from 'esbuild';
import { statSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ItemSchema } from '@shared/customized/act';
import { REPLACED_FOLDER } from '@shared/customized/act-files';
import type { SettingsItem } from '@shared/customized/act-settings';
import { applySettings, type SettingsDeps } from './apply-settings';
import { Moved, recover, swap } from './file-swap';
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

it('checks the live name again after comparing the linked inode', async () => {
  await writeFile(file, '{"old":1}');
  await writeFile(file + '.other', '{"new":2}');
  await expect(swap({
    root: folder, where: { home, platform: 'linux' }, place: file, old: true, kind: 'file',
    prepare: async (path) => writeFile(path, '{"mine":3}'), again: async () => {}, halt: () => {},
    matches: async (taken) => {
      expect(await contents()).toBe('{"old":1}');
      expect(await readFile(taken, 'utf8')).toBe('{"old":1}');
      await rename(file + '.other', file);
      return true;
    },
  })).rejects.toBeInstanceOf(Moved);
  expect(await contents()).toBe('{"new":2}');
  await recover(folder, { home, platform: 'linux' });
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

it('keeps an open handle’s late write, tells of it, and never puts a second copy of ours in the Trash', async () => {
  await writeFile(file, '{}');
  const editor = await open(file, 'r+');
  let compared = false;
  try {
    const stopped = () => {
      if (statSync(file).nlink > 1) { // Stop is read again after the final comparison
        compared = true;
        writeFileSync(editor.fd, '{"editor":1}');
      }
      return false;
    };
    const result = await put({ where: { home, folder, platform: 'linux' }, key, stopped }, 'settings.json', 1024,
      () => ({ bytes: Buffer.from('{"mine":1}') }));
    expect(compared).toBe(true);
    expect(result).toEqual({ is: 'changed', part: true, kept: 'folder' });
    expect(await kept()).toEqual(['{"editor":1}']);
    expect(await contents()).toBe('{"mine":1}');
  } finally { await editor.close(); }
});

// A child exits without finally or recovery, at each side of the publication.
// A fresh reader must always see the deny rule under the original name.
it('leaves the old or new settings standing after a crash at every step', async () => {
  const module = join(root, 'swap.cjs');
  buildSync({ entryPoints: [join(__dirname, 'file-swap.ts')], bundle: true, platform: 'node', format: 'cjs',
    outfile: module, alias: { '@shared': join(__dirname, '../../shared') }, logLevel: 'silent' });
  const old = '{"permissions":{"deny":["Edit"]}}';
  const next = '{"permissions":{"deny":["Edit"]},"mine":true}';
  const writer = `
    const [mod, home, step, next] = process.argv.slice(1);
    const { swap } = require(mod);
    const { writeFile } = require('node:fs/promises');
    const root = home + '/.claude', place = root + '/settings.json';
    const crash = name => { if (name === step) process.exit(42); };
    let linked = false;
    swap({ root, where: { home, platform: 'linux' }, place, old: true, kind: 'file',
      prepare: async path => { await writeFile(path, next); crash('prepared'); },
      again: async () => crash('checked'),
      matches: async () => { crash(linked ? 'published' : 'linked'); linked = true; return true; },
      halt: () => { if (linked) crash('last check'); },
      save: async () => { crash('keeping'); return 'folder'; },
    }).then(() => process.exit(1)).catch(e => { console.error(e); process.exit(2); });
  `;
  for (const step of ['prepared', 'checked', 'linked', 'last check', 'published', 'keeping']) {
    await writeFile(file, old);
    const child = spawnSync(process.execPath, ['-e', writer, module, home, step, next], { encoding: 'utf8', timeout: 10_000 });
    expect(child.status, step + ': ' + child.stderr).toBe(42);
    const expected = step === 'published' || step === 'keeping' ? next : old;
    expect(await contents(), step).toBe(expected);
    await recover(folder, { home, platform: 'linux' });
    expect(await contents(), step).toBe(expected);
  }
});

// One open inode and two independent writers. A write before the comparison is
// folded in; a write through the displaced inode survives in the kept file.
it('races an editor repeatedly and folds in or keeps its edit', async () => {
  for (let round = 10; round < 30; round++) {
    await writeFile(file, '{"their":99}');
    const editor = await open(file, 'r+');
    try {
      const mine = { do: 'setting-put', id: 'mine', json: String(round), was: 'absent' } as const;
      const [end] = await Promise.all([act(mine), (async () => {
        await new Promise((resolve) => setTimeout(resolve, round % 12));
        await editor.write(String(round), 9, 'utf8');
      })()]);
      expect(['done', 'changed']).toContain(end.is);
      const live = JSON.parse(await contents()) as { mine: number; their: number };
      expect(live.mine).toBe(round);
      const all = [live, ...((await kept()).map((text) => JSON.parse(text) as { their: number }))];
      expect(all.some((v) => v.their === round)).toBe(true);
    } finally { await editor.close(); }
  }
});

it('withholds a pending settings file through its link, not the rest of the look', async () => {
  const place = join(home, 'personal.json');
  await writeFile(place, '{"env":{"A":"one"}}');
  await symlink(place, file);
  const was = (await look()).variables[0]!.mark;
  await writeFile(join(folder, 'CLAUDE.md'), 'keep');
  await swap({
    root: folder, where: { home, platform: 'linux' }, place, old: true, kind: 'file',
    prepare: async (made) => writeFile(made, '{}'), halt: () => {},
    again: async () => {
      const view = await lookAt({ key, programs: [] }, { captureEnv, plugins: async () => [], manifests: async () => [], marketplaces: async () => [] });
      expect(view.settings).toMatchObject({ read: false, variables: [] });
      expect(view.instructions.rows).toMatchObject([{ id: 'CLAUDE.md' }]);
      expect(await act({ do: 'variable-remove', id: 'A', was })).toEqual({ is: 'refused', why: 'unread' });
    },
  });
});

it.each([false, true])('withholds only a pending script, even before publication (old: %s)', async (old) => {
  const path = 'notify.sh';
  const place = join(folder, path);
  if (old) await writeFile(place, 'old');
  const command = 'sh ~/.claude/' + path;
  await writeFile(file, JSON.stringify({ statusLine: { command } }));
  const was = (await look()).runs[0]!.file?.mark ?? 'absent';
  await swap({
    root: folder, where: { home, platform: 'linux' }, place, old, kind: 'file',
    prepare: async (made) => writeFile(made, 'new'), halt: () => {},
    again: async () => {
      const view = await lookAt({ key, programs: [], scripts: [path] }, { captureEnv, plugins: async () => [], manifests: async () => [], marketplaces: async () => [] });
      expect(view.settings).toMatchObject({ read: true, runs: [{ why: 'unread', file: null }] });
      expect(view.scripts).toEqual([{ path, file: null, unread: true }]);
      const item = { do: 'run-put', id: 'fileSuggestion', on: null, was: 'absent', json: JSON.stringify({ command }) } as const;
      expect(await act({ ...item, uses: { path, was } })).toEqual({ is: 'refused', why: 'unread' });
      expect(await act({ ...item, script: { path, was, size: 0, program: false } })).toEqual({ is: 'refused', why: 'unread' });
      expect(await act({ do: 'variable-put', id: 'A', json: '"one"', was: 'absent' })).toMatchObject({ is: 'done' });
    },
  });
});

it('moves the double slash in an absolute rule with the home and compares it there', async () => {
  const source = '/Users/me';
  const id = 'permissions.deny';
  const item = { do: 'entry-add', id, was: 'absent', home: source, json: '"Read(//Users/me/.ssh/**)"' } as const;
  expect(await act(item)).toMatchObject({ is: 'done' });
  expect(JSON.parse(await contents())).toEqual({ permissions: { deny: ['Read(/' + home + '/.ssh/**)'] } });
  const row = (await look()).entries[0]!;
  expect(row.entry).toBe('Read(~/.ssh/**)');
  expect(await act({ ...item, json: '"Read(~/.ssh/**)"' })).toEqual({ is: 'already' });
  expect(await act({ ...item, json: '"Edit(//Users/me-too/code/**)"' })).toMatchObject({ is: 'done' });
  expect(await contents()).toContain('Edit(//Users/me-too/code/**)');
});

it.each([true, false])('rolls back a failed keep only if the published file is still ours (edited: %s)', async (edited) => {
  const old = '{"old":1}';
  const next = '{"mine":2}';
  const theirs = '{"theirs":3}';
  await writeFile(file, old);
  await expect(swap({
    root: folder, where: { home, platform: 'linux' }, place: file, old: true, kind: 'file',
    prepare: async (made) => writeFile(made, next), again: async () => {}, halt: () => {},
    matches: async (path, which) => await readFile(path, 'utf8') === (which === 'published' ? next : old),
    save: async () => {
      if (edited) await writeFile(file, theirs);
      throw new Error('cannot keep');
    },
  })).rejects.toThrow('cannot keep');
  expect(await contents()).toBe(edited ? theirs : old);
  await recover(folder, { home, platform: 'linux' });
  if (edited) expect(await kept()).toEqual([old]);
  expect(await contents()).toBe(edited ? theirs : old);
});

it.each([
  ['respectGitignore', true, false],
  ['workflowSizeGuideline', 'small', 'large'],
] as const)('edits and removes %s where settings.json overrides the global choice', async (id, value, next) => {
  const global = join(home, '.claude.json');
  const before = JSON.stringify({ [id]: next });
  await writeFile(global, before);
  await writeFile(file, JSON.stringify({ [id]: value, keep: 1 }));
  const rows = (await look()).values.filter((row) => row.key === id);
  expect(rows).toMatchObject([{ value }]);
  expect(await act({ do: 'setting-put', id, json: JSON.stringify(next), was: rows[0]!.mark })).toMatchObject({ is: 'done' });
  expect(JSON.parse(await contents())).toEqual({ [id]: next, keep: 1 });
  const was = (await look()).values.find((row) => row.key === id)!.mark;
  expect(await act({ do: 'setting-remove', id, was })).toMatchObject({ is: 'done' });
  expect(JSON.parse(await contents())).toEqual({ keep: 1 });
  expect(await readFile(global, 'utf8')).toBe(before);
});

it('does not write the global file after a setting appeared in settings.json while waiting', async () => {
  const config: NonNullable<SettingsDeps['config']> = async (line, _cwd, before) => {
    if (line === '/config') return '  gitignore=true|false';
    await writeFile(file, '{"respectGitignore":true}');
    await before();
    throw new Error('must not start');
  };
  expect(await act({ do: 'setting-put', id: 'respectGitignore', was: 'absent', json: 'false' }, { config })).toEqual({ is: 'changed' });
});

it('refuses a hook replacement if the marked handler does not run the same script under the same matcher', async () => {
  const before = '{"hooks":{"PreToolUse":[{"matcher":"Edit", "hooks":[{"command":"sh ~/.claude/guard.sh"},{"command":"audit"}]}]}}';
  await writeFile(file, before);
  const was = (await look()).runs[0]!.mark;
  const putHook = (matcher: string, command: string) => act({ do: 'run-put', id: 'hooks', on: 'PreToolUse', was, json: JSON.stringify({ when: { matcher }, handler: { command } }) });
  expect(await putHook('Bash', 'sh ~/.claude/guard.sh')).toMatchObject({ is: 'changed' });
  expect(await putHook('Edit', 'sh ~/other.sh')).toMatchObject({ is: 'changed' });
  expect(await contents()).toBe(before);
  expect(await putHook('Edit', 'sh ~/.claude/guard.sh --strict')).toMatchObject({ is: 'done' });
  expect(await contents()).toBe(before.replace('guard.sh', 'guard.sh --strict'));
});

it.each(['allowRead', 'allowWrite', 'denyRead', 'denyWrite', 'ask'])('moves absolute sandbox paths in %s and marks them by home', async (list) => {
  const id = 'sandbox.filesystem.' + list;
  const item = { do: 'entry-add', id, was: 'absent', home: '/Users/me', json: '"//Users/me/.ssh"' } as const;
  expect(await act(item)).toMatchObject({ is: 'done' });
  expect(JSON.parse(await contents())).toEqual({ sandbox: { filesystem: { [list]: ['/' + home + '/.ssh'] } } });
  expect((await look()).entries).toMatchObject([{ entry: '~/.ssh' }]);
  expect(await act({ ...item, json: '"~/.ssh"' })).toEqual({ is: 'already' });
  expect(await act({ ...item, json: '"//Users/me-too/.ssh"' })).toMatchObject({ is: 'done' });
  expect(await contents()).toContain('//Users/me-too/.ssh');
});

it('can reference but cannot replace a script behind a link', async () => {
  const real = join(home, 'dotfiles');
  await mkdir(real);
  await symlink(real, join(folder, 'hooks'));
  const path = 'hooks/notify.sh';
  await writeFile(join(real, 'notify.sh'), 'old');
  const view = await lookAt({ key, programs: [], scripts: [path] }, { captureEnv, plugins: async () => [], marketplaces: async () => [], manifests: async () => [] });
  expect(view.scripts).toMatchObject([{ path, unread: false, linked: true, file: { size: 3 } }]);
  const was = view.scripts![0]!.file!.mark;
  const item = { do: 'run-put', id: 'statusLine', on: null, was: 'absent', json: JSON.stringify({ command: 'sh ~/.claude/hooks/notify.sh' }) } as const;
  expect(await act({ ...item, script: { path, was, size: 0, program: false } })).toMatchObject({ is: 'refused', why: 'elsewhere' });
  expect(await act({ ...item, uses: { path, was } })).toMatchObject({ is: 'done' });
  expect(await readFile(join(real, 'notify.sh'), 'utf8')).toBe('old');
});
