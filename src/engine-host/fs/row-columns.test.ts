// The follower's rows in columns (row-columns.ts; the transcript index's spec, M2b): every value a row is made of reads
// back as it was given, whatever form its uuid or its timestamp takes, through growth and compaction; and what the
// columns hold is what they report (B-16), well under the object-per-row they replace. Synthetic content only.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { seeded } from '../../../test/support/index-shadow';
import { isoMs, isoOf, NO_KEY, ROW_LOCAL_COMMAND, ROW_OWN, ROW_PROGRESS, RowTable, StringArena, TimeColumn, UuidKeys, type RowFields } from './row-columns';

describe('uuid keys', () => {
  it('number each string once, find it again by value, and give it back as it was, canonical or not', () => {
    const keys = new UuidKeys();
    const random = seeded(7);
    // canonical uuids, uppercase ones and near misses (which are kept as strings), and test ids
    const values: string[] = [];
    for (let i = 0; i < 3000; i++) {
      const roll = random();
      const uuid = randomUUID();
      values.push(roll < 0.7 ? uuid : roll < 0.75 ? uuid.toUpperCase() : roll < 0.8 ? `${uuid.slice(0, 35)}g` : roll < 0.85 ? uuid.replaceAll('-', '_') : roll < 0.9 ? '' : `u${i}`);
    }
    values.push('00000000-0000-0000-0000-000000000000', 'ffffffff-ffff-ffff-ffff-ffffffffffff', '00000000-0000-4000-8000-000000000001');
    const ids = new Map<string, number>();
    for (const value of values) {
      expect(keys.find(value) === NO_KEY).toBe(!ids.has(value));
      const id = keys.intern(value);
      if (ids.has(value)) expect(id).toBe(ids.get(value));
      ids.set(value, id);
    }
    expect(keys.size).toBe(ids.size);
    for (const [value, id] of ids) {
      expect(keys.find(value)).toBe(id);
      expect(keys.uuidOf(id)).toBe(value);
    }
    keys.compact();
    for (const [value, id] of ids) expect(keys.uuidOf(id)).toBe(value);
    // a fresh key after compaction grows the table again
    const next = randomUUID();
    expect(keys.intern(next)).toBe(ids.size);
    expect(keys.uuidOf(ids.size)).toBe(next);
  });

  it('hold a canonical uuid in its sixteen bytes and a slot, priced exactly', () => {
    const keys = new UuidKeys();
    for (let i = 0; i < 100_000; i++) keys.intern(`00000000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`);
    keys.compact();
    // 16 B of words a key and a power-of-two table at most three quarters full, besides two typed arrays' overhead
    expect(keys.bytes() / keys.size).toBeLessThan(16 + 4 * (4 / 3) * 2);
  });
});

describe('the string arena', () => {
  it('numbers equal strings once, any text, and reads each back', () => {
    const arena = new StringArena();
    const random = seeded(11);
    const values = Array.from({ length: 4000 }, (_, i) => (random() < 0.5 ? `msg_${Math.floor(random() * 900)}` : random() < 0.5 ? `agent-${i % 37}-é✓` : ''));
    const ids = new Map<string, number>();
    for (const value of values) {
      const id = arena.intern(value);
      if (ids.has(value)) expect(id).toBe(ids.get(value));
      ids.set(value, id);
    }
    expect(arena.size).toBe(ids.size);
    arena.compact();
    for (const [value, id] of ids) {
      expect(arena.get(id)).toBe(value);
      expect(arena.intern(value)).toBe(id);
    }
  });
});

describe('timestamps', () => {
  it('as milliseconds exactly when the text is what those milliseconds print, else NaN', () => {
    const random = seeded(3);
    for (let i = 0; i < 5000; i++) {
      const ms = Math.floor((random() * 2 - 0.3) * Date.UTC(9999, 0, 1)); // years before 1000 and after 9999 among them
      const text = new Date(ms).toISOString();
      const parsed = isoMs(text);
      if (/^\d{4}-/.test(text) && Number(text.slice(0, 4)) >= 1000) {
        expect(parsed).toBe(ms);
        expect(isoOf(parsed)).toBe(text);
      } else expect(parsed).toBeNaN();
    }
    for (const text of ['2026-12-12T10:11:12Z', '2026-12-12T10:11:12.345+00:00', '2026-02-29T00:00:00.000Z', '2024-02-30T00:00:00.000Z', '2026-13-01T00:00:00.000Z', '2026-12-12 10:11:12.345Z', '2026-12-12T24:00:00.000Z', '2026-12-12T10:60:00.000Z', '0999-12-12T10:11:12.345Z', '２026-12-12T10:11:12.345Z', '', 'x'.repeat(24)]) expect(isoMs(text), text).toBeNaN();
    expect(isoMs('2024-02-29T23:59:59.999Z')).toBe(Date.UTC(2024, 1, 29, 23, 59, 59, 999));
    expect(isoMs('2000-02-29T00:00:00.000Z')).toBe(Date.UTC(2000, 1, 29));
    expect(isoMs('1900-02-29T00:00:00.000Z')).toBeNaN();
  });

  it('a column gives back each value, ISO or not, null or not, and says which it is without making its text', () => {
    const column = new TimeColumn();
    const values = ['2026-12-12T10:11:12.345Z', null, '2026-12-12T10:11:12Z', 'yesterday', '2026-12-12T10:11:12.345Z'];
    values.forEach((value, id) => column.set(id, value));
    values.forEach((value, id) => {
      expect(column.get(id)).toBe(value);
      expect(column.is(id, value)).toBe(true);
      for (const other of values) if (other !== value) expect(column.is(id, other)).toBe(false);
    });
    column.set(2, '2026-01-01T00:00:00.000Z'); // a text replaced by a number leaves no text behind
    expect(column.get(2)).toBe('2026-01-01T00:00:00.000Z');
    column.compact(values.length);
    expect(column.get(3)).toBe('yesterday');
    // a number past what was set holds no value: null, and only null is it
    for (const past of [values.length, values.length + 1000]) {
      expect(column.get(past)).toBeNull();
      expect(column.is(past, null)).toBe(true);
      expect(column.is(past, '2026-12-12T10:11:12.345Z')).toBe(false);
    }
    expect(new TimeColumn().get(0)).toBeNull();
  });
});

describe('the row table', () => {
  const fieldsOf = (random: () => number, keys: UuidKeys, ids: number[]): RowFields => ({
    parent: ids.length === 0 || random() < 0.05 ? NO_KEY : random() < 0.1 ? keys.intern(randomUUID()) : ids[Math.floor(random() * ids.length)]!,
    type: random() < 0.02 ? `custom-${Math.floor(random() * 5)}` : (['user', 'assistant', 'attachment', 'system', 'progress'] as const)[Math.floor(random() * 5)]!,
    messageId: random() < 0.4 ? `msg_${Math.floor(random() * 50)}` : null,
    sourceToolAssistant: random() < 0.3 && ids.length > 0 ? ids[Math.floor(random() * ids.length)]! : NO_KEY,
    agentId: random() < 0.1 ? `agent-${Math.floor(random() * 3)}` : null,
    flags: Math.floor(random() * 0x1000),
    delivery: ([null, 'tail', 'interleave'] as const)[Math.floor(random() * 3)]!,
    timestamp: random() < 0.05 ? null : random() < 0.05 ? 'not a time' : new Date(Date.UTC(2026, 0, 1) + Math.floor(random() * 1e10)).toISOString(),
    offset: Math.floor(random() * 2 ** 31),
    length: 10 + Math.floor(random() * 5000),
    fingerprint: Math.floor(random() * 2 ** 32),
  });

  it('reads every field back as given, by key number, through growth, a key with no row and compaction', () => {
    const keys = new UuidKeys();
    const table = new RowTable(keys);
    const random = seeded(5);
    const ids: number[] = [];
    const given = new Map<number, RowFields>();
    for (let i = 0; i < 2000; i++) {
      const uuid = random() < 0.9 ? randomUUID() : `row-${i}`;
      const fields = fieldsOf(random, keys, ids);
      const id = keys.intern(uuid);
      expect(table.has(id)).toBe(false);
      table.add(id, fields);
      ids.push(id);
      given.set(id, fields);
      if (random() < 0.1) table.setOwner(id, ids[Math.floor(random() * ids.length)]!);
      if (random() < 0.05) table.setLocalTurn(id, ids[Math.floor(random() * ids.length)]!);
    }
    const unread = keys.intern(randomUUID()); // a parent named and never read
    expect(table.has(unread)).toBe(false);
    expect(table.find(keys.uuidOf(unread))).toBe(NO_KEY);
    expect(table.size).toBe(ids.length);
    const check = () => {
      for (const [id, fields] of given) {
        const skeleton = table.skeleton(id);
        expect(skeleton.uuid).toBe(keys.uuidOf(id));
        expect(skeleton.parentUuid).toBe(fields.parent === NO_KEY ? null : keys.uuidOf(fields.parent));
        expect(skeleton.type).toBe(fields.type);
        expect(skeleton.messageId).toBe(fields.messageId);
        expect(skeleton.sourceToolAssistantUuid).toBe(fields.sourceToolAssistant === NO_KEY ? null : keys.uuidOf(fields.sourceToolAssistant));
        expect(skeleton.agentId).toBe(fields.agentId);
        expect(skeleton.delivery).toBe(fields.delivery);
        expect(skeleton.timestamp).toBe(fields.timestamp);
        expect([skeleton.offset, skeleton.length, skeleton.fingerprint]).toEqual([fields.offset, fields.length, fields.fingerprint]);
        expect(skeleton.own).toBe((fields.flags & ROW_OWN) !== 0);
        expect(skeleton.isProgress).toBe((fields.flags & ROW_PROGRESS) !== 0);
        expect(skeleton.localCommand).toBe((fields.flags & ROW_LOCAL_COMMAND) !== 0);
        expect(table.find(skeleton.uuid)).toBe(id);
      }
    };
    check();
    const before = table.bytes();
    table.compact();
    expect(table.bytes()).toBeLessThanOrEqual(before);
    check();
    expect([...table.skeletons().keys()]).toEqual([...given.keys()].sort((a, b) => given.get(a)!.offset - given.get(b)!.offset).map((id) => keys.uuidOf(id)));
  });

  it('takes an offset past 4 GiB', () => {
    const keys = new UuidKeys();
    const table = new RowTable(keys);
    const random = seeded(9);
    const a = keys.intern(randomUUID());
    table.add(a, { ...fieldsOf(random, keys, []), offset: 1234 });
    const b = keys.intern(randomUUID());
    table.add(b, { ...fieldsOf(random, keys, []), offset: 2 ** 33 + 17 });
    expect(table.offsetOf(a)).toBe(1234);
    expect(table.offsetOf(b)).toBe(2 ** 33 + 17);
  });

  it('a row of a generated transcript costs about a tenth of the object it replaces, by its report', () => {
    const keys = new UuidKeys();
    const table = new RowTable(keys);
    const random = seeded(13);
    let parent = NO_KEY;
    for (let i = 0; i < 50_000; i++) {
      const id = keys.intern(`00000000-0000-4000-8000-${(i + 1).toString(16).padStart(12, '0')}`);
      const assistant = i % 2 === 1;
      table.add(id, { ...fieldsOf(random, keys, []), parent, type: assistant ? 'assistant' : 'user', messageId: assistant ? `msg_load_${i >> 1}_${i & 3}` : null, agentId: null, sourceToolAssistant: i % 4 === 2 ? parent : NO_KEY, timestamp: new Date(Date.UTC(2026, 10, 1) + i * 20_000).toISOString() });
      parent = id;
    }
    keys.compact();
    table.compact();
    // §8: about 64 B a row packed; the keys and the columns together, the message ids interned
    expect((keys.bytes() + table.bytes()) / table.size).toBeLessThan(80);
  });
});
