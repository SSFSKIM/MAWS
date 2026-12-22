// The Task Board through the page server, over a service stand-in (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md
// M2; §9 to §11; the holder's H1 and H2): `createSheetPage` alone over the fixture bundle, its board's service played by
// this suite, so what reaches the service, the holds and the order of the checks can be watched. The real service behind
// the real spine and the stand-in command are process-sheet-page-board.test.ts's. The Task Board's B9 (M2; docs/doperpowers/
// plans/2026-12-06-task-board-b9-linked-files.md §51; the holder's J9): a linked copy's read, plain bytes under a fixed
// type, served only where a task the board lists still names it.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type * as Http from 'node:http';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { TaskBoardFiles, TaskBoardService } from '../../services/task-board/service';
import { TASK_BOARD_DEFAULT_ON } from '../../services/task-board/on';
import { BoardSnapshotSchema, SET_LINKS, type BoardActResult, type BoardFileRead, type BoardLinkedRead, type BoardRead, type BoardTask, type TaskRead } from '@shared/task-board/model';
import { ATTACHED_PAGE_BYTES, VIDEO_MAX, type AttachedKind } from '@shared/attached-files/kinds';
import { LINKED_MAX, type LinkedKind } from '@shared/attached-files/linked';
import { BOARD_READS, HOST, JSON_BODY, ORIGIN, bearer, boardAct, boardFile as fileRead, boardRead, boardStage, exchangeBytes, framesOf, jsonOf, macOf, nonce, pairedTab, parse, request, standing, type Answer, type Tab } from '../../../test/support/sheet-page-client';
import type { BoardAccess } from './board-access';
import { ACT_BODY_MAX } from './board-routes';
import { registrationName } from './registration';
import { createSheetPage, listenExclusive, STOP_MS, type SheetPage, type SheetPageOptions } from './serve';
import { NO_SHEETS, SheetsUnavailable } from './sheets';

const FIXTURE = resolve(__dirname, '../../../test/fixtures/sheet-page/bundle');
const READ: BoardRead = { ok: true, board: { v: 1, seq: 3, tasks: [] } };
const CLOSED: BoardRead = { ok: false, why: 'old-sminos', detail: 'The installed sminos is older than the Task Board.' };
const VERDICTS: BoardActResult = { ok: true, verdicts: [] };
const heartbeatMs = 40;

let scratch: string;
let home: string;
let pages: SheetPage[];
let tabs: Tab[];
let logs: string[];
let calls: string[]; // what reached the board's service, in order
let acts: string[][]; // the lines each act was handed
let holds: { reason: string; released: boolean }[];
let unavailable: SheetsUnavailable | null;
let locating: Promise<void>; // the service finding the command, before its door
let held: Map<string, { kind: AttachedKind; bytes: Buffer }>; // B7: the files the service holds, by id
let filePages: { id: string; offset: number; length: number }[]; // B7: each page of a file the service was asked for
let changeAt: number | null; // B7: the offset from which the held copy reads as another kind
let throwAt: { offset: number; error: Error } | null; // B7: the offset from which the service's read throws
let staged: Buffer[]; // B7: each body handed to stageBytes
let stagingGate: Promise<void>; // B7: a staging waits on it before it answers, which a test may hold
let openRead: BoardRead; // what the service's board() answers
let closedRead: BoardRead; // what the service's closed() answers
let linkedHeld: Map<string, { kind: LinkedKind; bytes: Buffer; size?: number }>; // B9: the linked copies the service holds, by id; `size` a size it says other than its bytes'
let linkedPages: { id: string; offset: number; length: number }[]; // B9: each page of a linked copy the service was asked for

const service: TaskBoardService & TaskBoardFiles = {
  board: async () => (calls.push('board'), openRead),
  closed: async () => (calls.push('closed'), closedRead),
  task: async (id): Promise<TaskRead> => (calls.push(`task ${id}`), { ok: true, task: null }),
  // as the real service, it finds the command (`locating`, which a test may hold) and asks `allowed` immediately before
  // the door, which it marks as reached
  act: async (lines, allowed) => {
    calls.push('act');
    acts.push([...lines]);
    await locating;
    if (allowed !== undefined && !allowed()) return { ok: false, why: 'refused', message: 'The act is no longer allowed from here; nothing was applied.' };
    calls.push('door');
    return VERDICTS;
  },
  // the waker's verbs (B3's M4), which nothing here asks
  waiting: () => Promise.reject(new Error('not asked here')),
  tell: () => Promise.reject(new Error('not asked here')),
  setVersion: () => Promise.reject(new Error('not asked here')),
  stop: () => {},
  // B7's files (§32): a page of a held file, its kind as the service read it; and a staging, which the page's route alone uses
  file: async (id, offset, length): Promise<BoardFileRead> => {
    calls.push(`file ${id.slice(0, 4)}`);
    filePages.push({ id, offset, length });
    if (throwAt !== null && offset >= throwAt.offset) throw throwAt.error;
    const file = held.get(id);
    if (file === undefined) return { ok: false, why: id === 'f'.repeat(64) ? 'failed' : 'gone' };
    const kind = changeAt !== null && offset >= changeAt ? 'image/gif' : file.kind;
    return { ok: true, kind, bytes: file.bytes.length, content: file.bytes.subarray(offset, offset + length).toString('base64') };
  },
  // B9's linked copies (§51): a page of a held copy, any of the nine kinds, as the service read it
  linked: async (id, offset, length): Promise<BoardLinkedRead> => {
    calls.push(`linked ${id.slice(0, 4)}`);
    linkedPages.push({ id, offset, length });
    const copy = linkedHeld.get(id);
    if (copy === undefined) return { ok: false, why: id === 'f'.repeat(64) ? 'failed' : 'gone' };
    return { ok: true, kind: copy.kind, bytes: copy.size ?? copy.bytes.length, content: copy.bytes.subarray(offset, offset + length).toString('base64') };
  },
  stageBegin: () => Promise.reject(new Error('not asked here')),
  stageAppend: () => Promise.reject(new Error('not asked here')),
  stageCommit: () => Promise.reject(new Error('not asked here')),
  stageDrop: () => {},
  stageBytes: async (bytes, allowed) => {
    calls.push('stage');
    staged.push(Buffer.from(bytes));
    await stagingGate;
    if (allowed !== undefined && !allowed()) return { ok: false, why: 'failed', message: 'The file could not be attached; try again.' };
    calls.push('stage command');
    return { ok: true, file: { id: 'c'.repeat(64), kind: 'image/png', bytes: bytes.length } };
  },
};
const board: BoardAccess = {
  service: async () => {
    calls.push('service');
    if (unavailable) throw unavailable;
    return service;
  },
};

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-board-page-'));
  home = join(scratch, 'sminos');
  mkdirSync(home);
  mkdirSync(join(scratch, 'mawsd')); // the browsers' file's directory, which the daemon makes in a real run
  pages = [];
  tabs = [];
  logs = [];
  calls = [];
  acts = [];
  holds = [];
  unavailable = null;
  locating = Promise.resolve();
  held = new Map();
  filePages = [];
  changeAt = null;
  throwAt = null;
  staged = [];
  stagingGate = Promise.resolve();
  openRead = READ;
  closedRead = CLOSED;
  linkedHeld = new Map();
  linkedPages = [];
});
afterEach(async () => {
  for (const tab of tabs) tab.ws.terminate();
  await Promise.all(pages.map((made) => made.stop()));
  chmodSync(scratch, 0o700);
  rmSync(scratch, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const pageLogs = new WeakMap<SheetPage, string[]>();

function page(over: Partial<SheetPageOptions> = {}, env: Record<string, string> = {}): SheetPage {
  const own: string[] = [];
  const made = createSheetPage({
    kind: 'private',
    profileDir: scratch,
    dir: join(scratch, 'mawsd'),
    defaultProfile: false,
    env: { MAWS_SHEET_PAGE: '1', MAWS_SHEET_PORT: '0', SMINOS_HOME: home, MAWS_TASK_BOARD: '1', ...env },
    shell: async () => ({}),
    bundleDir: FIXTURE,
    sheets: NO_SHEETS,
    board,
    discovery: async () => {},
    onEvent: () => () => {},
    hold: (reason) => {
      const hold = { reason, released: false };
      holds.push(hold);
      return () => void (hold.released = true);
    },
    log: (line) => void (logs.push(line), own.push(line)),
    timing: { heartbeatMs },
    ...over,
  });
  pageLogs.set(made, own);
  pages.push(made);
  made.start();
  return made;
}

const until = async (check: () => boolean, what: string, ms = 3_000) => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`no ${what} in time`);
    await new Promise((done) => setTimeout(done, 10));
  }
};
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const settled = async (made: SheetPage) => {
  await until(() => made.status().detail !== null, 'a decision');
  return made.status().state;
};
// Listening, and by default the board's switch decided (it is asked once the page listens, §11)
async function listening(made: SheetPage, decided = true): Promise<number> {
  await until(() => made.status().state === 'listening', 'listening');
  if (decided) await until(() => pageLogs.get(made)!.some((line) => line.startsWith('the task board: ')), 'the switch decided');
  return Number(new URL(made.status().url!).port);
}
async function paired(made: SheetPage, port: number): Promise<{ id: string; credential: string }> {
  const answer = await made.pair();
  if (!answer.ok) throw new Error(answer.why);
  const exchanged = await request(port, 'POST', '/api/pair', [HOST(port), ORIGIN(port), JSON_BODY], JSON.stringify({ code: answer.code }));
  expect(exchanged.status).toBe(200);
  return jsonOf(exchanged) as { id: string; credential: string };
}
async function tab(port: number, browser: { id: string; credential: string }): Promise<Tab> {
  const opened = await pairedTab(port, browser);
  tabs.push(opened);
  return opened;
}
const sheetFile = () => join(home, 'sheet', 'surfaces', `${registrationName(false, scratch)}.json`);
const boardFile = () => join(home, 'tasks', 'surfaces', `${registrationName(false, scratch)}.json`);
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
const replaceStore = (text = `{"v":1,"seq":${Date.now()}}`) => {
  mkdirSync(join(home, 'tasks'), { recursive: true });
  writeFileSync(join(home, 'tasks', 'state.json.next'), text);
  renameSync(join(home, 'tasks', 'state.json.next'), join(home, 'tasks', 'state.json'));
};
const unreleased = () => holds.filter((hold) => !hold.released).length;

describe('the switch (P3, §11)', () => {
  it('is MAWS_TASK_BOARD in the daemon’s own environment first, then in the login shell, then the constant, which is on since M5', async () => {
    expect(TASK_BOARD_DEFAULT_ON).toBe(true);
    const cases: [Record<string, string>, Record<string, string>, boolean][] = [
      [{ MAWS_TASK_BOARD: '1' }, { MAWS_TASK_BOARD: '0' }, true],
      [{ MAWS_TASK_BOARD: '0' }, { MAWS_TASK_BOARD: '1' }, false],
      [{}, { MAWS_TASK_BOARD: '1' }, true],
      [{}, { MAWS_TASK_BOARD: '0' }, false],
      [{}, {}, TASK_BOARD_DEFAULT_ON],
    ];
    for (const [env, login, on] of cases) {
      const made = page({ env: { MAWS_SHEET_PAGE: '1', MAWS_SHEET_PORT: '0', SMINOS_HOME: home, ...env }, shell: async () => login });
      const port = await listening(made);
      expect((await request(port, 'GET', '/tasks', [HOST(port)])).status, JSON.stringify([env, login])).toBe(on ? 200 : 404);
      await made.stop();
    }
  });

  it('is not asked by a page given no board, which captures no shell for it and serves no board', async () => {
    const shell = vi.fn(async () => ({ MAWS_TASK_BOARD: '1' }));
    const made = page({ board: undefined, shell }, { MAWS_TASK_BOARD: '' });
    const port = await listening(made, false);
    await pause(heartbeatMs * 3);
    expect(shell).not.toHaveBeenCalled();
    expect((await request(port, 'GET', '/tasks', [HOST(port)])).status).toBe(404);
    expect(existsSync(join(home, 'tasks'))).toBe(false);
  });
});

describe('the switch asked once the page listens (§11)', () => {
  // A login shell that answers only when told: the sheet's environment names the page, its port and its home, so the
  // sheet needs no capture, and the board's switch alone waits on this one
  async function waiting(decides: '1' | '0') {
    let answer!: (login: Record<string, string>) => void;
    const login = new Promise<Record<string, string>>((done) => (answer = done));
    const made = page({ shell: () => login }, { MAWS_TASK_BOARD: '' });
    const port = await listening(made, false);
    await until(() => existsSync(sheetFile()), 'the sheet’s registration'); // the sheet waits on nothing of the board's
    expect((await request(port, 'GET', '/tasks', [HOST(port)])).status).toBe(404); // undecided reads as off
    const opened = await tab(port, await paired(made, port)); // paired while the switch is being asked
    await pause(800);
    expect(framesOf(opened, 'board')).toEqual([]);
    answer({ MAWS_TASK_BOARD: decides });
    return { made, port, opened };
  }

  it('does not hold the sheet’s bind, and tells a tab paired meanwhile once it decides on', async () => {
    const { port, opened } = await waiting('1');
    await until(() => framesOf(opened, 'board').length === 1, 'the board message once the switch is on', 2_000);
    expect((await request(port, 'GET', '/tasks', [HOST(port)])).status).toBe(200);
    await until(() => existsSync(boardFile()), 'the board’s registration');
  });

  it('answers the board before the sminos home is found, when the switch is in mawsd’s own environment', async () => {
    let answer!: (login: Record<string, string>) => void;
    const login = new Promise<Record<string, string>>((done) => (answer = done)); // the home's discovery, held
    const made = page({ env: { MAWS_SHEET_PAGE: '1', MAWS_SHEET_PORT: '0', MAWS_TASK_BOARD: '1' }, shell: () => login });
    const port = await listening(made); // decided with the shell unanswered
    expect((await request(port, 'GET', '/tasks', [HOST(port)])).status).toBe(200);
    const browser = await paired(made, port);
    expect(jsonOf(await boardRead(port, '/api/tasks', [bearer(browser.credential)]))).toEqual(READ); // the service's answer, which no home of the page's changes
    const opened = await tab(port, browser);
    await until(() => framesOf(opened, 'board').length === 1, 'the board message');
    expect(framesOf(opened, 'board')).toEqual([{ t: 'board', stamp: '-' }]); // no home yet: nothing stat'ed
    expect(existsSync(join(home, 'sheet'))).toBe(false);
    expect(existsSync(join(home, 'tasks'))).toBe(false);
    answer({ SMINOS_HOME: home });
    await until(() => existsSync(sheetFile()) && existsSync(boardFile()), 'both registrations once the home is found');
  });

  it('tells a tab paired meanwhile nothing when it decides off, and writes no registration', async () => {
    const { made, port, opened } = await waiting('0');
    await until(() => pageLogs.get(made)!.includes('the task board: off'), 'the switch decided off');
    await pause(1_200);
    expect(framesOf(opened, 'board')).toEqual([]);
    expect((await request(port, 'GET', '/tasks', [HOST(port)])).status).toBe(404);
    expect(existsSync(join(home, 'tasks'))).toBe(false);
  });
});

describe('the board’s routes, on (§9)', () => {
  it('answers /tasks and /tasks/<id> with the shell’s own bytes, on the Host alone', async () => {
    const made = page();
    const port = await listening(made);
    const shell = await request(port, 'GET', '/', [HOST(port)]);
    for (const target of ['/tasks', '/tasks/t7', '/tasks/t7?seen=1']) {
      const answer = await request(port, 'GET', target, [HOST(port)]);
      expect(answer.status, target).toBe(200);
      expect(answer.headers['content-type']).toEqual(shell.headers['content-type']);
      expect(answer.headers.etag).toEqual(shell.headers.etag);
      expect(answer.body.equals(shell.body)).toBe(true);
    }
    expect(calls).toEqual([]);
  });

  it('passes on what the service answers as JSON, never stored, each under an operation’s hold released after', async () => {
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const answers = await Promise.all([boardRead(port, '/api/tasks', [bearer(browser.credential)]), boardRead(port, '/api/tasks/closed', [ORIGIN(port), bearer(browser.credential)]), boardRead(port, '/api/tasks/t12', [bearer(browser.credential)])]);
    expect(answers.map((answer) => [answer.status, jsonOf(answer)])).toEqual([[200, READ], [200, CLOSED], [200, { ok: true, task: null }]]);
    for (const answer of answers) {
      expect(answer.headers['content-type']).toEqual(['application/json; charset=utf-8']);
      expect(answer.headers['cache-control']).toEqual(['no-store']);
    }
    expect(calls.filter((call) => call !== 'service').sort()).toEqual(['board', 'closed', 'task t12']);
    expect(holds.map((hold) => hold.reason).sort()).toEqual(['the task board: board', 'the task board: boardClosed', 'the task board: boardTask']);
    expect(unreleased()).toBe(0);
  });

  it('hands the act’s lines to the service as the text they came as, a line feed at the end being the last line’s', async () => {
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const lines = ['\ufeff{"bom":1}', '{"v":1,"key":"k","act":"seen","task":"t1","seq":2.0}', ' {"spaced": true} ', '{"text":"\\ud800"}', '']; // a byte-order mark at the start is kept
    for (const body of [`${lines.join('\n')}\n`, lines.join('\n')]) {
      const answer = await boardAct(port, body, [ORIGIN(port), bearer(browser.credential)]);
      expect(answer.status).toBe(200);
      expect(jsonOf(answer)).toEqual(VERDICTS);
      expect(answer.headers['content-type']).toEqual(['application/json; charset=utf-8']);
    }
    expect(acts).toEqual([lines, lines.slice(0, -1)]); // the second body's last line is the empty one before its end
    const crlf = await boardAct(port, 'one\r\ntwo\r\n', [ORIGIN(port), bearer(browser.credential)]);
    expect(crlf.status).toBe(200);
    expect(acts.at(-1)).toEqual(['one\r', 'two\r']); // a carriage return is the line's own, for the service to refuse
  });

  it('refuses an empty act and one that is not UTF-8 with 400, and one past its bound with 413, asking nothing of the service', async () => {
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    calls = [];
    expect((await boardAct(port, '', [ORIGIN(port), bearer(browser.credential)])).status).toBe(400);
    for (const bytes of [Buffer.from([0x7b, 0xff, 0x7d]), Buffer.from([0xed, 0xa0, 0x80]) /* a surrogate's bytes */, Buffer.from([0xe2, 0x82])]) expect((await boardAct(port, bytes, [ORIGIN(port), bearer(browser.credential)])).status).toBe(400);
    // a body past the bound, its length declared and the whole of it sent
    expect((await boardAct(port, Buffer.alloc(ACT_BODY_MAX + 1, 0x61), [ORIGIN(port), bearer(browser.credential)])).status).toBe(413);
    // and one streamed past it with no declared length, refused as it arrives
    const chunk = Buffer.alloc(64 * 1024, 0x61);
    const chunks = Array.from({ length: ACT_BODY_MAX / chunk.length + 2 }, () => Buffer.concat([Buffer.from(`${chunk.length.toString(16)}\r\n`), chunk, Buffer.from('\r\n')]));
    const head = ['POST /api/tasks/act HTTP/1.1', `Host: sheet.localhost:${port}`, `Origin: http://sheet.localhost:${port}`, `Authorization: Bearer ${browser.credential}`, 'Transfer-Encoding: chunked', 'Connection: close'].join('\r\n');
    const streamed = await exchangeBytes(port, Buffer.concat([Buffer.from(`${head}\r\n\r\n`), ...chunks, Buffer.from('0\r\n\r\n')]));
    expect(streamed.status).toBe(413);
    expect(ACT_BODY_MAX).toBe(4 * 1024 * 1024);
    expect(calls).toEqual([]);
    expect(unreleased()).toBe(0);
  });

  it('asks nothing of the board for a credential the page server does not know', async () => {
    const made = page();
    const port = await listening(made);
    const revoked = await paired(made, port);
    await made.unpair(revoked.id);
    for (const credential of [revoked.credential, 'Q'.repeat(43)]) {
      for (const target of BOARD_READS) expect((await boardRead(port, target, [bearer(credential)])).status).toBe(401);
      expect((await boardAct(port, '{}', [ORIGIN(port), bearer(credential)])).status).toBe(401);
    }
    expect(calls).toEqual([]);
  });

  it('is 503 with the reason when the board cannot be had, while /tasks still loads', async () => {
    unavailable = new SheetsUnavailable('refused');
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    for (const answer of [...(await Promise.all(BOARD_READS.map((target) => boardRead(port, target, [bearer(browser.credential)])))), await boardAct(port, '{}\n', [ORIGIN(port), bearer(browser.credential)])]) {
      expect(answer.status).toBe(503);
      expect(jsonOf(answer)).toEqual({ why: 'refused' });
    }
    expect((await request(port, 'GET', '/tasks', [HOST(port)])).status).toBe(200);
    expect(unreleased()).toBe(0);
  });

  it('refuses with 401 an act whose browser was unpaired while its body came, and the door is not run', async () => {
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const body = '{"v":1,"key":"5eed0000-0000-4000-8000-00000000c001","act":"comment","task":"t1","text":"x","wake":null}\n';
    const socket = createConnection({ host: '127.0.0.1', port });
    const chunks: Buffer[] = [];
    socket.on('data', (chunk) => void chunks.push(chunk));
    socket.on('error', () => {});
    await new Promise<void>((done) => socket.once('connect', () => done()));
    const began = Date.now();
    const closed = new Promise<Answer>((done) => socket.once('close', () => done(parse(Buffer.concat(chunks), Date.now() - began))));
    socket.write(`${['POST /api/tasks/act HTTP/1.1', `Host: sheet.localhost:${port}`, `Origin: http://sheet.localhost:${port}`, `Authorization: Bearer ${browser.credential}`, `Content-Length: ${Buffer.byteLength(body)}`, 'Connection: close'].join('\r\n')}\r\n\r\n`);
    socket.write(body.slice(0, 10));
    await until(() => holds.length === 1, 'the act admitted');
    expect(await made.unpair(browser.id)).toMatchObject({ removed: 1, saved: true });
    socket.write(body.slice(10));
    const answer = await closed;
    expect(answer.status).toBe(401);
    standing(answer, port);
    expect(answer.headers['content-type']).toEqual(['text/plain; charset=utf-8']);
    expect(calls).not.toContain('act');
    expect(unreleased()).toBe(0);
  });
});

describe('the board’s act and an unpair while the command is found', () => {
  it('refuses with 401 an act whose browser was unpaired after its body came, while the service was finding the command, and the door is not run', async () => {
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    let found!: () => void;
    locating = new Promise<void>((done) => (found = done));
    const body = '{"v":1,"key":"5eed0000-0000-4000-8000-00000000c001","act":"comment","task":"t1","text":"x","wake":null}\n';
    const answering = boardAct(port, body, [ORIGIN(port), bearer(browser.credential)]);
    await until(() => calls.includes('act'), 'the act handed to the service');
    expect(await made.unpair(browser.id)).toMatchObject({ removed: 1, saved: true });
    found(); // the probe answers after the unpair
    const answer = await answering;
    expect(answer.status).toBe(401);
    expect(calls).not.toContain('door');
    expect(unreleased()).toBe(0);
  });
});

describe('the board, off', () => {
  it('answers each of the five routes 404 for a paired browser once the checks pass, sends no `board` message and makes no tasks/', async () => {
    const made = page({}, { MAWS_TASK_BOARD: '0' });
    const port = await listening(made);
    const browser = await paired(made, port);
    const opened = await tab(port, browser);
    for (const target of ['/tasks', '/tasks/t1']) expect((await request(port, 'GET', target, [HOST(port)])).status).toBe(404);
    for (const target of BOARD_READS) expect((await boardRead(port, target, [bearer(browser.credential)])).status).toBe(404);
    expect((await boardAct(port, '{}\n', [ORIGIN(port), bearer(browser.credential)])).status).toBe(404);
    expect((await boardRead(port, '/api/tasks', [])).status).toBe(401); // the checks still come first
    replaceStore();
    await pause(1_200);
    expect(framesOf(opened, 'board')).toEqual([]);
    expect(calls).toEqual([]);
    rmSync(join(home, 'tasks'), { recursive: true });
    await pause(heartbeatMs * 3);
    expect(existsSync(join(home, 'tasks'))).toBe(false);
  });

  it('checks the credential before the switch on its four data routes, as the sheet’s routes do: off is 404 only to a known credential', async () => {
    const made = page({}, { MAWS_TASK_BOARD: '0' });
    const port = await listening(made);
    const revoked = await paired(made, port);
    await made.unpair(revoked.id);
    for (const credential of [revoked.credential, 'Q'.repeat(43)]) {
      for (const target of BOARD_READS) expect((await boardRead(port, target, [bearer(credential)])).status, target).toBe(401);
      expect((await boardAct(port, '{}\n', [ORIGIN(port), bearer(credential)])).status).toBe(401);
    }
    const browser = await paired(made, port);
    for (const target of BOARD_READS) expect((await boardRead(port, target, [bearer(browser.credential)])).status, target).toBe(404);
    expect((await boardAct(port, '{}\n', [ORIGIN(port), bearer(browser.credential)])).status).toBe(404);
    expect(calls).toEqual([]);
  });
});

describe('the live message (H2)', () => {
  it('comes after the server’s own `paired`, and again within a second of a replace of the store', async () => {
    replaceStore();
    const made = page();
    const port = await listening(made);
    const opened = await tab(port, await paired(made, port)); // proof, then paired: pairedTab holds the first two frames to that
    await until(() => framesOf(opened, 'board').length === 1, 'the first board message');
    expect(opened.frames.slice(0, 2).map((frame) => frame.t)).toEqual(['proof', 'paired']);
    const first = framesOf(opened, 'board')[0]!;
    expect(first).toEqual({ t: 'board', stamp: expect.any(String) });
    expect(first.stamp).not.toBe('-');
    const replaced = Date.now();
    replaceStore();
    await until(() => framesOf(opened, 'board').length === 2, 'a board message after the replace', 1_000);
    expect(Date.now() - replaced).toBeLessThan(1_000);
    expect(framesOf(opened, 'board')[1]!.stamp).not.toBe(first.stamp);
    await pause(700);
    expect(framesOf(opened, 'board')).toHaveLength(2); // one a move
  });

  it('sends nothing of a replace made between the proof and `paired` until `paired` is written', async () => {
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/live`, { headers: { Host: `sheet.localhost:${port}`, Origin: `http://sheet.localhost:${port}` } });
    const frames: Record<string, unknown>[] = [];
    ws.on('message', (data) => void frames.push(JSON.parse(String(data)) as Record<string, unknown>));
    await new Promise<void>((done) => ws.once('open', () => done()));
    const once = nonce();
    ws.send(JSON.stringify({ t: 'hello', v: 1, id: browser.id, nonce: once }));
    await until(() => frames.length === 1, 'the proof');
    replaceStore();
    await pause(1_200);
    expect(frames).toEqual([{ t: 'proof', mac: macOf(browser.credential, browser.id, once, port) }]);
    ws.send(JSON.stringify({ t: 'credential', credential: browser.credential }));
    await until(() => frames.some((frame) => frame.t === 'board'), 'the board message');
    expect(frames.slice(0, 2).map((frame) => frame.t)).toEqual(['proof', 'paired']);
    ws.terminate();
  });

  it('is not the tab being heard: a tab that answers no ping is ended at silentMs while the store is replaced again and again', async () => {
    const made = page({ timing: { heartbeatMs, pingMs: 100, silentMs: 600 } });
    const port = await listening(made);
    const browser = await paired(made, port);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/live`, { autoPong: false, headers: { Host: `sheet.localhost:${port}`, Origin: `http://sheet.localhost:${port}` } });
    const frames: Record<string, unknown>[] = [];
    ws.on('message', (data) => void frames.push(JSON.parse(String(data)) as Record<string, unknown>));
    const ended = new Promise<number>((done) => ws.once('close', () => done(Date.now())));
    await new Promise<void>((done) => ws.once('open', () => done()));
    ws.send(JSON.stringify({ t: 'hello', v: 1, id: browser.id, nonce: nonce() }));
    await until(() => frames.length === 1, 'the proof');
    ws.send(JSON.stringify({ t: 'credential', credential: browser.credential }));
    const heard = Date.now();
    const replacing = setInterval(() => replaceStore(), 150);
    try {
      const at = await Promise.race([ended, pause(3_000).then(() => null)]);
      expect(at, 'the silent tab ended').not.toBeNull();
      expect(at! - heard).toBeLessThan(600 + 100 + 400);
      expect(frames.filter((frame) => frame.t === 'board').length).toBeGreaterThan(1); // it was sent them all the while
    } finally {
      clearInterval(replacing);
    }
  });

  it('leaves the sheet’s snapshot as it is: the frames after `paired` are the board’s and the sheets’ own', async () => {
    const made = page();
    const port = await listening(made);
    const opened = await tab(port, await paired(made, port));
    await until(() => framesOf(opened, 'board').length === 1 && framesOf(opened, 'unavailable').length === 1, 'both');
    expect(framesOf(opened, 'unavailable')).toEqual([{ t: 'unavailable', why: 'no-service' }]); // NO_SHEETS, as with no board
    expect(opened.frames.map((frame) => frame.t).sort()).toEqual(['board', 'paired', 'proof', 'unavailable']);
  });
});

describe('the board’s registration, beside the sheet’s (§10; H1)', () => {
  it('is written at the first tick after the listeners are up and again at each, with the board’s address, and a clean stop removes it', async () => {
    let clock = Date.parse('2026-11-28T10:00:00.000Z');
    const load = vi.fn(() => Promise.reject(new Error('not loaded by a heartbeat')));
    const made = page({ now: () => clock, load });
    const port = await listening(made);
    await until(() => existsSync(boardFile()), 'the board’s registration');
    expect(read(boardFile())).toEqual({ v: 1, name: registrationName(false, scratch), pid: process.pid, url: `http://sheet.localhost:${port}/tasks`, reach: 'local', heartbeatAt: '2026-11-28T10:00:00.000Z' });
    clock += 10_000;
    await until(() => read(boardFile()).heartbeatAt === '2026-11-28T10:00:10.000Z', 'a later heartbeat');
    expect(load).not.toHaveBeenCalled(); // a daemon that serves no request loads no chunk
    const began = Date.now();
    await made.stop();
    expect(Date.now() - began).toBeLessThan(STOP_MS + 250);
    expect(existsSync(boardFile())).toBe(false);
    expect(existsSync(sheetFile())).toBe(false);
  });

  it('is not written while the board is off, nor while the port is taken with the handler loaded', async () => {
    const off = page({}, { MAWS_TASK_BOARD: '0' });
    await listening(off);
    await until(() => existsSync(sheetFile()), 'the sheet’s registration');
    await pause(heartbeatMs * 3);
    expect(existsSync(join(home, 'tasks'))).toBe(false);
    await off.stop();

    const inUse = Object.assign(new Error('listen EADDRINUSE'), { code: 'EADDRINUSE' });
    const taken = page({ listen: async () => Promise.reject(inUse), timing: { heartbeatMs, portRetryMs: heartbeatMs } });
    expect(await settled(taken)).toBe('port-taken');
    await taken.browsers(); // the chunk loaded, and with it the timer
    await pause(heartbeatMs * 4);
    expect(existsSync(join(home, 'tasks'))).toBe(false);
  });

  // The sheet's write, its flag and its log line run as on master whatever the board's file does
  it.each([
    ['the board’s write throws', () => (mkdirSync(join(home, 'tasks', 'surfaces'), { recursive: true }), chmodSync(join(home, 'tasks', 'surfaces'), 0o500))],
    ['tasks/ is a link', () => (mkdirSync(join(scratch, 'elsewhere')), symlinkSync(join(scratch, 'elsewhere'), join(home, 'tasks')))],
  ])('leaves the sheet’s registration as it is when %s', async (_case, spoil) => {
    spoil();
    let clock = Date.parse('2026-11-28T10:00:00.000Z');
    const made = page({ now: () => clock });
    await listening(made);
    await until(() => existsSync(sheetFile()), 'the sheet’s registration');
    for (const second of [10, 20, 30]) {
      clock = Date.parse('2026-11-28T10:00:00.000Z') + second * 1_000;
      await until(() => read(sheetFile()).heartbeatAt === new Date(clock).toISOString(), `the sheet’s heartbeat at ${second} s`);
      expect(made.status().registered).toBe(true);
    }
    expect(logs.filter((line) => line.startsWith('the registration: '))).toEqual([`the registration: written as ${registrationName(false, scratch)}, every ${heartbeatMs / 1000} s`]);
    expect(logs.filter((line) => line.startsWith('the board’s registration: '))).toEqual([_case.includes('link') ? 'the board’s registration: refused: the home’s tasks/ or tasks/surfaces/ is a link or not a directory' : 'the board’s registration: could not be written (EACCES)']);
    if (_case.includes('link')) expect(existsSync(join(scratch, 'elsewhere', 'surfaces'))).toBe(false);
    const began = Date.now();
    await made.stop();
    expect(Date.now() - began).toBeLessThan(STOP_MS + 250);
    expect(existsSync(sheetFile())).toBe(false);
  });

  it('leaves the sheet’s removal as it is when the board’s removal throws at the stop', async () => {
    const made = page({ timing: { heartbeatMs: 60_000 } });
    await listening(made);
    await until(() => existsSync(boardFile()) && existsSync(sheetFile()), 'both registrations');
    chmodSync(join(home, 'tasks', 'surfaces'), 0o000);
    try {
      const began = Date.now();
      await made.stop();
      expect(Date.now() - began).toBeLessThan(STOP_MS + 250);
    } finally {
      chmodSync(join(home, 'tasks', 'surfaces'), 0o700);
    }
    expect(existsSync(sheetFile())).toBe(false);
    expect(existsSync(boardFile())).toBe(true);
    expect(logs).toContainEqual('the board’s registration: not removed at the stop (EACCES)');
    expect(logs.filter((line) => line.includes(scratch))).toEqual([]); // no path in a log line
  });
});

describe('the handler loaded before the bind (§11)', () => {
  it('answers false and null until the page listens, then serves the board, registers it and tells a connection of a replace', async () => {
    let bound!: () => void;
    const binding = new Promise<void>((done) => (bound = done));
    const made = page({ listen: async (server: Http.Server, host: string, port: number) => (await binding, listenExclusive(server, host, port)) });
    await made.browsers(); // a pairing command loads the handler while the bind is out
    expect(logs).toContain('its handler loaded at its first use');
    await pause(heartbeatMs * 2);
    expect(existsSync(join(home, 'tasks'))).toBe(false);
    bound();
    const port = await listening(made);
    await until(() => existsSync(boardFile()), 'the board’s registration');
    const browser = await paired(made, port);
    expect(jsonOf(await boardRead(port, '/api/tasks', [bearer(browser.credential)]))).toEqual(READ);
    const opened = await tab(port, browser);
    await until(() => framesOf(opened, 'board').length === 1, 'the first board message');
    replaceStore();
    await until(() => framesOf(opened, 'board').length === 2, 'a board message after the replace', 1_000);
  });
});

describe('every answer of the board’s routes', () => {
  // the standing headers are held on every answer this suite receives, by the client that receives it
  it('is a refusal as plain text', async () => {
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    for (const answer of [await boardRead(port, '/api/tasks', []), await boardRead(port, '/api/tasks/x', [bearer(browser.credential)]), await boardAct(port, '{}', [bearer(browser.credential)])]) {
      expect(answer.status).toBeGreaterThanOrEqual(400);
      expect(answer.headers['content-type']).toEqual(['text/plain; charset=utf-8']);
    }
  });
});

// B7's two file routes (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §33, M3's Proves; the holder's J1)
describe('a file’s read (J1 a)', () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 7)]);
  const ID = 'ab'.repeat(32);

  it('answers the bytes under the kind the service read, whatever the request’s Accept, never stored, each page asked once the last was taken', async () => {
    const big = Buffer.alloc(ATTACHED_PAGE_BYTES * 2 + 12_345);
    for (let i = 0; i < big.length; i += 1) big[i] = (i * 31) & 0xff;
    held.set(ID, { kind: 'image/webp', bytes: PNG }); // a kind the service read, which is not what the bytes' name or the request says
    held.set('cd'.repeat(32), { kind: 'video/webm', bytes: big });
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    for (const accept of [[], [['Accept', 'image/png']], [['Accept', 'text/html']]] as [string, string][][]) {
      const answer = await fileRead(port, ID, [bearer(browser.credential), ...accept]);
      expect(answer.status).toBe(200);
      expect(answer.headers['content-type']).toEqual(['image/webp']);
      expect(answer.headers['cache-control']).toEqual(['no-store']);
      expect(answer.body.equals(PNG)).toBe(true);
    }
    filePages = [];
    const answer = await fileRead(port, 'cd'.repeat(32), [bearer(browser.credential)]);
    expect(answer.status).toBe(200);
    expect(answer.headers['content-type']).toEqual(['video/webm']);
    expect(answer.headers['content-length']).toEqual([String(big.length)]);
    expect(answer.body.equals(big)).toBe(true);
    expect(filePages.map(({ offset, length }) => [offset, length])).toEqual([[0, ATTACHED_PAGE_BYTES], [ATTACHED_PAGE_BYTES, ATTACHED_PAGE_BYTES], [ATTACHED_PAGE_BYTES * 2, 12_345]]);
    expect(holds.filter((hold) => hold.reason === 'the task board: boardFile').length).toBe(4);
    expect(unreleased()).toBe(0);
  });

  it('is 404 for a file the service calls gone and for an id that is not 64 lower-case hex, the latter asking nothing; 503 for one it could not read', async () => {
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const gone = await fileRead(port, ID, [bearer(browser.credential)]);
    expect(gone.status).toBe(404);
    expect(gone.headers['content-type']).toEqual(['text/plain; charset=utf-8']);
    calls = [];
    for (const id of [ID.toUpperCase(), ID.slice(2), `${ID}.png`, '..%2Fstate.json']) expect((await fileRead(port, id, [bearer(browser.credential)])).status, id).toBe(404);
    expect(calls).toEqual([]);
    const failed = await fileRead(port, 'f'.repeat(64), [bearer(browser.credential)]);
    expect(failed.status).toBe(503);
    expect(jsonOf(failed)).toEqual({ why: 'failed' });
  });

  it('ends its answer with its connection when a later page reads as another kind, the bytes short of their length', async () => {
    const big = Buffer.alloc(ATTACHED_PAGE_BYTES + 10, 1);
    held.set(ID, { kind: 'video/mp4', bytes: big });
    changeAt = ATTACHED_PAGE_BYTES;
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const answer = await fileRead(port, ID, [bearer(browser.credential)]);
    expect(answer.status).toBe(200);
    expect(answer.headers['content-length']).toEqual([String(big.length)]);
    expect(answer.body.length).toBeLessThan(big.length); // at most the first page reached it before the connection ended
    expect(filePages.map(({ offset }) => offset)).toEqual([0, ATTACHED_PAGE_BYTES]);
    expect(unreleased()).toBe(0);
  });

  // The sheet holder's finding: a later page's read that throws once the 200 and its length went out ends the connection
  // at once, whether the spine went (SheetsUnavailable) or the read failed otherwise (the handler's 500 path); an answer
  // left open would hang until the connection's own deadline.
  for (const [name, error] of [['the spine went', new SheetsUnavailable('refused')], ['the read failed otherwise', new Error('a read that failed')]] as const) {
    it(`ends its answer with its connection when a later page's read throws after the headers went out: ${name}`, async () => {
      const big = Buffer.alloc(ATTACHED_PAGE_BYTES + 10, 1);
      held.set(ID, { kind: 'video/mp4', bytes: big });
      throwAt = { offset: ATTACHED_PAGE_BYTES, error };
      const made = page();
      const port = await listening(made);
      const browser = await paired(made, port);
      const answer = await Promise.race([fileRead(port, ID, [bearer(browser.credential)]), pause(2_000).then(() => null)]);
      expect(answer, 'the answer ended with its connection, not left open').not.toBeNull();
      expect(answer!.status).toBe(200);
      expect(answer!.headers['content-length']).toEqual([String(big.length)]);
      expect(answer!.body.length).toBeLessThan(big.length);
      expect(filePages.map(({ offset }) => offset)).toEqual([0, ATTACHED_PAGE_BYTES]);
      expect(unreleased()).toBe(0);
    });
  }

  it('holds to the checks: no credential 401, another’s Origin 403, another method 405, the board off 404, asking nothing', async () => {
    held.set(ID, { kind: 'image/png', bytes: PNG });
    const on = page();
    const port = await listening(on);
    const browser = await paired(on, port);
    calls = [];
    expect((await fileRead(port, ID, [])).status).toBe(401);
    expect((await fileRead(port, ID, [bearer('Q'.repeat(43))])).status).toBe(401);
    expect((await fileRead(port, ID, [['Origin', `http://localhost:${port}`], bearer(browser.credential)])).status).toBe(403);
    expect((await request(port, 'POST', `/api/tasks/files/${ID}`, [HOST(port), ORIGIN(port), bearer(browser.credential)], 'x')).status).toBe(405);
    expect((await request(port, 'GET', '/api/tasks/files', [HOST(port), bearer(browser.credential)])).status).toBe(405);
    expect(calls).toEqual([]);
    await on.stop();
    const off = page({}, { MAWS_TASK_BOARD: '0' });
    const offPort = await listening(off);
    const offBrowser = await paired(off, offPort);
    expect((await fileRead(offPort, ID, [bearer(offBrowser.credential)])).status).toBe(404);
    expect((await fileRead(offPort, ID, [bearer('Q'.repeat(43))])).status).toBe(401); // the credential first
    expect(calls).toEqual([]);
  });
});

describe('a staging (J1 b, c)', () => {
  const head = ['POST /api/tasks/files HTTP/1.1', 'Connection: close'];
  const headers = (port: number, credential: string, more: string[] = []) => [...head.slice(0, 1), `Host: sheet.localhost:${port}`, `Origin: http://sheet.localhost:${port}`, `Authorization: Bearer ${credential}`, ...more, head[1]!].join('\r\n');
  // A request whose body is sent by the test, a piece at a time, on a socket it holds
  async function opened(port: number, text: string): Promise<{ write(bytes: Buffer): void; answer: Promise<Answer> }> {
    const socket = createConnection({ host: '127.0.0.1', port });
    const chunks: Buffer[] = [];
    socket.on('data', (chunk) => void chunks.push(chunk));
    socket.on('error', () => {});
    await new Promise<void>((done) => socket.once('connect', () => done()));
    const began = Date.now();
    const answer = new Promise<Answer>((done) => socket.once('close', () => done(parse(Buffer.concat(chunks), Date.now() - began))));
    socket.write(`${text}\r\n\r\n`);
    return { write: (bytes) => void socket.write(bytes), answer };
  }

  it('hands the service the body as it came, whatever its Content-Type, and answers what stageBytes answered', async () => {
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const body = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x0d, 0x0a]);
    for (const type of ['application/octet-stream', 'image/svg+xml', 'text/html']) {
      const answer = await request(port, 'POST', '/api/tasks/files', [HOST(port), ORIGIN(port), bearer(browser.credential), ['Content-Type', type]], body);
      expect(answer.status).toBe(200);
      expect(jsonOf(answer)).toEqual({ ok: true, file: { id: 'c'.repeat(64), kind: 'image/png', bytes: body.length } });
    }
    expect(staged.every((bytes) => bytes.equals(body))).toBe(true);
    expect(staged).toHaveLength(3);
    expect(unreleased()).toBe(0);
  });

  it('takes a body of exactly VIDEO_MAX and refuses one byte more by its Content-Length with 413, no byte of it sent and nothing asked', async () => {
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const whole = await boardStage(port, Buffer.alloc(VIDEO_MAX, 0x2a), [ORIGIN(port), bearer(browser.credential)]);
    expect(whole.status).toBe(200);
    expect(staged.map((bytes) => bytes.length)).toEqual([VIDEO_MAX]);
    calls = [];
    const declared = await opened(port, headers(port, browser.credential, [`Content-Length: ${VIDEO_MAX + 1}`])); // the headers alone: no byte of the body
    const past = await declared.answer;
    expect(past.status).toBe(413);
    standing(past, port);
    expect(calls.filter((call) => call !== 'service')).toEqual([]);
    expect(staged).toHaveLength(1);
  });

  it('refuses a chunked body with 413 as it reaches one byte past VIDEO_MAX, asking nothing', async () => {
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    calls = [];
    const piece = Buffer.alloc(1024 * 1024, 0x2a);
    const chunk = (bytes: Buffer) => Buffer.concat([Buffer.from(`${bytes.length.toString(16)}\r\n`), bytes, Buffer.from('\r\n')]);
    const body = [...Array.from({ length: VIDEO_MAX / piece.length }, () => chunk(piece)), chunk(Buffer.alloc(1, 0x2a)), Buffer.from('0\r\n\r\n')];
    const answer = await exchangeBytes(port, Buffer.concat([Buffer.from(`${headers(port, browser.credential, ['Transfer-Encoding: chunked'])}\r\n\r\n`), ...body]));
    expect(answer.status).toBe(413);
    expect(calls.filter((call) => call !== 'service')).toEqual([]);
    expect(staged).toEqual([]);
    expect(unreleased()).toBe(0);
  });

  it('answers a second of the browser’s 429 busy while the first is read, takes another browser’s, and takes a third once the first is answered', async () => {
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const other = await paired(made, port);
    const body = Buffer.alloc(1000, 0x2a);
    const first = await opened(port, headers(port, browser.credential, [`Content-Length: ${body.length}`]));
    first.write(body.subarray(0, 10));
    await until(() => holds.some((hold) => hold.reason === 'the task board: boardStage'), 'the first staging admitted');
    const second = await boardStage(port, body, [ORIGIN(port), bearer(browser.credential)]);
    expect(second.status).toBe(429);
    expect(jsonOf(second)).toEqual({ why: 'busy' });
    expect((await boardStage(port, body, [ORIGIN(port), bearer(other.credential)])).status).toBe(200); // one a browser
    first.write(body.subarray(10));
    expect((await first.answer).status).toBe(200);
    expect((await boardStage(port, body, [ORIGIN(port), bearer(browser.credential)])).status).toBe(200);
    expect(staged).toHaveLength(3);
    expect(unreleased()).toBe(0);
  });

  it('holds a second busy while the first’s service is still staging, not only while its body comes', async () => {
    let letGo!: () => void;
    stagingGate = new Promise<void>((done) => (letGo = done));
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const body = Buffer.alloc(100, 0x2a);
    const first = boardStage(port, body, [ORIGIN(port), bearer(browser.credential)]);
    await until(() => calls.includes('stage'), 'the first handed to the service');
    expect((await boardStage(port, body, [ORIGIN(port), bearer(browser.credential)])).status).toBe(429);
    letGo();
    expect((await first).status).toBe(200);
  });

  it('refuses with 401 a staging whose browser was unpaired while its body came, or before the command started, and starts nothing', async () => {
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const body = Buffer.alloc(100, 0x2a);
    const coming = await opened(port, headers(port, browser.credential, [`Content-Length: ${body.length}`]));
    coming.write(body.subarray(0, 10));
    await until(() => holds.some((hold) => hold.reason === 'the task board: boardStage'), 'the staging admitted');
    await made.unpair(browser.id);
    coming.write(body.subarray(10));
    expect((await coming.answer).status).toBe(401);
    expect(calls).not.toContain('stage');
    let letGo!: () => void;
    stagingGate = new Promise<void>((done) => (letGo = done));
    const again = await paired(made, port);
    const waiting = boardStage(port, body, [ORIGIN(port), bearer(again.credential)]);
    await until(() => calls.includes('stage'), 'the staging handed to the service');
    await made.unpair(again.id);
    letGo();
    expect((await waiting).status).toBe(401);
    expect(calls).not.toContain('stage command');
    expect(unreleased()).toBe(0);
  });

  it('holds to the checks: no Origin or another’s 403, no credential 401, the board off 404, asking nothing', async () => {
    const made = page({}, { MAWS_TASK_BOARD: '0' });
    const port = await listening(made);
    const browser = await paired(made, port);
    calls = [];
    const body = Buffer.alloc(10, 0x2a);
    expect((await boardStage(port, body, [bearer(browser.credential)])).status).toBe(403);
    expect((await boardStage(port, body, [['Origin', `http://localhost:${port}`], bearer(browser.credential)])).status).toBe(403);
    expect((await boardStage(port, body, [ORIGIN(port)])).status).toBe(401);
    expect((await boardStage(port, body, [ORIGIN(port), bearer(browser.credential)])).status).toBe(404);
    expect(calls).toEqual([]);
  });
});

// B9's linked route (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, M2's Proves; the holder's J9):
// a linked copy's bytes, always `application/octet-stream` and an attachment, whatever they are and whatever the request
// accepts; only where a task the board lists names the copy, from a read that gives linked copies; capped at its kind's
// bound.
describe('a linked copy’s read (J9)', () => {
  const ID = 'ab'.repeat(32);
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 7)]);
  const COPIES: [string, LinkedKind, Buffer][] = [
    ['an HTML document', 'text/plain', Buffer.from('<!doctype html><script>alert(1)</script>')],
    ['an SVG', 'text/plain', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['a PNG', 'image/png', PNG],
    ['a text', 'text/plain', Buffer.from('a log line\n')],
    ['bytes of no kind', 'application/octet-stream', Buffer.from([0, 1, 2, 0xff])],
  ];
  // A task of the pin's list, with what a test gives it of linked copies (on itself, or on its first comment)
  const pinned = BoardSnapshotSchema.parse(JSON.parse(readFileSync(resolve(__dirname, '../../../test/fixtures/task-board/set/examples/list.json'), 'utf8')));
  const record = (id: string) => ({ path: 'docs/report.md', id, kind: 'text/plain' as const, bytes: 1, at: '2026-12-06T14:02:00.000Z' });
  const withLinks = (ids: string[], onComment = false): BoardTask => {
    const task = pinned.tasks.find((entry) => entry.comments.length > 0)!;
    const links = ids.map(record);
    return onComment ? { ...task, links: [], comments: task.comments.map((comment, i) => (i === 0 ? { ...comment, links } : comment)) } : { ...task, links };
  };
  const naming = (tasks: BoardTask[], over: { set?: number; links?: true } = { set: SET_LINKS, links: true }): BoardRead => ({ ok: true, board: { v: 1, seq: 4, tasks, ...(over.set !== undefined && { set: over.set }) }, ...(over.links !== undefined && { links: over.links }) });
  const linkedRead = (port: number, id: string, headers: [string, string][]) => request(port, 'GET', `/api/tasks/links/${id}`, [HOST(port), ...headers]);

  it('answers the bytes as an attachment of application/octet-stream, whatever they are and whatever the request’s Accept, never stored', async () => {
    const ids = COPIES.map((_, i) => String(i).repeat(64));
    for (const [i, [, kind, bytes]] of COPIES.entries()) linkedHeld.set(ids[i]!, { kind, bytes });
    openRead = naming([withLinks(ids)]);
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    for (const [i, [name]] of COPIES.entries()) {
      for (const accept of [[], [['Accept', 'text/html']], [['Accept', 'image/svg+xml']]] as [string, string][][]) {
        const answer = await linkedRead(port, ids[i]!, [bearer(browser.credential), ...accept]);
        expect(answer.status, name).toBe(200);
        expect(answer.headers['content-type'], name).toEqual(['application/octet-stream']);
        expect(answer.headers['content-disposition'], name).toEqual(['attachment']);
        expect(answer.headers['cache-control'], name).toEqual(['no-store']);
        expect(answer.headers['content-length'], name).toEqual([String(COPIES[i]![2].length)]);
        expect(answer.body.equals(COPIES[i]![2]), name).toBe(true);
      }
    }
    expect(unreleased()).toBe(0);
  });

  it('writes a copy of several pages page by page, each asked once the last was taken', async () => {
    const big = Buffer.alloc(ATTACHED_PAGE_BYTES * 2 + 12_345);
    for (let i = 0; i < big.length; i += 1) big[i] = (i * 31) & 0xff;
    linkedHeld.set(ID, { kind: 'application/octet-stream', bytes: big });
    closedRead = naming([withLinks([ID], true)]); // named by a closed task's comment
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const answer = await linkedRead(port, ID, [bearer(browser.credential)]);
    expect(answer.status).toBe(200);
    expect(answer.body.equals(big)).toBe(true);
    expect(linkedPages.map(({ offset, length }) => [offset, length])).toEqual([[0, ATTACHED_PAGE_BYTES], [ATTACHED_PAGE_BYTES, ATTACHED_PAGE_BYTES], [ATTACHED_PAGE_BYTES * 2, 12_345]]);
    expect(unreleased()).toBe(0);
  });

  it('is 404 for a copy no listed task names, though the service holds it, and for one the service calls gone; 503 for one it could not read', async () => {
    linkedHeld.set(ID, { kind: 'text/plain', bytes: Buffer.from('kept for its day') });
    openRead = naming([withLinks(['cd'.repeat(32)])]);
    closedRead = naming([withLinks(['ef'.repeat(32)], true)]);
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const unnamed = await linkedRead(port, ID, [bearer(browser.credential)]);
    expect(unnamed.status).toBe(404);
    expect(unnamed.headers['content-type']).toEqual(['text/plain; charset=utf-8']);
    expect(linkedPages).toEqual([]); // the naming is read first
    expect((await linkedRead(port, 'cd'.repeat(32), [bearer(browser.credential)])).status).toBe(404); // named, but gone
    openRead = naming([withLinks(['f'.repeat(64)])]);
    const failed = await linkedRead(port, 'f'.repeat(64), [bearer(browser.credential)]);
    expect(failed.status).toBe(503);
    expect(jsonOf(failed)).toEqual({ why: 'failed' });
  });

  it('is 404 for a copy named only by a read that gives no linked copies: a set under SET_LINKS, or no word of the service', async () => {
    linkedHeld.set(ID, { kind: 'text/plain', bytes: Buffer.from('a report') });
    closedRead = naming([]); // the closed tasks answered too, so the absence is confirmed
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    for (const over of [{ set: SET_LINKS - 1, links: true as const }, { links: true as const }, { set: SET_LINKS }]) {
      openRead = naming([withLinks([ID])], over);
      expect((await linkedRead(port, ID, [bearer(browser.credential)])).status, JSON.stringify(over)).toBe(404);
    }
    expect(linkedPages).toEqual([]);
    openRead = naming([withLinks([ID])]);
    expect((await linkedRead(port, ID, [bearer(browser.credential)])).status).toBe(200);
  });

  it('is 503 when neither the open tasks nor the closed ones could be read', async () => {
    linkedHeld.set(ID, { kind: 'text/plain', bytes: Buffer.from('a report') });
    openRead = { ok: false, why: 'failed', detail: 'sminos did not answer in time.' };
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const answer = await linkedRead(port, ID, [bearer(browser.credential)]);
    expect([answer.status, jsonOf(answer)]).toEqual([503, { why: 'failed' }]);
    expect(linkedPages).toEqual([]);
  });

  it('is 503, not 404, when one list could not be read and the other does not name the copy; served where the other names it', async () => {
    linkedHeld.set(ID, { kind: 'text/plain', bytes: Buffer.from('a report') });
    const failed: BoardRead = { ok: false, why: 'failed', detail: 'sminos did not answer in time.' };
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    for (const [open, closed] of [[failed, naming([withLinks(['cd'.repeat(32)])])], [naming([]), failed]] as [BoardRead, BoardRead][]) {
      openRead = open;
      closedRead = closed;
      const answer = await linkedRead(port, ID, [bearer(browser.credential)]);
      expect([answer.status, jsonOf(answer)]).toEqual([503, { why: 'failed' }]); // an absence not confirmed is no `gone`
    }
    expect(linkedPages).toEqual([]);
    openRead = failed;
    closedRead = naming([withLinks([ID], true)]);
    const served = await linkedRead(port, ID, [bearer(browser.credential)]);
    expect([served.status, served.body.toString()]).toEqual([200, 'a report']);
  });

  it('answers an empty copy, a text of no bytes, with its length 0 and the response ended', async () => {
    linkedHeld.set(ID, { kind: 'text/plain', bytes: Buffer.alloc(0) });
    openRead = naming([withLinks([ID])]);
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    const answer = await linkedRead(port, ID, [bearer(browser.credential)]);
    expect(answer.status).toBe(200);
    expect(answer.headers['content-length']).toEqual(['0']);
    expect(answer.headers['content-type']).toEqual(['application/octet-stream']);
    expect(answer.body.length).toBe(0);
    expect(linkedPages.map(({ offset }) => offset)).toEqual([0]);
    expect(unreleased()).toBe(0);
  });

  it('is 404 for a copy whose size passes its kind’s bound, no byte of it written', async () => {
    linkedHeld.set(ID, { kind: 'text/plain', bytes: Buffer.from('x'), size: LINKED_MAX + 1 });
    linkedHeld.set('cd'.repeat(32), { kind: 'video/mp4', bytes: Buffer.from('x'), size: VIDEO_MAX + 1 });
    openRead = naming([withLinks([ID, 'cd'.repeat(32)])]);
    const made = page();
    const port = await listening(made);
    const browser = await paired(made, port);
    for (const id of [ID, 'cd'.repeat(32)]) {
      const answer = await linkedRead(port, id, [bearer(browser.credential)]);
      expect(answer.status, id).toBe(404);
      expect(answer.headers['content-type'], id).toEqual(['text/plain; charset=utf-8']);
    }
  });

  it('holds to the checks: no credential 401, another’s Origin 403, another method 405, an id of no copy’s form 404, the board off 404, asking nothing', async () => {
    linkedHeld.set(ID, { kind: 'text/plain', bytes: Buffer.from('a report') });
    openRead = naming([withLinks([ID])]);
    const on = page();
    const port = await listening(on);
    const browser = await paired(on, port);
    calls = [];
    expect((await linkedRead(port, ID, [])).status).toBe(401);
    expect((await linkedRead(port, ID, [bearer('Q'.repeat(43))])).status).toBe(401);
    expect((await linkedRead(port, ID, [['Origin', `http://localhost:${port}`], bearer(browser.credential)])).status).toBe(403);
    expect((await request(port, 'POST', `/api/tasks/links/${ID}`, [HOST(port), ORIGIN(port), bearer(browser.credential)], 'x')).status).toBe(405);
    for (const id of [ID.toUpperCase(), ID.slice(2), `${ID}.linked`]) expect((await linkedRead(port, id, [bearer(browser.credential)])).status, id).toBe(404);
    expect(calls).toEqual([]);
    await on.stop();
    const off = page({}, { MAWS_TASK_BOARD: '0' });
    const offPort = await listening(off);
    const offBrowser = await paired(off, offPort);
    expect((await linkedRead(offPort, ID, [bearer(offBrowser.credential)])).status).toBe(404);
    expect((await linkedRead(offPort, ID, [bearer('Q'.repeat(43))])).status).toBe(401); // the credential first
    expect(calls).toEqual([]);
  });
});
