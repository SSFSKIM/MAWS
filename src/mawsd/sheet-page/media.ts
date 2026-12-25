// Files the page's own elements read by address (docs/doperpowers/specs/2026-12-25-page-files-design.md): a video that
// plays as it loads, and what a message's file link opens. In the chunk, beside handler.ts.
//
// An element cannot send the credential, so a paired page asks for the file with it (`POST /api/tasks/files/<id>/play`,
// `POST /api/messages/file`) and is answered `/media/<ticket>`, which `GET` answers for as long as the browser that asked
// is paired and the table holds the ticket. The tickets keep frames.ts's rules: 32 random bytes, a bound a browser (the
// least lately read dropped), all of a browser's gone at its unpair, none counted as its use, none ever logged.
//
// A file goes out as the kind its bytes were read as: one of the seven a picture or a video may be, plain text, or bytes
// to save. So no ticket is a document that runs (§8.2's fourth rule). A range is answered as asked, but a video's at most a
// page long: an element left paused then leaves no answer half read, which the stall watch would end (serve.ts).
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ATTACHED_PAGE_BYTES } from '@shared/attached-files/kinds';
import { isAttachedKind, type LinkedKind } from '@shared/attached-files/linked';
import { refusal, STANDING_HEADERS, type Refusal } from './headers';
import { written } from './respond';

export const MEDIA_TICKETS_MAX = 32; // a browser's

export interface MediaFile {
  kind: LinkedKind; // read from its bytes
  bytes: number;
  name: string; // what a saved copy is called
  read(offset: number, length: number): Promise<Buffer | null>; // at most ATTACHED_PAGE_BYTES; null where it cannot be read, or is no longer the same
  close?(): void;
}

export interface Media {
  /** The file's address, for `browser`. */
  mint(browser: string, file: MediaFile): string;
  /** `GET /media/<ticket>`. */
  serve(req: IncomingMessage, res: ServerResponse, ticket: string): Promise<void>;
  forget(browser: string): void; // its unpair
  stop(): void;
}

/** The one range `header` asks of `size` bytes, as [first, past the last]; 'none' where it asks none that is read, 'outside' where it holds no byte. */
export function rangeOf(header: string | undefined, size: number): [number, number] | 'none' | 'outside' {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '') ?? [];
  if (first === undefined || last === undefined || (first === '' && last === '')) return 'none';
  if (first === '') return Number(last) === 0 || size === 0 ? 'outside' : [Math.max(0, size - Number(last)), size];
  if (last !== '' && Number(last) < Number(first)) return 'none';
  return Number(first) >= size ? 'outside' : [Number(first), last === '' ? size : Math.min(size, Number(last) + 1)];
}

const typeOf = (kind: LinkedKind): string => (kind === 'text/plain' ? 'text/plain; charset=utf-8' : kind);
// The name a browser saves the bytes under, in the form that holds any letter
const attachment = (name: string): string => `attachment; filename*=UTF-8''${encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;

export function createMedia(deps: { port(): number; refuse(res: ServerResponse, refused: Refusal): void; hold(reason: string): () => void; paired(browser: string): boolean }): Media {
  const byBrowser = new Map<string, Map<string, MediaFile>>(); // a browser's files by ticket, the least lately read first
  let stopped = false;

  const forget = (browser: string) => {
    for (const file of byBrowser.get(browser)?.values() ?? []) file.close?.();
    byBrowser.delete(browser);
  };
  const sweep = () => {
    for (const browser of [...byBrowser.keys()]) if (!deps.paired(browser)) forget(browser);
  };
  const held = (ticket: string): MediaFile | null => {
    for (const files of byBrowser.values()) {
      const file = files.get(ticket);
      if (file === undefined) continue;
      files.delete(ticket);
      files.set(ticket, file);
      return file;
    }
    return null;
  };

  return {
    mint(browser, file) {
      sweep();
      const ticket = randomBytes(32).toString('base64url');
      if (stopped) file.close?.();
      else {
        const files = byBrowser.get(browser) ?? new Map<string, MediaFile>();
        byBrowser.set(browser, files.set(ticket, file));
        for (const [oldest, { close }] of files) {
          if (files.size <= MEDIA_TICKETS_MAX) break;
          files.delete(oldest);
          close?.();
        }
      }
      return `/media/${ticket}`;
    },

    async serve(req, res, ticket) {
      sweep();
      const file = held(ticket);
      if (file === null) return deps.refuse(res, refusal(404)); // unknown, let go, or its browser's pairing gone
      const release = deps.hold('the page: a file by its address');
      try {
        const { kind, bytes } = file;
        const headers = { ...STANDING_HEADERS(deps.port()), 'Content-Type': typeOf(kind), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', ...(kind === 'application/octet-stream' && { 'Content-Disposition': attachment(file.name) }) };
        const range = rangeOf(req.headers.range, bytes);
        if (range === 'outside') return void res.writeHead(416, { ...headers, 'Content-Range': `bytes */${bytes}`, 'Content-Length': '0' }).end();
        const [from, asked] = range === 'none' ? [0, bytes] : range;
        const to = range !== 'none' && isAttachedKind(kind) ? Math.min(asked, from + ATTACHED_PAGE_BYTES) : asked;
        // the first page is had before the head goes out, so a file that cannot be read is refused as one
        let page = to === from ? Buffer.alloc(0) : await file.read(from, Math.min(ATTACHED_PAGE_BYTES, to - from));
        if (page === null) return deps.refuse(res, refusal(503));
        res.writeHead(range === 'none' ? 200 : 206, { ...headers, 'Content-Length': String(to - from), ...(range !== 'none' && { 'Content-Range': `bytes ${from}-${to - 1}/${bytes}` }) });
        for (let at = from; at < to; ) {
          if (page === null || page.length === 0 || at + page.length > to) return void res.destroy(); // it ended, or changed, under the answer
          await written(res, page);
          at += page.length;
          if (res.destroyed) return;
          if (at < to) page = await file.read(at, Math.min(ATTACHED_PAGE_BYTES, to - at));
        }
        res.end();
      } finally {
        release();
      }
    },

    forget,

    stop() {
      stopped = true;
      for (const browser of [...byBrowser.keys()]) forget(browser);
    },
  };
}
