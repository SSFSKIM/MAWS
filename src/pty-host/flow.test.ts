import { describe, expect, it } from 'vitest';
import { CHECKPOINT_LAG_BYTES, FLUSH_BYTES, READ_BYTES_MAX, RING_BYTES, UNACKNOWLEDGED_MAX } from '@shared/terminal/output-window';
import { HIGH_WATERMARK, LOW_WATERMARK, stepFlow, type Flow } from './flow';

const KiB = 1024;
const flow = (total: number, acked: number, mode: Flow['mode'] = 'flowing'): Flow => ({ total, acked, mode });

// The transition table of Interfaces "PTY host internals", pinned without a pty.
describe('pty host flow control pauses and resumes', () => {
  it('pauses when a chunk brings unacknowledged bytes to 256 KiB', () => {
    expect(HIGH_WATERMARK).toBe(256 * KiB);
    const step = stepFlow(flow(HIGH_WATERMARK - 10, 0), { kind: 'data', bytes: 10 });
    expect(step).toEqual({ flow: flow(HIGH_WATERMARK, 0, 'paused'), effect: 'pause', clamped: false });
    // measured against the acknowledged offset, not against zero
    expect(stepFlow(flow(300 * KiB, 100 * KiB), { kind: 'data', bytes: 60 * KiB }).effect).toBe('pause');
    expect(stepFlow(flow(300 * KiB, 100 * KiB), { kind: 'data', bytes: 50 * KiB }).effect).toBe(null);
  });

  // The bound an exact reattach rests on: from the last acknowledgement to the pause, at the largest chunk a flush can be.
  it('emits so little past the last acknowledgement that the ring still reaches a checkpoint CHECKPOINT_LAG_BYTES behind it', () => {
    expect(CHECKPOINT_LAG_BYTES).toBe(128 * KiB);
    const acked = 1024 * KiB;
    const nearly = stepFlow(flow(acked, acked), { kind: 'data', bytes: HIGH_WATERMARK - 1 });
    const last = stepFlow(nearly.flow, { kind: 'data', bytes: FLUSH_BYTES - 1 + READ_BYTES_MAX });
    expect(last.effect).toBe('pause');
    expect(last.flow.total - acked).toBeLessThan(UNACKNOWLEDGED_MAX);
    expect(last.flow.total - RING_BYTES).toBeLessThanOrEqual(acked - CHECKPOINT_LAG_BYTES); // the ring's oldest byte
  });

  it('resumes when an ack leaves 64 KiB or less unacknowledged, and stays paused otherwise', () => {
    expect(LOW_WATERMARK).toBe(64 * KiB);
    const paused = flow(300 * KiB, 0, 'paused');
    expect(stepFlow(paused, { kind: 'ack', offset: 236 * KiB })).toEqual({ flow: flow(300 * KiB, 236 * KiB), effect: 'resume', clamped: false });
    expect(stepFlow(paused, { kind: 'ack', offset: 235 * KiB })).toEqual({ flow: flow(300 * KiB, 235 * KiB, 'paused'), effect: null, clamped: false });
  });

  it('never moves the acknowledged offset backwards', () => {
    expect(stepFlow(flow(100, 80), { kind: 'ack', offset: 50 }).flow).toEqual(flow(100, 80));
    expect(stepFlow(flow(300 * KiB, 250 * KiB, 'paused'), { kind: 'ack', offset: 10 }).effect).toBe('resume');
  });

  it('attach acknowledges everything emitted and resumes a paused pty', () => {
    expect(stepFlow(flow(300 * KiB, 10, 'paused'), { kind: 'attach' })).toEqual({ flow: flow(300 * KiB, 300 * KiB), effect: 'resume', clamped: false });
    expect(stepFlow(flow(100, 10), { kind: 'attach' })).toEqual({ flow: flow(100, 100), effect: null, clamped: false });
  });
});
