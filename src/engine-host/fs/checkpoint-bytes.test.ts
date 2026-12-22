import { describe, expect, it } from 'vitest';
import { CheckpointFormatError, CheckpointReader, CheckpointWriter } from './checkpoint-bytes';

describe('checkpoint bytes', () => {
  it('preserves JSON string code units, even an unpaired surrogate beside a valid pair', () => {
    const strings = ['', '\ud800', '\udfff', 'a\udfff😀\ud800b', '�', 'é漢字'];
    const w = new CheckpointWriter();
    for (const value of strings) w.str(value);
    const r = new CheckpointReader(w.finish());
    expect(strings.map(() => r.str())).toEqual(strings);
    r.end();
  });

  it('round-trips every kind of value, and reads to the end', () => {
    const w = new CheckpointWriter(64);
    w.u8(7);
    w.bool(true);
    w.varint(2 ** 53 - 1);
    w.svarint(-1);
    w.svarint(-(2 ** 40));
    w.f64(Math.PI);
    w.str('héllo, wörld');
    w.strOrNull(null);
    w.strOrNull('x');
    w.bytes(new Uint8Array([1, 2, 3, 4]), 2);
    w.json({ a: [1, 'b'] });
    w.i32s(Int32Array.from([-1, 5, 9]), 2);
    w.u32s(Uint32Array.from([4_000_000_000]));
    w.u16s(Uint16Array.from([65535, 1]));
    w.f64s(Float64Array.from([1.5, -2]));
    const r = new CheckpointReader(w.finish());
    expect(r.u8()).toBe(7);
    expect(r.bool()).toBe(true);
    expect(r.varint()).toBe(2 ** 53 - 1);
    expect(r.svarint()).toBe(-1);
    expect(r.svarint()).toBe(-(2 ** 40));
    expect(r.f64()).toBe(Math.PI);
    expect(r.str()).toBe('héllo, wörld');
    expect(r.strOrNull()).toBeNull();
    expect(r.strOrNull()).toBe('x');
    expect([...r.bytes()]).toEqual([1, 2]);
    expect(r.json()).toEqual({ a: [1, 'b'] });
    expect([...r.i32s()]).toEqual([-1, 5]);
    expect([...r.u32s()]).toEqual([4_000_000_000]);
    expect([...r.u16s()]).toEqual([65535, 1]);
    expect([...r.f64s()]).toEqual([1.5, -2]);
    r.end();
  });

  it('finishes with exactly the bytes written, none of the grown allocation (SB-3a)', () => {
    const w = new CheckpointWriter(64);
    for (let i = 0; i < 100; i++) w.u8(0xaa);
    const out = w.finish();
    expect(out.length).toBe(100);
    expect(out.every((b) => b === 0xaa)).toBe(true);
  });

  it('fails closed on a truncated or over-long input', () => {
    const w = new CheckpointWriter();
    w.str('abcdef');
    const whole = w.finish();
    expect(() => new CheckpointReader(whole.subarray(0, 3)).str()).toThrow(CheckpointFormatError);
    const r = new CheckpointReader(Buffer.concat([whole, Buffer.from([0])]));
    r.str();
    expect(() => r.end()).toThrow(CheckpointFormatError);
    expect(() => new CheckpointReader(Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])).varint()).toThrow(CheckpointFormatError);
    expect(() => new CheckpointReader(Buffer.from([2])).bool()).toThrow(CheckpointFormatError);
    expect(() => new CheckpointWriter().varint(-1)).toThrow(CheckpointFormatError);
  });
});
