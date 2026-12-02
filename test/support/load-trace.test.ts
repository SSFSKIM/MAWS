// test/support/load-trace.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1's *switch* diagnostic): a
// switch's parts from a renderer's trace, nested events counted once, other threads and processes left out.
import { describe, expect, test } from 'vitest';
import { switchParts, type TraceEvent } from './load-trace';

const X = (name: string, ts: number, dur: number, tid = 1, pid = 7): TraceEvent => ({ name, ph: 'X', ts, dur, pid, tid });

describe('switchParts', () => {
  const events: TraceEvent[] = [
    { name: 'thread_name', ph: 'M', ts: 0, pid: 7, tid: 1, args: { name: 'CrRendererMain' } },
    { name: 'thread_name', ph: 'M', ts: 0, pid: 7, tid: 2, args: { name: 'Compositor' } },
    X('EventDispatch', 1_000, 3_000), // the click: script
    X('FunctionCall', 1_500, 1_000), // nested in it: not counted again
    X('FunctionCall', 10_000, 5_000), // the answer handled
    X('UpdateLayoutTree', 15_000, 1_000),
    X('Layout', 16_000, 2_000),
    X('Paint', 18_000, 500),
    X('GPUTask', 18_500, 500), // of no part
    X('FunctionCall', 10_000, 9_000, 2), // another thread
    X('FunctionCall', 10_000, 9_000, 1, 8), // another process
    X('FunctionCall', 30_000, 1_000), // after the switch
  ];
  test('script, layout, paint, other and the wait inside each switch', () => {
    expect(switchParts(events, [{ from: 1_000, to: 20_000 }], 7)).toEqual([{ totalMs: 19, scriptMs: 8, layoutMs: 3, paintMs: 0.5, otherMs: 0.5, waitMs: 7 }]);
  });
  test('an event across the switch’s edge counts for its part inside', () => {
    expect(switchParts(events, [{ from: 12_000, to: 17_000 }], 7)[0]).toEqual({ totalMs: 5, scriptMs: 3, layoutMs: 2, paintMs: 0, otherMs: 0, waitMs: 0 });
  });
  test('a trace without the renderer’s main thread is refused', () => {
    expect(() => switchParts(events, [{ from: 0, to: 1 }], 9)).toThrow(/no main thread for renderer 9/);
  });
});
