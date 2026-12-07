// The attached files' kinds (the Task Board's B7, M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §29,
// §32): each of the seven is told by its first bytes alone, whatever a name says; the pinned set's fixture files, the
// bytes the published set holds sminos to, read as the kind their stored names say; an image's `ftyp` brand, an SVG, a
// PDF and an empty file are none.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ATTACHED_HEAD_BYTES, ATTACHED_KINDS, ATTACHED_PAGE_BYTES, boundOf, extensionOf, IMAGE_MAX, isVideo, kindOfBytes, VIDEO_MAX, type AttachedKind } from './kinds';

const FIXTURES = join(__dirname, '../../../test/fixtures/task-board/set/fixtures');
const bytes = (...parts: (number[] | string)[]): Uint8Array => Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))));
const ftyp = (brand: string) => bytes([0, 0, 0, 0x18], 'ftyp', brand, [0, 0, 2, 0], 'isommp42');

// Every file the pin holds under a home's tasks/files/ (named <sha256>.<extension>) or a fixture's src/ named with one of
// the seven's extensions, and stdin.bin. A linked copy (`.linked`, the set's version 11) and a source of another name are
// no attached file's: ./linked.test.ts reads them
function pinnedFiles(): string[] {
  const out: string[] = [];
  const named = new RegExp(`\\.(${ATTACHED_KINDS.map(extensionOf).join('|')})$`);
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (((/\/tasks\/files\/[0-9a-f]{64}\.[a-z]+$/.test(path) || /\/src\/[^/]+$/.test(path)) && named.test(path)) || path.endsWith('/stdin.bin')) out.push(path);
    }
  };
  walk(FIXTURES);
  return out;
}

const byExtension = (path: string): AttachedKind | undefined => ATTACHED_KINDS.find((kind) => path.endsWith(`.${extensionOf(kind)}`));

describe('the kinds of an attached file', () => {
  it('are the seven of the set, each with its extension and its bound', () => {
    expect(ATTACHED_KINDS.map((kind) => [kind, extensionOf(kind), isVideo(kind), boundOf(kind)])).toEqual([
      ['image/png', 'png', false, IMAGE_MAX],
      ['image/jpeg', 'jpg', false, IMAGE_MAX],
      ['image/gif', 'gif', false, IMAGE_MAX],
      ['image/webp', 'webp', false, IMAGE_MAX],
      ['video/quicktime', 'mov', true, VIDEO_MAX],
      ['video/mp4', 'mp4', true, VIDEO_MAX],
      ['video/webm', 'webm', true, VIDEO_MAX],
    ]);
    expect([IMAGE_MAX, VIDEO_MAX, ATTACHED_PAGE_BYTES, ATTACHED_HEAD_BYTES]).toEqual([16 * 2 ** 20, 64 * 2 ** 20, 2 ** 20, 64]);
  });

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

  it('reads every file of the pinned set as the kind its stored name says, and a source’s by its own extension', () => {
    const files = pinnedFiles();
    expect(files.length).toBeGreaterThan(10);
    const kinds = new Set<AttachedKind>();
    for (const path of files) {
      const kind = kindOfBytes(readFileSync(path).subarray(0, ATTACHED_HEAD_BYTES));
      // the stage fixture's input is a PNG; a source of no kind's extension (the set's version 11: a file a task's words
      // link to, a text, a log or bytes of no kind) reads as none
      const named = path.endsWith('stdin.bin') ? 'image/png' : (byExtension(path) ?? null);
      expect([path, kind]).toEqual([path, named]);
      if (kind !== null) kinds.add(kind);
    }
    expect([...kinds].sort()).toEqual(['image/png', 'video/mp4', 'video/quicktime']);
  });
});
