// P5 O1 M6: the tolerant reader (OX1), over the pinned zod's own issue shapes.
import * as z from 'zod';
import { describe, expect, it } from 'vitest';
import { readTolerant } from './tolerant';

// Two options that both accept `{x}` up to its unknown keys (`y` optional), so neither aborts and zod reports the union
// as an `invalid_union` rather than the one surviving option's issues.
const Inner = z.union([z.strictObject({ x: z.number() }), z.strictObject({ x: z.number(), y: z.number().optional() })]);
const Outer = z.union([z.strictObject({ kind: z.literal('a'), inner: Inner }), z.strictObject({ kind: z.literal('a'), inner: Inner, note: z.string().optional() })]);
const Nested = z.strictObject({ wrap: Outer });

describe('readTolerant', () => {
  it('drops unknown keys of nested objects, array items and record values, leaving the input untouched', () => {
    const schema = z.strictObject({
      top: z.strictObject({ deep: z.strictObject({ k: z.number() }) }),
      list: z.array(z.strictObject({ a: z.number() })),
      byId: z.record(z.string(), z.strictObject({ a: z.number() })),
    });
    const sent = { top: { deep: { k: 1, newDeep: true }, newTop: 1 }, list: [{ a: 1 }, { a: 2, newItem: 'x' }], byId: { s1: { a: 3, newValue: null } }, newRoot: [] };
    const before = structuredClone(sent);
    const read = readTolerant(schema, sent);
    expect(read).toEqual({
      ok: true,
      value: { top: { deep: { k: 1 } }, list: [{ a: 1 }, { a: 2 }], byId: { s1: { a: 3 } } },
      dropped: expect.arrayContaining(['top.deep.newDeep', 'top.newTop', 'list.1.newItem', 'byId.s1.newValue', 'newRoot']),
    });
    expect(read.ok && read.dropped).toHaveLength(5);
    expect(sent).toEqual(before);
  });

  it('follows a plain union with several options standing, rebasing their relative paths', () => {
    const schema = z.strictObject({ w: z.strictObject({ u: z.union([z.strictObject({ a: z.number(), deep: z.strictObject({ k: z.number() }) }), z.strictObject({ a: z.number(), b: z.number(), deep: z.strictObject({ k: z.number() }) })]) }) });
    expect(readTolerant(schema, { w: { u: { a: 1, b: 2, deep: { k: 1, extra: 1 } } } })).toEqual({ ok: true, value: { w: { u: { a: 1, b: 2, deep: { k: 1 } } } }, dropped: ['w.u.deep.extra'] });
  });

  it('reads the nested-union case: an option whose own issue is an invalid_union', () => {
    expect(readTolerant(Nested, { wrap: { kind: 'a', inner: { x: 1, newField: 2 } } })).toEqual({ ok: true, value: { wrap: { kind: 'a', inner: { x: 1 } } }, dropped: ['wrap.inner.newField'] });
  });

  it('of the options standing, follows the one that drops the fewest keys, so a key another option knows is kept', () => {
    const schema = z.union([z.strictObject({ x: z.number() }), z.strictObject({ x: z.number(), y: z.number() })]);
    expect(readTolerant(schema, { x: 1, y: 2, z: 3 })).toEqual({ ok: true, value: { x: 1, y: 2 }, dropped: ['z'] });
  });

  it('keeps the strict failure when anything but an unknown key is wrong', () => {
    const schema = z.strictObject({ a: z.number() });
    const read = readTolerant(schema, { a: 'x', extra: 1 });
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.error.issues.map((issue) => issue.code)).toEqual(['invalid_type', 'unrecognized_keys']);
    const union = readTolerant(z.union([z.strictObject({ a: z.number() }), z.strictObject({ b: z.number() })]), { c: 1 });
    expect(union.ok).toBe(false);
  });
});
