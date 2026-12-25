// The files the page's own elements read by address (docs/doperpowers/specs/2026-12-25-page-files-design.md), served: a
// video in ranges as Chromium asks for them, what kind each goes out as, and the ends of a ticket.
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ATTACHED_PAGE_BYTES } from '@shared/attached-files/kinds';
import type { LinkedKind } from '@shared/attached-files/linked';
import { refusalHeaders } from './headers';
import { createMedia, MEDIA_TICKETS_MAX, type Media } from './media';

let server: Server;
let media: Media;
let base: string;
let paired: Set<string>;
let closed: string[];

beforeEach(async () => {
  paired = new Set(['a', 'b']);
  closed = [];
  media = createMedia({ port: () => 1, hold: () => () => {}, paired: (browser) => paired.has(browser), refuse: (res, refused) => void res.writeHead(refused.status, refusalHeaders(1, refused)).end(refused.body) });
  server = createServer((req, res) => void media.serve(req, res, req.url!.slice('/media/'.length)));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => void server.close());

const file = (content: Buffer, kind: LinkedKind, name = 'file') => ({ kind, bytes: content.length, name, read: async (offset: number, length: number) => content.subarray(offset, offset + length), close: () => void closed.push(name) });
const get = async (address: string, range?: string) => {
  const response = await fetch(`${base}${address}`, { headers: range === undefined ? {} : { Range: range } });
  return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) };
};

it('answers a video whole, or the range asked for a page at most, so one left paused holds no answer open', async () => {
  const video = Buffer.from(Array.from({ length: ATTACHED_PAGE_BYTES + 1000 }, (_, i) => (i * 31) & 0xff));
  const address = media.mint('a', file(video, 'video/mp4'));
  const whole = await get(address);
  expect([whole.status, whole.headers.get('accept-ranges'), whole.headers.get('content-type'), whole.body.equals(video)]).toEqual([200, 'bytes', 'video/mp4', true]);
  const size = video.length;
  for (const [range, from, to] of [['bytes=0-', 0, ATTACHED_PAGE_BYTES], ['bytes=0-1', 0, 2], [`bytes=${ATTACHED_PAGE_BYTES}-`, ATTACHED_PAGE_BYTES, size], ['bytes=-10', size - 10, size], [`bytes=5-${size * 2}`, 5, ATTACHED_PAGE_BYTES + 5]] as const) {
    const part = await get(address, range);
    expect([part.status, part.headers.get('content-range'), part.body.equals(video.subarray(from, to))], range).toEqual([206, `bytes ${from}-${to - 1}/${size}`, true]);
  }
  const past = await get(address, `bytes=${size}-`);
  expect([past.status, past.headers.get('content-range')]).toEqual([416, `bytes */${size}`]);
  expect((await get(address, 'bytes=0-1,4-5')).status).toBe(200); // several at once are not answered as ranges
});

it('sends text as plain text and any other kind as bytes to save, neither to be sniffed, and an empty file as empty', async () => {
  const html = await get(media.mint('a', file(Buffer.from('<script>1</script>'), 'text/plain', 'page.html')));
  expect([html.headers.get('content-type'), html.headers.get('x-content-type-options')]).toEqual(['text/plain; charset=utf-8', 'nosniff']);
  const other = await get(media.mint('a', file(Buffer.from([0, 1]), 'application/octet-stream', "Ma's ré\"sumé.pdf")));
  expect(other.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''Ma%27s%20r%C3%A9%22sum%C3%A9.pdf");
  expect(await get(media.mint('a', file(Buffer.alloc(0), 'text/plain')))).toMatchObject({ status: 200, body: Buffer.alloc(0) });
});

it('answers no ticket of a browser no longer paired, and closes the files let go: a browser’s at its unpair, its least lately read past the bound', async () => {
  const content = Buffer.from('x');
  const kept = media.mint('b', file(content, 'text/plain', 'kept'));
  const mine = Array.from({ length: MEDIA_TICKETS_MAX }, (_, i) => media.mint('a', file(content, 'text/plain', `${i}`)));
  await get(mine[0]!);
  media.mint('a', file(content, 'text/plain', 'one more'));
  expect(closed).toEqual(['1']);
  expect([(await get(mine[0]!)).status, (await get(mine[1]!)).status]).toEqual([200, 404]);
  paired.delete('a');
  expect((await get(mine[0]!)).status).toBe(404);
  expect(closed).toHaveLength(MEDIA_TICKETS_MAX + 1);
  expect((await get(kept)).status).toBe(200);
});
