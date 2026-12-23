// An HTML5 drag of `source` onto `target` by the mouse: pressed on the source, moved in steps (Chromium starts the drag
// past its threshold), over the target until it highlights (`over`, when given), released. The last point is sampled
// twice: Chromium fires `dragover` only on a second sample over the same innermost element (the first one there gets
// `dragenter` alone), and Playwright sends nothing while the pointer rests, so a target that answers `dragover` only (a
// row of tabs, whose parts change the element from one step to the next) would otherwise never hear one. `at`: the point
// of the target, as shares of its box; its middle by default.
import { expect, type Locator, type Page } from '@playwright/test';

export async function drag(page: Page, source: Locator, target: Locator, over?: Locator, at: { x: number; y: number } = { x: 0.5, y: 0.5 }): Promise<void> {
  const from = (await source.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 });
  await expect(target).toBeVisible(); // a target only a drag draws
  const to = (await target.boundingBox())!;
  const point = [to.x + to.width * at.x, to.y + to.height * at.y] as const;
  await page.mouse.move(...point, { steps: 12 });
  await page.mouse.move(...point);
  if (over) await expect(over).toBeVisible();
  await page.mouse.up();
}
