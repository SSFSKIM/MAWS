// The Task Board's fixtures for the browser suite (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §14,
// M3's Proves): a daemon of the rig with the board's switch on and its stand-in, its store seeded from the pin's
// `done-current` before its step (t1 blocking and Updated, t2 needed), each test's own unless the test names other
// options. `boardSet` (B6): the set's version the stand-in plays (test/support/fake-sminos-board.mjs,
// FAKE_SMINOS_BOARD_SET), 6 unless a test names a later one: 7 keeps files (B7), 8 defers (B8), 9 says who closed a task
// and takes a dismissal (B8's M6), 11 links files (B9). `playReceipts` (B10) names the `delivery` its readers print for
// each outcome (FAKE_SMINOS_BOARD_RECEIPTS), read at each call.
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test as base } from './fixtures';
import { startMawsd, type BoardOptions, type Mawsd } from './rig';

export { expect } from './fixtures';

export const ASKER = '5eed0000-0000-4000-8000-0000000000a1'; // the pin's asker of t1 and t2

export const test = base.extend<{ boardOptions: BoardOptions; boardSet: 6 | 7 | 8 | 9 | 11; played: string; playReceipts(deliveries: Record<string, unknown>): void; board: Mawsd }>({
  boardOptions: [{ store: 'done-current', side: 'before', targets: { [ASKER]: { state: 'running' } } }, { option: true }],
  boardSet: [6, { option: true }],
  // the file the stand-in reads the set's version to play from, at each call; the receipts are beside it
  played: async ({ boardSet }, use) => {
    const dir = mkdtempSync(join(tmpdir(), 'board-set-'));
    writeFileSync(join(dir, 'set'), `${boardSet}\n`);
    await use(join(dir, 'set'));
    rmSync(dir, { recursive: true, force: true });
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
    const mawsd = await startMawsd({ board: boardOptions, env: { FAKE_SMINOS_BOARD_SET: played, FAKE_SMINOS_BOARD_RECEIPTS: join(dirname(played), 'receipts.json') } });
    await use(mawsd);
    try {
      await context.close();
    } finally {
      await mawsd.dispose();
    }
  },
});
