// The page server's body reader (respond.ts, readBody; B7's M3 review): a request that ends unfinished is answered and
// let go of, so the hold taken for it is released. The bound is board.test.ts's and sheets.test.ts's.
import type { IncomingMessage } from 'node:http';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { readBody } from './respond';

// A request as the reader sees it: a stream with headers and Node's `complete`
function requestOf(): PassThrough & { headers: Record<string, string>; complete: boolean } {
  return Object.assign(new PassThrough(), { headers: {}, complete: false });
}
const listening = (req: PassThrough) => ({ data: req.listenerCount('data'), end: req.listenerCount('end') });

describe('readBody', () => {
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
});
