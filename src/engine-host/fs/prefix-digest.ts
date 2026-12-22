// SB-7 to SB-9: a first read seals one digest segment. A load checks the stored segments separately (a
// finished hash cannot be extended), and seals just the bytes it folded after them.
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import type { FileReader, FileStat } from './chain-follower';
import { CheckpointFormatError } from './checkpoint-bytes';

export type DigestFunction = 'sha256' | 'sha1' | 'md5' | 'crc32';
// SU-1 (2026-12-19): CRC-32. The digest guards against accidental change, not an adversary; it catches every burst of
// 32 bits or fewer, and the rows' fingerprints (B-8) and the segment bounds sit beside it. The other functions stay for
// the bench's comparison
export const PREFIX_FUNCTION: DigestFunction = 'crc32';

export interface PrefixDigest {
  fn: string;
  segments: { start: number; end: number; hash: string }[];
}

const HEX: Record<DigestFunction, RegExp> = { sha256: /^[a-f0-9]{64}$/, sha1: /^[a-f0-9]{40}$/, md5: /^[a-f0-9]{32}$/, crc32: /^[a-f0-9]{8}$/ };

function hasher(fn: DigestFunction): { update(bytes: Buffer): void; finish(): string } {
  if (fn === 'crc32') {
    let value = 0;
    return { update: (bytes) => { value = crc32(bytes, value); }, finish: () => value.toString(16).padStart(8, '0') };
  }
  const hash = createHash(fn);
  return { update: (bytes) => hash.update(bytes), finish: () => hash.digest('hex') };
}

// One whole buffer's hash under `fn`, as a sealed segment of it would read
export function hashOf(bytes: Buffer, fn: DigestFunction = PREFIX_FUNCTION): string {
  const h = hasher(fn);
  h.update(bytes);
  return h.finish();
}

export function prefixEnd(digest: PrefixDigest, fn: DigestFunction = PREFIX_FUNCTION): number {
  if (digest.fn !== fn) throw new CheckpointFormatError('digest function');
  let end = 0;
  for (const segment of digest.segments) {
    if (segment.start !== end || !Number.isSafeInteger(segment.end) || segment.end <= end) throw new CheckpointFormatError('digest bounds');
    if (typeof segment.hash !== 'string' || !HEX[fn].test(segment.hash)) throw new CheckpointFormatError('digest hash');
    end = segment.end;
  }
  return end;
}

export class PrefixHasher {
  private readonly start: number;
  private readonly hash: ReturnType<typeof hasher>;
  private end: number;

  constructor(private readonly fn: DigestFunction = PREFIX_FUNCTION, private readonly prefix: PrefixDigest = { fn, segments: [] }) {
    this.start = this.end = prefixEnd(prefix, fn);
    this.hash = hasher(fn);
  }

  update(bytes: Buffer): void {
    this.hash.update(bytes);
    this.end += bytes.length;
  }

  finish(end: number): PrefixDigest {
    if (end !== this.end) throw new CheckpointFormatError('unhashed bytes');
    if (end === this.start) return this.prefix;
    return { fn: this.fn, segments: [...this.prefix.segments, { start: this.start, end, hash: this.hash.finish() }] };
  }
}

export function sameFile(a: FileStat, b: FileStat): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;
}

// Also the service's hint for whether to start a tail (SI-2); never a substitute for the check on the queue.
export function sameStat(a: FileStat, b: FileStat): boolean {
  return sameFile(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

export async function checkPrefix(reader: FileReader, digest: PrefixDigest, stopped: () => boolean = () => false): Promise<'mismatch' | 'short' | null> {
  prefixEnd(digest);
  for (const { start, end, hash } of digest.segments) {
    const candidate = hasher(PREFIX_FUNCTION);
    for (let at = start; at < end;) {
      const length = Math.min(end - at, 1024 * 1024);
      const bytes = await reader.read(at, length);
      if (bytes.length !== length || stopped()) return 'short';
      candidate.update(bytes);
      at += length;
    }
    if (candidate.finish() !== hash) return 'mismatch';
  }
  return null;
}
