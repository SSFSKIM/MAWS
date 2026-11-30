// The Task Board's place on the page, judged on the wire (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md
// M3's Proves; B.a, B.b, B.g, P2, P13): nothing of the board is drawn before M4, so what the page reads, when, and that
// it writes nothing are read from the requests and answers the browser made and from what the stand-in and the store
// hold after them. A real daemon of the rig with the board's switch on, over the board's stand-in and the pin's
// `done-current` store (e2e/board.ts).
import { SESSION } from './fixtures';
import { ASKER, boardRead, boardRequests, expect, test } from './board';
import { observe } from './observe';
import { secondOrigin } from './rig';

test('a paired tab at /tasks is answered the seeded store’s snapshot, as the stand-in prints it for that store (B.a)', async ({ page, board }) => {
  await page.goto(`${board.url}/tasks`);
  const read = boardRead(page);
  await board.pair(page);
  const answer = (await (await read).json()) as { ok: boolean; board: { v: number; seq: number; tasks: { id: string; updated: boolean; target: { state: string } }[] } };
  expect(answer.ok).toBe(true);
  expect(answer.board.seq).toBe(3);
  expect(answer.board.tasks.map((task) => [task.id, task.updated, task.target.state])).toEqual([
    ['t1', true, 'running'],
    ['t2', false, 'running'],
  ]);
});

test('a tab that never paired, sent to /tasks/t7, shows the pairing screen and holds that path once paired, having written nothing (B.a)', async ({ page, board }) => {
  const { sent } = await observe(page, board.url);
  await page.goto(`${board.url}/tasks/t7`);
  await expect(page.getByRole('heading', { name: 'Pair this browser' })).toBeVisible();
  expect(boardRequests(sent())).toEqual([]);
  const read = boardRead(page);
  await board.pair(page);
  await read;
  expect(new URL(page.url()).pathname).toBe('/tasks/t7');
  expect(sent().filter((entry) => entry.path === '/api/tasks/act')).toEqual([]);
  expect(board.board.acts()).toEqual([]);
});

test('a replace of the store is read by the tab within two seconds, with no reload (B.b)', async ({ page, board }) => {
  await page.goto(`${board.url}/tasks`);
  const first = boardRead(page);
  await board.pair(page);
  await first;
  const next = boardRead(page, (read) => read.board?.seq === 4, 2_000);
  board.board.replace('done-current', 'after'); // t1 done by the door: seq 4
  const answer = (await (await next).json()) as { board: { tasks: { id: string }[] } };
  expect(answer.board.tasks.map((task) => task.id)).toEqual(['t2']);
});

test('an asker that stops while the board is on screen is read as stopped within five seconds, the store not written (B.g)', async ({ page, board }) => {
  await page.goto(`${board.url}/tasks/t1`);
  const first = boardRead(page, (read) => read.board?.tasks[0]?.target.state === 'running');
  await board.pair(page);
  await first;
  const bytes = board.board.store();
  const stopped = boardRead(page, (read) => read.board?.tasks.find((task) => task.id === 't1')?.target.state === 'stopped', 5_000);
  board.board.targets({ [ASKER]: { state: 'stopped', wake: 'woken' } }); // the asker's process gone; nothing of the store moves
  await stopped;
  expect(board.board.store()).toBe(bytes);
  expect(board.board.acts()).toEqual([]);
});

test('an address writes nothing: brought to an Updated task’s address by a load and by another site’s link, the tab sends the door nothing (P2, P13)', async ({ page, board }) => {
  const stranger = await secondOrigin();
  try {
    const { sent } = await observe(page, board.url);
    await page.goto(`${board.url}/`);
    await board.pair(page);
    const bytes = board.board.store();
    expect(bytes).toContain('"seenSeq": 1'); // t1 reads Updated: its agentSeq is 3

    // by a load
    const loaded = boardRead(page);
    await page.goto(`${board.url}/tasks/t1`);
    await loaded;
    await page.waitForTimeout(10_000);
    expect(sent().filter((entry) => entry.path === '/api/tasks/act')).toEqual([]);
    expect(board.board.acts()).toEqual([]);
    expect(board.board.store()).toBe(bytes);

    // by a link another site made, followed in the paired tab
    await page.goto(stranger.pageFor(stranger.otherName, board.url, undefined, undefined, { task: 't1' }));
    const linked = boardRead(page);
    await page.click('#to-task');
    await linked;
    expect(new URL(page.url()).pathname).toBe('/tasks/t1');
    await page.waitForTimeout(10_000);
    expect(sent().filter((entry) => entry.path === '/api/tasks/act')).toEqual([]);
    expect(board.board.acts()).toEqual([]);
    expect(board.board.store()).toBe(bytes);
  } finally {
    await stranger.close();
  }
});

test('a tab on the overview or on a sheet makes no board request (P8)', async ({ page, board }) => {
  const { sent } = await observe(page, board.url);
  await page.goto(`${board.url}/`);
  await board.pair(page);
  await page.waitForTimeout(6_000);
  expect(boardRequests(sent())).toEqual([]);
  await page.goto(`${board.url}/s/${SESSION}`);
  await expect(page.getByRole('banner')).toBeVisible();
  await page.waitForTimeout(6_000);
  expect(boardRequests(sent())).toEqual([]);
});

test.describe('with the board’s switch off', () => {
  test.use({ boardOptions: { on: false, store: 'done-current', side: 'before' } });

  test('a paired tab is sent no `board` message and makes no board request, even at the board’s place', async ({ page, board }) => {
    const frames: string[] = [];
    page.on('websocket', (socket) => socket.on('framereceived', (frame) => void frames.push(String(frame.payload))));
    const { sent } = await observe(page, board.url);
    await page.goto(`${board.url}/`);
    await board.pair(page);
    // the board's place reached as an in-page link would reach it: the shell at /tasks is the board's, and off it is 404
    await page.evaluate(() => {
      history.pushState(null, '', '/tasks');
      dispatchEvent(new PopStateEvent('popstate'));
    });
    await page.waitForTimeout(6_000);
    expect(frames.some((frame) => frame.includes('"paired"'))).toBe(true);
    expect(frames.filter((frame) => frame.includes('"board"'))).toEqual([]);
    expect(boardRequests(sent())).toEqual([]);
    expect(board.board.heard().filter((call) => call.argv[0] === 'task')).toEqual([]);
  });
});
