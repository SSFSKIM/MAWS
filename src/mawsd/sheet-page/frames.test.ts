// The frame host (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §33, Y25, M3's
// Proves; the question sheet's holder's J2): the Host decides before the path; a ticket is minted by a paired browser on
// the page's host and answers its document on the frame host alone, with FRAME_HEADERS, written out here and not read
// from the code under test; it goes with its browser's unpair, and the 65th of a browser drops its first. Over
// `createSheetPage` with no sheets and, where it matters, the board off: the frame host is the page server's.
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HOST, JSON_BODY, ORIGIN, bearer, jsonOf, request, type Answer } from '../../../test/support/sheet-page-client';
import { admit, frameRouteOf, hostOf } from './checks';
import { createFrames, FRAME_TICKETS_MAX, type Frames } from './frames';
import { createPairing } from './pairing';
import { SHEET_PAGE_TIMING } from './timing';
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
  it('names the host by the one Host header, case folded', () => {
    expect(hostOf(['Host', `sheet.localhost:${PORT}`], PORT)).toBe('page');
    expect(hostOf(['Host', `Sealed-Frame.LOCALHOST:${PORT}`], PORT)).toBe('frame');
    for (const headers of [[], ['Host', `sealed-frame.localhost:${PORT + 1}`], ['Host', 'sealed-frame.localhost'], ['Host', `x.sealed-frame.localhost:${PORT}`], ['Host', `sealed-frame.localhost:${PORT}`, 'Host', `sealed-frame.localhost:${PORT}`]]) expect(hostOf(headers, PORT), JSON.stringify(headers)).toBeNull();
  });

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

  it('never routes a ticket’s path to the document under the page’s Host', () => {
    expect(asked('GET', `/${TICKET}`, [HOST(PORT)])).toEqual({ route: { kind: 'file', path: `/${TICKET}` }, credential: null }); // a path of the bundle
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
let clock: number; // the page server's clock, which its pairing reads

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-frames-'));
  mkdirSync(join(scratch, 'mawsd'));
  pages = [];
  clock = Date.parse('2026-12-03T10:00:00.000Z');
});
afterEach(async () => {
  await Promise.all(pages.map((made) => made.stop()));
  rmSync(scratch, { recursive: true, force: true });
});

async function served(board: '0' | '1' = '0'): Promise<{ made: SheetPage; port: number }> {
  const made = createSheetPage({
    kind: 'private',
    profileDir: scratch,
    dir: join(scratch, 'mawsd'),
    defaultProfile: false,
    env: { MAWS_SHEET_PAGE: '1', MAWS_SHEET_PORT: '0', SMINOS_HOME: join(scratch, 'sminos'), MAWS_TASK_BOARD: board },
    shell: async () => ({}),
    bundleDir: FIXTURE,
    sheets: NO_SHEETS,
    board: NO_BOARD,
    discovery: async () => {},
    onEvent: () => () => {},
    hold: () => () => {},
    log: () => {},
    now: () => clock,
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
const framed = (port: number, ticket: string, host: [string, string] = FRAME(port)) => request(port, 'GET', `/${ticket}`, [host], '', false);
// The headers of an answer in the order they came on the wire (parse() keeps it), less those Node adds of its own
const ownHeaders = (answer: Answer): [string, string][] => Object.entries(answer.headers).flatMap(([name, values]) => values.map((value): [string, string] => [name, value])).filter(([name]) => !NODE_OWN.has(name));

describe('the frame host, served', () => {
  it('answers a ticket its document byte for byte with exactly the frame’s headers, the policy first, twice alike; with the board off', async () => {
    const { made, port } = await served('0');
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

  it('answers the mint as JSON under the standing headers, never stored', async () => {
    const { made, port } = await served();
    const browser = await paired(made, port);
    const answer = await mint(port, browser.credential, '<p>x</p>'); // `request` holds every answer it reads to the standing headers
    expect(answer.headers['content-type']).toEqual(['application/json; charset=utf-8']);
    expect(answer.headers['cache-control']).toEqual(['no-store']);
  });

  it('answers 404 for an unknown ticket, any other path and any other method under the frame host’s Host', async () => {
    const { made, port } = await served();
    const browser = await paired(made, port);
    const ticket = ticketOf(await mint(port, browser.credential, '<p>x</p>'), port);
    expect((await framed(port, 'U'.repeat(43))).status).toBe(404);
    for (const target of ['/', '/api/tasks', '/api/pair', '/live', '/tasks', '/index.html', `/api/sheets/5eed0000-0000-4000-8000-000000000045/body?video=${'a'.repeat(64)}`]) expect((await request(port, 'GET', target, [FRAME(port)])).status, target).toBe(404);
    for (const method of ['POST', 'PUT', 'DELETE']) expect((await request(port, method, `/${ticket}`, [FRAME(port)])).status, method).toBe(404);
  });

  it('never answers a ticket’s document under the page’s Host', async () => {
    const { made, port } = await served();
    const browser = await paired(made, port);
    const ticket = ticketOf(await mint(port, browser.credential, '<p>the document</p>'), port);
    const answer = await request(port, 'GET', `/${ticket}`, [HOST(port)]); // held to the standing headers
    expect(answer.status).toBe(404);
    expect(answer.body.toString()).not.toContain('the document');
  });

  it('refuses a mint with no credential or an unknown one, and another’s Origin, minting nothing', async () => {
    const { made, port } = await served();
    const browser = await paired(made, port);
    expect((await request(port, 'POST', '/api/frames', [HOST(port), ORIGIN(port)], '<p>x</p>')).status).toBe(401);
    expect((await mint(port, 'Q'.repeat(43), '<p>x</p>')).status).toBe(401);
    expect((await request(port, 'POST', '/api/frames', [HOST(port), ['Origin', `http://sealed-frame.localhost:${port}`], bearer(browser.credential)], '<p>x</p>')).status).toBe(403);
  });

  it('refuses a document one byte past 256 KiB with 413 and mints nothing; one of exactly 256 KiB is minted', async () => {
    const { made, port } = await served();
    const browser = await paired(made, port);
    const past = await mint(port, browser.credential, Buffer.alloc(256 * 1024 + 1, 0x61));
    expect(past.status).toBe(413);
    const whole = Buffer.alloc(256 * 1024, 0x62);
    const ticket = ticketOf(await mint(port, browser.credential, whole), port);
    expect((await framed(port, ticket)).body.equals(whole)).toBe(true);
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

  it(`drops a browser’s first ticket at its ${FRAME_TICKETS_MAX + 1}th, and no other browser’s`, async () => {
    expect(FRAME_TICKETS_MAX).toBe(64);
    const { made, port } = await served();
    const browser = await paired(made, port);
    const other = await paired(made, port);
    const others = ticketOf(await mint(port, other.credential, '<p>other</p>'), port);
    const tickets: string[] = [];
    for (let i = 0; i < 65; i += 1) tickets.push(ticketOf(await mint(port, browser.credential, `<p>${i}</p>`), port));
    expect((await framed(port, tickets[0]!)).status).toBe(404);
    for (const ticket of [tickets[1]!, tickets[64]!, others]) expect((await framed(port, ticket)).status).toBe(200);
    expect(new Set(tickets).size).toBe(65);
  });

  it('never counts a ticket’s load as the browser’s use: the browsers’ file is not written, and the pairing still ends 90 days after its last use', async () => {
    const { made, port } = await served();
    const browser = await paired(made, port);
    const ticket = ticketOf(await mint(port, browser.credential, '<p>x</p>'), port);
    const browsers = join(scratch, 'mawsd', 'sheet-page.json');
    const before = readFileSync(browsers, 'utf8');
    clock += 2 * 3_600_000; // past the grain at which a use writes the last seen time
    expect((await framed(port, ticket)).status).toBe(200);
    expect(readFileSync(browsers, 'utf8')).toBe(before);
    clock += 90 * 24 * 3_600_000 - 2 * 3_600_000 - 60_000; // a minute short of 90 days since the pairing's last use
    expect((await framed(port, ticket)).status).toBe(200);
    clock += 2 * 60_000; // past it, with only tickets loaded meanwhile
    expect((await framed(port, ticket)).status).toBe(404);
    expect(readFileSync(browsers, 'utf8')).toBe(before);
  });
});

// The ticket table alone (frames.ts), over stand-ins for its deps: what a test of the server cannot see from outside,
// since a dropped ticket and a refused one both answer 404
describe('the ticket table', () => {
  type Seen = { json: unknown[]; refused: number[]; served: number };
  function table(paired: (browser: string) => boolean = () => true): { frames: Frames; seen: Seen; body: (bytes: Buffer | 'aborted') => void; mint(browser: string): Promise<string | null>; serve(ticket: string): 'served' | number } {
    const seen: Seen = { json: [], refused: [], served: 0 };
    let arrive!: (bytes: Buffer | 'aborted') => void;
    const frames = createFrames({
      port: () => PORT,
      readBody: () => new Promise((done) => (arrive = done)),
      json: (_res, _status, value) => void seen.json.push(value),
      refuse: (_res, refused) => void seen.refused.push(refused.status),
      hold: () => () => {},
      paired, // by default every browser stays paired: only the table decides
    });
    const res = { writeHead: () => res, write: () => true, end: () => void (seen.served += 1), once: () => res, destroyed: false, writableEnded: false } as unknown as ServerResponse;
    return {
      frames,
      seen,
      body: (bytes) => arrive(bytes),
      async mint(browser) {
        const answered = seen.json.length;
        const minting = frames.mint({} as IncomingMessage, res, browser, () => true);
        arrive(Buffer.from('<p>x</p>'));
        await minting;
        if (seen.json.length === answered) return null; // refused: no address
        return new URL((seen.json.at(-1) as { url: string }).url).pathname.slice(1);
      },
      serve(ticket) {
        const [served, refused] = [seen.served, seen.refused.length];
        frames.serve(res, ticket);
        return seen.served > served ? 'served' : seen.refused.length > refused ? seen.refused.at(-1)! : 0;
      },
    };
  }

  it('drops a browser’s tickets when it is forgotten (its unpair), and no other browser’s', async () => {
    const at = table();
    const gone = (await at.mint('aaaaaaaa'))!;
    const kept = (await at.mint('bbbbbbbb'))!;
    expect([at.serve(gone), at.serve(kept)]).toEqual(['served', 'served']);
    at.frames.forget('aaaaaaaa');
    expect([at.serve(gone), at.serve(kept)]).toEqual([404, 'served']);
  });

  it('drops an idle browser’s tickets at the next mint or serve of any browser, by the pairing’s own clock', async () => {
    const start = Date.parse('2026-12-03T10:00:00.000Z');
    let now = start;
    const pairing = createPairing({ file: join(scratch, 'mawsd', 'sheet-page.json'), now: () => now, random: randomBytes, log: () => {}, timing: SHEET_PAGE_TIMING });
    const pair = (at: number) => {
      now = at;
      const answer = pairing.exchange(pairing.mint().code, 'Mozilla/5.0 (Macintosh)');
      if (!answer.ok) throw new Error(answer.why);
      return answer.id;
    };
    const IDLE = SHEET_PAGE_TIMING.credentialIdleMs;
    const [first, second, third] = [pair(start), pair(start + 60_000), pair(start + 120_000)]; // each idle a minute after the last
    const asked: string[] = []; // the browsers the table asked the pairing about, in order
    const at = table((browser) => (asked.push(browser), pairing.valid(browser)));
    const tickets = { first: (await at.mint(first))!, second: (await at.mint(second))!, third: (await at.mint(third))! };

    // the first gone idle: the next mint, another browser's, asks after every browser the table holds and drops the first
    now = start + IDLE + 10_000;
    asked.length = 0;
    expect(await at.mint(second)).not.toBeNull();
    expect(asked.toSorted()).toEqual([first, second, third].toSorted());
    asked.length = 0;
    expect(at.serve(tickets.third)).toBe('served');
    expect(asked.toSorted()).toEqual([second, third].toSorted()); // the first is no longer held

    // the second gone idle: the next serve drops it the same way
    now = start + 60_000 + IDLE + 10_000;
    asked.length = 0;
    expect(at.serve(tickets.third)).toBe('served');
    expect(asked.toSorted()).toEqual([second, third].toSorted());
    asked.length = 0;
    expect(at.serve(tickets.third)).toBe('served');
    expect(asked).toEqual([third]);
    expect([at.serve(tickets.first), at.serve(tickets.second)]).toEqual([404, 404]);
  });

  it('stores nothing after its stop: a mint whose body was still coming is refused 503, and every earlier ticket is gone', async () => {
    const at = table();
    const earlier = (await at.mint('aaaaaaaa'))!;
    const minting = at.frames.mint({} as IncomingMessage, {} as ServerResponse, 'aaaaaaaa', () => true);
    at.frames.stop(); // while its body is still coming
    at.body(Buffer.from('<p>late</p>'));
    await minting;
    expect(at.seen.refused.at(-1)).toBe(503);
    expect(at.seen.json).toHaveLength(1); // the earlier mint's answer alone: no address for the late one
    expect(at.serve(earlier)).toBe(404);
    expect(await at.mint('aaaaaaaa')).toBeNull(); // and nothing minted after the stop either
    expect(at.seen.refused.at(-1)).toBe(503);
  });
});
