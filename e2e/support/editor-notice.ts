// UX wave U1c: the check that an editor's reason in a file's bar is drawn whole (Changed on disk, the merge view's
// reason, why the disk's version cannot be merged): code-editor.spec.ts reads one as drawn.
import { expect, type Locator } from '@playwright/test';

// The editor's notice drawn whole (the architect's hands-on check: the bar can shrink its span to nothing): visible, and
// its text not cut, the notice's needed and given widths and its bar's width in the failure message
export async function expectDrawnWhole(notice: Locator, where: string): Promise<void> {
  await expect(notice, where).toBeVisible();
  const widths = await notice.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, bar: el.closest('[data-editor-controls]')?.parentElement?.clientWidth ?? null }));
  expect(widths.scrollWidth, `${where}: the notice needs ${widths.scrollWidth} px, has ${widths.clientWidth}, in a bar of ${widths.bar}`).toBeLessThanOrEqual(widths.clientWidth);
}
