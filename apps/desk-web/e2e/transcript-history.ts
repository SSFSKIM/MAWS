import type { Locator } from '@playwright/test';

/** UX1 preserves authored line breaks; seek from the top regardless of the initial or asynchronously loaded position. */
export async function revealEarlier(view: Locator, target: Locator): Promise<void> {
  const scroller = view.locator('[data-transcript-scroller]').first();
  await scroller.evaluate((el) => { el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 })); el.scrollTo({ top: 0 }); });
  for (let i = 0; i < 100; i++) {
    await view.page().waitForTimeout(60);
    const found = await target.evaluateAll((nodes) => {
      const node = nodes.find((candidate) => candidate.isConnected);
      if (!node) return false;
      node.scrollIntoView({ block: 'nearest' });
      return node.isConnected;
    });
    if (found) return;
    await scroller.evaluate((el) => el.scrollBy({ top: el.clientHeight * 0.6 }));
  }
  throw new Error('the earlier transcript row was not reached in 100 windows');
}
