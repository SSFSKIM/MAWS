// The Task Board's fixtures for the browser suite (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §14,
// M3's Proves): a daemon of the rig with the board's switch on and its stand-in, its store seeded from the pin's
// `done-current` before its step (t1 blocking and Updated, t2 needed), each test's own unless the test names other
// options; and what a spec reads of the board on the wire. `boardSet` (B6): the set's version the stand-in plays, 6
// unless a test names 5, an older sminos as it really reads, 7, one that keeps files (B7), or 8, one that defers (B8;
// test/support/fake-sminos-board.mjs, FAKE_SMINOS_BOARD_SET), or 9, one that says who closed a task and takes a dismissal
// (B8's M6), or 10 and 11, one that says what became of a notice (B10) and one that links files (B9), or 12, one that says when an act was pressed (H8); `playSet` moves it
// while the daemon runs, which the stand-in reads at each call. `playReceipts` (B10) names the `delivery` its readers
// print for each outcome (FAKE_SMINOS_BOARD_RECEIPTS), read at each call. `playToday` (B8) moves the date the stand-in judges a deferral's day by
// (FAKE_SMINOS_BOARD_TODAY), its process's own local date until a test names one.
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Page, Response } from '@playwright/test';
import { test as base } from './fixtures';
import { startMawsd, type BoardOptions, type Mawsd } from './rig';

export { expect } from './fixtures';

export const ASKER = '5eed0000-0000-4000-8000-0000000000a1'; // the pin's asker of t1 and t2

export const test = base.extend<{ boardOptions: BoardOptions; boardSet: 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12; played: string; playSet(set: 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12): void; playToday(day: string): void; playReceipts(deliveries: Record<string, unknown>): void; board: Mawsd }>({
  boardOptions: [{ store: 'done-current', side: 'before', targets: { [ASKER]: { state: 'running' } } }, { option: true }],
  boardSet: [6, { option: true }],
  // the file the stand-in reads the set's version to play from, at each call; the date it judges a day by is beside it
  played: async ({ boardSet }, use) => {
    const dir = mkdtempSync(join(tmpdir(), 'board-set-'));
    writeFileSync(join(dir, 'set'), `${boardSet}\n`);
    await use(join(dir, 'set'));
    rmSync(dir, { recursive: true, force: true });
  },
  playSet: async ({ played }, use) => {
    await use((set) => writeFileSync(played, `${set}\n`));
  },
  playToday: async ({ played }, use) => {
    await use((day) => writeFileSync(join(dirname(played), 'today'), `${day}\n`));
  },
  // replaced whole, as a reader would meet it mid-write otherwise
  playReceipts: async ({ played }, use) => {
    await use((deliveries) => {
      const file = join(dirname(played), 'receipts.json');
      writeFileSync(`${file}.next`, JSON.stringify(deliveries));
      renameSync(`${file}.next`, file);
    });
  },
  // The test's pages are closed before the daemon stops: a board tab reads every few seconds, and a read the daemon
  // took just before its stop runs the stand-in, which writes into the scratch while the rig removes it
  board: async ({ boardOptions, played, context }, use) => {
    const mawsd = await startMawsd({ board: boardOptions, env: { FAKE_SMINOS_BOARD_SET: played, FAKE_SMINOS_BOARD_TODAY: join(dirname(played), 'today'), FAKE_SMINOS_BOARD_RECEIPTS: join(dirname(played), 'receipts.json') } });
    await use(mawsd);
    try {
      await context.close();
    } finally {
      await mawsd.dispose();
    }
  },
});

/** A read of the board's snapshot the page made, answered 200, whose answer passes `check`. */
export const boardRead = (page: Page, check: (read: { ok: boolean; defers?: boolean; dismisses?: boolean; board?: { seq: number; set?: number; tasks: { id: string; target: { state: string } }[] } }) => boolean = () => true, timeout?: number): Promise<Response> =>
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
