// Two tabs of one browser share one memory (M4; T19): two tabs editing different cards do not undo each other, however late
// each hears of the other. Unpair forgets every key and is told to mawsd, and an upload that answers after it writes nothing.
import type { BrowserContext, Page } from '@playwright/test';
import { expect, storedKeys, test } from './fixtures';
import { question, questionRecord } from './records';
import { until } from './rig';

const S = '5eed0000-0000-4000-8000-0000000000e1';
const card = (page: Page, id: string) => page.locator(`[data-sheet-question="${id}"]`);
const field = (page: Page, id: string) => card(page, id).getByLabel(`Your answer to ${id}`);

// Each page of the context can hold back the storage events it is told of, and let them through later in order
async function holdableStorage(context: BrowserContext) {
  await context.addInitScript(() => {
    const queue: [EventListenerOrEventListenerObject, Event][] = [];
    const wrapped = new WeakMap<object, EventListener>();
    let holding = false;
    const call = (listener: EventListenerOrEventListenerObject, event: Event) => (typeof listener === 'function' ? listener.call(window, event) : listener.handleEvent(event));
    (globalThis as { __holdStorage?: (on: boolean) => void }).__holdStorage = (on) => {
      holding = on;
      if (!on) for (const [listener, event] of queue.splice(0)) call(listener, event);
    };
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      if (type !== 'storage' || listener === null) return add(type, listener, options);
      const through: EventListener = (event) => (holding ? void queue.push([listener, event]) : call(listener, event));
      wrapped.set(listener, through);
      return add(type, through, options);
    }) as typeof window.addEventListener;
    window.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) =>
      remove(type, (type === 'storage' && wrapped.get(listener)) || listener, options)) as typeof window.removeEventListener;
  });
}
const hold = (page: Page, on: boolean) => page.evaluate((value) => (globalThis as { __holdStorage?: (on: boolean) => void }).__holdStorage!(value), on);

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='; // one pixel
const paste = (page: Page, id: string) =>
  field(page, id).evaluate((element, data64) => {
    const bytes = Uint8Array.from(atob(data64), (char) => char.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }));
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, PNG);
// The uploads' answers held in the browser once mawsd saved the image (CDP Fetch, at the response stage), until let go
async function holdUploadAnswers(page: Page): Promise<{ held(): number; release(): Promise<void> }> {
  const cdp = await page.context().newCDPSession(page);
  const held: string[] = [];
  cdp.on('Fetch.requestPaused', (event: { requestId: string }) => void held.push(event.requestId));
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/uploads', requestStage: 'Response' }] });
  return {
    held: () => held.length,
    async release() {
      for (const requestId of held.splice(0)) await cdp.send('Fetch.continueResponse', { requestId });
    },
  };
}

test('two tabs typing on different cards, each hearing of the other late, both keep both, after a reload too', async ({ page, context, mawsd }) => {
  await holdableStorage(context);
  questionRecord(mawsd.home, S, [question(1), question(2)]);
  await page.goto(`${mawsd.url}/s/${S}`);
  await mawsd.pair(page);
  await expect(card(page, 'q1')).toBeVisible();
  const [first, second] = [page, await context.newPage()];
  await second.goto(`${mawsd.url}/s/${S}`);
  await expect(card(second, 'q1')).toBeVisible({ timeout: 20_000 });
  await hold(first, true);
  await hold(second, true);
  await field(first, 'q1').fill('typed in the first');
  await field(second, 'q2').fill('typed in the second');
  await hold(first, false);
  await hold(second, false);
  for (const tab of [first, second]) {
    await expect(field(tab, 'q1')).toHaveValue('typed in the first');
    await expect(field(tab, 'q2')).toHaveValue('typed in the second');
  }
  await first.reload();
  await expect(field(first, 'q1')).toHaveValue('typed in the first', { timeout: 20_000 });
  await expect(field(first, 'q2')).toHaveValue('typed in the second');
});

test('“Unpair this browser” forgets every key, shows the pairing screen and is told to mawsd; an image whose upload answers after it is written nowhere', async ({ page, mawsd }) => {
  questionRecord(mawsd.home, S, [question(1)]);
  await page.goto(`${mawsd.url}/s/${S}`);
  await mawsd.pair(page);
  await field(page, 'q1').fill('with a picture');
  const uploads = await holdUploadAnswers(page); // the answer held, after mawsd saved the image while the browser was still paired
  await paste(page, 'q1');
  await until(() => uploads.held() === 1, 10_000, 'the upload, saved and its answer held');
  await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Unpair this browser' }).click();
  await expect(page.getByRole('heading', { name: 'Pair this browser' })).toBeVisible();
  expect(await storedKeys(page)).toEqual([]);
  await expect.poll(() => mawsd.browsers()).toEqual([]);
  const answered = page.waitForResponse((response) => response.url().endsWith('/uploads'));
  await uploads.release();
  expect((await answered).ok()).toBe(true); // the page has the saved image's answer
  await page.waitForTimeout(1_000);
  expect(await storedKeys(page)).toEqual([]);
});
