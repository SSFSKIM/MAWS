// THROWAWAY (rw5-open-probe, never landed). What the open probe reads in the app's own page: every stamp is on the
// page's clock (performance.timeOrigin + performance.now()), a frame's taken by a MessageChannel message sent from the
// requestAnimationFrame of the frame that first shows the thing, so after that frame's style, layout and paint.
import type { Page } from '@playwright/test';

export interface Want {
  address: string;
  marker: string | null; // in the text of an answer, inside the visible transcript's viewport
  userText?: string | null; // in a person's message there
  start: 'pointer' | 'enter' | 'now';
  /** 'open': the controls are right (below); 'stop': the primary control has gone from Stop to Send. */
  until: 'open' | 'send' | 'stop';
}
export interface Seen {
  press: number | null;
  user: number | null; // the person's message painted
  marker: number | null; // the marker painted (r:frame)
  controls: number | null; // the first frame from which the controls stayed right
  controlsFirst: number | null; // the first frame in which they were right at all
  notStop: number | null;
  lost: number; // how often the controls went from right to not right
  frames: number;
  longest: number; // the longest gap between two frames since the press
  longTasks: number;
  longTaskMs: number;
  why: string; // the controls' condition that fails now, or ''
}

/**
 * The controls are right when, for the session at `address`: its composer is shown and no other's; its message box is
 * editable (contenteditable, its frame not aria-busy); the primary control says `send`; no link line stands (`data-link-phase`);
 * no transcript placeholder says it loads (`data-hydration="loading"`); the mode chip names a mode (not "Permission mode
 * not reported") and the model chip a model (not "Model Model", not "…, setting…").
 */
export async function arm(page: Page, want: Want): Promise<void> {
  await page.evaluate((want) => {
    type Seen = { press: number | null; user: number | null; marker: number | null; controls: number | null; controlsFirst: number | null; notStop: number | null; lost: number; frames: number; longest: number; longTasks: number; longTaskMs: number; why: string };
    const w = window as unknown as { __open?: { seen: Seen; stop(): void } };
    w.__open?.stop();
    const seen: Seen = { press: null, user: null, marker: null, controls: null, controlsFirst: null, notStop: null, lost: 0, frames: 0, longest: 0, longTasks: 0, longTaskMs: 0, why: 'not pressed' };
    let over = false;
    const now = () => performance.timeOrigin + performance.now();
    const shown = (el: Element | null): el is HTMLElement => el instanceof HTMLElement && el.offsetParent !== null && el.getClientRects().length > 0;
    const main = () => document.querySelector('[data-region="main"]') ?? document.body;
    const after = (done: (at: number) => void) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => { done(now()); channel.port1.close(); };
      channel.port2.postMessage(null);
    };
    const inView = (el: Element, view: DOMRect, text: string): boolean => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent!.indexOf(text);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + text.length);
        const box = range.getBoundingClientRect();
        if (box.height > 0 && box.bottom > view.top && box.top < view.bottom) return true;
      }
      return false;
    };
    const painted = (selector: string, text: string): boolean => {
      for (const scroller of main().querySelectorAll('[data-transcript-scroller]')) {
        if (!shown(scroller)) continue;
        const found = [...scroller.querySelectorAll(selector)];
        for (let i = found.length - 1; i >= 0; i -= 1) {
          if (!found[i]!.textContent!.includes(text)) continue;
          if (inView(found[i]!, scroller.getBoundingClientRect(), text)) return true;
        }
      }
      return false;
    };
    const wrong = (): string => {
      const composers = [...main().querySelectorAll('[data-composer]')].filter(shown);
      if (composers.length !== 1 || composers[0]!.getAttribute('data-composer') !== want.address) return 'composer';
      const composer = composers[0]!;
      const box = composer.querySelector('[role="textbox"][aria-label="Message"]');
      if (!shown(box) || box.getAttribute('contenteditable') !== 'true' || composer.querySelector('[data-key-sink="composer"][aria-busy="true"]')) return 'message box';
      const primary = [...main().querySelectorAll('[data-submit-state]')].find(shown);
      if (!primary || primary.getAttribute('data-submit-state') !== 'send' || primary.getAttribute('data-glyph') === 'spinner') return `primary ${primary?.getAttribute('data-submit-state') ?? 'none'}`;
      if ([...main().querySelectorAll('[data-link-phase]')].some(shown)) return 'link line';
      if ([...main().querySelectorAll('[data-hydration="loading"]')].some(shown)) return 'loading';
      const names = [...composer.querySelectorAll('button[aria-label]')].filter(shown).map((b) => b.getAttribute('aria-label')!);
      const mode = names.find((n) => n.startsWith('Permission mode'));
      if (mode === undefined || mode === 'Permission mode not reported') return 'mode';
      const model = names.find((n) => n.startsWith('Model '));
      if (model === undefined || model === 'Model Model' || model.endsWith('setting…')) return 'model';
      return '';
    };
    const tasks = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (seen.press === null || performance.timeOrigin + entry.startTime + entry.duration < seen.press) continue;
        seen.longTasks += 1;
        seen.longTaskMs += Math.round(entry.duration);
      }
    });
    tasks.observe({ type: 'longtask' });
    let last = 0;
    let since: number | null = null; // the frame the controls have been right from
    const flags = { user: false, marker: false, notStop: false };
    const tick = (at: number) => {
      if (over) return;
      seen.frames += 1;
      if (last > 0) seen.longest = Math.max(seen.longest, Math.round(at - last));
      last = at;
      if (want.userText && !flags.user && painted('[data-kind="user"]', want.userText)) { flags.user = true; after((t) => { seen.user = t; }); }
      if (want.marker && !flags.marker && painted('.transcript-answer, .transcript-commentary', want.marker)) { flags.marker = true; after((t) => { seen.marker = t; }); }
      const primary = [...main().querySelectorAll('[data-submit-state]')].find(shown);
      if (want.until === 'stop' && !flags.notStop && primary && primary.getAttribute('data-submit-state') !== 'stop') { flags.notStop = true; after((t) => { seen.notStop = t; }); }
      seen.why = wrong();
      if (seen.why === '') {
        if (since === null) {
          since = at;
          after((t) => { seen.controlsFirst ??= t; seen.controls = t; });
        }
      } else if (since !== null) {
        since = null;
        seen.controls = null;
        seen.lost += 1;
      }
      requestAnimationFrame(tick);
    };
    const press = () => { seen.press ??= now(); requestAnimationFrame(tick); };
    if (want.start === 'pointer') document.addEventListener('pointerdown', press, { capture: true, once: true });
    else if (want.start === 'enter') document.addEventListener('keydown', function key(event) { if (event.key !== 'Enter') return; document.removeEventListener('keydown', key, true); press(); }, true);
    else press();
    w.__open = { seen, stop: () => { over = true; tasks.disconnect(); } };
  }, want);
}
export const seen = (page: Page): Promise<Seen> => page.evaluate(() => (window as unknown as { __open: { seen: Seen } }).__open.seen);
export const disarm = (page: Page): Promise<void> => page.evaluate(() => (window as unknown as { __open?: { stop(): void } }).__open?.stop());

/** How far the page's clock is from this process's, in ms (page less runner), from the tightest of nine brackets. */
export async function clockOffset(page: Page): Promise<number> {
  const now = () => performance.timeOrigin + performance.now();
  let best = { width: Infinity, offset: 0 };
  for (let i = 0; i < 9; i += 1) {
    const before = now();
    const there = await page.evaluate(() => performance.timeOrigin + performance.now());
    const after = now();
    if (after - before < best.width) best = { width: after - before, offset: there - (before + after) / 2 };
  }
  return best.offset;
}

export interface FrameWindow { ms: number; frames: number; median: number; over25: number; over50: number; longest: number; longTasks: number; longTaskMs: number; scrollFrom: number; scrollTo: number; heightFrom: number; heightTo: number; textFrom: number; textTo: number }
/** Every frame's gap and every long task over `ms`, with where the visible transcript's scroll was at both ends. */
export const watchFrames = (page: Page, ms: number): Promise<FrameWindow> =>
  page.evaluate(async (ms) => {
    const scroller = () => [...document.querySelectorAll<HTMLElement>('[data-region="main"] [data-transcript-scroller]')].find((el) => el.offsetParent !== null)!;
    const read = () => { const el = scroller(); return { top: Math.round(el.scrollTop), height: el.scrollHeight, text: el.textContent!.length }; };
    const from = read();
    const gaps: number[] = [];
    let longTasks = 0;
    let longTaskMs = 0;
    const tasks = new PerformanceObserver((list) => { for (const entry of list.getEntries()) { longTasks += 1; longTaskMs += entry.duration; } });
    tasks.observe({ type: 'longtask' });
    const start = performance.now();
    let last = 0;
    await new Promise<void>((done) => {
      const tick = () => {
        const at = performance.now();
        if (last > 0) gaps.push(at - last);
        last = at;
        if (at - start >= ms) done();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    tasks.disconnect();
    const to = read();
    const sorted = [...gaps].sort((a, b) => a - b);
    return {
      ms: Math.round(performance.now() - start), frames: gaps.length, median: Math.round(sorted[Math.floor(sorted.length / 2)]! * 10) / 10,
      over25: gaps.filter((g) => g > 25).length, over50: gaps.filter((g) => g > 50).length, longest: Math.round(sorted.at(-1)!),
      longTasks, longTaskMs: Math.round(longTaskMs), scrollFrom: from.top, scrollTo: to.top, heightFrom: from.height, heightTo: to.height, textFrom: from.text, textTo: to.text,
    };
  }, ms);
