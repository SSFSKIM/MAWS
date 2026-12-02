// The *switch* diagnostic's reduction (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1, DL-27):
// a tab switch's parts, from a Chrome trace of the app window's renderer taken over the switches. The parts the trace
// itself tells apart are the main thread's script, its style and layout, its paint, and the time it was idle inside the
// switch, which is the wait on the `session.events` round trip and on any other answer the switch awaited. Script is then
// split by the page probe's own timers read around each switch (markdown parse and highlighting, the stores' notifies),
// and what remains of script (reduce and derive, the composer's remount, query handling) stays one part; M18 adds a timer
// of its own if that remainder is the largest part at the floor.
//
// Trace events are the protocol's: complete events (`ph: 'X'`) with `ts` and `dur` in microseconds on the renderer's main
// thread (`CrRendererMain`, from the `thread_name` metadata event). Only top-level events are summed: an event nested in
// another of the same thread is inside its parent's time.
export interface TraceEvent {
  name: string;
  ph: string;
  ts: number;
  dur?: number;
  pid: number;
  tid: number;
  args?: { name?: string };
}

const SCRIPT = new Set(['FunctionCall', 'EvaluateScript', 'RunMicrotasks', 'TimerFire', 'EventDispatch', 'FireAnimationFrame', 'v8.callFunction', 'V8.Execute', 'v8.run', 'ParseHTML', 'XHRReadyStateChange', 'FireIdleCallback', 'v8.compile', 'v8.produceCache']);
const LAYOUT = new Set(['Layout', 'UpdateLayoutTree', 'RecalculateStyles', 'UpdateLayerTree', 'HitTest', 'IntersectionObserverController::computeIntersections', 'ScheduleStyleRecalculation']);
const PAINT = new Set(['Paint', 'PrePaint', 'Layerize', 'CompositeLayers', 'Commit', 'RasterTask', 'PaintImage']);

export interface SwitchParts {
  totalMs: number; // click to paint
  scriptMs: number;
  layoutMs: number;
  paintMs: number;
  otherMs: number; // the main thread busy in events of no part above
  waitMs: number; // the main thread idle inside the switch
}

/** Each switch's parts, `switches` the click and paint times in the trace's own clock (µs). */
export function switchParts(events: readonly TraceEvent[], switches: readonly { from: number; to: number }[], rendererPid: number): SwitchParts[] {
  const main = events.find((e) => e.ph === 'M' && e.name === 'thread_name' && e.pid === rendererPid && e.args?.name === 'CrRendererMain');
  if (!main) throw new Error(`the trace has no main thread for renderer ${rendererPid}`);
  const own = events.filter((e) => e.ph === 'X' && e.pid === rendererPid && e.tid === main.tid && typeof e.dur === 'number').sort((a, b) => a.ts - b.ts || b.dur! - a.dur!);
  // the top-level events: those not inside an earlier one's span
  const top: TraceEvent[] = [];
  let reach = -Infinity;
  for (const e of own) {
    if (e.ts >= reach) {
      top.push(e);
      reach = e.ts + e.dur!;
    }
  }
  return switches.map(({ from, to }) => {
    const parts = { script: 0, layout: 0, paint: 0, other: 0 };
    for (const e of top) {
      const overlap = Math.min(to, e.ts + e.dur!) - Math.max(from, e.ts);
      if (overlap <= 0) continue;
      const part = SCRIPT.has(e.name) ? 'script' : LAYOUT.has(e.name) ? 'layout' : PAINT.has(e.name) ? 'paint' : 'other';
      parts[part] += overlap;
    }
    const busy = parts.script + parts.layout + parts.paint + parts.other;
    const ms = (us: number) => Math.round(us / 10) / 100;
    return { totalMs: ms(to - from), scriptMs: ms(parts.script), layoutMs: ms(parts.layout), paintMs: ms(parts.paint), otherMs: ms(parts.other), waitMs: ms(Math.max(0, to - from - busy)) };
  });
}
