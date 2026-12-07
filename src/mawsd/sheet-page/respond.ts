// A response's body written in slices (docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md, §J): each a
// view of the one buffer (no copy), the next written only once the socket has drained the last, so a peer that keeps
// reading makes progress serve.ts can see (at the kernel's grain, not the slice's: watchStalls there), and one that
// stops reading is ended by its stall deadline. In the chunk, beside handler.ts and sheet-routes.ts.
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';

export const SLICE_BYTES = 64 * 1024;

export function sendBytes(res: ServerResponse, status: number, headers: OutgoingHttpHeaders, bytes: Buffer): void {
  res.writeHead(status, { ...headers, 'Content-Length': String(bytes.length) });
  let at = 0;
  const pump = () => {
    while (at < bytes.length && !res.destroyed) {
      const slice = bytes.subarray(at, Math.min(at + SLICE_BYTES, bytes.length));
      at += slice.length;
      if (at >= bytes.length) return void res.end(slice);
      if (!res.write(slice)) return void res.once('drain', pump);
    }
    if (at >= bytes.length && !res.writableEnded && !res.destroyed) res.end();
  };
  pump();
}

/**
 * Writes `bytes` and waits until the socket has taken them, or the response is gone: a page of a file read in pages
 * (the board's file route, the sheet's video) is written, and the next read, only once the one before has drained.
 */
export const written = (res: ServerResponse, bytes: Buffer): Promise<void> =>
  new Promise((done) => {
    if (res.destroyed || res.write(bytes)) return done();
    const settle = () => {
      res.off('drain', settle);
      res.off('close', settle);
      done();
    };
    res.on('drain', settle);
    res.on('close', settle);
  });

export type BodyRead = Buffer | 'too-large' | 'aborted';

// A request's body, refused as soon as it is known to pass `max`; 'aborted' when the request ended before its body did,
// after which nothing changes and nothing is answered. A request already gone (it left while the handler loaded, its
// abort heard before anyone listened) is 'aborted' at once: its events will not come again. Once the read settles, by
// any of its three ends, every listener it added is removed and its chunks are dropped, so nothing of the request holds
// them: a staging's 64 MiB is held once, as the body handed on, and never also as the chunks it was made from. One
// listener that does nothing stays on 'error', so an error the request raises later is not an uncaught one.
export function readBody(req: IncomingMessage, max: number): Promise<BodyRead> {
  if (req.destroyed) return Promise.resolve('aborted');
  if (Number(req.headers['content-length'] ?? 0) > max) return Promise.resolve('too-large');
  return new Promise((resolve) => {
    let chunks: Buffer[] = [];
    let size = 0;
    const settle = (read: () => BodyRead) => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
      req.off('close', onClose);
      req.on('error', ignore);
      const answer = read();
      chunks = [];
      resolve(answer);
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= max) return void chunks.push(chunk);
      req.pause();
      settle(() => 'too-large');
    };
    const onEnd = () => settle(() => Buffer.concat(chunks));
    const onError = () => settle(() => 'aborted');
    const onClose = () => {
      if (!req.complete) settle(() => 'aborted');
    };
    req.on('data', onData);
    req.once('end', onEnd);
    req.once('error', onError);
    req.once('close', onClose);
  });
}

const ignore = () => {};
