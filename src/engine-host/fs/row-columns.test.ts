// The follower's rows in columns (row-columns.ts; the transcript index's spec, M2b): every value a row is made of reads
// back as it was given, whatever form its uuid or its timestamp takes, through growth and compaction. Synthetic content
// only.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { seeded } from '../../../test/support/index-shadow';
import { isoMs, isoOf, NO_KEY, ROW_LOCAL_COMMAND, ROW_OWN, ROW_PROGRESS, RowTable, UuidKeys, type RowFields } from './row-columns';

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
});
