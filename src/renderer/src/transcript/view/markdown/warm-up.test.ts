// UX wave U3b, landing 2 (acceptance 26; the ruling of 2026-12-04): shiki warmed while the app is idle after launch, on a
// fake idle clock and a fake visibility state.
import { describe, expect, it } from 'vitest';
import type { WarmTarget } from './code-plugin';
import { holdFindBusy } from './find-busy';
import { BUSY_RETRY_MS, MIN_IDLE_MS, startWarmUp, WARM_DELAY_MS, WARM_LANGUAGES, type WarmEnv, type WarmReport } from './warm-up';

const SAMPLES = 2;

// A target that records each step and builds a highlighter at once (or never, for `pending`)
function fakeTarget(existing: string[] = [], pending: string[] = []) {
  const calls: string[] = [];
  const built = new Set(existing);
  const created = new Set(existing);
  const target: WarmTarget = {
    has: (language) => created.has(language),
    create: (language) => {
      calls.push(`create ${language}`);
      created.add(language);
      if (!pending.includes(language)) built.add(language);
    },
    ready: (language) => built.has(language),
    samples: () => SAMPLES,
    sample: (language, n) => void calls.push(`sample ${language} ${n}`),
  };
  return { target, calls, build: (language: string) => built.add(language) };
}

// The page's idle callbacks, timers, paints and visibility, each run by the test
function fakeEnv() {
  let now = 0;
  let idle: ((deadline: { timeRemaining(): number; didTimeout: boolean }) => void) | null = null;
  const timers: { at: number; run: () => void }[] = [];
  const paints: (() => void)[] = [];
  const listeners: (() => void)[] = [];
  let visible = true;
  let busyHeap = 1_000;
  const env: WarmEnv = {
    now: () => now,
    idle: (run) => {
      if (idle !== null) throw new Error('a second idle callback asked for while one waits');
      idle = run;
    },
    after: (ms, run) => void timers.push({ at: now + ms, run }),
    painted: (run) => void paints.push(run),
    visible: () => visible,
    onVisible: (run) => void listeners.push(run),
    heap: () => (busyHeap += 100),
  };
  return {
    env,
    // one idle callback with `remaining` ms of idle time, each step it runs taking `stepMs`
    runIdle(remaining = 50) {
      const run = idle;
      if (run === null) throw new Error('no idle callback asked for');
      idle = null;
      run({ timeRemaining: () => remaining, didTimeout: false });
    },
    idleAsked: () => idle !== null,
    paint() {
      for (const run of paints.splice(0)) run();
    },
    advance(ms: number) {
      now += ms;
      for (const timer of [...timers].filter((one) => one.at <= now)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
      }
    },
    timersPending: () => timers.length,
    setVisible(on: boolean) {
      visible = on;
      if (on) for (const run of listeners) run();
    },
    tick: (ms: number) => void (now += ms),
  };
}

// Started, painted and past the delay: the first idle callback is asked for
function started(target: WarmTarget, page = fakeEnv()) {
  const run = startWarmUp(target, page.env);
  page.paint();
  page.advance(WARM_DELAY_MS);
  return { page, run };
}
const drain = (page: ReturnType<typeof fakeEnv>) => {
  while (page.idleAsked()) page.runIdle();
};

describe('the idle warm-up of the code highlighter', () => {
  it('warms the nine languages in order: each highlighter made, then each of its samples', () => {
    expect(WARM_LANGUAGES).toEqual(['typescript', 'tsx', 'javascript', 'python', 'shellscript', 'json', 'diff', 'markdown', 'yaml']);
    const { target, calls } = fakeTarget();
    const { page } = started(target);
    drain(page);
    expect(calls).toEqual(WARM_LANGUAGES.flatMap((language) => [`create ${language}`, ...Array.from({ length: SAMPLES }, (_, n) => `sample ${language} ${n}`)]));
  });

  it('runs one step per idle callback', () => {
    const { target, calls } = fakeTarget();
    const { page } = started(target);
    for (let n = 1; n <= 5; n += 1) {
      page.runIdle();
      expect(calls).toHaveLength(n);
    }
  });

  it('waits for the next idle callback when less than 25 ms of idle time remains', () => {
    const { target, calls } = fakeTarget();
    const { page } = started(target);
    page.runIdle(MIN_IDLE_MS - 1);
    expect(calls).toEqual([]);
    expect(page.idleAsked()).toBe(true);
    page.runIdle(MIN_IDLE_MS);
    expect(calls).toEqual(['create typescript']);
  });

  it('does not make a highlighter a real request already made, and still runs its samples', () => {
    const { target, calls } = fakeTarget(['python']);
    const { page } = started(target);
    drain(page);
    expect(calls).not.toContain('create python');
    expect(calls).toContain('sample python 0');
  });

  it('waits, step by step, for a highlighter still being made', () => {
    const { target, calls, build } = fakeTarget([], ['typescript']);
    const { page } = started(target);
    page.runIdle();
    page.runIdle();
    page.runIdle();
    expect(calls).toEqual(['create typescript']);
    build('typescript');
    page.runIdle();
    expect(calls).toEqual(['create typescript', 'sample typescript 0']);
  });

  it('pauses while find’s pass runs, and goes on after it', () => {
    const { target, calls } = fakeTarget();
    const { page } = started(target);
    const release = holdFindBusy();
    page.runIdle();
    expect(calls).toEqual([]);
    expect(page.idleAsked()).toBe(false);
    page.advance(BUSY_RETRY_MS);
    page.runIdle();
    expect(calls).toEqual([]);
    release();
    page.advance(BUSY_RETRY_MS);
    page.runIdle();
    expect(calls).toEqual(['create typescript']);
  });

  it('starts its two-second delay only once the page is visible and has painted', () => {
    const { target, calls } = fakeTarget();
    const page = fakeEnv();
    page.setVisible(false);
    startWarmUp(target, page.env);
    page.paint();
    expect(page.timersPending()).toBe(0);
    page.advance(10_000);
    expect(page.idleAsked()).toBe(false);
    page.setVisible(true);
    expect(page.timersPending()).toBe(0); // not painted since
    page.paint();
    page.advance(WARM_DELAY_MS - 1);
    expect(page.idleAsked()).toBe(false);
    page.advance(1);
    page.runIdle();
    expect(calls).toEqual(['create typescript']);
  });

  it('pauses while the page is hidden, and goes on once it is visible again', () => {
    const { target, calls } = fakeTarget();
    const { page } = started(target);
    page.runIdle();
    page.setVisible(false);
    page.runIdle();
    expect(calls).toEqual(['create typescript']);
    expect(page.idleAsked()).toBe(false);
    page.setVisible(true);
    page.runIdle();
    expect(calls).toEqual(['create typescript', 'sample typescript 0']);
  });

  it('stops once every language is warm, and reports its longest step, its total time and the heap before and after', async () => {
    const { target } = fakeTarget();
    const page = fakeEnv();
    const slow = { ...target, sample: (language: string, n: number) => page.tick(language === 'python' && n === 1 ? 7 : 1) };
    const { run } = started(slow, page);
    drain(page);
    expect(page.idleAsked()).toBe(false);
    expect(page.timersPending()).toBe(0);
    const report: WarmReport = await run.done;
    expect(report.longestStepMs).toBe(7);
    expect(report.totalMs).toBe(WARM_LANGUAGES.length * SAMPLES - 1 + 7);
    expect(report.steps).toBe(WARM_LANGUAGES.length * (SAMPLES + 1));
    expect(report.heapAfter).toBeGreaterThan(report.heapBefore!);
  });
});
