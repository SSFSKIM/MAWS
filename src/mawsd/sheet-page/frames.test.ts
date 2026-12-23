// The frame host (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §33, Y25, M3's
// Proves; the question sheet's holder's J2): the Host decides before the path; a ticket is minted by a paired browser on
// the page's host and answers its document on the frame host alone, with FRAME_HEADERS, written out here and not read
// from the code under test; it goes with its browser's unpair. Over `createSheetPage` with no sheets
// and the board off: the frame host is the page server's.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HOST, JSON_BODY, ORIGIN, bearer, jsonOf, request, type Answer } from '../../../test/support/sheet-page-client';
import { admit, frameRouteOf } from './checks';
import { NO_BOARD } from './board-access';
import { createSheetPage, type SheetPage } from './serve';
import { NO_SHEETS } from './sheets';

const FIXTURE = resolve(__dirname, '../../../test/fixtures/sheet-page/bundle');
const PORT = 47599;
const TICKET = 'T'.repeat(43);
const FRAME = (port: number): [string, string] => ['Host', `sealed-frame.localhost:${port}`];
const asked = (method: string, target: string, headers: string[][], upgrade = false) => admit({ method, target, rawHeaders: headers.flat(), upgrade }, PORT);

// The frame's headers as §33 writes them, the policy first
const FRAME_HEADERS = (port: number): [string, string][] => [
  ['content-security-policy', `sandbox allow-scripts; default-src https: wss: data: blob: 'unsafe-inline' 'unsafe-eval'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors http://sheet.localhost:${port}`],
  ['content-type', 'text/html; charset=utf-8'],
  ['x-content-type-options', 'nosniff'],
  ['referrer-policy', 'no-referrer'],
  ['cache-control', 'no-store'],
];
const NODE_OWN = new Set(['date', 'connection', 'keep-alive', 'content-length', 'transfer-encoding']);

describe('the frame host’s checks', () => {
  it('routes a ticket’s GET alone, with no Origin read and no credential, and answers anything else there 404', () => {
    expect(asked('GET', `/${TICKET}`, [FRAME(PORT)])).toEqual({ route: { kind: 'frame', ticket: TICKET }, credential: null });
    expect(asked('GET', `/${TICKET}`, [FRAME(PORT), ['Origin', 'null']])).toEqual({ route: { kind: 'frame', ticket: TICKET }, credential: null });
    // the sheet's body route among them, a video's name (C9, Track V) as a reference's
    const body = '/api/sheets/5eed0000-0000-4000-8000-000000000045/body';
    for (const target of ['/', '/api/tasks', '/api/pair', '/api/frames', '/live', '/tasks', '/s/x', '/index.html', `${body}?ref=${'a'.repeat(64)}`, `${body}?video=${'a'.repeat(64)}`, `/${TICKET}/`, `/${TICKET.slice(1)}`, `/${TICKET}x`, `//${TICKET}`, '*']) expect(asked('GET', target, [FRAME(PORT)]), target).toMatchObject({ status: 404 });
    for (const method of ['POST', 'HEAD', 'PUT', 'OPTIONS', 'DELETE']) expect(asked(method, `/${TICKET}`, [FRAME(PORT)]), method).toMatchObject({ status: 404 });
    expect(asked('POST', '/api/pair', [FRAME(PORT), ['Origin', `http://sealed-frame.localhost:${PORT}`]])).toMatchObject({ status: 404 });
    expect(asked('GET', '/live', [FRAME(PORT), ['Origin', `http://sheet.localhost:${PORT}`]], true)).toMatchObject({ status: 404 });
    expect(frameRouteOf('GET', `/${TICKET}?seen=1`)).toEqual({ kind: 'frame', ticket: TICKET });
  });

  it('mints on the page’s Host alone: the page’s Origin, then the credential', () => {
    const credential = ['Authorization', `Bearer ${'A'.repeat(43)}`];
    expect(asked('POST', '/api/frames', [HOST(PORT), ORIGIN(PORT), credential])).toEqual({ route: { kind: 'frameMint' }, credential: 'A'.repeat(43) });
    for (const origin of [[], ['Origin', 'null'], ['Origin', `http://sealed-frame.localhost:${PORT}`], ['Origin', `http://localhost:${PORT}`]]) expect(asked('POST', '/api/frames', [HOST(PORT), origin, credential]), JSON.stringify(origin)).toMatchObject({ status: 403 });
    expect(asked('POST', '/api/frames', [HOST(PORT), ORIGIN(PORT)])).toMatchObject({ status: 401 });
    expect(asked('GET', '/api/frames', [HOST(PORT), credential])).toMatchObject({ status: 405 });
    expect(asked('POST', '/api/frames/x', [HOST(PORT), ORIGIN(PORT), credential])).toMatchObject({ status: 404 });
  });
});

let scratch: string;
let pages: SheetPage[];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-frames-'));
  mkdirSync(join(scratch, 'mawsd'));
  pages = [];
});
afterEach(async () => {
  await Promise.all(pages.map((made) => made.stop()));
  rmSync(scratch, { recursive: true, force: true });
});

async function served(): Promise<{ made: SheetPage; port: number }> {
  const made = createSheetPage({
    kind: 'private',
    profileDir: scratch,
    dir: join(scratch, 'mawsd'),
    defaultProfile: false,
    env: { MAWS_SHEET_PAGE: '1', MAWS_SHEET_PORT: '0', SMINOS_HOME: join(scratch, 'sminos'), MAWS_TASK_BOARD: '0' },
    shell: async () => ({}),
    bundleDir: FIXTURE,
    sheets: NO_SHEETS,
    board: NO_BOARD,
    discovery: async () => {},
    onEvent: () => () => {},
    hold: () => () => {},
    log: () => {},
    timing: { heartbeatMs: 40 },
  });
  pages.push(made);
  made.start();
  for (const end = Date.now() + 3_000; made.status().state !== 'listening'; await new Promise((done) => setTimeout(done, 10))) if (Date.now() > end) throw new Error('not listening');
  return { made, port: Number(new URL(made.status().url!).port) };
}

async function paired(made: SheetPage, port: number): Promise<{ id: string; credential: string }> {
  const answer = await made.pair();
  if (!answer.ok) throw new Error(answer.why);
  return jsonOf(await request(port, 'POST', '/api/pair', [HOST(port), ORIGIN(port), JSON_BODY], JSON.stringify({ code: answer.code }))) as { id: string; credential: string };
}

const mint = (port: number, credential: string, document: string | Buffer) => request(port, 'POST', '/api/frames', [HOST(port), ORIGIN(port), bearer(credential), ['Content-Type', 'text/html']], document);
const ticketOf = (answer: Answer, port: number): string => {
  expect(answer.status).toBe(200);
  const { url } = jsonOf(answer) as { url: string };
  expect(url).toMatch(new RegExp(`^http://sealed-frame\\.localhost:${port}/[A-Za-z0-9_-]{43}$`));
  return new URL(url).pathname.slice(1);
};
// A ticket's answer, its headers not held to the page's standing ones
const framed = (port: number, ticket: string) => request(port, 'GET', `/${ticket}`, [FRAME(port)], '', false);
// The headers of an answer in the order they came on the wire (parse() keeps it), less those Node adds of its own
const ownHeaders = (answer: Answer): [string, string][] => Object.entries(answer.headers).flatMap(([name, values]) => values.map((value): [string, string] => [name, value])).filter(([name]) => !NODE_OWN.has(name));

describe('the frame host, served', () => {
  it('answers a ticket its document byte for byte with exactly the frame’s headers, the policy first, twice alike; with the board off', async () => {
    const { made, port } = await served();
    const browser = await paired(made, port);
    const document = Buffer.from('<!doctype html><p>café <b>frame</b></p>\n', 'utf8');
    const ticket = ticketOf(await mint(port, browser.credential, document), port);
    for (let i = 0; i < 2; i += 1) {
      const answer = await framed(port, ticket);
      expect(answer.status).toBe(200);
      expect(answer.body.equals(document)).toBe(true);
      expect(ownHeaders(answer)).toEqual(FRAME_HEADERS(port));
      expect(answer.headers['x-frame-options']).toBeUndefined();
    }
  });

  it('never answers a ticket’s document under the page’s Host', async () => {
    const { made, port } = await served();
    const browser = await paired(made, port);
    const ticket = ticketOf(await mint(port, browser.credential, '<p>the document</p>'), port);
    const answer = await request(port, 'GET', `/${ticket}`, [HOST(port)]); // held to the standing headers
    expect(answer.status).toBe(404);
    expect(answer.body.toString()).not.toContain('the document');
  });

  it('answers 404 for a ticket once the browser that minted it is unpaired, and keeps another browser’s', async () => {
    const { made, port } = await served();
    const first = await paired(made, port);
    const second = await paired(made, port);
    const gone = ticketOf(await mint(port, first.credential, '<p>first</p>'), port);
    const kept = ticketOf(await mint(port, second.credential, '<p>second</p>'), port);
    expect(await made.unpair(first.id)).toMatchObject({ removed: 1 });
    expect((await framed(port, gone)).status).toBe(404);
    expect((await framed(port, kept)).status).toBe(200);
  });
});
