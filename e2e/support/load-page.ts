// The load scene's readings in the app window's page (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1;
// Design §1): a forced GC and the heap after it at every window's edge (the DevTools protocol, so a build without the
// probe is read the same way), the page's own probe counters (M0's `window.__maws_loadProbe`, read in the page's world,
// absent on a base build), long tasks throughout, frame intervals only while asked (the frame loop's own cost would spoil
// an idle window), and a tab switch's click to paint. The counted scene reads the page's counters alone (Design §1: it
// "reads counters only"), so a reader made with `sampled: false` enables no heap profiler and observes no long tasks, and
// its sampled reads refuse.
import type { CDPSession, Locator, Page } from '@playwright/test';
import type { Counters } from '@shared/perf/counters';
import type { LongTaskRead } from '../../test/support/load';

// The long tasks the page keeps between two reads; past it the oldest are dropped, and the read says how far
const LONG_TASKS_KEPT = 5_000;

export interface PageReader {
  /** A forced GC, then the JS heap used, in MiB. */
  heapAfterGc(): Promise<number>;
  /** The page probe's counters now (cumulative), or null when the build has no page probe. */
  counters(): Promise<Record<string, number> | null>;
  /** The page probe's gauges now (levels: the git and Files stores' holds by owner, perf-under-load M7), or null without it. */
  gauges(): Promise<Record<string, number> | null>;
  /**
   * The long tasks the page saw since the last call, each with its start on the wall clock (the clock the windows' edges
   * are read on), so a window selects its own by time (`longTasksIn`) whenever it reads them.
   */
  longTasks(): Promise<LongTaskRead>;
  /** Frame intervals over `ms`, in ms. */
  frames(ms: number): Promise<number[]>;
  /** Clicks `target` and answers the ms from the click to the first frame painted after `done` holds in the page. */
  clickToPaint(target: Locator, done: string): Promise<number>;
  detach(): Promise<void>;
}

export async function pageReader(page: Page, o: { sampled: boolean }): Promise<PageReader> {
  const counters = async () =>
    page.evaluate(() => {
      const probe = (window as unknown as { __maws_loadProbe?: { read(): { counters: Counters } } }).__maws_loadProbe;
      if (!probe) return null;
      return Object.fromEntries(Object.entries(probe.read().counters).map(([name, { n }]) => [name, n]));
    });
  const gauges = async () =>
    page.evaluate(() => {
      const probe = (window as unknown as { __maws_loadProbe?: { read(): { gauges: Record<string, number> } } }).__maws_loadProbe;
      return probe ? probe.read().gauges : null;
    });
  if (!o.sampled) {
    const refuse = async (): Promise<never> => {
      throw new Error('the counted scene takes no sampled reading');
    };
    return { heapAfterGc: refuse, counters, gauges, longTasks: refuse, frames: refuse, clickToPaint: refuse, detach: async () => {} };
  }
  const cdp: CDPSession = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  await page.evaluate((kept) => {
    const w = window as unknown as { __loadLongTasks?: { entries: { start: number; ms: number }[]; droppedThrough: number | null } };
    if (w.__loadLongTasks) return;
    const seen: { entries: { start: number; ms: number }[]; droppedThrough: number | null } = { entries: [], droppedThrough: null };
    w.__loadLongTasks = seen;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        seen.entries.push({ start: entry.startTime, ms: entry.duration });
        if (seen.entries.length > kept) seen.droppedThrough = seen.entries.shift()!.start;
      }
    }).observe({ type: 'longtask', buffered: false });
  }, LONG_TASKS_KEPT);
  return {
    async heapAfterGc() {
      await cdp.send('HeapProfiler.collectGarbage');
      const { usedSize } = (await cdp.send('Runtime.getHeapUsage')) as { usedSize: number };
      return usedSize / 1_048_576;
    },
    counters,
    gauges,
    async longTasks() {
      // taken and cleared in one evaluation; each start moved from the page's monotonic clock to the wall clock by the
      // offset between them now
      return page.evaluate(() => {
        const seen = (window as unknown as { __loadLongTasks: { entries: { start: number; ms: number }[]; droppedThrough: number | null } }).__loadLongTasks;
        const wall = Date.now() - performance.now();
        const read = { entries: seen.entries.map((e) => ({ at: wall + e.start, ms: e.ms })), droppedThrough: seen.droppedThrough === null ? null : wall + seen.droppedThrough };
        seen.entries = [];
        seen.droppedThrough = null;
        return read;
      });
    },
    async frames(ms) {
      return page.evaluate(
        (span) =>
          new Promise<number[]>((resolve) => {
            const times: number[] = [];
            const end = performance.now() + span;
            const step = (t: number) => {
              times.push(t);
              if (t < end) requestAnimationFrame(step);
              else resolve(times.slice(1).map((v, i) => v - times[i]!));
            };
            requestAnimationFrame(step);
          }),
        ms,
      );
    },
    async clickToPaint(target, done) {
      await page.evaluate((selector) => {
        const w = window as unknown as { __loadSwitch?: Promise<number> };
        w.__loadSwitch = new Promise<number>((resolve) => {
          const start = { at: 0 };
          addEventListener('pointerdown', () => {
            start.at = performance.now();
            performance.mark('load-switch-from'); // the switch's span in a trace (the switch diagnostic)
          }, { capture: true, once: true });
          const look = () => {
            if (start.at > 0 && document.querySelector(selector))
              requestAnimationFrame(() =>
                setTimeout(() => {
                  performance.mark('load-switch-to');
                  resolve(performance.now() - start.at);
                }, 0),
              );
            else requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        });
      }, done);
      await target.click();
      return page.evaluate(() => (window as unknown as { __loadSwitch: Promise<number> }).__loadSwitch);
    },
    async detach() {
      await cdp.detach().catch(() => {});
    },
  };
}

/** The p95 of a list, or null when empty. */
export function p95(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
