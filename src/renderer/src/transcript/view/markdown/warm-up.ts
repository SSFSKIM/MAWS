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
const WARM_LANGUAGES = ['typescript', 'tsx', 'javascript', 'python', 'shellscript', 'json', 'diff', 'markdown', 'yaml'] as const;
/** The idle time a step needs before it runs. */
export const MIN_IDLE_MS = 25;
/** How long after the page is first visible and painted warming begins. */
export const WARM_DELAY_MS = 2_000;
/** How long a step waits for find's pass before it looks again. */
export const BUSY_RETRY_MS = 250;

/** The page, as the warm-up uses it. */
export interface WarmEnv {
  idle(run: (deadline: { timeRemaining(): number; didTimeout: boolean }) => void): void;
  after(ms: number, run: () => void): void;
  painted(run: () => void): void; // once the next frame has been painted
  visible(): boolean;
  onVisible(run: () => void): void; // each time the page becomes visible
}

export function startWarmUp(target: WarmTarget, env: WarmEnv): void {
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
      if (steps[at]()) at += 1;
    }
    ask();
  }
  const begin = () => {
    if (started) return;
    started = true;
    env.after(WARM_DELAY_MS, () => {
      begun = true;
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
}

/** The page's own environment: idle callbacks, timers, the next painted frame and the document's visibility. */
export function pageWarmEnv(win: Window & typeof globalThis = window): WarmEnv {
  return {
    idle: (run) => void win.requestIdleCallback(run),
    after: (ms, run) => void win.setTimeout(run, ms),
    painted: (run) => void win.requestAnimationFrame(() => win.setTimeout(run, 0)),
    visible: () => win.document.visibilityState === 'visible',
    onVisible: (run) => win.document.addEventListener('visibilitychange', () => {
      if (win.document.visibilityState === 'visible') run();
    }),
  };
}

let started: Promise<void> | null = null;
/** Starts the page's warm-up once, over the transcript's own code plugin (loaded with it). The app's entry and the
 *  harness's call it at start; unit tests never do. */
export function warmCodeAtIdle(): Promise<void> {
  started ??= import('./plugins').then(({ code }) => startWarmUp(code.warm, pageWarmEnv()));
  return started;
}
