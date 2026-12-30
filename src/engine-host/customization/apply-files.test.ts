// A skill or an instruction from another machine, put into a real folder (RW10 G11, P4): what is there after it, what of
// before is kept and where, and what is left alone.
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { EndSchema, ItemSchema, type Item } from '@shared/customized/act';
import { REPLACED_FOLDER, skillWord, textWord, type FileItem } from '@shared/customized/act-files';
import { marksUnder } from '@shared/customized/marks';
import { ApplyingFiles, sweepReplaced, type ApplyFilesDeps } from './apply-files';
import { lookingAt, sentBytes, textOf } from './files';
import { lookAt } from './look';

const KEY = 'a'.repeat(64);
const mark = marksUnder(KEY);
let root: string;
let home: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'maws-files-')));
  home = join(root, 'home');
  await mkdir(join(home, '.claude'), { recursive: true });
});
afterEach(() => rm(root, { recursive: true, force: true }));
const at = (path: string) => join(home, '.claude', path);
const file = async (path: string, text: string, program = false) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
  if (program) await chmod(path, 0o755);
};
const text = (path: string) => readFile(path, 'utf8');
const names = (path: string) => readdir(path).then((all) => all.sort());
const env = () => Promise.resolve({ HOME: home });
/** The words of what is there now, as a look would have them. */
const shown = async () => {
  const now = await lookAt({ key: KEY, programs: [] }, { captureEnv: env, plugins: async () => [], marketplaces: async () => [], manifests: async () => [], platform: 'linux' });
  return { skill: (id: string) => skillWord(mark, now.skills.rows.find((row) => row.id === id))!, text: (id: string) => textWord(mark, now.instructions.rows.find((row) => row.id === id))! };
};
type Sent = [path: string, text: string, program?: true][];
/** The item with its bytes in a bundle that begins with somebody else's. */
async function bundled(item: Record<string, unknown>, bytes: string): Promise<{ item: Item; bundle: string }> {
  const bundle = join(root, 'bundle');
  await writeFile(bundle, `before${bytes}after`);
  return { item: ItemSchema.parse({ ...item, ...(bytes !== '' && { bundle: { sha256: createHash('sha256').update(`before${bytes}after`).digest('hex'), from: 6 } }) }), bundle };
}
const skill = (id: string, was: string, files: Sent) => bundled({ do: 'skill-put', id, was, files: files.map(([path, says, program]) => ({ path, size: Buffer.byteLength(says), ...(program && { program }) })) }, files.map(([, says]) => says).join(''));
const instruction = (id: string, was: string, says: string) => bundled({ do: 'text-put', id, was, size: Buffer.byteLength(says) }, says);
const act = async ({ item, bundle }: { item: Item; bundle?: string }, over: Partial<ApplyFilesDeps> = {}, stopped = () => false) =>
  EndSchema.parse(await new ApplyingFiles({ captureEnv: env, platform: 'linux', ...over }).one({ key: KEY, folder: join(home, '.claude') }, item as FileItem, bundle, stopped));
/** What was kept, by its own name. */
const kept = async (): Promise<Record<string, string>> => {
  const folder = REPLACED_FOLDER.replace('~', home);
  const all: Record<string, string> = {};
  for (const each of await readdir(folder).catch((): string[] => [])) for (const name of await readdir(join(folder, each))) all[name] = join(folder, each, name);
  return all;
};
const litter = async (...folders: string[]) => (await Promise.all(folders.map((folder) => names(folder)))).flat().filter((name) => name.startsWith('.maws-'));

it('puts a new skill there whole, with its programs, and says it is there the second time', async () => {
  const asked = await skill('labels', 'absent', [['SKILL.md', '# Labels\n'], ['bin/place.py', '#!/usr/bin/env python3\n', true], ['empty', '']]);
  expect(await act(asked)).toEqual({ is: 'done' });
  expect(await names(at('skills/labels'))).toEqual(['SKILL.md', 'bin', 'empty']);
  expect(await text(at('skills/labels/bin/place.py'))).toBe('#!/usr/bin/env python3\n');
  expect(((await stat(at('skills/labels/bin/place.py'))).mode & 0o777).toString(8)).toBe('755');
  expect(((await stat(at('skills/labels/SKILL.md'))).mode & 0o777).toString(8)).toBe('644');
  expect(await act(asked)).toEqual({ is: 'already' });
  expect(await litter(at('skills'), at('.'))).toEqual([]);
  expect(await kept()).toEqual({});
  expect(await act(await skill('labels', 'absent', [['SKILL.md', '# Labels\n']]), { captureEnv: async () => ({ HOME: home, CLAUDE_CONFIG_DIR: join(home, 'other') }) }), 'Claude’s folder is another than the look had').toEqual({ is: 'changed' });
  expect(await names(home)).toEqual(['.claude']);
});

it('replaces what differs in a skill, keeps what only this machine has in it, and keeps the old one', async () => {
  await file(at('skills/labels/SKILL.md'), '# Old\n');
  await file(at('skills/labels/notes.md'), 'mine\n');
  await file(at('skills/labels/.env'), 'KEY=mine\n');
  await file(at('skills/labels/node_modules/dep/index.js'), 'dep\n');
  await symlink('notes.md', at('skills/labels/also.md'));
  const asked = await skill('labels', (await shown()).skill('labels'), [['SKILL.md', '# New\n'], ['more/x.txt', 'x']]);
  expect(await act(asked)).toEqual({ is: 'done', kept: 'folder' });
  expect(await names(at('skills/labels'))).toEqual(['.env', 'SKILL.md', 'also.md', 'more', 'node_modules', 'notes.md']);
  expect([await text(at('skills/labels/SKILL.md')), await readlink(at('skills/labels/also.md'))]).toEqual(['# New\n', 'notes.md']);
  expect(await text(join((await kept()).labels!, 'SKILL.md'))).toBe('# Old\n');
  expect(await names(at('skills'))).toEqual(['labels']);
});

it('leaves what was changed there since the look, and what is changed while it is made ready', async () => {
  await file(at('skills/labels/SKILL.md'), '# Old\n');
  await file(at('CLAUDE.md'), 'old\n');
  const words = await shown();
  await file(at('skills/labels/more.md'), 'since\n');
  expect(await act(await skill('labels', words.skill('labels'), [['SKILL.md', '# New\n']]))).toEqual({ is: 'changed' });
  await rm(at('skills/labels/more.md'));
  expect(await act(await skill('labels', words.skill('labels'), [['SKILL.md', '# New\n']]), { before: () => file(at('skills/labels/more.md'), 'just now\n') })).toEqual({ is: 'changed' });
  expect(await text(at('skills/labels/SKILL.md'))).toBe('# Old\n');
  expect(await act(await instruction('CLAUDE.md', words.text('CLAUDE.md'), 'new\n'), { before: () => file(at('CLAUDE.md'), 'just now\n') })).toEqual({ is: 'changed' });
  expect(await text(at('CLAUDE.md'))).toBe('just now\n');
  expect(await act(await skill('fresh', 'absent', [['SKILL.md', 'x']]), { before: () => file(at('skills/fresh/SKILL.md'), 'theirs') })).toEqual({ is: 'changed' });
  expect(await text(at('skills/fresh/SKILL.md'))).toBe('theirs');
  expect([await litter(at('skills'), at('.')), await kept()]).toEqual([[], {}]);
});

it('replaces and removes an instruction, and makes the folder a new one stands in', async () => {
  await file(at('CLAUDE.md'), 'old\n');
  expect(await act(await instruction('CLAUDE.md', (await shown()).text('CLAUDE.md'), 'new\n'))).toEqual({ is: 'done', kept: 'folder' });
  expect([await text(at('CLAUDE.md')), await text((await kept())['CLAUDE.md']!)]).toEqual(['new\n', 'old\n']);
  expect(await act(await instruction('agents/team/reviewer.md', 'absent', 'You review.\n'))).toEqual({ is: 'done' });
  const words = await shown();
  const remove = (id: string, was: string) => ({ item: ItemSchema.parse({ do: 'text-remove', id, was }) });
  expect(await act(remove('agents/team/reviewer.md', words.text('CLAUDE.md')))).toEqual({ is: 'changed' });
  expect(await act(remove('agents/team/reviewer.md', words.text('agents/team/reviewer.md')))).toEqual({ is: 'done', kept: 'folder' });
  expect(await act(remove('agents/team/reviewer.md', words.text('agents/team/reviewer.md')))).toEqual({ is: 'already' });
  expect(await text((await kept())['reviewer.md']!)).toBe('You review.\n');
  expect(await litter(at('.'), at('agents/team'))).toEqual([]);
});

it('writes through a link in the home and keeps it, and touches nothing one leads to elsewhere or in a protected folder', async () => {
  await file(join(home, 'dotfiles/CLAUDE.md'), 'old\n');
  await file(join(home, 'dotfiles/skills/labels/SKILL.md'), '# Old\n');
  await file(join(root, 'elsewhere/SKILL.md'), '# Elsewhere\n');
  await file(join(home, 'Documents/SKILL.md'), '# Protected\n');
  await symlink('../dotfiles/CLAUDE.md', at('CLAUDE.md'));
  await mkdir(at('skills'));
  await symlink(join(home, 'dotfiles/skills/labels'), at('skills/labels'));
  await symlink(join(root, 'elsewhere'), at('skills/out'));
  await symlink(join(home, 'Documents'), at('skills/shut'));
  const words = await shown();
  expect(await act(await instruction('CLAUDE.md', words.text('CLAUDE.md'), 'new\n'))).toEqual({ is: 'done', kept: 'folder' });
  expect(await act(await skill('labels', words.skill('labels'), [['SKILL.md', '# New\n']]))).toEqual({ is: 'done', kept: 'folder' });
  expect([await text(join(home, 'dotfiles/CLAUDE.md')), await text(join(home, 'dotfiles/skills/labels/SKILL.md'))]).toEqual(['new\n', '# New\n']);
  expect([(await lstat(at('CLAUDE.md'))).isSymbolicLink(), (await lstat(at('skills/labels'))).isSymbolicLink()]).toEqual([true, true]);
  for (const id of ['out', 'shut']) for (const was of ['absent', 'w'.repeat(22)]) expect(await act(await skill(id, was, [['SKILL.md', 'x']]), { platform: 'darwin', keep: async () => 'trash' }), id).toEqual({ is: 'refused', why: 'elsewhere' });
  expect([await text(join(root, 'elsewhere/SKILL.md')), await text(join(home, 'Documents/SKILL.md'))]).toEqual(['# Elsewhere\n', '# Protected\n']);
  // a removed link is the link alone: what it leads to is a folder of the person's own
  expect(await act({ item: ItemSchema.parse({ do: 'skill-remove', id: 'labels', was: (await shown()).skill('labels') }) })).toEqual({ is: 'done', kept: 'folder' });
  expect([await names(at('skills')), await text(join(home, 'dotfiles/skills/labels/SKILL.md'))]).toEqual([['out', 'shut'], '# New\n']);
});

it('changes nothing behind a link in a skill, and takes the place of nothing else that has a name of it', async () => {
  await file(join(home, 'shared/x.py'), 'shared\n');
  await file(at('skills/labels/SKILL.md'), '# Old\n');
  await symlink(join(home, 'shared'), at('skills/labels/lib'));
  await file(at('skills/notes/todo.txt'), 'no skill\n');
  const was = (await shown()).skill('labels');
  expect(await act(await skill('labels', was, [['SKILL.md', '# New\n'], ['lib/x.py', 'mine\n']]))).toEqual({ is: 'refused', why: 'linked' });
  expect([await text(join(home, 'shared/x.py')), await text(at('skills/labels/SKILL.md'))]).toEqual(['shared\n', '# Old\n']);
  expect(await act(await skill('labels', was, [['SKILL.md', '# New\n'], ['SKILL.md2', 'fine']]))).toEqual({ is: 'done', kept: 'folder' });
  expect(await readlink(at('skills/labels/lib'))).toBe(join(home, 'shared'));
  expect(await act(await skill('notes', 'absent', [['SKILL.md', 'x']]))).toEqual({ is: 'refused', why: 'taken' });
  expect(await names(at('skills/notes'))).toEqual(['todo.txt']);
});

it('puts what was there into the Trash of a Mac, by its name', async () => {
  await file(at('skills/labels/SKILL.md'), '# Old\n');
  await file(at('CLAUDE.md'), 'old\n');
  const words = await shown();
  expect(await act(await skill('labels', words.skill('labels'), [['SKILL.md', '# New\n']]), { platform: 'darwin' })).toEqual({ is: 'done', kept: 'trash' });
  expect(await act(await instruction('CLAUDE.md', words.text('CLAUDE.md'), 'new\n'), { platform: 'darwin' })).toEqual({ is: 'done', kept: 'trash' });
  expect(await act({ item: ItemSchema.parse({ do: 'text-remove', id: 'CLAUDE.md', was: (await shown()).text('CLAUDE.md') }) }, { platform: 'darwin' })).toEqual({ is: 'done', kept: 'trash' });
  const trash = join(home, '.Trash');
  expect([(await names(trash)).length, await text(join(trash, 'labels/SKILL.md')), await text(join(trash, 'CLAUDE.md'))]).toEqual([3, '# Old\n', 'old\n']);
});

it('puts the old one back where it can’t be kept, and says so', async () => {
  await file(at('skills/labels/SKILL.md'), '# Old\n');
  await file(at('CLAUDE.md'), 'old\n');
  const words = await shown();
  const keep = () => Promise.reject(new Error('the Trash is full'));
  expect(await act(await skill('labels', words.skill('labels'), [['SKILL.md', '# New\n']]), { keep })).toEqual({ is: 'refused', why: 'disk' });
  expect(await act(await instruction('CLAUDE.md', words.text('CLAUDE.md'), 'new\n'), { keep })).toEqual({ is: 'refused', why: 'disk' });
  expect([await text(at('skills/labels/SKILL.md')), await text(at('CLAUDE.md'))]).toEqual(['# Old\n', 'old\n']);
  expect(await litter(at('skills'), at('.'))).toEqual([]);
});

it('stops before the new one is in its place, and not after', async () => {
  await file(at('skills/labels/SKILL.md'), '# Old\n');
  let stop = false;
  expect(await act(await skill('labels', (await shown()).skill('labels'), [['SKILL.md', '# New\n']]), { before: async () => void (stop = true) }, () => stop)).toEqual({ is: 'stopped' });
  expect([await text(at('skills/labels/SKILL.md')), await litter(at('skills'))]).toEqual(['# Old\n', []]);
});

it('puts right what one that ended in the middle left: a skill whose place is empty comes back', async () => {
  const old = new Date(Date.now() - 3600_000);
  const { utimes } = await import('node:fs/promises');
  await file(at('skills/.maws-abc123/was/labels/SKILL.md'), '# Old\n');
  await file(at('skills/.maws-abc123/new/labels/SKILL.md'), '# Half\n');
  await file(at('skills/.maws-now123/new/other/SKILL.md'), '# Of one at work\n');
  await utimes(at('skills/.maws-abc123'), old, old);
  expect(await act(await skill('fresh', 'absent', [['SKILL.md', 'x']]))).toEqual({ is: 'done' });
  expect(await text(at('skills/labels/SKILL.md'))).toBe('# Old\n');
  expect(await names(at('skills'))).toEqual(['.maws-now123', 'fresh', 'labels']);
});

it('begins nothing of a bundle that ends early, and refuses a path that leads out of the skill', async () => {
  const { item, bundle } = await skill('labels', 'absent', [['SKILL.md', '# Labels\n']]);
  await writeFile(bundle, 'short');
  expect(await act({ item, bundle })).toEqual({ is: 'refused', why: 'disk' });
  expect(await names(at('.'))).toEqual([]);
  for (const path of ['../x', 'a/../../x', '/etc/x', 'a//b', './a', 'a\u0000']) expect(ItemSchema.safeParse({ do: 'skill-put', id: 'labels', was: 'absent', files: [{ path, size: 0 }] }).success, path).toBe(false);
  for (const id of ['settings.json', 'agents/../settings.md', 'plugins/x.md', 'agents', 'skills/labels/SKILL.md']) expect(ItemSchema.safeParse({ do: 'text-put', id, was: 'absent', size: 0 }).success, id).toBe(false);
  for (const id of ['..', 'a/b', '.', 'synced']) expect(ItemSchema.safeParse({ do: 'skill-put', id, was: 'absent', files: [{ path: 'SKILL.md', size: 0 }] }).success, id).toBe(false);
});

it('keeps what was replaced for its days', async () => {
  const folder = REPLACED_FOLDER.replace('~', home);
  for (const name of ['2026-11-20-abcdef', '2026-12-20-abcdef', 'somebody-s']) await file(join(folder, name, 'x.md'), 'x');
  await sweepReplaced(home, Date.parse('2026-12-31T12:00:00Z'));
  expect(await names(folder)).toEqual(['2026-12-20-abcdef', 'somebody-s']);
});

it('reads what goes by the marks it was looked over under, and a text only where no key stands in it', async () => {
  await file(at('skills/labels/SKILL.md'), '# Labels\n');
  await file(at('CLAUDE.md'), 'Be brief.\n');
  await file(at('rules/keys.md'), `Use ghp_${'a1'.repeat(18)}.\n`);
  const l = async () => (await lookingAt({ home, folder: at('.').replace(/\/$/, ''), platform: 'linux' }, KEY))!;
  const files = await (await l()).files(at('skills/labels'), ['skill', 'labels']) as never;
  expect((await sentBytes(await l(), { is: 'skill', id: 'labels' }, files))!.map(String)).toEqual(['# Labels\n']);
  await file(at('skills/labels/SKILL.md'), '# Changed\n');
  expect(await sentBytes(await l(), { is: 'skill', id: 'labels' }, files)).toBeNull();
  expect(await textOf(await l(), 'CLAUDE.md', 1024)).toMatchObject({ is: 'text', text: 'Be brief.\n' });
  expect(await textOf(await l(), 'rules/keys.md', 1024)).toEqual({ is: 'key' });
  expect(await textOf(await l(), 'CLAUDE.md', 4)).toEqual({ is: 'too-large' });
  expect(await textOf(await l(), 'rules/none.md', 4)).toEqual({ is: 'absent' });
});
