// The Task Board's fixtures for the browser suite (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §14,
// M3's Proves): a daemon of the rig with the board's switch on and its stand-in, its store seeded from the pin's
// `done-current` before its step (t1 blocking and Updated, t2 needed), each test's own unless the test names other
// options; and what a spec reads of the board on the wire, since nothing of it is drawn before M4.
import type { Page, Response } from '@playwright/test';
import { test as base } from './fixtures';
import { startMawsd, type BoardOptions, type Mawsd } from './rig';

export { expect } from './fixtures';

export const ASKER = '5eed0000-0000-4000-8000-0000000000a1'; // the pin's asker of t1 and t2

export const test = base.extend<{ boardOptions: BoardOptions; board: Mawsd }>({
  boardOptions: [{ store: 'done-current', side: 'before', targets: { [ASKER]: { state: 'running' } } }, { option: true }],
  // The test's pages are closed before the daemon stops: a board tab reads every few seconds, and a read the daemon
  // took just before its stop runs the stand-in, which writes into the scratch while the rig removes it
  board: async ({ boardOptions, context }, use) => {
    const mawsd = await startMawsd({ board: boardOptions });
    await use(mawsd);
    await context.close();
    await mawsd.dispose();
  },
});

/** A read of the board's snapshot the page made, answered 200, whose answer passes `check`. */
export const boardRead = (page: Page, check: (read: { ok: boolean; board?: { seq: number; tasks: { id: string; target: { state: string } }[] } }) => boolean = () => true, timeout?: number): Promise<Response> =>
  page.waitForResponse(
    async (response) => {
      if (new URL(response.url()).pathname !== '/api/tasks' || response.request().method() !== 'GET' || response.status() !== 200) return false;
      try {
        return check((await response.json()) as Parameters<typeof check>[0]);
      } catch {
        return false;
      }
    },
    { timeout },
  );

/** Every board request a page's observer saw: the board's data routes under /api/tasks. */
export const boardRequests = (sent: { method: string; path: string }[]) => sent.filter((entry) => entry.path === '/api/tasks' || entry.path.startsWith('/api/tasks/'));
