// A press's file fetched to disk (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M3; store/calls.ts's
// `getFile`): written whole and hashed as it comes, `ok` only once every byte is on disk; a local file that cannot be
// opened or written ends the transfer at once; a body cut short is a failure tried again, never `file-missing`.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getFile } from '../../src/endpoint/store/calls';
import { scratch } from './store-rig';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const target = { hub: 'https://hub.test', credentials: { clientId: 'id', clientSecret: 'word' }, ref: 'mref-store-0000001' };
const limits = { stallMs: 2_000, maxBytes: 1024 };
const sha = (data: string) => createHash('sha256').update(data).digest('hex');

/** A hub that answers the GET with `body` (a stream of chunks), keeping the request's signal. */
function hubOf(chunks: string[], headers: Record<string, string> = {}, endless = false) {
  const seen: { signal: AbortSignal | null } = { signal: null };
  const deps = {
    fetch: (async (_input: string | URL | Request, init: RequestInit = {}) => {
      seen.signal = init.signal ?? null;
      let i = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (i < chunks.length) controller.enqueue(new TextEncoder().encode(chunks[i++]));
          else if (!endless) controller.close();
        },
      });
      return new Response(body, { status: 200, headers });
    }) as typeof fetch,
    sleep: async () => {},
    now: () => Date.now(),
  };
  return { deps, seen };
}

describe('a press’s file fetched', () => {
  it('is ok once every byte is on disk, its hash its name’s', async () => {
    const dir = scratch(cleanups, 'maws-store-calls-');
    const { deps } = hubOf(['a pic', 'ture']);
    const path = join(dir, 'file');
    expect(await getFile(deps, target, sha('a picture'), path, limits)).toEqual({ ok: true, size: 9 });
    expect(fs.readFileSync(path, 'utf8')).toBe('a picture');
  });

  it('ends the transfer at once where its local file cannot be opened', async () => {
    const dir = scratch(cleanups, 'maws-store-calls-');
    const path = join(dir, 'file');
    fs.writeFileSync(path, 'there already');
    const { deps, seen } = hubOf(['a pic'], {}, true);
    const got = await getFile(deps, target, sha('a picture'), path, limits);
    expect(got).toMatchObject({ ok: false, failed: expect.any(String) });
    expect(seen.signal?.aborted).toBe(true);
    expect(fs.readFileSync(path, 'utf8')).toBe('there already');
  });

  it('is a failure tried again, not a missing file, where its body is cut short of its length', async () => {
    const dir = scratch(cleanups, 'maws-store-calls-');
    const { deps } = hubOf(['a pic'], { 'content-length': '9' });
    expect(await getFile(deps, target, sha('a picture'), join(dir, 'file'), limits)).toEqual({ ok: false, failed: 'the file was cut short' });
  });

  it('is missing where its bytes are not its name’s, or pass the bound', async () => {
    const dir = scratch(cleanups, 'maws-store-calls-');
    expect(await getFile(hubOf(['other bytes']).deps, target, sha('a picture'), join(dir, 'one'), limits)).toEqual({ ok: false, missing: 'hash-mismatch' });
    expect(await getFile(hubOf(['x'.repeat(2048)]).deps, target, sha('a picture'), join(dir, 'two'), limits)).toEqual({ ok: false, missing: 'too-large' });
  });
});
