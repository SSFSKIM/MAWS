// A skill or an instruction from another machine, put into a real folder (RW10 G11, P4): what is there after it, what of
// before is kept and where, and what is left alone.
import { chmod, cp, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rename, rm, stat, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EndSchema, ItemSchema, type Item } from '@shared/customized/act';
import { REPLACED_FOLDER, skillWord, textWord, type FileItem } from '@shared/customized/act-files';
import { marksUnder } from '@shared/customized/marks';
import { ApplyingFiles, sweepReplaced, type ApplyFilesDeps } from './apply-files';
import { lookingAt, sentBytes, textOf } from './files';
import { FILES_BOUND, Looking, lookAt } from './look';
import { procStartOf } from '../supervisor-files';

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, lstat: vi.fn(fs.lstat), rename: vi.fn(fs.rename), cp: vi.fn(fs.cp), rm: vi.fn(fs.rm) };
});
afterEach(() => { vi.restoreAllMocks(); vi.mocked(lstat).mockReset(); vi.mocked(rename).mockReset(); vi.mocked(cp).mockReset(); vi.mocked(rm).mockReset(); });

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
  return { now, skill: (id: string) => skillWord(mark, now.skills.rows.find((row) => row.id === id))!, text: (id: string) => textWord(mark, now.instructions.rows.find((row) => row.id === id))! };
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

it('never claims a sibling by its name or age, or follows links inside it', async () => {
  const old = new Date(Date.now() - 3600_000);
  await file(at('skills/.maws-abc123/SKILL.md'), 'mine');
  await file(at('skills/.maws-abc123.tmp'), 'mine');
  await file(join(home, 'else/notes'), 'mine');
  await symlink(join(home, 'else'), at('skills/.maws-abc123/was'));
  for (const name of ['.maws-abc123', '.maws-abc123.tmp']) await utimes(at('skills/' + name), old, old);
  expect(await act(await skill('fresh', 'absent', [['SKILL.md', 'x']]))).toEqual({ is: 'done' });
  expect(await names(at('skills'))).toEqual(['.maws-abc123', '.maws-abc123.tmp', 'fresh']);
  expect(await text(join(home, 'else/notes'))).toBe('mine');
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

it('expires only what it kept, not somebody else’s folder of the same age and shape', async () => {
  const folder = REPLACED_FOLDER.replace('~', home);
  await file(at('CLAUDE.md'), 'old');
  await act(await instruction('CLAUDE.md', (await shown()).text('CLAUDE.md'), 'new'));
  await file(join(folder, '2026-11-20-abcdef', 'mine'), 'other');
  await sweepReplaced(home, Date.now() + 28 * 86_400_000);
  expect(await text((await kept())['CLAUDE.md']!)).toBe('old');
  await sweepReplaced(home, Date.now() + 32 * 86_400_000);
  expect(await names(folder)).toEqual(['2026-11-20-abcdef']);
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
it('withholds both the words and the automatic tick for a linked rule whose target is .env', async () => {
  await file(join(home, '.env'), 'DATA=private');
  await mkdir(at('rules'));
  await symlink(join(home, '.env'), at('rules/units.md'));
  const l = (await lookingAt({ home, folder: at('.'), platform: 'linux' }, KEY))!;
  expect(await textOf(l, 'rules/units.md', 1024)).toEqual({ is: 'key' });
});

it('gives keys only owner permissions, including programs, names resolved here and keys marked by the sender', async () => {
  const token = 'ghp_' + 'a1'.repeat(18);
  const sent = await skill('labels', 'absent', [['SKILL.md', 'text'], ['.env', 'DATA=mine'], ['run', token, true], ['linked', 'ordinary']]);
  if (sent.item.do !== 'skill-put') throw new Error();
  sent.item.files[3] = { ...sent.item.files[3]!, private: true };
  expect(await act(sent)).toEqual({ is: 'done' });
  const mode = async (path: string) => (await stat(path)).mode & 0o777;
  expect(await Promise.all(['.env', 'run', 'linked'].map((name) => mode(at('skills/labels/' + name))))).toEqual([0o600, 0o700, 0o600]);
  await file(join(home, '.env'), 'old');
  await symlink(join(home, '.env'), at('CLAUDE.md'));
  expect(await act(await instruction('CLAUDE.md', (await shown()).text('CLAUDE.md'), 'new'))).toMatchObject({ is: 'done' });
  expect(await mode(at('CLAUDE.md'))).toBe(0o600);
});

it.each([['Notes.md', 'notes.md'], ['é', 'e\u0301'], ['Notes/file', 'notes/more']])('refuses %s and %s only when this volume aliases the names', async (old, next) => {
  await file(at('skills/labels/SKILL.md'), 'labels');
  await file(at('skills/labels/' + old), 'mine');
  const alias = await lstat(at('skills/labels/' + next.split('/')[0]!)).then(() => true, () => false);
  const result = await act(await skill('labels', (await shown()).skill('labels'), [[next, 'incoming']]));
  expect(result).toEqual(alias ? { is: 'refused', why: 'alias' } : { is: 'done', kept: 'folder' });
  expect(await text(at('skills/labels/' + old))).toBe('mine');
  const incoming = await act(await skill('fresh', 'absent', [['SKILL.md', 'x'], [old, 'one'], [next, 'two']]));
  expect(incoming).toEqual(alias ? { is: 'refused', why: 'alias' } : { is: 'done' });
});

it.each(['remove', 'add'])('checks the parent of a rule again before %s even with the same state', async (how) => {
  for (const dir of ['one', 'two']) await file(join(home, dir, 'same.md'), 'same');
  await symlink(join(home, 'one'), at('rules'));
  const id = 'rules/same.md';
  const asked = how === 'remove' ? { item: ItemSchema.parse({ do: 'text-remove', id, was: (await shown()).text(id) }) } : await instruction('rules/new.md', 'absent', 'new');
  const before = async () => { await rm(at('rules')); await symlink(join(home, 'two'), at('rules')); };
  expect(await act(asked, { before })).toEqual({ is: 'changed' });
  expect(await names(join(home, 'one'))).toEqual(['same.md']);
});

it('reads a removal back instead of claiming success if another copy is already there', async () => {
  await file(at('CLAUDE.md'), 'old');
  const item = ItemSchema.parse({ do: 'text-remove', id: 'CLAUDE.md', was: (await shown()).text('CLAUDE.md') });
  expect(await act({ item }, { keep: async (path) => {
    await rename(path, join(home, 'saved'));
    await file(at('CLAUDE.md'), 'other');
    return 'trash';
  } })).toMatchObject({ is: 'unknown', kept: 'trash' });
  expect(await text(at('CLAUDE.md'))).toBe('other');
});

it.each(['replace', 'remove'])('takes a stop during the last look before %s', async (how) => {
  await file(at('CLAUDE.md'), 'old');
  const was = (await shown()).text('CLAUDE.md');
  const asked = how === 'remove' ? { item: ItemSchema.parse({ do: 'text-remove', id: 'CLAUDE.md', was }) } : await instruction('CLAUDE.md', was, 'new');
  let stop = false;
  const read = Looking.prototype.file;
  const before = async () => {
    vi.spyOn(Looking.prototype, 'file').mockImplementationOnce(async function (this: Looking, ...args) {
      const answer = await read.apply(this, args);
      stop = true;
      return answer;
    });
  };
  expect(await act(asked, { before }, () => stop)).toEqual({ is: 'stopped' });
  expect(await text(at('CLAUDE.md'))).toBe('old');
});

it('keeps the previous instruction after both retention and rollback fail, even through a link', async () => {
  const place = join(home, 'dots/rule');
  await file(place, 'old');
  await symlink(place, at('CLAUDE.md'));
  let was = '';
  const asked = await instruction('CLAUDE.md', (await shown()).text('CLAUDE.md'), 'new');
  const answer = await act(asked, { keep: async (path) => {
    was = path;
    vi.mocked(rename).mockRejectedValueOnce(new Error('cannot restore'));
    throw new Error('cannot keep');
  } });
  expect(answer.is).not.toBe('done');
  expect(await text(was)).toBe('old');
  await shown();
  expect(await text((await kept()).rule!)).toBe('old');
});

/** The first rename succeeds. Neither the second nor the rollback can be made. */
async function interrupted(linked: boolean) {
  const place = linked ? join(home, 'dots/labels') : at('skills/labels');
  await file(join(place, 'SKILL.md'), 'old');
  await file(join(place, 'mine'), 'only here');
  if (linked) {
    await mkdir(at('skills'));
    await symlink(place, at('skills/labels'));
  }
  const was = (await shown()).skill('labels');
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to === place) throw new Error('interrupted');
    await fs.rename(from, to);
  });
  const result = await act(await skill('labels', was, [['SKILL.md', 'new']]));
  vi.mocked(rename).mockReset();
  expect(result.is).not.toBe('done');
  expect(await names(dirname(place))).not.toContain('labels');
  return { place, was };
}

it('recovers the real folder behind a dangling skill link before the next inventory', async () => {
  const { place, was } = await interrupted(true);
  expect((await shown()).skill('labels')).toBe(was);
  expect(await text(join(place, 'mine'))).toBe('only here');
  expect(await names(dirname(place))).toEqual(['labels']);
});

it('recovers before an immediate addition could replace the rest of the old folder', async () => {
  const { place } = await interrupted(false);
  expect(await act(await skill('labels', 'absent', [['SKILL.md', 'new']]))).toEqual({ is: 'changed' });
  expect(await text(join(place, 'mine'))).toBe('only here');
});

it('will not clean an interrupted workspace with an unexpected entry', async () => {
  const { place, was } = await interrupted(false);
  const box = join(dirname(place), (await litter(dirname(place)))[0]!);
  await file(join(box, 'unrelated'), 'mine');
  await shown();
  expect(await text(join(box, 'unrelated'))).toBe('mine');
  expect(await names(dirname(place))).not.toContain('labels');
  await rm(join(box, 'unrelated'));
  expect((await shown()).skill('labels')).toBe(was);
});

it.each(['linux', 'darwin'] as const)('on %s detaches a whole skill before a cross-volume removal', async (platform) => {
  const place = at('skills/labels');
  await file(join(place, 'SKILL.md'), 'labels');
  await file(join(place, 'mine'), 'only here');
  const item = ItemSchema.parse({ do: 'skill-remove', id: 'labels', was: (await shown()).skill('labels') });
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  const trash = join(home, platform === 'linux' ? '.local/share/maws/replaced' : '.Trash');
  let live: boolean | undefined;
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (String(to).startsWith(trash + '/')) {
      live = await lstat(place).then(() => true, () => false);
      throw Object.assign(new Error(), { code: 'EXDEV' });
    }
    await fs.rename(from, to);
  });
  expect(await act({ item }, { platform })).toMatchObject({ is: 'done' });
  expect(live).toBe(false);
  const saved = platform === 'linux' ? (await kept()).labels! : join(trash, 'labels');
  expect(await text(join(saved, 'mine'))).toBe('only here');
  expect(await names(dirname(place))).toEqual([]);
});

it('refuses an alias of the skill itself before treating it as an addition', async () => {
  await file(at('skills/Labels/SKILL.md'), 'mine');
  const alias = await lstat(at('skills/labels')).then(() => true, () => false);
  const result = await act(await skill('labels', 'absent', [['SKILL.md', 'incoming']]));
  expect(result).toEqual(alias ? { is: 'refused', why: 'alias' } : { is: 'done' });
  expect(await text(at('skills/Labels/SKILL.md'))).toBe('mine');
});

it('looks while a swap is preparing without reclaiming its workspace', async () => {
  await file(at('skills/labels/SKILL.md'), 'old');
  const was = (await shown()).skill('labels');
  const before = async () => {
    expect((await shown()).skill('labels')).toBeNull();
    expect(await litter(at('skills'))).toHaveLength(1);
  };
  expect(await act(await skill('labels', was, [['SKILL.md', 'new']]), { before })).toEqual({ is: 'done', kept: 'folder' });
});

it('does not recover through a link in place of an owned record or backup', async () => {
  const { place, was } = await interrupted(false);
  const box = join(dirname(place), (await litter(dirname(place)))[0]!);
  const record = at((await litter(at('.')))[0]!);
  for (const entry of [record, join(box, 'was')]) {
    const saved = join(home, 'saved');
    await rename(entry, saved);
    await symlink(saved, entry);
    await shown();
    expect(await names(dirname(place))).not.toContain('labels');
    expect(await readlink(entry)).toBe(saved);
    await rm(entry);
    await rename(saved, entry);
  }
  expect((await shown()).skill('labels')).toBe(was);
});

it('a failed cross-volume copy restores the whole skill, not the partial copy', async () => {
  const place = at('skills/labels');
  await file(join(place, 'SKILL.md'), 'labels');
  await file(join(place, 'mine'), 'only here');
  const item = ItemSchema.parse({ do: 'skill-remove', id: 'labels', was: (await shown()).skill('labels') });
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (String(to).includes('/maws/replaced/')) throw Object.assign(new Error(), { code: 'EXDEV' });
    await fs.rename(from, to);
  });
  vi.mocked(cp).mockImplementationOnce(async (_source, to) => {
    await file(join(String(to), 'SKILL.md'), 'partial');
    throw new Error('full');
  });
  expect(await act({ item })).toEqual({ is: 'refused', why: 'disk' });
  expect(await text(join(place, 'mine'))).toBe('only here');
  expect(await kept()).toEqual({});
});

it('never brings a partially cleaned cross-volume copy back as a live skill', async () => {
  const place = at('skills/labels');
  await file(join(place, 'SKILL.md'), 'labels');
  await file(join(place, 'mine'), 'only here');
  const item = ItemSchema.parse({ do: 'skill-remove', id: 'labels', was: (await shown()).skill('labels') });
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (String(to).includes('/maws/replaced/')) throw Object.assign(new Error(), { code: 'EXDEV' });
    await fs.rename(from, to);
  });
  vi.mocked(rm).mockImplementation(async (path, options) => {
    if (String(path).endsWith('/spent')) {
      await fs.rm(join(String(path), 'mine'));
      throw new Error('interrupted');
    }
    await fs.rm(path, options);
  });
  expect(await act({ item })).toEqual({ is: 'done', kept: 'folder' });
  expect(await litter(at('skills'))).toHaveLength(1);
  vi.mocked(rm).mockReset();
  expect((await shown()).skill('labels')).toBe('absent');
  expect(await text(join((await kept()).labels!, 'mine'))).toBe('only here');
  expect(await names(at('skills'))).toEqual([]);
});

it('commits nothing if the record vanished while staging, and leaves a different file in its place', async () => {
  await file(at('CLAUDE.md'), 'old');
  let other = '';
  const before = async () => {
    other = at((await names(at('.'))).find((name) => name.startsWith('.maws-swap-'))!);
    await rm(other);
    await file(other, 'unrelated');
  };
  const result = await act(await instruction('CLAUDE.md', (await shown()).text('CLAUDE.md'), 'new'), { before });
  expect(result.is).not.toBe('done');
  expect(await text(at('CLAUDE.md'))).toBe('old');
  expect(await text(other)).toBe('unrelated');
});

const swapFile = async () => at((await names(at('.'))).find((name) => name.startsWith('.maws-swap-'))!);

it('withholds only an unsettled skill, both in the look and on an attempt to add it', async () => {
  const { place } = await interrupted(false);
  const box = join(dirname(place), (await litter(dirname(place)))[0]!);
  await file(join(box, 'unexpected'), 'mine');
  await file(at('skills/other/SKILL.md'), 'other');
  await file(at('CLAUDE.md'), 'ordinary');
  const { now } = await shown();
  expect(now.skills).toMatchObject({ read: true, rows: [{ id: 'labels', files: null, why: 'unread' }, { id: 'other', files: [{ path: 'SKILL.md' }] }] });
  expect(now.instructions).toMatchObject({ read: true, rows: [{ id: 'CLAUDE.md', file: { size: 8 } }] });
  expect(await act(await skill('labels', 'absent', [['SKILL.md', 'new']]))).toEqual({ is: 'refused', why: 'disk' });
  expect(await act(await instruction('rules/more.md', 'absent', 'more'))).toEqual({ is: 'done' });
  expect(await text(join(box, 'was/mine'))).toBe('only here');
});

it('withholds a missing instruction under a linked parent while its swap is still held', async () => {
  const dir = join(home, 'dots');
  await file(join(dir, 'one.md'), 'old');
  await file(join(dir, 'two.md'), 'other');
  await symlink(dir, at('rules'));
  const id = 'rules/one.md';
  const item = ItemSchema.parse({ do: 'text-remove', id, was: (await shown()).text(id) });
  const keep = async (): Promise<never> => {
    vi.mocked(rename).mockRejectedValueOnce(new Error('cannot restore'));
    throw new Error('cannot retain');
  };
  expect((await act({ item }, { keep })).is).toBe('refused');
  const box = join(dir, (await litter(dir))[0]!);
  await file(join(box, 'unexpected'), 'mine');
  expect((await shown()).now.instructions).toMatchObject({ read: true, rows: [
    { id, is: 'rule', file: null, why: 'unread' }, { id: 'rules/two.md', file: { size: 5 } },
  ] });
  expect(await act(await instruction(id, 'absent', 'new'))).toEqual({ is: 'refused', why: 'disk' });
});

it('clears a failed preparation with a read-only subfolder, without chmod on its links or original', async () => {
  const place = at('skills/labels');
  await file(join(place, 'SKILL.md'), 'old');
  await file(join(place, 'locked/first'), 'mine');
  await file(join(home, 'other/body'), 'other');
  await symlink(join(home, 'other'), join(place, 'locked/other'));
  for (const path of [join(home, 'other'), join(place, 'locked')]) await chmod(path, 0o555);
  try {
    const result = await act(await skill('labels', (await shown()).skill('labels'), [['locked/second', 'new']]));
    if (process.getuid?.() !== 0) expect(result).toEqual({ is: 'refused', why: 'disk' });
    expect(await litter(at('.'), at('skills'))).toEqual([]);
    for (const path of [join(home, 'other'), join(place, 'locked')]) expect((await stat(path)).mode & 0o777).toBe(0o555);
  } finally {
    for (const path of [join(home, 'other'), join(place, 'locked')]) await chmod(path, 0o755);
    for (const name of await litter(at('skills'))) await chmod(at('skills/' + name + '/new/locked'), 0o755).catch(() => {});
  }
});

it('forgets a record when cleanup already removed its workspace', async () => {
  const { place } = await interrupted(false);
  const box = join(dirname(place), (await litter(dirname(place)))[0]!);
  await rename(join(box, 'was'), place);
  await rm(box, { recursive: true });
  await shown();
  expect(await litter(at('.'))).toEqual([]);
});

it('recovers after another process got the old pid, but not while the actual writer lives', async () => {
  const { was } = await interrupted(false);
  const path = await swapFile();
  const original = JSON.parse(await text(path)) as Record<string, unknown>;
  const procStart = procStartOf(process.ppid);
  expect(procStart).toBeTruthy();
  await writeFile(path, JSON.stringify({ ...original, pid: process.ppid, procStart }));
  expect((await shown()).skill('labels')).toBeNull();
  await writeFile(path, JSON.stringify({ ...original, pid: process.ppid, procStart: 'an earlier start' }));
  expect((await shown()).skill('labels')).toBe(was);
});

it('recovers and expires receipts across remounts, but never through an entry on another device', async () => {
  const { place, was } = await interrupted(false);
  const box = join(dirname(place), (await litter(dirname(place)))[0]!);
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  let split = true;
  vi.mocked(lstat).mockImplementation(async (path, options) => {
    const info = await fs.lstat(path, options);
    if (options?.bigint) info.dev = BigInt(info.dev) + (split && path === box ? 2n : 1n);
    return info;
  });
  expect((await shown()).skill('labels')).toBeNull();
  split = false;
  expect((await shown()).skill('labels')).toBe(was);
  expect(await act(await skill('labels', was, [['SKILL.md', 'new']]))).toEqual({ is: 'done', kept: 'folder' });
  vi.mocked(lstat).mockReset();
  await sweepReplaced(home, Date.now() + 32 * 86_400_000);
  expect(await kept()).toEqual({});
});

it.each(['bytes', 'count'])('leaves the old skill readable when the merged folder exceeds its limit on %s', async (kind) => {
  await file(at('skills/labels/SKILL.md'), 'old');
  if (kind === 'bytes') {
    await file(at('skills/labels/data'), '');
    await truncate(at('skills/labels/data'), FILES_BOUND.skill - 3);
  }
  else for (let n = 0; n < 499; ++n) await file(at('skills/labels/' + n), 'x');
  const was = (await shown()).skill('labels');
  expect(await act(await skill('labels', was, [['more', 'extra']]))).toEqual({ is: 'refused', why: 'too-large' });
  expect((await shown()).skill('labels')).toBe(was);
  expect(await kept()).toEqual({});
});

it('reports the retained copy even when the read after installation throws', async () => {
  await file(at('CLAUDE.md'), 'old');
  const asked = await instruction('CLAUDE.md', (await shown()).text('CLAUDE.md'), 'new');
  const result = await act(asked, { keep: async (path) => {
    await rename(path, join(home, 'saved'));
    vi.spyOn(Looking.prototype, 'file').mockRejectedValueOnce(new Error('unreadable'));
    return 'trash';
  } });
  expect(result).toEqual({ is: 'unknown', kept: 'trash' });
  expect(await text(at('CLAUDE.md'))).toBe('new');
  expect(await text(join(home, 'saved'))).toBe('old');
});

it.each(['.local', '.local/share', '.local/share/maws', '.local/share/maws/replaced'])('keeps and expires through links down to share, never in its own folders: %s', async (name) => {
  await mkdir(join(root, 'data'));
  await mkdir(dirname(join(home, name)), { recursive: true });
  await symlink(join(root, 'data'), join(home, name));
  await file(at('CLAUDE.md'), 'old');
  const result = await act(await instruction('CLAUDE.md', (await shown()).text('CLAUDE.md'), 'new'));
  if (name.includes('maws')) {
    expect(result).toEqual({ is: 'refused', why: 'disk' });
    expect(await names(join(root, 'data'))).toEqual([]);
    expect(await text(at('CLAUDE.md'))).toBe('old');
  } else {
    expect(result).toEqual({ is: 'done', kept: 'folder' });
    expect(await text((await kept())['CLAUDE.md']!)).toBe('old');
    await sweepReplaced(home, Date.now() + 32 * 86_400_000);
    expect(await kept()).toEqual({});
  }
});

it('never takes the same inode on another volume for a second link to the old instruction', async () => {
  const place = at('CLAUDE.md');
  await file(place, 'old');
  const item = ItemSchema.parse({ do: 'text-remove', id: 'CLAUDE.md', was: (await shown()).text('CLAUDE.md') });
  let saved = '';
  await act({ item }, { keep: async (path) => {
    saved = path;
    vi.mocked(rename).mockRejectedValueOnce(new Error('cannot restore'));
    throw new Error('cannot retain');
  } });
  const original = await lstat(saved, { bigint: true });
  await file(place, 'on another mount');
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  vi.mocked(lstat).mockImplementation(async (path, options) => {
    const info = await fs.lstat(path, options);
    if (path === place && options?.bigint) {
      info.dev = original.dev + 1n;
      info.ino = original.ino;
    }
    return info;
  });
  expect((await shown()).text('CLAUDE.md')).toBeNull();
  expect(await text(saved)).toBe('old');
});

it('judges the merged skill’s links where they will stand, including one to a sibling', async () => {
  await file(at('skills/labels/SKILL.md'), 'old');
  await file(at('skills/notes'), 'on X');
  await symlink('../notes', at('skills/labels/other'));
  expect(await act(await skill('labels', (await shown()).skill('labels'), [['SKILL.md', 'new']]))).toMatchObject({ is: 'done' });
  expect(await text(at('skills/labels/other'))).toBe('on X');
});
