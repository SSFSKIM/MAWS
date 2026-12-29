// RW8's witness inside the window: on every frame it reads what stands on the screen and writes down what changed, with
// the time. It clicks nothing and waits for nothing, so what it says is what a person in front of the window had, the
// driver's own waits left out. `test/support/rw/saw.ts` reads the record.
import type { Page } from '@playwright/test';
import type { Frame } from '../../../test/support/rw/saw';

interface Watch { frames: Frame[]; stop(): void }
type Window_ = Window & { __saw?: Watch };

export async function watch(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as Window_;
    if (w.__saw) return;
    const frames: Frame[] = [];
    const now = () => performance.timeOrigin + performance.now();
    const said = new Map<string, string>();
    const put = (key: string, value: unknown) => {
      const text = JSON.stringify(value);
      if (said.get(key) === text) return;
      said.set(key, text);
      frames.push({ at: now(), key, value });
    };
    const event = (key: string, value: unknown) => frames.push({ at: now(), key, value });
    const shown = (el: Element | null): el is HTMLElement => el instanceof HTMLElement && el.getClientRects().length > 0;
    const textOf = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const all = (root: Element, selector: string) => Array.from(root.querySelectorAll(selector)).filter(shown);
    // the last thing the person's own hand did: what moves right after it is theirs
    let hand = 0;
    for (const type of ['wheel', 'keydown', 'pointerdown', 'pointerup'] as const) addEventListener(type, () => (hand = now()), { capture: true, passive: true });
    let before: { session: string | null; places: Map<string, number>; end: boolean } | null = null;
    let last = 0;
    let over = false;
    const look = () => {
      if (over) return;
      const at = now();
      if (last > 0 && at - last >= 50 && document.visibilityState === 'visible') event('still', Math.round(at - last));
      last = at;
      const main = document.querySelector('[data-region="main"]');
      if (main) {
        const composer = all(main, '[data-composer]')[0];
        const session = composer?.getAttribute('data-composer') ?? null;
        put('session', session);
        const scroller = all(main, '[data-transcript-scroller]')[0];
        const places = new Map<string, number>();
        let tail = '';
        let end = true;
        if (scroller) {
          const box = scroller.getBoundingClientRect();
          end = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 2;
          for (const row of Array.from(scroller.querySelectorAll('[data-row-id]'))) {
            const r = row.getBoundingClientRect();
            if (r.height === 0 || r.bottom <= box.top || r.top >= box.bottom) continue;
            places.set(row.getAttribute('data-row-id')!, r.top); // on the window: a line above the list takes its height from the list's top
            tail = textOf(row);
          }
        }
        put('rows', places.size > 0);
        put('tail', tail.slice(-120));
        put('end', end);
        // a row on both frames that changed its place with the hand still: at the end new work pushes rows up, and nothing
        // may push them down; away from the end nothing may move them at all
        if (before !== null && before.session === session && places.size > 0 && at - hand > 700) {
          for (const [id, top] of places) {
            const was = before.places.get(id);
            if (was === undefined) continue;
            const px = top - was;
            if (before.end ? px > 3 : Math.abs(px) > 3) event('moved', { px: Math.round(px), why: before.end ? 'following the end' : 'reading further up' });
            break;
          }
        }
        before = { session, places, end };
        // words in the pane that are no part of the conversation, and none of a message's own line
        const statuses = all(main, '[role="status"], [role="alert"], [data-link-words]').filter((el) => !el.closest('[data-intent]') && !el.closest('[data-row-id]'));
        put('words', [...new Set(statuses.map(textOf).filter(Boolean))]);
        put('line', all(main, '[data-intent]').map((el) => `${el.getAttribute('data-stands')}: ${textOf(el.querySelector('[role="status"]') ?? el)}`));
        const message = composer?.querySelector('[role="textbox"][aria-label="Message"]');
        put('box', message ? textOf(message).slice(0, 60) : null);
        const button = all(main, '[data-submit-state]')[0] as HTMLButtonElement | undefined;
        put('button', button ? `${button.getAttribute('data-submit-state')}${button.disabled || button.getAttribute('aria-disabled') === 'true' ? ', off' : ''} “${textOf(button) || button.getAttribute('aria-label')}”` : null);
        put('cards', all(main, '[data-request-card]').length);
      }
      put('toast', all(document.body, '[data-toast-viewport] > *').map(textOf).filter(Boolean));
      const sidebar = document.querySelector('[data-region="sidebar"]');
      if (sidebar) {
        put('waiting', all(sidebar, '[data-place="attention"][data-menu]').map((el) => el.getAttribute('data-menu')!.slice('session:'.length)));
        put('side', [...new Set(all(sidebar, '[role="status"], [data-list="attention"] p').map(textOf).filter(Boolean))]);
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    w.__saw = { frames, stop: () => (over = true) };
  });
}

/** What was written down since the last time this was asked. */
export const drain = (page: Page): Promise<Frame[]> => page.evaluate(() => (window as Window_).__saw?.frames.splice(0) ?? []);
