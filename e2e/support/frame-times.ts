// The time from picking an option to its frame's first height (the question sheet's C9, its MAWS plan's §I7 figure and
// E15's second question), measured on the timing question's card (test/support/sheet-html.ts's `timingQuestion`) in the
// surface's own document: the app's side sheet (e2e:lane-a) and the page (apps/sheet-page/e2e/shots.spec.ts) alike.
import type { Locator } from '@playwright/test';

export const TIMED = [['Sidebar', 'sidebar'], ['Tabs', 'tabs'], ['Dashboard', 'dashboard']] as const;

/**
 * The time from picking `label` on `card` to its frame's first height: measured in the surface's own document, from the
 * pick's press (its pointerdown, captured before React acts on the pick) to the first height message of the frame that
 * is then the card's, whose address is not the one shown before the pick. In milliseconds, by the document's clock.
 */
export async function firstHeightAfterPick(card: Locator, label: string): Promise<number> {
  await card.evaluate((element) => {
    const scope = window as unknown as { __c9Pick?: { at: number | null; height: number | null } };
    const before = element.querySelector('[data-sheet-preview] iframe')?.getAttribute('src') ?? null;
    const mark = { at: null as number | null, height: null as number | null };
    scope.__c9Pick = mark;
    const pressed = (event: Event) => {
      if (event.target instanceof Node && element.contains(event.target)) {
        mark.at = performance.now();
        document.removeEventListener('pointerdown', pressed, true);
      }
    };
    const heard = (event: MessageEvent) => {
      const frame = element.querySelector('[data-sheet-preview] iframe') as HTMLIFrameElement | null;
      const data = event.data as { sealedFrame?: unknown; height?: unknown } | null;
      if (mark.at === null || frame === null || event.source !== frame.contentWindow || frame.getAttribute('src') === before) return;
      if (data === null || typeof data !== 'object' || typeof data.sealedFrame !== 'number' || typeof data.height !== 'number' || data.height === 0) return; // 0: not laid out yet
      mark.height = performance.now();
      removeEventListener('message', heard);
    };
    document.addEventListener('pointerdown', pressed, true);
    addEventListener('message', heard);
  });
  await card.getByRole('radio', { name: new RegExp(`^${label}`) }).click();
  const deadline = Date.now() + 25_000;
  for (;;) {
    const mark = await card.evaluate(() => (window as unknown as { __c9Pick?: { at: number | null; height: number | null } }).__c9Pick ?? null);
    if (mark !== null && mark.at !== null && mark.height !== null) return Math.round(mark.height - mark.at);
    if (Date.now() > deadline) throw new Error(`no first height from ${label}’s frame within 25 s of its pick (${JSON.stringify(mark)})`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Each mockup's times over `rounds` picks of the timing question's three options in turn, and their medians. */
export async function frameTimes(card: Locator, rounds = 5): Promise<{ times: Record<string, number[]>; median: Record<string, number> }> {
  const times: Record<string, number[]> = { sidebar: [], tabs: [], dashboard: [] };
  // the recommended option's frame is shown first: the round starts with the second, so each pick changes the preview
  const order = [TIMED[1], TIMED[2], TIMED[0]];
  for (let round = 0; round < rounds; round++) for (const [label, key] of order) times[key]!.push(await firstHeightAfterPick(card, label));
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  return { times, median: Object.fromEntries(Object.entries(times).map(([key, values]) => [key, median(values)])) };
}
