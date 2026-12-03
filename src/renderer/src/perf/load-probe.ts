// perf-under-load M0 (board 951; docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Interfaces §A): the page's
// side of the load probe. The renderer's counters (H4's payloads, validations and listener runs, the stores' and the
// highlighter's timers, M7's gauges) are counted in the page's own modules (@shared/perf/counters) and read here, never
// through the bridge. When the preload says a test launch switched the probe on (`window.__maws_loadProbeOn`), counting
// starts and `window.__maws_loadProbe.read()` answers what has been counted since, which a test reads with
// `page.evaluate`. Otherwise nothing counts and nothing is put on the window. perf-under-load M18: the switch diagnostic
// also turns the markdown parse cache off and on through it (`parseCache(on)`), to time switches both ways in one run,
// and reads what the cache holds (`parseCacheSize()`).
import { holdProbe, readProbe, type Counters } from '@shared/perf/counters';
import { parseCacheOn, parseCacheSize, setParseCache } from '../transcript/view/markdown/parse-cache';

export interface PageLoadProbe {
  read(): { at: number; counters: Counters; gauges: Record<string, number>; hist: Record<string, number[]> };
  /** Sets the markdown parse cache on or off (emptied either way) when given a value, and answers whether it is on. */
  parseCache(on?: boolean): boolean;
  /** What the parse cache holds now: entries, their source characters and the objects in their trees. */
  parseCacheSize(): { entries: number; chars: number; objects: number };
}

declare global {
  interface Window {
    __maws_loadProbeOn?: unknown; // the preload's (src/preload/load-probe.ts)
    __maws_loadProbe?: PageLoadProbe;
  }
}

type ProbeWindow = Pick<Window, '__maws_loadProbeOn' | '__maws_loadProbe'>;

// Answers the call that stops counting (a test's; the page counts for its life).
export function installLoadProbe(win: ProbeWindow): () => void {
  if (win.__maws_loadProbeOn !== true) return () => {};
  const release = holdProbe();
  win.__maws_loadProbe = {
    read() {
      const at = Date.now();
      const { counters, gauges, hist } = readProbe(at) ?? { counters: {}, gauges: {}, hist: {} };
      return { at, counters, gauges, hist };
    },
    parseCache(on) {
      if (on !== undefined) setParseCache(on);
      return parseCacheOn();
    },
    parseCacheSize,
  };
  return () => {
    release();
    delete win.__maws_loadProbe;
  };
}
