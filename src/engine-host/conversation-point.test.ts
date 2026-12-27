import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ConversationPoint } from '@shared/sessions/point';
import { ConversationKeeper, type ConversationKeeperOptions } from './conversation-point';

let dir: string;
const said: ConversationPoint[] = [];
const keepers: ConversationKeeper[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-point-'));
  said.length = 0;
});
afterEach(() => {
  for (const keeper of keepers.splice(0)) keeper.leave();
  rmSync(dir, { recursive: true, force: true });
});

const keeper = (over: Partial<ConversationKeeperOptions> = {}): ConversationKeeper => {
  const made: ConversationKeeper = new ConversationKeeper({
    file: join(dir, 'state', 'app.point.json'), launchId: 'L1', adopted: false, resumed: false,
    transcript: (session) => join(dir, `${session}.jsonl`), changed: () => void said.push(made.point), log: () => {}, ...over,
  });
  keepers.push(made);
  return made;
};
const write = (session: string, ...uuids: string[]) => appendFileSync(join(dir, `${session}.jsonl`), uuids.map((uuid) => `${JSON.stringify({ type: 'user', uuid })}\n`).join(''));
const stated = async (of: ConversationKeeper): Promise<ConversationPoint> => {
  await vi.waitFor(() => expect(of.point.mark).not.toBeNull(), { timeout: 5000 });
  return of.point;
};
/** A turn that leaves `uuid` in the transcript, and what is stated after it. */
const turn = async (of: ConversationKeeper, uuid: string, session = 's') => {
  of.note(session, false);
  of.message(uuid);
  write(session, uuid);
  of.note(session, true);
  return stated(of);
};

it('states no mark while the session works, and the next one with the name kept', async () => {
  const k = keeper();
  k.note('s', true);
  const empty = await stated(k);
  k.note('s', false);
  expect(k.point).toEqual({ name: empty.name, mark: null });
  expect(await turn(k, 'a')).toEqual({ name: empty.name, mark: 'a' });
});

it('waits for the transcript to hold what the stream showed, rather than state the mark before it', async () => {
  const k = keeper();
  k.note('s', true);
  await stated(k);
  await turn(k, 'a');
  k.note('s', false);
  k.message('b');
  k.note('s', true);
  said.length = 0;
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(said).toEqual([]);
  write('s', 'b');
  expect((await stated(k)).mark).toBe('b');
});

it('withdraws the mark for a message that comes with nothing running', async () => {
  const k = keeper();
  k.note('s', true);
  await stated(k);
  k.message('late');
  expect(k.point.mark).toBeNull();
  write('s', 'late');
  expect((await stated(k)).mark).toBe('late');
});

it('keeps the name over a relaunch from rest, and over one with rows added meanwhile', async () => {
  const first = keeper();
  first.note('s', true);
  const { name } = await turn(first, 'a');
  await first.end();
  expect(first.point).toEqual({ name, mark: 'a' });
  write('s', 'by another program');
  const second = keeper({ launchId: 'L2', resumed: true });
  second.note('s', true);
  expect(await stated(second)).toEqual({ name, mark: 'by another program' });
});

it.each([
  ['the host died with a turn open', (k: ConversationKeeper) => k.note('s', false)],
  ['it died before the transcript was read to the turn’s end', (k: ConversationKeeper) => (k.note('s', false), k.message('b'), k.note('s', true))],
])('gives a new name where %s, though the transcript is as it was', async (_what, died) => {
  const first = keeper();
  first.note('s', true);
  const before = await turn(first, 'a');
  died(first);
  first.leave();
  const second = keeper({ launchId: 'L2', resumed: true });
  second.note('s', true);
  const after = await stated(second);
  expect(after.mark).toBe(before.mark);
  expect(after.name).not.toBe(before.name);
});

it('keeps the name where another host goes on with the launch that was at work', async () => {
  const first = keeper();
  first.note('s', true);
  const { name } = await turn(first, 'a');
  first.note('s', false);
  first.leave();
  const successor = keeper({ adopted: true, resumed: true });
  write('s', 'b');
  successor.note('s', true);
  expect(await stated(successor)).toEqual({ name, mark: 'b' });
});

it('gives a new name after a /clear, on going back to the session before it, after a rewind, and for a kept file it cannot read', async () => {
  const k = keeper();
  k.note('s', true);
  const names = [(await turn(k, 'a')).name];
  names.push((await turn(k, 'x', 'cleared')).name);
  names.push((await turn(k, 'b')).name);
  k.rewound();
  expect(k.point).toEqual({ name: null, mark: null });
  names.push((await stated(k)).name);
  k.leave();
  writeFileSync(join(dir, 'state', 'app.point.json'), '{');
  const next = keeper({ launchId: 'L2', resumed: true });
  next.note('s', true);
  names.push((await stated(next)).name);
  expect(new Set(names).size).toBe(names.length);
});

it('states nothing of a resumed conversation whose transcript is not there', async () => {
  const k = keeper({ resumed: true });
  k.note('s', true);
  await k.end();
  expect(k.point).toEqual({ name: null, mark: null });
});
