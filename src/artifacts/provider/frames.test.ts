import { describe, expect, it } from 'vitest';
import { decodeFrame, encodeFrame, MSG_ACK, MSG_AWARENESS, MSG_PROVISIONAL, MSG_RESTORED, MSG_SYNC, type Frame } from './frames';

const bytes = (...values: number[]) => new Uint8Array(values);
const FRAMES: Frame[] = [
  { type: 'step1', sv: bytes(1, 2, 3) },
  { type: 'step2', update: bytes(0, 0), revision: 0 },
  { type: 'update', update: new Uint8Array(300).fill(7), seq: 0 }, // a two-byte length prefix
  { type: 'step2', update: bytes(0, 0), revision: 2 ** 33 }, // P4-A2: the revision the diff reaches
  { type: 'update', update: bytes(4, 4, 4), seq: 123_456 }, // P4-A2: the row's seq
  { type: 'provisional', json: '{"state":"streaming","ops":[{"text":"한글 \\u0000"}]}' }, // P4-A2 (X35): JSON text as sent
  { type: 'awareness', update: bytes(1, 9, 9) },
  { type: 'ack', frames: 12, revision: 2 ** 40 }, // a revision past 32 bits
  { type: 'restored', revision: 4096, versionId: 17 },
  { type: 'step1', sv: new Uint8Array(0) },
];

describe('document frames', () => {
  it('round-trips every frame type, the y-protocols numbering on the wire', () => {
    for (const frame of FRAMES) expect(decodeFrame(encodeFrame(frame))).toEqual(frame);
    expect(encodeFrame({ type: 'step1', sv: bytes() })[0]).toBe(MSG_SYNC);
    expect(encodeFrame({ type: 'awareness', update: bytes() })[0]).toBe(MSG_AWARENESS);
    expect(encodeFrame({ type: 'ack', frames: 0, revision: 0 })[0]).toBe(MSG_ACK);
    expect(encodeFrame({ type: 'restored', revision: 0, versionId: 0 })[0]).toBe(MSG_RESTORED);
    expect(encodeFrame({ type: 'provisional', json: '{}' })[0]).toBe(MSG_PROVISIONAL);
  });

  // P4-A2: a replica's own frames name no row (the host numbers them); they decode as seq 0, which no layer waits on
  it('writes an absent seq or revision as 0, so a replica’s own content frames decode as unnumbered', () => {
    expect(decodeFrame(encodeFrame({ type: 'update', update: bytes(1) }))).toEqual({ type: 'update', update: bytes(1), seq: 0 });
    expect(decodeFrame(encodeFrame({ type: 'step2', update: bytes(1) }))).toEqual({ type: 'step2', update: bytes(1), revision: 0 });
  });

  it('refuses trailing bytes after any frame', () => {
    for (const frame of FRAMES) {
      const encoded = encodeFrame(frame);
      const longer = new Uint8Array(encoded.length + 1);
      longer.set(encoded);
      expect(() => decodeFrame(longer), frame.type).toThrow(/trailing|short/);
    }
  });

  it('refuses every truncation of a frame', () => {
    for (const frame of FRAMES) {
      const encoded = encodeFrame(frame);
      for (let cut = 0; cut < encoded.length; cut++) expect(() => decodeFrame(encoded.subarray(0, cut)), `${frame.type} cut at ${cut}`).toThrow();
    }
  });

  it('refuses unknown frame types and unknown sync messages', () => {
    for (const type of [2, 3, 99, 103, 127]) expect(() => decodeFrame(bytes(type, 0)), `type ${type}`).toThrow(/unknown frame type/);
    expect(() => decodeFrame(bytes(MSG_SYNC, 3, 0))).toThrow(/unknown sync message/);
  });
});
