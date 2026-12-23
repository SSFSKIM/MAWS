// P3-E1 M6 (e2e/support/design-frames.ts): the design scale gate's frame readings on tiny synthetic traces. A frame's work
// is the renderer main thread's tasks that start in it, each read whole (nested and overlapping tasks counted once, never
// clipped at the frame's end), not the frame's length; idle frames are kept but the bound reads the active ones.
import { describe, expect, it } from 'vitest';
import { frameWork, relayoutCallback, type TraceEvent } from '../../e2e/support/design-frames';

const PID = 7;
const MAIN = 1;
const COMPOSITOR = 2;
const mark = (name: string, ts: number): TraceEvent => ({ name, cat: 'blink.user_timing', ph: 'R', ts, pid: PID, tid: MAIN });
const begin = (ts: number, pid = PID): TraceEvent => ({ name: 'BeginFrame', cat: 'disabled-by-default-devtools.timeline.frame', ph: 'I', ts, pid, tid: COMPOSITOR });
const task = (ts: number, dur: number, name = 'RunTask', tid = MAIN, pid = PID): TraceEvent => ({ name, cat: 'disabled-by-default-devtools.timeline', ph: 'X', ts, dur, pid, tid });
const slice = (name: string, ts: number, dur: number, type?: string): TraceEvent => ({ name, cat: 'devtools.timeline', ph: 'X', ts, dur, pid: PID, tid: MAIN, ...(type && { args: { data: { type } } }) });

/** Four 16 ms frames from t=0: a wheel frame with 3 ms of work (a nested RunTask inside), an idle one, a painting one whose
 * 4 ms task runs 2 ms past its end, and a frame where another renderer and another thread were busy. */
function trace(): TraceEvent[] {
  return [
    mark('start', 0),
    begin(0),
    begin(16_000),
    begin(32_000),
    begin(48_000),
    begin(64_000),
    task(1_000, 3_000),
    task(1_500, 1_000), // nested in the one above: counted once
    slice('EventDispatch', 1_200, 2_000, 'wheel'),
    // frame 2 (16–32): nothing on the main thread
    task(46_000, 4_000), // starts in frame 3 and runs 2 ms into frame 4: all 4 ms are frame 3's
    slice('Paint', 46_500, 1_000),
    task(50_000, 5_000, 'RunTask', 9), // another thread: not the main thread's work
    task(50_000, 5_000, 'RunTask', MAIN, 99), // another renderer
    begin(56_000, 99),
    mark('end', 64_000),
  ];
}

describe('the frame work in a marked window', () => {
  it('reads each frame’s main-thread tasks whole in the frame they start in, nested tasks once, never clipped at its end', () => {
    const work = frameWork(trace(), 'start', 'end');
    expect([work.pid, work.tid, work.windowMs]).toEqual([PID, MAIN, 64]);
    expect(work.frames.map((f) => [f.at, f.ms, f.workMs, f.active])).toEqual([
      [0, 16, 3, true],
      [16, 16, 0, false],
      [32, 16, 4, true],
      [48, 16, 0, false],
    ]);
    expect(work.all).toMatchObject({ n: 4, p95: 4, max: 4 });
    expect(work.active).toMatchObject({ n: 2, p50: 3, p95: 4 });
    expect(work.inputs).toBe(1);
    expect(work.compositor).toBeNull(); // no reporter in the trace: not "no drops"
  });

  it('makes the frame a long task starts in active by what the task did, wherever in the task it did it', () => {
    // a 40 ms task whose only frame production (its paint) lies two frames after the one it starts in
    const events = [mark('start', 0), begin(0), begin(16_000), begin(32_000), begin(48_000), task(2_000, 40_000), slice('Paint', 39_000, 2_000), mark('end', 48_000)];
    expect(frameWork(events, 'start', 'end').frames.map((f) => [f.workMs, f.active])).toEqual([[40, true], [0, false], [0, false]]);
  });
});

// DL39: the re-layout row reads the one animation-frame callback that ran every board's fresh layout pass after the
// requested scope stood, its whole wall time (the measure and write phases before the first board's listener included)
describe('the re-layout callback', () => {
  const BOARDS = ['b1', 'b2', 'b3'];
  const M = 'design-relayout-1';
  const um = (name: string, ts: number): TraceEvent => ({ name, cat: 'blink.user_timing', ph: 'I', ts, pid: PID, tid: MAIN });
  const fire = (ts: number, dur: number, tdur?: number): TraceEvent => ({ name: 'FireAnimationFrame', cat: 'devtools.timeline', ph: 'X', ts, dur, pid: PID, tid: MAIN, ...(tdur !== undefined && { tdur }), args: { data: { id: ts } } });
  const layout = (board: string, ts: number, n = 1) => um(`${M}:layout:${board}:${n}`, ts);
  /** Enter at 1 ms, the scope standing at 2 ms, the pass's callback 16–40 ms holding the three boards' layouts at 30–39 ms, its frame's style and paint after it. */
  function relayTrace(extra: TraceEvent[] = [], without: (e: TraceEvent) => boolean = () => false): TraceEvent[] {
    return [
      um(`${M}:enter`, 1_000),
      um(`${M}:scope`, 2_000),
      layout('b1', 1_500, 1), // a layout before the scope stood: not the measured pass
      fire(1_200, 600), // the callback that ran it
      begin(16_000),
      fire(16_000, 24_000, 20_000),
      layout('b1', 30_000, 2),
      layout('b2', 35_000),
      layout('b3', 39_000),
      slice('UpdateLayoutTree', 40_500, 1_000),
      slice('Paint', 42_000, 2_000),
      begin(48_000),
      slice('Paint', 49_000, 5_000), // the next frame's: not this pass's
      ...extra,
    ].filter((e) => !without(e));
  }

  it('measures the whole callback holding every board’s first layout after the scope stood, with its CPU time and the frame’s work after it', () => {
    const r = relayoutCallback(relayTrace(), M, BOARDS);
    expect(r).toMatchObject({ wallMs: 24, cpuMs: 20, beforeFirstMarkMs: 14, marksSpanMs: 9, enterToScopeMs: 1, scopeToCallbackMs: 14, followingMs: 3 });
  });

  it('refuses layouts spread over two callbacks, or held by two', () => {
    const split = relayTrace([fire(36_000, 5_000)], (e) => e.name === 'FireAnimationFrame' && e.ts === 16_000);
    expect(() => relayoutCallback([...split, fire(16_000, 19_000)], M, BOARDS)).toThrow(/the layouts lie in 2 callbacks/);
    expect(() => relayoutCallback(relayTrace([fire(15_000, 26_000)]), M, BOARDS)).toThrow(/2 callbacks hold every layout/);
  });
});
