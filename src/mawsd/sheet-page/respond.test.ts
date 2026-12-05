// The page server's body reader (respond.ts, readBody; B7's M3 review): each of its three ends answers as before, and
// once it settles the request holds none of its listeners, so nothing of the request keeps the chunks a body was read
// in; a later error on the request is not an uncaught one.
import type { IncomingMessage } from 'node:http';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { readBody } from './respond';

// A request as the reader sees it: a stream with headers and Node's `complete`
function requestOf(headers: Record<string, string> = {}): PassThrough & { headers: Record<string, string>; complete: boolean } {
  return Object.assign(new PassThrough(), { headers, complete: false });
}
const listening = (req: PassThrough) => ({ data: req.listenerCount('data'), end: req.listenerCount('end'), close: req.listenerCount('close'), error: req.listenerCount('error') });

describe('readBody', () => {
  it('answers the whole body at its end, and then holds no listener of its own on the request', async () => {
    const req = requestOf();
    const before = listening(req);
    const reading = readBody(req as unknown as IncomingMessage, 100);
    req.write(Buffer.from('one '));
    req.end(Buffer.from('two'));
    req.complete = true;
    expect((await reading).toString()).toBe('one two');
    expect(listening(req)).toEqual({ ...before, error: before.error + 1 }); // one that does nothing stays on 'error'
    expect(() => req.emit('error', new Error('late'))).not.toThrow();
  });

  it('answers too-large as the bound is passed, and lets go of the request at once', async () => {
    const req = requestOf();
    const before = listening(req);
    const reading = readBody(req as unknown as IncomingMessage, 10);
    req.write(Buffer.alloc(6));
    req.write(Buffer.alloc(6));
    expect(await reading).toBe('too-large');
    expect(listening(req)).toEqual({ ...before, error: before.error + 1 });
    req.write(Buffer.alloc(6)); // more of the body, which nothing reads into any more
    expect(listening(req).data).toBe(before.data);
  });

  it('answers aborted when the request closes unfinished, or errs, and lets go of it either way', async () => {
    for (const end of ['close', 'error'] as const) {
      const req = requestOf();
      const before = listening(req);
      const reading = readBody(req as unknown as IncomingMessage, 100);
      req.write(Buffer.alloc(4));
      if (end === 'close') req.destroy();
      else req.emit('error', new Error('reset'));
      expect(await reading, end).toBe('aborted');
      expect(listening(req).data, end).toBe(before.data);
      expect(listening(req).end, end).toBe(before.end);
    }
  });

  it('refuses by a declared length past the bound, and answers a request already gone, without listening at all', async () => {
    const long = requestOf({ 'content-length': '11' });
    expect(await readBody(long as unknown as IncomingMessage, 10)).toBe('too-large');
    const gone = requestOf();
    gone.destroy();
    expect(await readBody(gone as unknown as IncomingMessage, 10)).toBe('aborted');
    expect(listening(long).data).toBe(0);
  });
});
