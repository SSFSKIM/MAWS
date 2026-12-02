// The engine host's H0 counts (perf-under-load M0, Interfaces §A): a known mix of engine frames gives its counters by type
// and session, by delta subtype and ping, and its large frames; the probe off counts nothing.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectCounts, probing, readProbe } from '@shared/perf/load-probe';
import { countInboundFrame, engineEntries, LARGE_FRAME_BYTES, sizeBucketMiB } from './load-counts';

const delta = (type: string) => ({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type } } });
const ping = { type: 'stream_event', event: { type: 'ping' } };
const feed = (session: string, frame: unknown, raw = JSON.stringify(frame)) => countInboundFrame(session, frame, raw);

let stop: (() => unknown) | null = null;
afterEach(() => {
  stop?.();
  stop = null;
});

describe('countInboundFrame', () => {
  it('counts a known mix by subtype and ping, every frame by type and session with its bytes, and frames over 256 KiB', () => {
    const collect = collectCounts();
    stop = collect;
    for (let i = 0; i < 4; i += 1) feed('s1', delta('input_json_delta'));
    feed('s1', delta('text_delta'));
    feed('s2', delta('thinking_delta'));
    for (let i = 0; i < 6; i += 1) feed('s2', ping);
    feed('s1', { type: 'assistant', message: {} });
    feed('s1', { type: 'system', subtype: 'thinking_tokens' });
    const big = 'x'.repeat(LARGE_FRAME_BYTES + 1);
    feed('s2', { type: 'user' }, big);
    const counters = collect();
    stop = null;
    const pingBytes = Buffer.byteLength(JSON.stringify(ping));
    expect(counters).toMatchObject({
      'frames.delta.input_json_delta': { n: 4, bytes: null },
      'frames.delta.text_delta': { n: 1, bytes: null },
      'frames.delta.thinking_delta': { n: 1, bytes: null },
      'frames.ping': { n: 6, bytes: null },
      'frames.in.stream_event#s1': { n: 5 },
      'frames.in.stream_event#s2': { n: 7 },
      'frames.in.assistant#s1': { n: 1 },
      'frames.in.system#s1': { n: 1 },
      'frames.in.user#s2': { n: 1, bytes: LARGE_FRAME_BYTES + 1 },
      'frames.large': { n: 1, bytes: LARGE_FRAME_BYTES + 1 },
    });
    expect(counters['frames.in.stream_event#s2']!.bytes).toBe(Buffer.byteLength(JSON.stringify(delta('thinking_delta'))) + 6 * pingBytes);
  });

  it('observes stream rows per active second across sessions, and other frames not', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      stop = collectCounts();
      vi.setSystemTime(10_200);
      for (let i = 0; i < 3; i += 1) feed('s1', ping);
      feed('s2', ping);
      feed('s1', { type: 'assistant' });
      vi.setSystemTime(11_200);
      feed('s1', delta('text_delta'));
      // s1: 3 rows in second 10 and 1 in second 11; s2: 1 in second 10; second 11 is over at 12 s
      expect(readProbe(12_000)!.hist['rows.active']).toEqual([2, 0, 1, 0, 0, 0, 0, 0, 0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('counts nothing while the probe is off', () => {
    expect(probing()).toBe(false);
    feed('s1', ping);
    expect(readProbe()).toBeNull();
  });
});

describe('sizeBucketMiB', () => {
  it('names a transcript\'s size by its doubling bucket in MiB', () => {
    const MiB = 1_048_576;
    expect([0, 1, MiB, MiB + 1, 2 * MiB, 3 * MiB, 100 * MiB, 300 * MiB].map(sizeBucketMiB)).toEqual([1, 1, 1, 2, 2, 4, 128, 512]);
    expect(sizeBucketMiB(null)).toBeNull();
  });
});

describe('engineEntries (the engine host line\'s `engines`)', () => {
  it('reads each live engine\'s latest raw sample, not the status\'s figure that moves only by 2% (board 951 panel)', () => {
    const row = (pid: number | null, lifecycle: string, sample: { rssKiB: number | null; treeRssKiB: number | null }, published = { rssKiB: 1, treeRssKiB: 2 }) => ({
      pid,
      lifecycle,
      memorySample: () => ({ ...sample, sampledAt: 't' }),
      status: () => ({ memory: { ...published, sampledAt: 't0' }, holder: { pid: 77 } }),
    });
    // the engine shrank by what its MCP children grew: the tree, and so the status, did not move
    expect(engineEntries([row(10, 'ready', { rssKiB: 400, treeRssKiB: 1_000 }, { rssKiB: 600, treeRssKiB: 1_000 }), row(11, 'exited', { rssKiB: 9, treeRssKiB: 9 }), row(null, 'starting', { rssKiB: 9, treeRssKiB: 9 }), row(12, 'ready', { rssKiB: null, treeRssKiB: null })])).toEqual([
      { rssKiB: 400, childrenKiB: 600, hostPid: 77 },
      { rssKiB: null, childrenKiB: null, hostPid: 77 },
    ]);
  });
});
