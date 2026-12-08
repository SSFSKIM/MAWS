// Where a question's Markdown places one of its files (the question sheet's C9, Track V; docs/doperpowers/plans/
// 2026-12-06-question-sheet-c9.md E7, §I5; M6's Proves): each rule of `placedOf`, over invented files.
import { describe, expect, it } from 'vitest';
import type { SheetFile, SheetReference, SheetVideo } from './model';
import { nameOf, placedKindOf, placedOf } from './placed';

const base = { bytes: 68, size: 68, mtimeMs: 1, changed: null };
const image = (path: string, sha: string, mediaType = 'image/png'): SheetReference => ({ ...base, kind: 'image', path, abs: `/Users/me/work/proj/${path}`, sha256: sha.repeat(64), mediaType });
const text = (path: string, sha: string): SheetReference => ({ ...base, kind: 'text', path, abs: `/Users/me/work/proj/${path}`, sha256: sha.repeat(64), startLine: 1, numLines: 3, totalLines: 3 });
const video = (path: string, sha: string, place: number, mediaType: SheetVideo['mediaType'] = 'video/mp4'): SheetVideo => ({ ...base, kind: 'video', place, path, abs: `/Users/me/work/proj/${path}`, sha256: sha.repeat(64), mediaType });

const SHOT = image('docs/login shot.png', 'a');
const RUN = video('recordings/run.mp4', 'b', 2);
const NOTES = text('docs/notes.md', 'c');
const DIAGRAM = image('docs/diagram.svg', 'd', 'image/svg+xml');
const FILES: SheetFile[] = [SHOT, RUN, NOTES, DIAGRAM];

describe('placedOf', () => {
  it('names the file whose path or absolute path the destination is', () => {
    expect(placedOf('recordings/run.mp4', FILES)).toBe(RUN);
    expect(placedOf('/Users/me/work/proj/recordings/run.mp4', FILES)).toBe(RUN);
    expect(placedOf('docs/login shot.png', FILES)).toBe(SHOT);
  });

  it('decodes the destination once, so a path that holds `%20` names its file, and a doubly escaped one does not', () => {
    expect(placedOf('docs/login%20shot.png', FILES)).toBe(SHOT);
    expect(placedOf('docs/login%2520shot.png', FILES)).toBeNull();
  });

  it('compares a destination with a malformed escape as it is written', () => {
    const odd = image('docs/100%.png', 'e');
    expect(placedOf('docs/100%.png', [odd])).toBe(odd);
    expect(placedOf('docs/100%.png', FILES)).toBeNull();
  });

  it('drops a leading `./`, once', () => {
    expect(placedOf('./recordings/run.mp4', FILES)).toBe(RUN);
    expect(placedOf('././recordings/run.mp4', FILES)).toBeNull();
  });

  it('names a file whose stored path keeps a leading `./`, by its path as written, without the `./`, or by its name', () => {
    const dotted = video('./recordings/run.webm', 'f', 3, 'video/webm');
    const files = [...FILES, dotted];
    expect(placedOf('./recordings/run.webm', files)).toBe(dotted);
    expect(placedOf('recordings/run.webm', files)).toBe(dotted);
    expect(placedOf('run.webm', files)).toBe(dotted);
    expect(placedOf('././recordings/run.webm', files)).toBeNull();
  });

  it('names, by a destination with no `/`, the one file whose path ends in it as its last part', () => {
    expect(placedOf('run.mp4', FILES)).toBe(RUN);
    expect(placedOf('login%20shot.png', FILES)).toBe(SHOT);
    expect(placedOf('shot.png', FILES), 'a part of a name is no name').toBeNull();
  });

  it('names none where two files end in that name, and still the one a whole path names', () => {
    const other = image('old/login shot.png', 'f');
    expect(placedOf('login shot.png', [SHOT, other])).toBeNull();
    expect(placedOf('docs/login shot.png', [SHOT, other])).toBe(SHOT);
    expect(placedOf('old/login shot.png', [SHOT, other])).toBe(other);
  });

  it('places no text reference named by an image, by its path or its name: it keeps its chip', () => {
    expect(placedOf('docs/notes.md', FILES)).toBeNull();
    expect(placedOf('notes.md', FILES)).toBeNull();
    expect(placedOf('/Users/me/work/proj/docs/notes.md', FILES)).toBeNull();
  });

  it('places an image only of the four raster types, and a video of the three', () => {
    expect(placedOf('docs/diagram.svg', FILES)).toBeNull();
    for (const type of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) expect(placedOf('a.img', [image('a.img', '1', type)])).not.toBeNull();
    for (const type of ['video/mp4', 'video/quicktime', 'video/webm'] as const) expect(placedOf('a.vid', [video('a.vid', '2', 1, type)])).not.toBeNull();
  });

  it('names nothing by a destination with a scheme: a web address, a data image, a file URL', () => {
    const web = image('https://example.com/login.png', '3');
    expect(placedOf('https://example.com/login.png', [web, ...FILES])).toBeNull();
    expect(placedOf('http://example.com/run.mp4', FILES)).toBeNull();
    expect(placedOf('data:image/png;base64,iVBORw0KGgo=', FILES)).toBeNull();
    expect(placedOf('file:///Users/me/work/proj/recordings/run.mp4', FILES)).toBeNull();
  });

  it('names nothing by an empty destination, or by one that names no file', () => {
    expect(placedOf('', FILES)).toBeNull();
    expect(placedOf('./', FILES)).toBeNull();
    expect(placedOf('docs/other.png', FILES)).toBeNull();
    expect(placedOf('run.mp4', [])).toBeNull();
  });
});

describe('placedKindOf and nameOf', () => {
  it('draws a picture and a video as their stored types, and nothing else', () => {
    expect(placedKindOf(SHOT)).toBe('image/png');
    expect(placedKindOf(RUN)).toBe('video/mp4');
    expect(placedKindOf(NOTES)).toBeNull();
    expect(placedKindOf(DIAGRAM)).toBeNull();
    expect(placedKindOf(image('a.mp4', '4', 'video/mp4')), 'an image reference that says it is a video').toBeNull();
  });

  it('names a file by its path’s last part', () => {
    expect(nameOf(RUN)).toBe('run.mp4');
    expect(nameOf({ path: 'top.png' })).toBe('top.png');
  });
});
