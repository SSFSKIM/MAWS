// A press's file fetched to disk (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M3; store/calls.ts's
// `getFile`): a body cut short is a failure tried again, never `file-missing`; one with other bytes than its name's, or
// past the bound, is missing. A file fetched whole is store-presses.test.ts'.
import { createHash } from 'node:crypto';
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

/** A hub that answers the GET with `text`, under `headers`. */
const hubOf = (text: string, headers: Record<string, string> = {}) => ({
  fetch: (async () => new Response(new Blob([text]).stream(), { status: 200, headers })) as typeof fetch,
  sleep: async () => {},
  now: () => Date.now(),
});

describe('a press’s file fetched', () => {
  it('is a failure tried again, not a missing file, where its body is cut short of its length', async () => {
    const dir = scratch(cleanups, 'maws-store-calls-');
    expect(await getFile(hubOf('a pic', { 'content-length': '9' }), target, sha('a picture'), join(dir, 'file'), limits)).toEqual({ ok: false, failed: 'the file was cut short' });
  });

  it('is missing where its bytes are not its name’s, or pass the bound', async () => {
    const dir = scratch(cleanups, 'maws-store-calls-');
    expect(await getFile(hubOf('other bytes'), target, sha('a picture'), join(dir, 'one'), limits)).toEqual({ ok: false, missing: 'hash-mismatch' });
    expect(await getFile(hubOf('x'.repeat(2048)), target, sha('a picture'), join(dir, 'two'), limits)).toEqual({ ok: false, missing: 'too-large' });
  });
});
