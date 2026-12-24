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
