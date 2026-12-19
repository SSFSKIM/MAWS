import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { expect, it } from 'vitest';
import type { SessionId } from '@shared/graph/ids';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { ChainFollower } from './chain-follower';
import { PREFIX_FUNCTION, PrefixHasher, checkPrefix, sameStat } from './prefix-digest';

// A page straddles a line in the middle; the last one is still open. Neither that split nor skipped records
// (including the empty line) may change the digest of [0, E), and no second read is owed to make it (SB-7).
it.each(['sha256', 'sha1', 'md5', 'crc32'] as const)('hashes sealed bytes once with %s', async (fn) => {
  const sealed = Buffer.from('bad\r\n\n{"type":"api-request-blob","blob":"' + 'q'.repeat(1024 * 1024) + '"}\n');
  const reader = new MemoryFileReader(Buffer.concat([sealed, Buffer.from('unsealed')]));
  const digest = new PrefixHasher(fn);
  await new ChainFollower(reader, 's' as SessionId, null, () => undefined, { digest }).start();
  reader.assertContiguous(reader.size);
  const hash = fn === 'crc32' ? crc32(sealed).toString(16) : createHash(fn).update(sealed).digest('hex');
  expect(digest.finish(sealed.length)).toEqual({ fn, segments: [{ start: 0, end: sealed.length, hash }] });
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

it('does not round away one nanosecond of any write stamp on the fast path', async () => {
  const stat = { ...(await new MemoryFileReader('x').stat())!, mtimeNs: '1800000000000000000', ctimeNs: '1800000000000000000' };
  expect(sameStat(stat, { ...stat })).toBe(true);
  for (const key of ['mtimeNs', 'ctimeNs']) expect(sameStat(stat, { ...stat, [key]: '1800000000000000001' })).toBe(false);
});

it('a deferred line sealed by a later page is hashed once through the parser’s re-read, not another read', async () => {
  const sealed = Buffer.from('bad\n{"type":"api-request-blob","blob":"' + 'z'.repeat(9 * 1024 * 1024) + '"}\nend\n');
  const reader = new MemoryFileReader(sealed);
  const digest = new PrefixHasher();
  await new ChainFollower(reader, 's' as SessionId, null, () => undefined, { digest }).start();
  expect(digest.finish(sealed.length).segments[0]!.hash).toBe(createHash(PREFIX_FUNCTION).update(sealed).digest('hex'));
  expect(reader.ranges.filter((range) => range.offset === 4)).toHaveLength(1);
});
