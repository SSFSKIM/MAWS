import { appendFileSync, chmodSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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

it('waits, as the host that goes on with a launch, for the last message its journal holds', async () => {
  const first = keeper();
  first.note('s', true);
  const { name } = await turn(first, 'a');
  first.note('s', false);
  first.message('b');
  first.leave();
  const successor = keeper({ adopted: true, resumed: true });
  successor.message('b'); // from the journal, before the session is ready
  successor.note('s', true);
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(successor.point.mark).toBeNull();
  write('s', 'b');
  expect(await stated(successor)).toEqual({ name, mark: 'b' });
});

it('recovers at rest when the transcript comes back after a failed read', async () => {
  const k = keeper();
  const { name } = await turn(k, 'a');
  const path = join(dir, 's.jsonl');
  const away = join(dir, 'away');
  renameSync(path, away);
  await vi.waitFor(() => expect(k.point).toEqual({ name: null, mark: null }), { timeout: 8000 });
  write('s', 'b');
  await vi.waitFor(() => expect(k.point.name).toEqual(expect.any(String)), { timeout: 8000 });
  expect(k.point.name).not.toBe(name);
  expect(k.point.mark).toBeNull(); // a replacement is a cut
  write('s', 'c');
  await vi.waitFor(() => expect(k.point.mark).toBe('c'), { timeout: 8000 });
}, 30_000);

it('still waits for the final row when the transcript itself took longer than the write retries to return', async () => {
  const path = join(dir, 's.jsonl');
  const away = join(dir, 'away');
  let missing = false;
  let reads = 0;
  const k = keeper({ transcript: () => {
    if (missing && ++reads === 8) renameSync(away, path);
    if (reads === 9) write('s', 'b');
    return path;
  } });
  const { name } = await turn(k, 'a');
  k.note('s', false);
  k.message('b');
  renameSync(path, away);
  missing = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    k.note('s', true);
    await vi.waitFor(async () => {
      await vi.advanceTimersToNextTimerAsync();
      expect(k.point).toEqual({ name, mark: 'b' });
    }, { timeout: 3000, interval: 10 });
  } finally {
    k.leave();
    vi.useRealTimers();
  }
});

it('finds the inherited journal row even when a long message puts its uuid outside the last megabyte', async () => {
  const first = keeper();
  first.note('s', false);
  first.message('journal');
  const rows = [
    { type: 'assistant', uuid: 'journal', message: 'x'.repeat(2 << 20) },
    { type: 'system', subtype: 'local_command', uuid: 'later' },
  ];
  writeFileSync(join(dir, 's.jsonl'), rows.map((row) => JSON.stringify(row) + '\n').join(''));
  first.note('s', true);
  const before = await stated(first);
  expect(before.mark).toBe('later');
  first.leave();
  const next = keeper({ adopted: true, resumed: true });
  next.message('journal');
  next.note('s', true);
  await vi.waitFor(() => expect(next.point).toEqual(before), { timeout: 5000 });
}, 10_000);

it('follows what another process adds to the transcript while it rests', async () => {
  const k = keeper();
  k.note('s', true);
  const { name } = await turn(k, 'a');
  await new Promise((resolve) => setTimeout(resolve, 100));
  write('s', 'in a terminal');
  await vi.waitFor(() => expect(k.point).toEqual({ name, mark: 'in a terminal' }), { timeout: 8000 });
}, 10_000);

it('waits, as that host, for a message that came while no host ran, and not for one the transcript had before', async () => {
  const first = keeper();
  first.note('s', true);
  const { name } = await turn(first, 'a');
  appendFileSync(join(dir, 's.jsonl'), `${JSON.stringify({ type: 'system', subtype: 'local_command', uuid: 'later' })}\n`);
  await vi.waitFor(() => expect(first.point.mark).toBe('later'), { timeout: 8000 });
  first.leave();
  const calm = keeper({ adopted: true, resumed: true });
  calm.message('a');
  calm.note('s', true);
  expect(await stated(calm)).toEqual({ name, mark: 'later' });
  calm.leave();
  const busy = keeper({ adopted: true, resumed: true });
  busy.message('b');
  busy.note('s', true);
  // and for the first message of a conversation that was empty until then
  const fresh = keeper({ file: join(dir, 'state', 'new.point.json') });
  fresh.note('new', true);
  expect((await stated(fresh)).mark).toBe('empty');
  fresh.leave();
  const next = keeper({ file: join(dir, 'state', 'new.point.json'), adopted: true });
  next.message('first');
  next.note('new', true);
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect([busy.point.mark, next.point.mark]).toEqual([null, null]);
  write('new', 'first');
  expect((await stated(next)).mark).toBe('first');
}, 10_000);

it('keeps the name of a transcript that was another one meanwhile, though it ends as before', async () => {
  const first = keeper();
  first.note('s', true);
  const { name } = await turn(first, 'a');
  const path = join(dir, 's.jsonl');
  const was = readFileSync(path);
  write('s', 'b');
  await vi.waitFor(() => expect(first.point.mark).toBe('b'), { timeout: 8000 });
  writeFileSync(path, was);
  await vi.waitFor(() => expect(first.point.name).not.toBe(name), { timeout: 8000 });
  await first.end();
  const second = keeper({ launchId: 'L2', resumed: true });
  second.note('s', true);
  await vi.waitFor(() => expect(second.point.name).toBe(first.point.name));
}, 20_000);

it('gives a new name where a message came with nothing running and the host died before the transcript had it', async () => {
  const first = keeper();
  first.note('s', true);
  const { name } = await turn(first, 'a');
  first.message('late');
  first.leave();
  const second = keeper({ launchId: 'L2', resumed: true });
  second.note('s', true);
  expect((await stated(second)).name).not.toBe(name);
});

it('leaves no proof behind where it could not say that the session was at work', async () => {
  const first = keeper();
  first.note('s', true);
  const { name } = await turn(first, 'a');
  chmodSync(join(dir, 'state'), 0o500); // no file can be made beside it; the one there can still be written
  first.note('s', false);
  first.leave();
  chmodSync(join(dir, 'state'), 0o700);
  const second = keeper({ launchId: 'L2', resumed: true });
  second.note('s', true);
  expect((await stated(second)).name).not.toBe(name);
});

it('gives a new name after a /clear, on going back to the session before it, after a rewind, and for a kept file it cannot read', async () => {
  const k = keeper();
  k.note('s', true);
  const names = [(await turn(k, 'a')).name];
  names.push((await turn(k, 'x', 'cleared')).name);
  names.push((await turn(k, 'b')).name);
  k.rewound();
  expect(k.point).toEqual({ name: null, mark: null });
  await vi.waitFor(() => expect(k.point.name).not.toBeNull());
  expect(k.point.mark).toBeNull(); // the last row is on the branch left too
  names.push(k.point.name);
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
