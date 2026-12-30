// The skills and instructions of a list (RW10 G11, P4), from two real folders: what is in it and ticked at first, what each
// line sends, what stays here, and that what goes is what was looked over.
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ItemSchema } from '@shared/customized/act';
import { skillWord, type FileItem } from '@shared/customized/act-files';
import { beside } from '@shared/customized/beside';
import { marksUnder } from '@shared/customized/marks';
import type { Thing } from '@shared/customized/list';
import { lookAt } from '../../engine-host/customization/look';
import { createSetupFiles } from './setup-files';
import { filesGo } from './setup-list-files';
import { planOf } from './setup-list';

const KEY = 'a'.repeat(64);
const TOKEN = `ghp_${'a1'.repeat(18)}`;
const DAY = 86_400_000;
let root: string;
beforeEach(async () => void (root = await realpath(await mkdtemp(join(tmpdir(), 'maws-plan-')))));
afterEach(() => rm(root, { recursive: true, force: true }));
type Side = 'here' | 'there';
const home = (side: Side) => join(root, side);
const file = async (side: Side, path: string, says: string, { program = false, at = Date.now() } = {}) => {
  const to = join(home(side), '.claude', path);
  await mkdir(dirname(to), { recursive: true });
  await writeFile(to, says);
  if (program) await chmod(to, 0o755);
  await utimes(to, at / 1000, at / 1000);
  return to;
};
const both = async (path: string, says: string) => { await file('here', path, says); await file('there', path, says); };
const looked = async (side: Side) => {
  await mkdir(join(home(side), '.claude'), { recursive: true });
  return { look: await lookAt({ key: KEY, programs: [] }, { captureEnv: async () => ({ HOME: home(side) }), plugins: async () => [], marketplaces: async () => [], manifests: async () => [], platform: 'linux' }), maws: { read: true, rows: [], connectors: [] } };
};
const shown = async () => { const [here, there] = await Promise.all([looked('here'), looked('there')]); return { key: KEY, here: here.look, there: there.look, beside: beside(here, there), markets: [], home: home('here'), files: {} }; };
const plan = async (of?: Thing, amounts = {}) => {
  const planned = planOf({ ...(await shown()), files: amounts }, of);
  for (const { item, listed } of planned) {
    expect(item === null).toBe(listed.no !== null);
    if (item !== null) expect(ItemSchema.parse(item)).toEqual(item);
  }
  return planned;
};
const files = () => createSetupFiles(home('here'), 'linux');
const folder = () => join(home('here'), '.claude');

it('adds what isn’t there, ticks what is only short of files, and leaves what is otherwise by hand', async () => {
  await file('here', 'skills/labels/SKILL.md', '---\ndescription: Places labels.\n---\n');
  await file('here', 'skills/labels/place.py', 'x', { program: true });
  await file('here', 'skills/labels/.env', 'KEY=PLANTED');
  await both('skills/short/SKILL.md', '# Short\n');
  await file('here', 'skills/short/more.md', 'more');
  await both('skills/import/SKILL.md', '# Import\n');
  await file('here', 'skills/import/a.md', 'mine', { at: Date.now() - 3 * DAY });
  await file('there', 'skills/import/a.md', 'theirs', { at: Date.now() - DAY });
  await file('there', 'skills/import/notes.md', 'only there');
  await file('there', 'skills/theirs/SKILL.md', '# Theirs\n');
  await both('skills/same/SKILL.md', '# Same\n');
  await file('here', 'agents/reviewer.md', 'You review.');
  await file('here', 'rules/keys.md', `Use ${TOKEN}`);
  await file('here', 'CLAUDE.md', 'mine');
  await file('there', 'CLAUDE.md', 'theirs', { at: Date.now() + DAY });
  const planned = await plan();
  expect(planned.map(({ listed }) => [listed.group, listed.do, listed.id, listed.ticked])).toEqual([
    ['added', 'skill-put', 'labels', true], ['added', 'text-put', 'agents/reviewer.md', true], ['added', 'text-put', 'rules/keys.md', false],
    ['raised', 'skill-put', 'short', true], ['otherwise', 'skill-put', 'import', false], ['otherwise', 'text-put', 'CLAUDE.md', false],
  ]);
  const of = (id: string) => planned.find(({ listed }) => listed.id === id)!.listed;
  expect(of('labels')).toMatchObject({ file: { files: 3, goes: 2, must: null, programs: ['place.py'], both: false }, options: [{ name: '.env', is: 'chosen', value: null }] });
  expect(of('import').file).toMatchObject({ files: 2, goes: 1, differ: 1, newer: { files: 1 }, stay: ['notes.md'] });
  expect(of('rules/keys.md')).toMatchObject({ file: { must: ['rules/keys.md'], kind: 'rule' }, options: [{ name: 'rules/keys.md', is: 'chosen' }] });
  expect(of('CLAUDE.md').file).toMatchObject({ both: true, kind: 'memory', newer: { files: 1 } });
  expect(JSON.stringify(planned.map(({ listed }) => listed))).not.toMatch(/PLANTED|ghp_/);
  expect(await plan({ do: 'skill-remove', id: 'theirs' })).toMatchObject([{ item: { do: 'skill-remove', id: 'theirs' }, listed: { group: 'asked', file: { files: 1 } } }]);
  expect(await plan({ do: 'text-remove', id: 'agents/reviewer.md' }), 'which isn’t there').toEqual([]);
  expect((await plan({ do: 'text-put', id: 'CLAUDE.md' })).map(({ listed }) => [listed.do, listed.group, listed.ticked])).toEqual([['text-put', 'asked', true]]);
});

it('is nothing of a machine that takes none of these', async () => {
  await file('here', 'skills/labels/SKILL.md', 'x');
  expect(planOf({ ...(await shown()), files: null })).toEqual([]);
});

it('sends what is ticked of what looks like a key, and says what stays; that machine’s own keys aren’t asked about', async () => {
  await both('skills/labels/SKILL.md', '# Labels\n');
  await file('here', 'skills/labels/.env', 'KEY=mine');
  await file('there', 'skills/labels/.env', 'KEY=theirs');
  await file('here', 'skills/labels/deploy.pem', 'PEM');
  await file('here', 'skills/labels/x.md', 'x');
  const [{ item, listed, files: sends }] = (await plan()) as [Awaited<ReturnType<typeof plan>>[number]];
  expect(listed.options.map(({ name }) => name)).toEqual(['deploy.pem']);
  const go = (...given: { name: string; value?: string }[]) => filesGo(item as FileItem, sends!, listed.file!.must, given);
  expect(go()).toMatchObject({ item: { files: [{ path: 'x.md', size: 1 }] }, without: ['deploy.pem'] });
  expect(go({ name: 'deploy.pem' })).toMatchObject({ item: { files: [{ path: 'x.md', size: 1 }, { path: 'deploy.pem', size: 3 }] }, without: [] });
  for (const given of [{ name: '.env' }, { name: 'x.md' }, { name: 'deploy.pem', value: 'typed' }]) expect(go(given), given.name).toBeNull();
});

it('a skill whose own words hold a key goes only with them', async () => {
  await file('here', 'skills/labels/SKILL.md', `Use ${TOKEN}`);
  await file('here', 'skills/labels/x.md', 'x');
  const [{ item, listed, files: sends }] = (await plan()) as [Awaited<ReturnType<typeof plan>>[number]];
  expect([listed.ticked, listed.file!.must]).toEqual([false, ['SKILL.md']]);
  expect(filesGo(item as FileItem, sends!, listed.file!.must, [])).toBeNull();
  expect(filesGo(item as FileItem, sends!, listed.file!.must, [{ name: 'SKILL.md' }])).not.toBeNull();
});

it('takes the bytes that were looked over, together where they are small, and none of what changed since', async () => {
  await file('here', 'skills/labels/SKILL.md', '# Labels\n');
  await file('here', 'skills/labels/bin/place.py', 'program', { program: true });
  await mkdir(join(root, 'here/shared'), { recursive: true });
  await writeFile(join(root, 'here/shared/x.txt'), 'shared');
  await symlink(join(root, 'here/shared'), join(folder(), 'skills/labels/lib')); // goes as what it leads to
  await symlink('..', join(folder(), 'skills/labels/bin/again')); // leads into itself, and is nothing to send
  await file('here', 'agents/reviewer.md', 'You review.');
  await file('here', 'agents/empty.md', '');
  await file('here', 'CLAUDE.md', 'mine');
  const planned = await plan();
  const all = planned.map(({ item, files: sends, listed }) => { const { item: goes, files: of } = filesGo(item as FileItem, sends!, listed.file!.must, [])!; return { item: goes, files: of }; });
  const { items, bundles } = await files().pack(folder(), KEY, all);
  expect(bundles).toHaveLength(1);
  const whole = bundles[0]!;
  const sha256 = createHash('sha256').update(whole).digest('hex');
  const says = (item: FileItem | null): unknown => {
    if (item === null || !('bundle' in item) || item.bundle === undefined) return item?.id;
    expect(item.bundle.sha256).toBe(sha256);
    let at = item.bundle.from;
    const take = (size: number) => String(whole.subarray(at, (at += size)));
    return item.do === 'skill-put' ? item.files.map(({ path, size, program }) => [path, take(size), program === true]) : take((item as Extract<FileItem, { do: 'text-put' }>).size);
  };
  expect(items.map(says)).toEqual([[['SKILL.md', '# Labels\n', false], ['bin/place.py', 'program', true], ['lib/x.txt', 'shared', false]], 'agents/empty.md', 'You review.', 'mine']);
  await writeFile(join(root, 'here/shared/x.txt'), 'changed');
  expect((await files().pack(folder(), KEY, all)).items.map((item) => item?.id ?? null)).toEqual([null, 'agents/empty.md', 'agents/reviewer.md', 'CLAUDE.md']);
});

it('refuses a skill of more than 20 MB with its size, and sends one of 20', async () => {
  const big = await file('here', 'skills/big/SKILL.md', '# Big\n');
  await file('here', 'skills/big/data.bin', 'x');
  await truncate(join(dirname(big), 'data.bin'), 20 * 1024 * 1024 - 6);
  const [whole] = await plan();
  expect(whole!.listed).toMatchObject({ no: null, file: { files: 2, bytes: 20 * 1024 * 1024 } });
  const { bundles } = await files().pack(folder(), KEY, [{ item: whole!.item as FileItem, files: whole!.files! }]);
  expect(bundles.map(({ length }) => length)).toEqual([20 * 1024 * 1024]);
  await truncate(join(dirname(big), 'data.bin'), 23 * 1024 * 1024);
  const amounts = await files().amounts(folder(), KEY, ['big', 'none']);
  expect(amounts).toEqual({ big: { files: 2, bytes: 23 * 1024 * 1024 + 6 } });
  for (const of of [undefined, { do: 'skill-put' as const, id: 'big' }]) expect((await plan(of, amounts)).map(({ item, listed }) => [item, listed.no, listed.ticked, listed.file!.bytes])).toEqual([[null, 'large', false, 23 * 1024 * 1024 + 6]]);
});

it('makes no change by what it couldn’t look into', async () => {
  await file('here', 'skills/labels/SKILL.md', '# Labels\n');
  await mkdir(join(root, 'out'));
  await writeFile(join(root, 'out/SKILL.md'), 'x');
  await mkdir(join(home('there'), '.claude/skills'), { recursive: true });
  await symlink(join(root, 'out'), join(home('there'), '.claude/skills/labels'));
  expect(skillWord(marksUnder(KEY), (await shown()).there.skills.rows[0])).toBeNull();
  expect([await plan(), await plan({ do: 'skill-put', id: 'labels' }), await plan({ do: 'skill-remove', id: 'labels' })]).toEqual([[], [], []]);
});
it('requires a separate tick for a key anywhere in a large file, and checks again when packing', async () => {
  const big = 'data\n'.repeat(300_000) + TOKEN;
  await file('here', 'skills/labels/SKILL.md', 'labels');
  await file('here', 'skills/labels/sample', big);
  const [one] = await plan();
  expect(one!.listed.options.map(({ name }) => name)).toEqual(['sample']);
  const go = (...given: { name: string }[]) => filesGo(one!.item as FileItem, one!.files!, null, given)!;
  expect((await files().pack(folder(), KEY, [go()])).bundles.map(String)).toEqual(['labels']);
  const ticked = go({ name: 'sample' });
  expect((await files().pack(folder(), KEY, [ticked])).bundles[0]!.length).toBe(big.length + 6);
  delete ticked.files.sends[1]!.key; // a look that didn't scan this file
  expect((await files().pack(folder(), KEY, [ticked])).items).toEqual([null]);
});

it('withholds the local text of an instruction with a key', async () => {
  await file('here', 'CLAUDE.md', TOKEN);
  const [one] = await plan();
  expect(await files().text(folder(), KEY, 'CLAUDE.md', one!.files!.keys[0]!.mark)).toEqual({ why: 'key-here' });
});

it('checks the name a link leads to, also if it changes to a key of the same bytes after the look', async () => {
  await file('here', 'skills/labels/SKILL.md', 'labels');
  const from = await file('here', 'skills/labels/sample', 'DATA=mine');
  const key = join(home('here'), '.env');
  await writeFile(key, 'DATA=mine');
  const [plain] = await plan();
  await rm(from);
  await symlink(key, from);
  const [linked] = await plan();
  expect(linked!.listed.options.map(({ name }) => name)).toEqual(['sample']);
  expect((await files().pack(folder(), KEY, [{ item: plain!.item as FileItem, files: plain!.files! }])).items).toEqual([null]);
});

it('a missing .env alone is an option on that skill, not a difference or part of the whole list', async () => {
  await both('skills/labels/SKILL.md', 'labels');
  await file('here', 'skills/labels/.env', 'DATA=mine');
  expect((await shown()).beside.skills.rows[0]!.is).toBe('same');
  expect(await plan()).toEqual([]);
  const [one] = await plan({ do: 'skill-put', id: 'labels' });
  expect(one!.listed).toMatchObject({ options: [{ name: '.env' }], file: { goes: 0, must: ['.env'] } });
  expect(filesGo(one!.item as FileItem, one!.files!, one!.listed.file!.must, [])).toBeNull();
});
