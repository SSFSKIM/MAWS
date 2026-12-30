import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PickedFileSchema } from '@shared/ipc/schema/layout';
import type { ClientId, ClientRef } from '@shared/ipc/client';
import type { ClientPort } from '@shared/client/port';
import { pickFiles } from './pick';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-pick-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const CLIENT: ClientRef = { id: 'page:1.1' as ClientId, onGone: () => () => {} };
// The client port's pick, answering the chosen paths (or cancelled); the request it was asked is in its calls.
const dialogAnswering = (paths: string[], cancelled = false) => vi.fn<ClientPort['pick']>(async () => (cancelled ? { cancelled: true } : { paths }));
const pick = (input: Parameters<typeof pickFiles>[0], port: ReturnType<typeof dialogAnswering>, imageMaxBytes?: number) => pickFiles(input, CLIENT, { port: { pick: port }, ...(imageMaxBytes !== undefined && { imageMaxBytes }) });

describe('layout.pickFiles', () => {
  it('reads a regular file selected for upload and never treats a folder as file data', async () => {
    const path = join(dir, 'notes.txt');
    writeFileSync(path, 'abc');
    const { files } = await pick({ kind: 'files', directory: null, multiple: true, upload: true }, dialogAnswering([path, dir]));
    expect(files).toMatchObject([{ name: 'notes.txt', data: 'YWJj', bytes: 3 }, { mediaType: 'inode/directory', data: null }]);
  });

  it('opens files with multiSelections at the directory and reads bytes only for images and PDFs under their caps', async () => {
    const png = join(dir, 'shot.png');
    const pdf = join(dir, 'spec.pdf');
    const ts = join(dir, 'main.ts');
    writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(pdf, '%PDF-1.7');
    writeFileSync(ts, 'export {};\n');
    const showOpenDialog = dialogAnswering([png, pdf, ts]);
    const { files } = await pick({ kind: 'files', directory: dir, multiple: true }, showOpenDialog);
    expect(showOpenDialog).toHaveBeenCalledWith(CLIENT, { kind: 'file', multiple: true, defaultPath: dir });
    for (const file of files) PickedFileSchema.parse(file);
    expect(files).toEqual([
      { path: png, name: 'shot.png', bytes: 4, mediaType: 'image/png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64') },
      { path: pdf, name: 'spec.pdf', bytes: 8, mediaType: 'application/pdf', data: Buffer.from('%PDF-1.7').toString('base64') },
      { path: ts, name: 'main.ts', bytes: 11, mediaType: null, data: null },
    ]);
  });

  it('answers HEIC, BMP and TIFF by path: the Messages API and the canvas downscale take only PNG, JPEG, GIF and WebP', async () => {
    const picked = ['a.heic', 'b.bmp', 'c.tiff', 'd.webp'].map((name) => {
      writeFileSync(join(dir, name), 'x');
      return join(dir, name);
    });
    const { files } = await pick({ kind: 'files', directory: null, multiple: true }, dialogAnswering(picked));
    expect(files.map((f) => [f.name, f.mediaType, f.data])).toEqual([
      ['a.heic', 'image/heic', null],
      ['b.bmp', 'image/bmp', null],
      ['c.tiff', 'image/tiff', null],
      ['d.webp', 'image/webp', Buffer.from('x').toString('base64')],
    ]);
  });

  it('answers nothing for a cancelled dialog and data: null over the caps', async () => {
    expect(await pick({ kind: 'files', directory: null, multiple: true }, dialogAnswering([join(dir, 'x')], true))).toEqual({ files: [] });
    const big = join(dir, 'huge.jpg');
    writeFileSync(big, Buffer.alloc(64));
    const { files } = await pick({ kind: 'files', directory: null, multiple: false }, dialogAnswering([big]), 63);
    expect(files).toEqual([{ path: big, name: 'huge.jpg', bytes: 64, mediaType: 'image/jpeg', data: null }]);
  });
});
