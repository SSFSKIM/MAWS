import { crc32 } from 'node:zlib';
import { expect, it } from 'vitest';
import type { SessionId } from '@shared/graph/ids';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { ChainFollower } from './chain-follower';
import { PREFIX_FUNCTION, PrefixHasher, checkPrefix, hashOf } from './prefix-digest';

// A page straddles a line in the middle; the last one is still open. Neither that split nor skipped records
// (including the empty line) may change the digest of [0, E), and no second read is owed to make it (SB-7).
it('hashes sealed bytes once', async () => {
  const sealed = Buffer.from('bad\r\n\n{"type":"api-request-blob","blob":"' + 'q'.repeat(1024 * 1024) + '"}\n');
  const reader = new MemoryFileReader(Buffer.concat([sealed, Buffer.from('unsealed')]));
  const digest = new PrefixHasher();
  await new ChainFollower(reader, 's' as SessionId, null, () => undefined, { digest }).start();
  reader.assertContiguous(reader.size);
  const hash = crc32(sealed).toString(16).padStart(8, '0');
  expect(digest.finish(sealed.length)).toEqual({ fn: PREFIX_FUNCTION, segments: [{ start: 0, end: sealed.length, hash }] });
});

it('checks every segment at its own bounds, and fails closed on an incomplete list or a short read', async () => {
  const first = new PrefixHasher();
  first.update(Buffer.from('old\n'));
  const next = new PrefixHasher(PREFIX_FUNCTION, first.finish(4));
  next.update(Buffer.from('new\n'));
  const digest = next.finish(8);
  const file = new MemoryFileReader('old\nnew\n');
  expect(await checkPrefix(file, digest)).toBeNull();
  file.assertContiguous(8);
  file.rewrite('old\nNEW\n');
  expect(await checkPrefix(file, digest)).toBe('mismatch');
  file.truncate(6);
  expect(await checkPrefix(file, digest)).toBe('short');
  expect(() => new PrefixHasher(PREFIX_FUNCTION, { ...digest, segments: digest.segments.slice(1) })).toThrow();
  expect(() => new PrefixHasher(PREFIX_FUNCTION, { ...digest, segments: [{ start: 0, end: 4, hash: '' }] })).toThrow();
});

it('a deferred line sealed by a later page is hashed once through the parser’s re-read, not another read', async () => {
  const sealed = Buffer.from('bad\n{"type":"api-request-blob","blob":"' + 'z'.repeat(9 * 1024 * 1024) + '"}\nend\n');
  const reader = new MemoryFileReader(sealed);
  const digest = new PrefixHasher();
  await new ChainFollower(reader, 's' as SessionId, null, () => undefined, { digest }).start();
  expect(digest.finish(sealed.length).segments[0]!.hash).toBe(hashOf(sealed));
  expect(reader.ranges.filter((range) => range.offset === 4)).toHaveLength(1);
});
