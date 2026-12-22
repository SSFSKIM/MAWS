// The stored index, SU-1 and SU-2: the load scene's generator, one job, the digest arms interleaved.
// These are readings for the author of the spec, not gates on the figures.
import { mkdtemp, rm } from 'node:fs/promises';
import { loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, it } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { writeLoadTranscript } from '../../../test/support/load-transcript';
import { ChainFollower } from './chain-follower';
import { decodeCheckpoint, encodeCheckpoint, type CheckpointResult } from './fold-checkpoint';
import { FsFileReader, QuietFollow } from './follow';
import { PrefixHasher, type DigestFunction } from './prefix-digest';
import { UuidKeys } from './row-columns';
import { TranscriptIndex } from './transcript-index';

const sessionId = '55555555-5555-4555-8555-555555555555' as SessionId;
const appSessionId = 'app-stored-bench' as AppSessionId;
type Arm = 'off' | DigestFunction;
const arms: Arm[] = ['off', 'sha256', 'sha1', 'md5', 'crc32'];
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const report = (name: string, value: unknown) => console.log('[stored index bench] ' + name + ': ' + JSON.stringify(value) + ' (load ' + loadavg()[0]!.toFixed(1) + ')');

// Keep the warm read's actual sealed ranges (including page seams), not a second approximation
// of how the resolver splits the file. The buffers it reads are never written to again.
class SealedRanges extends PrefixHasher {
  readonly ranges: Buffer[] = [];

  override update(bytes: Buffer): void {
    this.ranges.push(bytes);
    super.update(bytes);
  }
}

// SU-1: the same calls on the same bytes, with no I/O, line splitting or folding in the timer.
function hashOnly(arm: DigestFunction, ranges: readonly Buffer[], size: number): number {
  const start = performance.now();
  const digest = new PrefixHasher(arm);
  for (const range of ranges) digest.update(range);
  digest.finish(size);
  return performance.now() - start;
}

// Every timed first-read arm builds the same index and none copies a checkpoint.
async function through(path: string, arm: Arm | SealedRanges, size: number): Promise<number> {
  const start = performance.now();
  const digest = arm instanceof SealedRanges ? arm : arm === 'off' ? undefined : new PrefixHasher(arm);
  const keys = new UuidKeys();
  const index = new TranscriptIndex({ keys });
  let through = false;
  const follower = new ChainFollower(new FsFileReader(() => path), sessionId, null, (event) => {
    if (event.t === 'state' && event.state === 'following') through = true;
  }, { index, keys, keepDelivered: false, digest });
  await follower.start();
  digest?.finish(size);
  const ms = performance.now() - start;
  if (!through || !index.occurrences || follower.readSoFar < size) throw new Error('incomplete bench read');
  follower.stop();
  return ms;
}

describe.skipIf(process.platform !== 'darwin')('the stored transcript index', () => {
  it('SU-1: first read with each digest; SU-2: encode and hydrate a 300 MiB transcript', { timeout: 15 * 60_000 }, async () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const dir = await mkdtemp(join(tmpdir(), 'maws-stored-bench-'));
    try {
      const path = join(dir, sessionId + '.jsonl');
      const written = writeLoadTranscript(path, { sessionId, cwd: '/work/bench', bytes: 300 * 1024 * 1024 });
      const sealed = new SealedRanges();
      await through(path, sealed, written.bytes); // warm the paths and page cache
      const times = new Map(arms.map((arm) => [arm, [] as number[]]));
      const hashes = new Map(arms.map((arm) => [arm, [] as number[]]));
      for (let round = 0; round < arms.length; round++) {
        for (const arm of [...arms.slice(round), ...arms.slice(0, round)]) {
          gc();
          times.get(arm)!.push(await through(path, arm, written.bytes));
          if (arm !== 'off') {
            gc();
            hashes.get(arm)!.push(hashOnly(arm, sealed.ranges, written.bytes));
          }
        }
      }
      const baseline = median(times.get('off')!);
      for (const [arm, ms] of times) {
        const hashMs = hashes.get(arm)!;
        const hashMedianMs = arm === 'off' ? null : median(hashMs);
        report('SU-1 ' + arm, {
          ms, medianMs: median(ms), ratio: median(ms) / baseline,
          ...(hashMedianMs !== null && { hashMs, hashMedianMs, share: hashMedianMs / baseline }),
        });
      }
      sealed.ranges.length = 0;
      gc();

      const options = { appSessionId, sessionId, agent: null, index: true, reader: new FsFileReader(() => path), emit: () => true };
      const results: CheckpointResult[] = [];
      const source = new QuietFollow({ ...options, checkpoint: { report: (result) => results.push(result) } });
      await source.started;
      source.stop();
      const saved = results[0];
      if (saved?.kind !== 'checkpoint') throw new Error('no checkpoint');
      const encode: number[] = [];
      const hydrate: number[] = [];
      for (let round = 0; round < 5; round++) {
        gc();
        const start = performance.now();
        const resume = decodeCheckpoint(saved, saved.sections);
        const loaded = new QuietFollow({ ...options, resume });
        await loaded.started;
        hydrate.push(performance.now() - start); // fast check and restore, no window or page cache
        if (!loaded.backfillDone || loaded.bytesRead !== 0) throw new Error('expected a fast load');
        loaded.stop();
        const fold = decodeCheckpoint(saved, saved.sections);
        gc();
        const copying = performance.now();
        encodeCheckpoint(fold);
        encode.push(performance.now() - copying);
      }
      report('SU-2', {
        bytes: saved.sections.reduce((sum, section) => sum + section.bytes.length, 0), counts: saved.counts,
        firstEncodeMs: saved.encodeMs, encode, encodeMedianMs: median(encode), hydrate, hydrateMedianMs: median(hydrate),
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
