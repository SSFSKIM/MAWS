// What a web page can actually send, sent by a real browser from a real second origin (T24, M2; A.e; §8.2's rules 1 to 3
// and T12): a page under the page's own host name on another port (a development server an agent started), in the same
// browser as a paired tab. Each try is judged from outside the stranger's page: by the status the browser saw on the wire,
// by what the browser itself said and drew, and by what mawsd holds after it. The other origins, a rebound Host and the
// sheet's and the board's own routes are refused by the same checks, route by route, in src/mawsd/sheet-page/checks.test.ts,
// board-checks.test.ts and src/mawsd/process-sheet-page*.test.ts.
import type { Page } from '@playwright/test';
import { BAR, expect, storedKeys, test } from './fixtures';
import { observe } from './observe';
import { secondOrigin, type Mawsd } from './rig';

async function liveCode(mawsd: Mawsd): Promise<string> {
  const { code, out } = await mawsd.cli('sheet', 'pair');
  expect(code).toBe(0);
  return out.split('\n')[0]!;
}

async function pairWith(page: Page, origin: string, code: string) {
  await page.goto(`${origin}/`);
  await page.getByLabel('Then type the code it prints:').fill(code);
  await page.getByRole('button', { name: 'Pair', exact: true }).click();
  await expect(page.getByRole(BAR)).toBeVisible();
}

test('a stranger under the page’s own name on another port, in the same browser as a paired tab, can do none of what it tries', async ({ page, context, browser, mawsd }) => {
  const stranger = await secondOrigin();
  try {
    await page.goto(`${mawsd.url}/`);
    await mawsd.pair(page);
    const code = await liveCode(mawsd);
    const at = await context.newPage();
    const observed = await observe(at, mawsd.url);
    const { wire: seen, said } = observed;
    await at.goto(stranger.pageFor(stranger.sameName, mawsd.url, code));
    await expect(at.locator('body[data-done="1"]')).toBeAttached({ timeout: 20_000 });

    // the exchange is a write, and its Origin is not the page's: 403 on the wire, and the code is still live (the
    // status comes in the browser's own event for the answer, which may follow the stranger's page marking itself done)
    await expect.poll(() => seen.filter((entry) => entry.path === '/api/pair')).toEqual([{ method: 'POST', path: '/api/pair', status: 403 }]);
    // so is unpair, before its credential is even read
    await expect.poll(() => seen.filter((entry) => entry.path === '/api/unpair')).toEqual([{ method: 'POST', path: '/api/unpair', status: 403 }]);
    // the live connection is refused at the upgrade, as the browser itself reports the answer, and nothing was sent on it
    expect(observed.liveRefused(), said.join('\n')).toBe(true);
    expect(observed.frames).toEqual([]);
    // its frame of the page shows no page: the browser refused to draw it
    const framed = await at.locator('#framed').elementHandle();
    const frame = await framed!.contentFrame();
    expect(frame === null || !frame.url().startsWith(mawsd.url) || (await frame.getByText('Pair this browser').count()) === 0).toBe(true);
    expect(observed.frameRefused(), said.join('\n')).toBe(true);
    // nothing the real page stored is readable from it
    expect(await storedKeys(at)).toEqual([]);

    // what mawsd holds after it: the real tab is still paired, and the stranger's code still pairs a browser
    await page.reload();
    await expect(page.getByRole(BAR)).toBeVisible();
    expect(await mawsd.browsers()).toHaveLength(1);
    const other = await browser.newContext();
    await pairWith(await other.newPage(), mawsd.url, code);
    await other.close();
    expect(await mawsd.browsers()).toHaveLength(2);
  } finally {
    await stranger.close();
  }
});
