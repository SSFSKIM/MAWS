// The engine host's H0 counts for the load probe (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M0,
// Interfaces §A): each inbound engine frame by type and session with its bytes, frames over LARGE_FRAME_BYTES, and of the
// `stream_event` rows the content deltas by subtype, the pings, and the histogram of stream rows per active second across
// every session (a second in which a session received at least one), which keeps no session's identity. Nothing while
// the probe is off.
import { count, observePerSecond, probing, sessionTag } from '@shared/perf/load-probe';

export const LARGE_FRAME_BYTES = 256 * 1024;

export function countInboundFrame(appSessionId: string, frame: unknown, raw: string): void {
  if (!probing()) return;
  const record = typeof frame === 'object' && frame !== null ? (frame as { type?: unknown; event?: unknown }) : {};
  const type = typeof record.type === 'string' ? record.type : 'unknown';
  const bytes = Buffer.byteLength(raw);
  count(`frames.in.${type}#${sessionTag(appSessionId)}`, 1, bytes);
  if (bytes > LARGE_FRAME_BYTES) count('frames.large', 1, bytes);
  if (type !== 'stream_event') return;
  observePerSecond('rows.active', appSessionId);
  const event = typeof record.event === 'object' && record.event !== null ? (record.event as { type?: unknown; delta?: { type?: unknown } }) : {};
  if (event.type === 'ping') count('frames.ping');
  else if (event.type === 'content_block_delta' && typeof event.delta?.type === 'string') count(`frames.delta.${event.delta.type}`);
}

// A resume's transcript size as the doubling bucket it falls in, in MiB (1, 2, 4, …; null when it could not be read), so
// the line carries no exact size.
export function sizeBucketMiB(bytes: number | null): number | null {
  if (bytes === null) return null;
  return 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(bytes, 1) / 1_048_576)));
}

interface EngineRow {
  pid: number | null;
  lifecycle: string;
  memorySample(): { rssKiB: number | null; treeRssKiB: number | null };
  status(): { holder?: { pid: number } | null };
}

// The engine host line's `engines`: each live engine's own resident size and its children's from its latest sample (the
// status's figure moves only by 2% of the tree, which hides an engine that shrinks by what its children grow), in order
// of launch, with no session id (its session host's pid beside them, which mawsd's machine reading reads)
export function engineEntries(rows: readonly EngineRow[]): { rssKiB: number | null; childrenKiB: number | null; hostPid: number | null }[] {
  return rows.flatMap((row) => {
    if (row.pid === null || row.lifecycle === 'exited') return [];
    const { rssKiB, treeRssKiB } = row.memorySample();
    const { holder } = row.status();
    return [{ rssKiB, childrenKiB: rssKiB === null || treeRssKiB === null ? null : treeRssKiB - rssKiB, hostPid: holder?.pid ?? null }];
  });
}
