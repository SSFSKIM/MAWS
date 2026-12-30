// The copies of recent conversations this Mac keeps on its disk (./saved.ts): when one is written, how many there are, to
// whom one is shown and what takes it away. The rule behind it is ../keep/'s and has its own tests; here it is a stand-in.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import type { SessionEvent } from '@shared/graph/events';
import { keptDisk, memoryStore, type KeptDisk } from '../../../test/support/kept-memory';
import type { Kept, KeptHeader, KeptUnder } from '../keep';
import type { Stands } from '../keep/sealed-store';
import { createSavedCopies, WRITE_EVERY_MS, type SavedCopies, type SavedCopiesDeps } from './saved';

const HERE = 'MachineRef0000000000' as MachineRef;
const X = 'MachineRef0000000001' as MachineRef;
const at = (session = 's1') => `${X}/${session}`;
const SECRET = 'SECRET-7f3a';

const told = <A extends unknown[]>() => {
  const all = new Set<(...args: A) => void>();
  return { on: (listener: (...args: A) => void) => (all.add(listener), () => void all.delete(listener)), tell: (...args: A) => [...all].forEach((one) => one(...args)) };
};
/** The rule, as a test says it. */
class Rule {
  under: KeptUnder | null = { mark: 'm1', binding: 'me' };
  mine: boolean | null = true;
  mark: string | null = 'm1'; // null: its machine hasn't said
  yours = true;
  changes = told<[]>();
  losses = told<[KeptHeader]>();
  clears = told<[]>();
  followed: string[] = [];
  stands = (header: { mark: string; binding: string }): Stands => (header.binding !== 'me' ? 'no' : this.mark === null ? 'unknown' : this.yours && header.mark === this.mark ? 'yes' : 'no');
  kept(disk: KeptDisk): Kept {
    return {
      store: memoryStore(disk)({ stands: this.stands, lost: (header: KeptHeader) => this.losses.tell(header), now: () => Date.now() } as never),
      under: () => this.under, forWait: () => 'no-copy', stands: this.stands, mine: () => this.mine, bound: () => ({ is: 'unread' }), boundAt: () => null,
      follow: ({ session }) => (this.followed.push(session), () => void this.followed.splice(this.followed.indexOf(session), 1)),
      heard: () => true, onChange: this.changes.on, onLost: this.losses.on, onCleared: this.clears.on, stop() {},
    };
  }
}

let disk: KeptDisk;
let rule: Rule;
let gone: (string | null)[];
let stamps: { of: string; under: string | null }[];
let heard: number | null;
let remembered: Set<string>;
let listed: Promise<void>;
let asks: Record<string, (input: never) => unknown>;
let copies: SavedCopies;
let moved: Set<string>;
let others: Set<string>;
function start(over: Partial<SavedCopiesDeps> = {}): Rule {
  const kept = rule.kept(disk);
  copies = createSavedCopies({
    kept, local: HERE, now: () => Date.now(), log: () => {},
    lists: () => ((been, shared) => ({ movedFrom: (_machine: string, session: string) => been.has(session), notAlone: (_machine: string, session: string) => shared.has(session) }))(new Set(moved), new Set(others)), listed: () => listed,
    register: (name, handler) => void (asks[name] = handler as never), emit: (name, payload) => void (name === 'remote.kept' ? stamps.push(payload as never) : gone.push(payload.of)),
    heardAt: () => heard, remembered: (_machine, session) => remembered.has(session), ...over,
  });
  store = kept.store;
  return rule;
}
let store: Kept['store'];
const said = (text: string, id = 'e1'): SessionEvent =>
  ({ id, sessionId: 's', at: '2026-12-29T10:00:00.000Z', seq: 1, agentId: null, parentToolUseId: null, kind: 'user.message', messageUuid: `u-${id}`, content: text, isReplay: false, isSynthetic: false, origin: 'human', bash: null }) as unknown as SessionEvent;
const keeps = (of = at(), lane = 'B') => (asks['remote.keeps']!({ of, lane } as never) as { under: string | null }).under;
/** Handed over as read under what it could be kept under then, or under `under`. */
const save = (text: string, of = at(), over: object = {}) => void asks['remote.save']!({ of, under: keeps(of) ?? 'none', asOf: '2026-12-29T10:00:00.000Z', place: null, text: JSON.stringify([said(text)]), ...over } as never);
const read = async (of = at()) => ((await asks['remote.saved']!({ of } as never)) as { copy: { asOf: string; place: object | null; text: string } | null }).copy;
const onDisk = () => [...disk.files.values()].map(({ value }) => value.toString());
const settle = () => vi.advanceTimersByTimeAsync(1);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-29T10:00:00.000Z') });
  disk = keptDisk();
  rule = new Rule();
  [gone, stamps, asks, moved, others, remembered, heard] = [[], [], {}, new Set(), new Set(), new Set(), null];
  listed = Promise.resolve();
  start();
});
afterEach(() => vi.useRealTimers());

it('gives the conversation to the next run, with when it was last known', async () => {
  save('hello', at(), { place: { anchor: 'r1', within: 12.5 } });
  await settle();
  start();
  const copy = await read();
  expect(copy).toMatchObject({ asOf: '2026-12-29T10:00:00.000Z', place: { anchor: 'r1', within: 12.5 } });
  expect(copy!.text).toContain('hello');
});

it('writes at once, then once a minute with the latest, and what waits at a quit', async () => {
  save('one');
  await settle();
  expect(onDisk()[0]).toContain('one');
  save('two');
  save('three');
  await vi.advanceTimersByTimeAsync(WRITE_EVERY_MS - 10);
  expect(onDisk()[0]).toContain('one');
  await vi.advanceTimersByTimeAsync(10);
  expect(onDisk()[0]).toContain('three');
  save('four');
  await copies.stop();
  expect(onDisk()[0]).toContain('four');
});

it('holds a window to the table: what may not be saved is not on the disk, whatever a window hands over', async () => {
  const use = { ...said(''), id: 'e2', kind: 'tool.use', toolUseId: 't', toolName: 'Bash', input: { command: SECRET }, apiMessageId: null, messageUuid: null };
  const odd = { ...said(''), id: 'e3', kind: 'subagent.finished', taskId: 't', status: SECRET };
  save('', at(), { text: JSON.stringify([said('hello'), use, odd, { kind: 'file', text: SECRET }, SECRET, null]) });
  await settle();
  expect(onDisk()[0]).toContain('hello');
  expect(onDisk()[0]).not.toContain(SECRET);
});

it('keeps nothing of this Mac’s own sessions, of one too large, or of what is no conversation', async () => {
  save('mine', `${HERE}/s1`);
  save('bare', 's1');
  save('x', at('big'), { text: JSON.stringify(Array.from({ length: 10 }, (_, i) => said('x'.repeat(40_000), `e${i}`))) });
  save('x', at('odd'), { text: '{"a":' });
  await settle();
  expect(disk.files.size).toBe(0);
});

it('is as old as the machine’s last word, whatever a window’s clock says: it runs on through a sleep', async () => {
  heard = Date.parse('2026-12-28T18:00:00.000Z');
  save('hello');
  await settle();
  expect(await read()).toMatchObject({ asOf: '2026-12-28T18:00:00.000Z' });
});

it('keeps nothing of a session its machine doesn’t say is this person’s alone, and nothing read before it did', async () => {
  rule.under = null;
  expect(keeps()).toBeNull();
  expect(rule.followed).toEqual(['s1']); // it is asked whose it is
  save('before');
  rule.under = { mark: 'm1', binding: 'me' };
  rule.changes.tell();
  await settle();
  expect(disk.files.size).toBe(0);
  expect(stamps).toEqual([{ of: at(), under: keeps() }]);
  save('after');
  await settle();
  expect(onDisk()[0]).toContain('after');
  expect(rule.followed).toEqual([]); // what is kept is asked about from there on
});

it.each<[string, () => void]>([
  ['another mark', () => void ((rule.under = { mark: 'm2', binding: 'me' }), (rule.mark = 'm2'))],
  ['another person or other keys', () => void (rule.under = { mark: 'm1', binding: 'you' })],
  ['a sign-out and the same person again', () => rule.clears.tell()],
  ['its being somebody else’s in the lists', () => void others.add('s1')],
])('refuses what was read before %s', async (_what, change) => {
  const under = keeps();
  save('fine');
  await settle();
  disk.files.clear();
  change();
  copies.refresh();
  expect(stamps.at(-1)?.under).not.toBe(under);
  save('late', at(), { under });
  await vi.advanceTimersByTimeAsync(WRITE_EVERY_MS);
  await copies.stop();
  expect(disk.files.size).toBe(0);
});

it('gives no copy of what main’s memory still has whole', async () => {
  save('hello');
  await settle();
  remembered.add('s1');
  expect(await read()).toBeNull();
});

it('one a window draws goes from its screen as it may not be shown, also without its file', async () => {
  start({ most: { copies: 1, bytes: 1e6 } });
  save('a', at('s1'));
  await settle();
  await read(at('s1'));
  save('b', at('s2'));
  await vi.advanceTimersByTimeAsync(10);
  expect([disk.files.size, gone]).toEqual([1, []]); // evicted, and there still
  rule.mark = null;
  rule.changes.tell();
  expect(gone).toEqual([]); // its machine can't tell
  rule.mark = 'm2';
  rule.changes.tell();
  expect(gone).toEqual([at('s1')]);
});

it('one that can’t be deleted is off the screen all the same', async () => {
  save('hello');
  await settle();
  await read();
  disk.stuck = true;
  rule.yours = false;
  store.look();
  rule.changes.tell();
  expect(gone).toEqual([at()]);
});

it('a session the lists take away is told at once, and nothing of before gets back in when they give it back', async () => {
  save('hello');
  await settle();
  await read();
  const under = keeps();
  save('waits');
  let land!: () => void;
  disk.writes = new Promise((resolve) => (land = resolve));
  await vi.advanceTimersByTimeAsync(WRITE_EVERY_MS); // under way
  save('waits too');
  moved.add('s1');
  copies.refresh();
  expect(gone).toEqual([at()]);
  copies.refresh();
  expect(gone).toEqual([at()]); // once
  moved.clear();
  copies.refresh();
  land();
  await vi.advanceTimersByTimeAsync(WRITE_EVERY_MS);
  save('late', at(), { under });
  await copies.stop();
  expect(onDisk().join()).not.toMatch(/waits|late/);
});

it('is not shown before the lists this Mac kept are read, which may bar it', async () => {
  save('hello');
  await settle();
  start();
  let settled!: () => void;
  listed = new Promise((resolve) => (settled = resolve));
  const copy = read();
  await settle();
  others.add('s1');
  settled();
  expect(await copy).toBeNull();
});

it('one write at a time, the latest after it, and a quit waits for both', async () => {
  let land!: () => void;
  disk.writes = new Promise((resolve) => (land = resolve));
  save('one');
  await settle();
  for (const text of ['two', 'three', 'four']) {
    save(text);
    await vi.advanceTimersByTimeAsync(WRITE_EVERY_MS);
  }
  let over = false;
  const stopped = copies.stop().then(() => (over = true));
  await settle();
  expect([over, disk.files.size]).toEqual([false, 0]);
  land();
  await stopped;
  expect(onDisk()).toEqual([expect.stringContaining('four')]);
});

it('two at once over the bound leave the newest', async () => {
  start({ most: { copies: 2, bytes: 1e6 } });
  save('a', at('s1'));
  save('a', at('s2'));
  await vi.advanceTimersByTimeAsync(10);
  save('b', at('s3'));
  save('b', at('s4'));
  await copies.stop();
  expect([...disk.files.values()].map(({ header }: { header: KeptHeader }) => header.session)).toEqual(['s3', 's4']);
});

it('a session that has no conversation any more has no copy', async () => {
  save('hello');
  await settle();
  save('', at(), { text: '[]' });
  await vi.advanceTimersByTimeAsync(WRITE_EVERY_MS);
  expect([disk.files.size, gone]).toEqual([0, []]);
});

it('a write under way when it is no longer allowed puts nothing back', async () => {
  save('hello');
  rule.yours = false;
  await settle();
  expect(disk.files.size).toBe(0);
});

it('goes from the disk and from the screen as its machine says no, and nothing brings it back', async () => {
  save('hello');
  await settle();
  save('later');
  rule.yours = false;
  rule.under = null;
  store.look();
  expect(disk.files.size).toBe(0);
  expect(gone).toEqual([at()]);
  await copies.stop();
  expect(disk.files.size).toBe(0);
  expect(await read()).toBeNull();
});

it('all of them go with who was signed in', async () => {
  save('hello');
  await settle();
  save('later');
  rule.clears.tell();
  await store.clear();
  await copies.stop();
  expect([gone[0], disk.files.size]).toEqual([null, 0]);
});

it('what the lists take away stays away though they give it back before the store gets to it, and a new one is kept', async () => {
  save('hello');
  await settle();
  copies.stop();
  start(); // another run: nobody has asked for it yet
  let open!: () => void;
  disk.gate = new Promise((resolve) => (open = resolve));
  const copy = read();
  await settle();
  moved.add('s1');
  copies.refresh();
  moved.clear();
  copies.refresh();
  open();
  disk.gate = null;
  expect(await copy).toBeNull();
  await settle();
  expect(disk.files.size).toBe(0);
  save('anew');
  await settle();
  copies.refresh();
  await settle();
  expect(await read()).not.toBeNull();
  gone = [];
  moved.add('s1');
  copies.refresh();
  expect(gone).toEqual([at()]); // the second time too
});

it('a session that stays open is saved though a hundred others were asked about since', async () => {
  const under = keeps();
  for (let i = 0; i < 120; i += 1) keeps(at(`other-${i}`));
  expect(rule.followed.length).toBeLessThanOrEqual(100);
  save('still here', at(), { under });
  await settle();
  expect(onDisk().join()).toContain('still here');
  others.add('s1');
  copies.refresh();
  expect(gone).toEqual([at()]);
});

it('one goes when the lists say it moved, or that it is somebody else’s', async () => {
  save('a', at('s1'));
  save('b', at('s2'));
  save('c', at('s3'));
  await settle();
  moved.add('s1');
  others.add('s2');
  expect(await read(at('s1'))).toBeNull(); // before anybody looked
  copies.refresh();
  await settle();
  expect([gone, disk.files.size]).toEqual([[at('s1'), at('s2')], 1]);
});

it('is shown to nobody before it is known that it is theirs, and never to another', async () => {
  save('hello');
  await settle();
  start();
  rule.mark = null; // its machine is away
  rule.mine = null;
  let copy: unknown = 'waiting';
  void read().then((answer) => (copy = answer));
  await settle();
  expect(copy).toBe('waiting');
  rule.mine = true;
  rule.changes.tell();
  await settle();
  expect(copy).toMatchObject({ text: expect.stringContaining('hello') as string });
  rule.mine = false;
  expect(await read()).toBeNull();
});

it('one that was taken away while the Keychain asked is not given out', async () => {
  save('hello');
  await settle();
  let open!: () => void;
  disk.gate = new Promise((resolve) => (open = resolve));
  const copy = read();
  await settle();
  rule.yours = false;
  open();
  expect(await copy).toBeNull();
});

it('says that there is none, and keeps none, without a usable Keychain; what is there stays', async () => {
  save('hello');
  await settle();
  disk.keychain = 'locked';
  expect(await read()).toBeNull();
  save('later');
  await vi.advanceTimersByTimeAsync(WRITE_EVERY_MS);
  expect(disk.files.size).toBe(1);
  expect(gone).toEqual([]);
});

it('one this build can’t read is deleted', async () => {
  await store.put({ kind: 'copy', machine: X, session: 's1', lane: 'B', id: '' }, { mark: 'm1', binding: 'me' }, Buffer.from('{"v":2}'));
  expect(await read()).toBeNull();
  expect(disk.files.size).toBe(0);
});

it('is bounded by how many and by their bytes, the one written longest ago first, and never at a message’s cost', async () => {
  copies = (start({ most: { copies: 3, bytes: 3_000 } }), copies);
  await store.put({ kind: 'message', machine: X, session: 's0', lane: 'B', id: 'i1' }, { mark: 'm1', binding: 'me' }, Buffer.from('x'.repeat(9_000)));
  for (const session of ['s1', 's2', 's3', 's4']) {
    save('hello', at(session));
    await vi.advanceTimersByTimeAsync(10);
  }
  const held = () => [...disk.files.values()].map(({ header }: { header: KeptHeader }) => header.session);
  expect(held()).toEqual(['s0', 's2', 's3', 's4']);
  save('y'.repeat(2_300), at('s5'));
  await vi.advanceTimersByTimeAsync(10);
  expect(held()).toEqual(['s0', 's4', 's5']);
});
