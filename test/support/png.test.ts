// The e2e's PNG reader and its ink count (e2e/support/png.ts), the question sheet's C9: a frame's lowest line of text is
// judged painted by the pixels inside that text's own box against the box's own background, so a coloured button or a
// border elsewhere on the line's band counts for nothing.
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodePng, inkWithin } from '../../e2e/support/png';

// An 8-bit RGB PNG of `width` × `height`, each pixel `colour(x, y)`, its rows unfiltered
function png(width: number, height: number, colour: (x: number, y: number) => [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set(colour(x, y), y * (width * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const WHITE: [number, number, number] = [255, 255, 255];
const BUTTON: [number, number, number] = [9, 105, 218];
const TEXT: [number, number, number] = [31, 35, 40];
// a line's band 100 × 10: a button at x 0–29, the text's box at x 50–89
const band = (inked: boolean) => png(100, 10, (x, y) => (x < 30 ? BUTTON : inked && x >= 55 && x < 80 && y >= 3 && y < 7 ? TEXT : WHITE));
const TEXT_BOX = { x: 50, y: 0, width: 40, height: 10 };

describe('inkWithin', () => {
  it('reads the pixels decoded', () => {
    const { width, height, channels, pixels } = decodePng(band(false));
    expect([width, height, channels]).toEqual([100, 10, 3]);
    expect([...pixels.subarray(0, 3)]).toEqual(BUTTON);
  });

  it('counts nothing in a text box left unpainted, though a button stands on the same band', () => {
    expect(inkWithin(band(false), TEXT_BOX)).toBe(0);
    expect(inkWithin(band(false), { x: 0, y: 0, width: 100, height: 10 }), 'the whole band counts the button').toBeGreaterThan(0);
  });

  it('counts the text’s pixels inside its box, against the box’s own background', () => {
    expect(inkWithin(band(true), TEXT_BOX)).toBe(25 * 4);
  });

  it('holds the box to the picture', () => {
    expect(inkWithin(band(true), { x: 50, y: -5, width: 400, height: 40 })).toBe(25 * 4);
  });
});
