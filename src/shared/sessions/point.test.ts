import { appendFileSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { advancePoint, beginPoint, pointOf, reaches, type PointRead } from './point';

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-point-'));
  path = join(dir, 't.jsonl');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const line = (row: Record<string, unknown>) => `${JSON.stringify(row)}\n`;
const add = (...rows: Record<string, unknown>[]) => appendFileSync(path, rows.map(line).join(''));
const user = (uuid: string) => ({ type: 'user', uuid, message: { role: 'user', content: 'x' } });
const rewind = (leafUuid: string) => ({ type: 'last-prompt', rewound: true, explicit: true, leafUuid, cutUuid: 'c' });
const on = async (read: PointRead) => (await advancePoint(path, read))!.read;
const said = (read: PointRead) => pointOf(read, true);

describe('advancePoint', () => {
  it('reads the same however the transcript came: whole, or a piece at a time', async () => {
    let read = beginPoint('s');
    const pieces = [[user('a')], [rewind('a')], [user('b'), { type: 'system', subtype: 'turn_duration', uuid: 'q' }], [rewind('a'), user('c')], [{ type: 'mode' }]];
    for (const piece of pieces) {
      add(...piece);
      read = await on(read);
    }
    expect(read).toEqual(await on(beginPoint('s')));
    expect(said(read).mark).toBe('c');
  });

  it('takes a line only once it is whole, one longer than a read included', async () => {
    const long = line({ ...user('long'), pad: 'p'.repeat(3 << 20) });
    writeFileSync(path, line(user('a')) + long.slice(0, -10));
    const read = await on(beginPoint('s'));
    expect(said(read).mark).toBe('a');
    appendFileSync(path, long.slice(-10));
    expect(said(await on(read)).mark).toBe('long');
  });

  it('gives a new name at each rewind, two to the same message included', async () => {
    add(user('a'), user('b'));
    const names = [await on(beginPoint('s'))];
    for (let i = 0; i < 2; i++) {
      add(rewind('a'));
      names.push(await on(names.at(-1)!));
    }
    expect(new Set(names.map((read) => said(read).name)).size).toBe(3);
  });

  // the last row is on the branch left too, so a view that shows it may not have seen the rewind
  it('has no mark after a rewind or a move until a row follows', async () => {
    for (const seam of [rewind('a'), { type: 'continued-in', sessionId: 's', continuedInSessionId: 'n' }]) {
      add(user('a'));
      const read = await on(beginPoint('s'));
      add(seam);
      const after = await on(read);
      expect(said(after)).toEqual({ name: expect.any(String), mark: null });
      add(user('b'));
      expect(said(await on(after)).mark).toBe('b');
    }
  });

  it('counts a move until the session goes on itself', async () => {
    add(user('a'));
    const read = await on(beginPoint('s'));
    add({ type: 'continued-in', sessionId: 's', continuedInSessionId: 'n' });
    const moved = await on(read);
    expect(said(moved).name).not.toBe(said(read).name);
    add(user('b'));
    expect(said(await on(moved)).name).toBe(said(read).name);
  });

  it('gives a new name to a transcript replaced or cut back, though the same row ends it', async () => {
    add(user('a'), user('b'));
    const read = await on(beginPoint('s'));
    writeFileSync(path, line(user('b')));
    const cut = await on(read);
    expect(said(cut).name).not.toBe(said(read).name);
    expect(said(cut).mark).toBeNull(); // a view of the one before may show this row too
    add(user('c'));
    expect(said(await on(cut))).toEqual({ name: said(cut).name, mark: 'c' });
    unlinkSync(path);
    expect(await advancePoint(path, cut)).toBeNull();
  });

  it('gives a new name to a transcript written over where it was read, at the same length or longer', async () => {
    add(user('a'), user('b'));
    const read = await on(beginPoint('s'));
    for (const more of ['', line(user('d'))]) {
      writeFileSync(path, line(user('a')) + line(user('c')) + more);
      const over = await on(read);
      expect(said(over).name).not.toBe(said(read).name);
    }
  });

  it('says whether what follows holds a row', async () => {
    add(user('a'));
    const { read, saw } = (await advancePoint(path, beginPoint('s'), 'a'))!;
    expect(saw).toBe(true);
    add({ ...user('b'), parentUuid: 'z' });
    expect((await advancePoint(path, read, 'z'))!.saw).toBe(false);
  });
});

it('a row of a kind not known here reaches the conversation; the engine’s own notes do not', () => {
  const row = (type: string, more: object = {}) => ({ type, uuid: 'u', ...more });
  for (const counted of [row('user'), row('new_kind'), row('system', { subtype: 'new_kind' }), row('attachment', { attachment: { type: 'new_kind' } }), row('attachment', { attachment: { type: 'queued_command' } })]) expect(reaches(counted), JSON.stringify(counted)).toBe(true);
  for (const quiet of [row('progress'), row('user', { isSidechain: true }), row('system', { subtype: 'turn_duration' }), row('attachment', { attachment: { type: 'date_change' } }), row('attachment', { attachment: { type: 'hook_additional_context', hookEvent: 'SessionStart' } }), { type: 'user' }]) expect(reaches(quiet), JSON.stringify(quiet)).toBe(false);
});
