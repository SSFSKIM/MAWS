// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, acceptance 26; the
// ruling of 2026-12-04): the code highlighter warmed while the app is idle after launch. The first block of a language
// pays shiki's grammar and its compiled patterns as one long task, and a reader pays it on their first scroll into code
// as find's jump does. So, two seconds after the page is first visible and painted, each language of WARM_LANGUAGES
// gets its highlighter made, then a few short samples tokenized on it, one step per idle callback. A step runs only
// with at least MIN_IDLE_MS of idle time left, never while find's pass runs (./find-busy.ts), and never while the page
// is hidden: a hidden surface stays idle. It awaits nothing a real request waits on: a highlighter still being made is
// looked at again at the next idle callback.
import type { WarmTarget } from './code-plugin';
import { findBusy } from './find-busy';

/** The languages warmed, in order: the ones sessions show most. */
export const WARM_LANGUAGES = ['typescript', 'tsx', 'javascript', 'python', 'shellscript', 'json', 'diff', 'markdown', 'yaml'] as const;
/** The idle time a step needs before it runs. */
export const MIN_IDLE_MS = 25;
/** How long after the page is first visible and painted warming begins. */
export const WARM_DELAY_MS = 2_000;
/** How long a step waits for find's pass before it looks again. */
export const BUSY_RETRY_MS = 250;

/** What the warm-up measured: its steps, the longest, their total time, and the JS heap in use before and after (null
 *  where the page does not say). */
export interface WarmReport { steps: number; longestStepMs: number; totalMs: number; heapBefore: number | null; heapAfter: number | null }

/** The page, as the warm-up uses it. */
export interface WarmEnv {
  now(): number;
  idle(run: (deadline: { timeRemaining(): number; didTimeout: boolean }) => void): void;
  after(ms: number, run: () => void): void;
  painted(run: () => void): void; // once the next frame has been painted
  visible(): boolean;
  onVisible(run: () => void): void; // each time the page becomes visible
  heap(): number | null;
}

export interface WarmRun { done: Promise<WarmReport> }

export function startWarmUp(target: WarmTarget, env: WarmEnv): WarmRun {
  const steps: (() => boolean)[] = []; // each returns false when it could not run yet (a highlighter still being made)
  for (const language of WARM_LANGUAGES) {
    steps.push(() => {
      if (!target.has(language)) target.create(language);
      return true;
    });
    for (let n = 0; n < target.samples(language); n += 1) {
      steps.push(() => {
        if (!target.ready(language)) return false;
        target.sample(language, n);
        return true;
      });
    }
  }
  let at = 0;
  let asked = false; // an idle callback or a busy retry is pending
  let started = false; // the delay has started
  let begun = false; // the delay has run: warming has begun
  let heapBefore: number | null = null;
  const report: WarmReport = { steps: 0, longestStepMs: 0, totalMs: 0, heapBefore: null, heapAfter: null };
  let finish: (value: WarmReport) => void = () => {};
  const done = new Promise<WarmReport>((resolve) => (finish = resolve));

  const ask = () => {
    if (asked || at >= steps.length || !env.visible()) return;
    asked = true;
    env.idle(step);
  };
  function step(deadline: { timeRemaining(): number }): void {
    asked = false;
    if (!env.visible()) return; // resumed by `onVisible`
    if (findBusy()) {
      asked = true;
      env.after(BUSY_RETRY_MS, () => {
        asked = false;
        ask();
      });
      return;
    }
    if (deadline.timeRemaining() >= MIN_IDLE_MS) {
      const began = env.now();
      if (steps[at]()) {
        const ms = env.now() - began;
        report.steps += 1;
        report.totalMs += ms;
        report.longestStepMs = Math.max(report.longestStepMs, ms);
        at += 1;
      }
    }
    if (at >= steps.length) {
      finish({ ...report, heapBefore, heapAfter: env.heap() });
      return;
    }
    ask();
  }
  const begin = () => {
    if (started) return;
    started = true;
    env.after(WARM_DELAY_MS, () => {
      begun = true;
      heapBefore = env.heap();
      ask();
    });
  };
  const whenShown = () => env.painted(() => {
    if (env.visible()) begin();
  });
  env.onVisible(() => {
    if (!started) whenShown();
    else if (begun) ask(); // a paused warm-up goes on
  });
  if (env.visible()) whenShown();
  return { done };
}

/** The page's own environment: idle callbacks, timers, the next painted frame, the document's visibility and the JS
 *  heap Chromium reports (`performance.memory`, as the harness's metrics read it). */
export function pageWarmEnv(win: Window & typeof globalThis = window): WarmEnv {
  return {
    now: () => win.performance.now(),
    idle: (run) => void win.requestIdleCallback(run),
    after: (ms, run) => void win.setTimeout(run, ms),
    painted: (run) => void win.requestAnimationFrame(() => win.setTimeout(run, 0)),
    visible: () => win.document.visibilityState === 'visible',
    onVisible: (run) => win.document.addEventListener('visibilitychange', () => {
      if (win.document.visibilityState === 'visible') run();
    }),
    heap: () => (win.performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null,
  };
}

let running: Promise<WarmReport> | null = null;
/** Starts the page's warm-up once, over the transcript's own code plugin (loaded with it), and answers its report when
 *  every language is warm. The app's entry and the harness's call it at start; unit tests never do. */
export function warmCodeAtIdle(): Promise<WarmReport> {
  running ??= import('./plugins').then(({ code }) => startWarmUp(code.warm, pageWarmEnv()).done);
  return running;
}
