// The board's live message alone (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P7, §9): when the poll
// runs, what it stats and what each joined connection is sent, over a stamp this suite plays. Its place in the live
// connection (after `paired`, apart from the sheet's snapshot and from `heard`) is board.test.ts's and
// process-sheet-page-board.test.ts's.
import { mkdtempSync, renameSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOARD_STAMP_MS, createBoardLive, type BoardLive, type BoardMessage } from './board-live';

const STAMP_MS = 20;
let on: boolean | null;
let home: string | null;
let stamps: string[]; // the homes each stat was asked for, in order
let stamp: string;
let gate: Promise<void> | null;
let live: BoardLive;

beforeEach(() => {
  on = true;
  home = '/the/home';
  stamps = [];
  stamp = 'a';
  gate = null;
  live = createBoardLive({
    boardOn: () => on,
    home: () => home,
    stampMs: STAMP_MS,
    stamp: async (at) => {
      stamps.push(at);
      const now = stamp;
      if (gate) await gate;
      return now;
    },
  });
});
afterEach(() => live.close());

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const member = () => {
  const sent: BoardMessage[] = [];
  return { key: {}, sent, send: (message: BoardMessage) => void sent.push(message) };
};

describe('the poll', () => {
  it('is every 500 ms by default', () => {
    expect(BOARD_STAMP_MS).toBe(500);
  });

  it('runs nothing while no connection is joined, and stops when the last leaves', async () => {
    await pause(STAMP_MS * 4);
    expect(stamps).toEqual([]);
    const one = member();
    live.join(one.key, one.send);
    await pause(STAMP_MS * 4);
    expect(stamps.length).toBeGreaterThan(1);
    live.leave(one.key);
    await pause(STAMP_MS);
    const left = stamps.length;
    await pause(STAMP_MS * 4);
    expect(stamps.length).toBe(left);
  });

  it('joins nothing and stats nothing while the board is off', async () => {
    on = false;
    const one = member();
    live.join(one.key, one.send);
    await pause(STAMP_MS * 4);
    expect(stamps).toEqual([]);
    expect(one.sent).toEqual([]);
  });

  it('stats nothing with no home, telling a joined connection the board is on with the stamp of no store', async () => {
    home = null;
    const one = member();
    live.join(one.key, one.send);
    await pause(STAMP_MS * 4);
    expect(stamps).toEqual([]);
    expect(one.sent).toEqual([{ t: 'board', stamp: '-' }]);
    home = '/the/home'; // found later: read at each tick
    await pause(STAMP_MS * 4);
    expect(stamps[0]).toBe('/the/home');
    expect(one.sent).toEqual([{ t: 'board', stamp: '-' }, { t: 'board', stamp: 'a' }]);
  });

  it('holds a connection that joins while the switch is being asked, and sends it its first message once it decides on', async () => {
    on = null;
    const one = member();
    live.join(one.key, one.send);
    await pause(STAMP_MS * 4);
    expect(stamps).toEqual([]);
    expect(one.sent).toEqual([]);
    on = true;
    await pause(STAMP_MS * 4);
    expect(one.sent).toEqual([{ t: 'board', stamp: 'a' }]);
  });

  it('lets a held connection go with nothing sent when the switch decides off, and stats nothing', async () => {
    on = null;
    const one = member();
    live.join(one.key, one.send);
    await pause(STAMP_MS * 2);
    on = false;
    await pause(STAMP_MS * 3);
    on = true; // never in a real run, which decides once: shown only so the let-go is seen
    await pause(STAMP_MS * 4);
    expect(stamps).toEqual([]);
    expect(one.sent).toEqual([]);
  });

  it('runs nothing after close, and joins nothing', async () => {
    live.close();
    const one = member();
    live.join(one.key, one.send);
    await pause(STAMP_MS * 4);
    expect(stamps).toEqual([]);
    expect(one.sent).toEqual([]);
  });
});

describe('the message', () => {
  it('is sent at the join, and again to every joined connection once each time the stamp moves', async () => {
    const one = member();
    const two = member();
    live.join(one.key, one.send);
    await pause(STAMP_MS * 2);
    live.join(two.key, two.send);
    await pause(STAMP_MS * 2);
    expect(one.sent).toEqual([{ t: 'board', stamp: 'a' }]);
    expect(two.sent).toEqual([{ t: 'board', stamp: 'a' }]);
    stamp = 'b';
    await pause(STAMP_MS * 4);
    expect(one.sent).toEqual([{ t: 'board', stamp: 'a' }, { t: 'board', stamp: 'b' }]);
    expect(two.sent).toEqual([{ t: 'board', stamp: 'a' }, { t: 'board', stamp: 'b' }]);
  });

  it('never sends a stamp read before another after it: one stat is out at a time', async () => {
    let release!: () => void;
    gate = new Promise((done) => (release = done));
    const one = member();
    live.join(one.key, one.send); // its stat is held, reading 'a'
    await pause(STAMP_MS * 3);
    expect(stamps).toHaveLength(1); // the ticks meanwhile wait for it
    stamp = 'b';
    gate = null;
    release();
    await pause(STAMP_MS * 3);
    expect(one.sent).toEqual([{ t: 'board', stamp: 'a' }, { t: 'board', stamp: 'b' }]);
  });

  it('is nothing for a connection that left while its first stat was out', async () => {
    let release!: () => void;
    gate = new Promise((done) => (release = done));
    const one = member();
    live.join(one.key, one.send);
    live.leave(one.key);
    release();
    await pause(STAMP_MS * 2);
    expect(one.sent).toEqual([]);
  });
});

describe('the stamp itself', () => {
  it('moves at a replace of the store under the real stat', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'maws-board-live-'));
    try {
      const real = createBoardLive({ boardOn: () => true, home: () => scratch, stampMs: STAMP_MS });
      const one = member();
      real.join(one.key, one.send);
      await pause(STAMP_MS * 3);
      expect(one.sent).toEqual([{ t: 'board', stamp: '-' }]);
      mkdirSync(join(scratch, 'tasks'));
      writeFileSync(join(scratch, 'tasks', 'state.json.next'), '{}');
      renameSync(join(scratch, 'tasks', 'state.json.next'), join(scratch, 'tasks', 'state.json'));
      await pause(STAMP_MS * 4);
      real.close();
      expect(one.sent).toHaveLength(2);
      expect(one.sent[1]!.stamp).not.toBe('-');
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
