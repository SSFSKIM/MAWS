// A list of changes to this machine's setup under everything that can end it in the middle: what is told of each item, what
// is on the disk meanwhile, and that no item is begun twice or without being written down.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { MACHINE_CUSTOMIZE_ACT, type CustomizeArgs, type End, type Item } from '@shared/customized/act';
import { OpLedger } from '@shared/host/op-ledger';
import type { SessionRanks } from './authorize';
import { Customizer } from './customize';

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'maws-customize-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const off = (id: string): Item => ({ do: 'plugin-off', id: `${id}@market`, was: 'a'.repeat(22) });
const list = (...ids: string[]): CustomizeArgs => ({ key: 'b'.repeat(64), folder: '/home/me/.claude', items: ids.map(off) });
const DONE: End = { is: 'done' };

function machine(answers: (at: number) => End | null | Promise<End | null> = () => DONE) {
  const asked: string[] = [];
  const is = { owner: true, manages: true, closed: null as null | 'read-only', offered: true, moved: 0 };
  const ranks = (): SessionRanks => ({ current: () => is.moved-- <= 0, ownsItself: () => is.owner, holdsRight: () => is.manages, holds: () => false, ownsMachine: () => false });
  const customizer = new Customizer({
    dir: () => dir,
    dispatch: (async (_owner: string, name: string, input: { at: number; item: Item } | undefined) => {
      const one = name === 'customization.apply' || name === 'customization.applyFiles';
      asked.push(one ? input!.item.id : name.replace('customization.', ''));
      if (!one) return { ok: true };
      const end = await answers(input!.at);
      return end === null ? { ok: false, error: { code: 'host_gone', message: 'PLANTED' } } : { ok: true, value: end };
    }) as never,
    engineHostOffers: () => is.offered,
    ranks: () => Promise.resolve(ranks()),
    closed: () => is.closed,
    now: () => 1_000,
    log: () => {},
    watchMs: 5,
  });
  const ends = async (args: CustomizeArgs, op = 'op-1') => {
    const result = await customizer.run(op, 'me', args);
    return result.ok ? (result.value as { ends: End[] }).ends.map(({ is, why }) => (why === undefined ? is : `${is} ${why}`)) : result.error.code;
  };
  return { customizer, asked, is, ends };
}
const files = () => (existsSync(join(dir, 'customize')) ? readdirSync(join(dir, 'customize')) : []);

it('does one after the other, and then has the chats read their plugins again, once', async () => {
  const { asked, ends } = machine((at) => (at === 1 ? { is: 'refused', why: 'org' } : DONE));
  expect(await ends(list('one', 'two', 'three'))).toEqual(['done', 'refused org', 'done']);
  expect(asked).toEqual(['one@market', 'two@market', 'three@market', 'applied']);
});

it('writes each down before it is begun, with no name in it, under a name nobody chose', async () => {
  const seen: string[] = [];
  const { customizer, ends } = machine(() => (seen.push(readFileSync(join(dir, 'customize', files()[0]!), 'utf8')), DONE));
  await ends(list('one', 'two'), '../../away');
  expect(files()).toHaveLength(1);
  expect(files()[0]).toMatch(/^[\w-]{43}\.jsonl$/);
  expect(seen.map((text) => text.trim().split('\n').map((line) => JSON.parse(line)))).toEqual([
    [{ items: 2 }, { at: 0, t: 1_000 }],
    [{ items: 2 }, { at: 0, t: 1_000 }, { at: 0, is: 'done' }, { at: 1, t: 1_000 }],
  ]);
  customizer.kept('../../away');
  expect(files()).toEqual([]);
});

it('begins nothing it can’t write down', async () => {
  writeFileSync(join(dir, 'customize'), 'a file where the folder should be');
  const { asked, ends } = machine();
  expect(await ends(list('one', 'two'))).toEqual(['refused unwritten', 'refused unwritten']);
  expect(asked).toEqual([]);
});

it('asks before each whether it is still theirs to do', async () => {
  const { asked, is, ends } = machine((at) => { if (at === 0) is.owner = false; return DONE; });
  expect(await ends(list('one', 'two', 'three'))).toEqual(['done', 'refused right', 'refused right']);
  expect(asked).toEqual(['one@market', 'applied']);
  expect(await ends(list('one'))).toBe('owners-only');
  Object.assign(is, { owner: true, manages: false });
  expect(await ends(list('one'))).toBe('grade');
  Object.assign(is, { manages: true, closed: 'read-only' });
  expect(await ends(list('one'))).toBe('read-only');
  Object.assign(is, { closed: null, offered: false });
  expect(await ends(list('one'))).toBe('not-offered');
  Object.assign(is, { offered: true, moved: 2 }); // what it was read on moved: it is read again
  expect(await ends(list('one'))).toEqual(['done']);
});

it('ends the item at work once it isn’t theirs to do any more, however long it waits there', async () => {
  for (const [lose, why] of [[{ owner: false }, 'right'], [{ closed: 'read-only' as const }, 'read-only']] as const) {
    let stopped = () => {};
    const { asked, is, ends } = machine(() => new Promise((done) => (stopped = () => done({ is: 'stopped', part: true }))));
    const all = ends(list('one', 'two'), `op-${why}`);
    await expect.poll(() => asked).toEqual(['one@market']);
    Object.assign(is, lose);
    await expect.poll(() => asked).toEqual(['one@market', 'applyStop']);
    const file = () => readFileSync(join(dir, 'customize', files()[0]!), 'utf8');
    Object.assign(is, { owner: true, closed: null }); // it comes back before the item has ended
    stopped();
    expect(await all).toEqual([`refused ${why}`, `refused ${why}`]);
    expect(asked).toEqual(['one@market', 'applyStop', 'applied']);
    expect(file()).toContain('"part":true');
    rmSync(join(dir, 'customize'), { recursive: true });
  }
});

it('takes no second list while one is at work, and tells of it only to whose it is', async () => {
  let go = () => {};
  const { customizer, asked, is, ends } = machine(() => new Promise((done) => (go = () => done({ is: 'stopped' }))));
  const first = ends(list('one', 'two'));
  await expect.poll(() => asked).toEqual(['one@market']);
  expect(await ends(list('three'), 'op-2')).toBe('busy');
  const told = async (member: string, op: string, stop = false) => (await customizer.customizing(member, { op, ...(stop && { stop: true }) }))();
  expect(await told('me', 'op-1')).toEqual({ ok: true, output: { known: true, ends: [], at: 0 } });
  expect(await told('another', 'op-1', true)).toEqual({ ok: true, output: { known: false, ends: [], at: null } });
  expect(asked).toEqual(['one@market']);
  await told('me', 'op-1', true);
  await told('me', 'op-1', true);
  expect(asked).toEqual(['one@market', 'applyStop']);
  go();
  expect(await first).toEqual(['stopped', 'not-begun']);
  is.owner = false;
  expect(await told('me', 'op-1')).toEqual({ ok: false, code: 'owners-only' });
});

it('begins nothing more once the engine host is gone', async () => {
  const { ends, asked } = machine((at) => (at === 1 ? null : DONE));
  expect(await ends(list('one', 'two', 'three'))).toEqual(['done', 'unknown', 'not-begun']);
  expect(asked).toEqual(['one@market', 'two@market', 'applied']);
});

it('after an end in the middle tells what had been told, and does nothing of it again', async () => {
  const claim = { member: 'me', device: 'd', fingerprint: 'f', target: null, name: MACHINE_CUSTOMIZE_ACT };
  const now = new Date().toISOString();
  const before = OpLedger.open(dir, 'ops.jsonl', { orphanAtOpen: true });
  for (const op of ['op-1', 'op-2']) before.begin(op, now, claim, () => null);
  const { customizer, asked } = machine((at) => (at === 0 ? { is: 'refused', why: 'no-access' } : new Promise(() => {})));
  void customizer.run('op-1', 'me', list('one', 'two', 'three'));
  await expect.poll(() => asked).toEqual(['one@market', 'two@market']);
  writeFileSync(join(dir, 'customize', `${'x'.repeat(43)}.jsonl`), '{"items":1}\n'); // of an operation that no ledger knows

  const ledger = OpLedger.open(dir, 'ops.jsonl', { orphanAtOpen: true });
  const next = machine();
  next.customizer.settle(ledger);
  expect(ledger.query('op-1', now, false)).toMatchObject({ state: 'done', outcome: { ok: true, value: { ends: [{ is: 'refused', why: 'no-access' }, { is: 'unknown' }, { is: 'not-begun' }] } } });
  expect(ledger.query('op-2', now, false), 'one that never wrote a line').toMatchObject({ state: 'expired' });
  expect(next.asked).toEqual([]);
  expect(files()).toEqual([]);
});

it('begins nothing of a list whose files aren’t there, gives each its own, and has them gone after it', async () => {
  const body = Buffer.from('Be brief.');
  const sha256 = createHash('sha256').update(body).digest('hex');
  const text: Item = { do: 'text-put', id: 'CLAUDE.md', was: 'absent', size: 9, bundle: { sha256, from: 0 } };
  const args: CustomizeArgs = { key: 'b'.repeat(64), folder: '/home/me/.claude', items: [text, off('one')] };
  const { customizer, asked, ends } = machine((at) => (at === 0 ? { is: 'done', kept: 'trash' } : DONE));
  expect(await ends(args)).toBe('files');
  const send = () => customizer.files.take({ member: 'me', device: '' }, { part: { id: 'i'.repeat(16), sha256, bytes: 9, offset: 0, data: body.toString('base64') } });
  send();
  expect(await ends(args)).toEqual(['done', 'done']);
  expect(asked).toEqual(['CLAUDE.md', 'one@market', 'applied']);
  expect(readFileSync(join(dir, 'customize', files()[0]!), 'utf8')).toContain('{"at":0,"is":"done","kept":"trash"}');
  expect(await ends(args)).toBe('files');
});
