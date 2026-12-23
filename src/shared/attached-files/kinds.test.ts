// The attached files' kinds (the Task Board's B7, M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §29,
// §32): each of the seven is told by its first bytes alone, whatever a name says; an image's `ftyp` brand, an SVG, a PDF
// and an empty file are none.
import { describe, expect, it } from 'vitest';
import { kindOfBytes } from './kinds';

const bytes = (...parts: (number[] | string)[]): Uint8Array => Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))));
const ftyp = (brand: string) => bytes([0, 0, 0, 0x18], 'ftyp', brand, [0, 0, 2, 0], 'isommp42');

describe('the kinds of an attached file', () => {
  it('tells each kind by its signature, and nothing by a name', () => {
    expect(kindOfBytes(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'rest'))).toBe('image/png');
    expect(kindOfBytes(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(kindOfBytes(bytes('GIF87a...'))).toBe('image/gif');
    expect(kindOfBytes(bytes('GIF89a...'))).toBe('image/gif');
    expect(kindOfBytes(bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 '))).toBe('image/webp');
    expect(kindOfBytes(ftyp('qt  '))).toBe('video/quicktime');
    expect(kindOfBytes(ftyp('isom'))).toBe('video/mp4');
    expect(kindOfBytes(ftyp('M4V '))).toBe('video/mp4');
    expect(kindOfBytes(bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01], 'B\x82\x84webm'))).toBe('video/webm');
  });

  it('takes none for an image’s `ftyp` brand, an SVG, a PDF, a text, an empty file, and a signature cut short', () => {
    for (const brand of ['avif', 'avis', 'heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']) expect(kindOfBytes(ftyp(brand)), brand).toBeNull();
    expect(kindOfBytes(bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(kindOfBytes(bytes('%PDF-1.7'))).toBeNull();
    expect(kindOfBytes(bytes('console.png'))).toBeNull();
    expect(kindOfBytes(new Uint8Array())).toBeNull();
    expect(kindOfBytes(bytes([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(kindOfBytes(bytes('RIFF', [1, 2, 3, 4], 'WAVE'))).toBeNull();
    expect(kindOfBytes(bytes([0, 0, 0, 0x18], 'ftyp'))).toBeNull(); // no brand
    expect(kindOfBytes(bytes([0x1a, 0x45, 0xdf, 0xa3], 'x'.repeat(60), 'webm'))).toBeNull(); // `webm` past the first 64 bytes: a Matroska file
  });
});
