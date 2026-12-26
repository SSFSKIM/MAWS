// The three checks, request by request (docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md, §L; M1's
// decisions): §L's table row by row, each row as the request that passes and the requests that are refused, so the
// document's table and the code cannot drift without a test moving. Pure: a request's method, target and raw headers in.
import { describe, expect, it } from 'vitest';
import { admit, routeOf, type Asked } from './checks';

const PORT = 47591;
const HOST = `sheet.localhost:${PORT}`;
const ORIGIN = `http://sheet.localhost:${PORT}`;
const CREDENTIAL = 'A'.repeat(43);
const SESSION = '5eed0000-0000-4000-8000-000000000019';

const ask = (method: string, target: string, headers: [string, string][] = [], upgrade = false): Asked => ({ method, target, rawHeaders: headers.flat(), upgrade });
const host = (value = HOST): [string, string] => ['Host', value];
const origin = (value = ORIGIN): [string, string] => ['Origin', value];
const bearer = (value = CREDENTIAL): [string, string] => ['Authorization', `Bearer ${value}`];
const status = (verdict: ReturnType<typeof admit>) => ('status' in verdict ? verdict.status : 200);

// Every Host the page refuses (M1's Proves, "another Host")
const FOREIGN_HOSTS: [string, string][][] = [
  [host(`127.0.0.1:${PORT}`)],
  [host(`localhost:${PORT}`)],
  [host(`[::1]:${PORT}`)],
  [host(`rebound.example:${PORT}`)],
  [host('sheet.localhost')],
  [host(`sheet.localhost:${PORT + 1}`)],
  [host(`sheet.localhost.:${PORT}`)],
  [host(), host(`rebound.example:${PORT}`)],
  [host(`rebound.example:${PORT}`), host()],
  [],
];
// Every Origin a write refuses (M1's Proves, "the exchange is a write")
const FOREIGN_ORIGINS: [string, string][][] = [
  [origin(`http://localhost:${PORT}`)],
  [origin(`http://sheet.localhost:${PORT + 1}`)],
  [origin(`https://sheet.localhost:${PORT}`)],
  [origin('null')],
  [origin(), origin(`http://localhost:${PORT}`)],
];

describe('routeOf', () => {
  it('reads the sheet’s four routes (M3), a body by any of its four names, the session decoded once and passed on as the path gave it', () => {
    expect(routeOf('GET', `/api/sheets/${SESSION}`)).toEqual({ kind: 'read', session: SESSION });
    expect(routeOf('POST', `/api/sheets/${SESSION}/put`)).toEqual({ kind: 'put', session: SESSION });
    expect(routeOf('POST', `/api/sheets/${SESSION}/uploads`)).toEqual({ kind: 'upload', session: SESSION });
    expect(routeOf('GET', `/api/sheets/${SESSION}/body?ref=${'a'.repeat(64)}`)).toEqual({ kind: 'body', session: SESSION, of: { ref: 'a'.repeat(64) } });
    expect(routeOf('GET', `/api/sheets/${SESSION}/body?text=${'b'.repeat(64)}`)).toEqual({ kind: 'body', session: SESSION, of: { text: 'b'.repeat(64) } });
    expect(routeOf('GET', `/api/sheets/${SESSION}/body?upload=maws-1.png`)).toEqual({ kind: 'body', session: SESSION, of: { upload: 'uploads/maws-1.png' } });
    expect(routeOf('GET', `/api/sheets/${SESSION}/body?video=${'c'.repeat(64)}`)).toEqual({ kind: 'body', session: SESSION, of: { video: 'c'.repeat(64) } }); // C9, Track V: never a `ref`
    // the service is the boundary that holds a name: whatever the path gave, decoded once, goes on
    expect(routeOf('GET', '/api/sheets/not-a-session')).toEqual({ kind: 'read', session: 'not-a-session' });
    expect(routeOf('GET', '/api/sheets/..%2F..%2Fetc')).toEqual({ kind: 'read', session: '../../etc' });
    expect(routeOf('GET', '/api/sheets/%2525')).toEqual({ kind: 'read', session: '%25' });
  });
});

describe('admit: §L’s table, row by row', () => {
  // the order: the count of headers, then Host, then the route and its method, then Origin, then the credential
  it('GET / and GET /s/<anything>: the Host alone; no Origin read, no credential', () => {
    for (const target of ['/', '/s/anything', '/messages', '/messages/anything']) {
      expect(admit(ask('GET', target, [host()]), PORT)).toEqual({ route: { kind: 'shell' }, credential: null });
      expect(admit(ask('GET', target, [host(), origin('http://evil.example')]), PORT)).toEqual({ route: { kind: 'shell' }, credential: null });
      for (const headers of FOREIGN_HOSTS) expect(status(admit(ask('GET', target, headers), PORT)), JSON.stringify(headers)).toBe(421);
    }
  });

  it('POST /api/pair: the Host, then exactly the page’s Origin; no credential', () => {
    expect(admit(ask('POST', '/api/pair', [host(), origin()]), PORT)).toEqual({ route: { kind: 'pair' }, credential: null });
    for (const headers of FOREIGN_HOSTS) expect(status(admit(ask('POST', '/api/pair', [...headers, origin()]), PORT))).toBe(421);
    for (const headers of [[], ...FOREIGN_ORIGINS]) expect(status(admit(ask('POST', '/api/pair', [host(), ...headers]), PORT)), JSON.stringify(headers)).toBe(403);
  });

  it('POST /api/unpair: the Host, the page’s Origin, then the credential', () => {
    expect(admit(ask('POST', '/api/unpair', [host(), origin(), bearer()]), PORT)).toEqual({ route: { kind: 'unpair' }, credential: CREDENTIAL });
    for (const headers of FOREIGN_HOSTS) expect(status(admit(ask('POST', '/api/unpair', [...headers, origin(), bearer()]), PORT))).toBe(421);
    for (const headers of [[], ...FOREIGN_ORIGINS]) expect(status(admit(ask('POST', '/api/unpair', [host(), ...headers, bearer()]), PORT))).toBe(403);
    const credentials: [string, string][][] = [[], [['Authorization', `Basic ${CREDENTIAL}`]], [bearer(), bearer('B'.repeat(43))], [['Cookie', `credential=${CREDENTIAL}`]]];
    for (const headers of credentials) expect(status(admit(ask('POST', '/api/unpair', [host(), origin(), ...headers]), PORT)), JSON.stringify(headers)).toBe(401);
    expect(status(admit(ask('POST', `/api/unpair?credential=${CREDENTIAL}`, [host(), origin()]), PORT))).toBe(401);
  });

  it('GET /live, upgrading: the Host, then exactly the page’s Origin; the credential comes on the connection', () => {
    expect(admit(ask('GET', '/live', [host(), origin()], true), PORT)).toEqual({ route: { kind: 'live' }, credential: null });
    for (const headers of FOREIGN_HOSTS) expect(status(admit(ask('GET', '/live', [...headers, origin()], true), PORT))).toBe(421);
    for (const headers of [[], ...FOREIGN_ORIGINS]) expect(status(admit(ask('GET', '/live', [host(), ...headers], true), PORT)), JSON.stringify(headers)).toBe(403);
    expect(status(admit(ask('GET', '/live', [host(), origin()]), PORT))).toBe(400); // not upgrading
    expect(status(admit(ask('GET', '/', [host(), origin()], true), PORT))).toBe(404); // an upgrade anywhere else
  });

  it('GET /api/sheets/<session>, …/body and …/closed: the Host, the page’s Origin or none, then the credential', () => {
    const previous = [`/api/sheets/${SESSION}/closed`, `/api/sheets/${SESSION}/closed/q7`, `/api/sheets/${SESSION}/closed/q7/body?ref=${'a'.repeat(64)}`]; // C11
    for (const target of [`/api/sheets/${SESSION}`, `/api/sheets/${SESSION}/body?ref=${'a'.repeat(64)}`, `/api/sheets/${SESSION}/body?video=${'a'.repeat(64)}` /* C9, Track V */, ...previous, '/api/messages', '/api/messages/project/p1?unread=1&before=7']) {
      const route = routeOf('GET', target);
      expect(admit(ask('GET', target, [host(), bearer()]), PORT)).toEqual({ route, credential: CREDENTIAL });
      expect(admit(ask('GET', target, [host(), origin(), bearer()]), PORT)).toEqual({ route, credential: CREDENTIAL });
      for (const headers of FOREIGN_HOSTS) expect(status(admit(ask('GET', target, [...headers, bearer()]), PORT))).toBe(421);
      for (const headers of FOREIGN_ORIGINS) expect(status(admit(ask('GET', target, [host(), ...headers, bearer()]), PORT)), JSON.stringify(headers)).toBe(403);
      const credentials: [string, string][][] = [[], [['Authorization', `Basic ${CREDENTIAL}`]], [bearer(), bearer('B'.repeat(43))], [['Cookie', `credential=${CREDENTIAL}`]]];
      for (const headers of credentials) expect(status(admit(ask('GET', target, [host(), ...headers]), PORT)), JSON.stringify(headers)).toBe(401);
    }
  });

  it('POST …/put and …/uploads: the Host, exactly the page’s Origin, then the credential', () => {
    for (const target of [`/api/sheets/${SESSION}/put`, `/api/sheets/${SESSION}/uploads`, '/api/asks', '/api/messages/read', '/api/messages/reply', '/api/messages/open', '/api/messages/file', `/api/tasks/files/${'ab'.repeat(32)}/play`]) {
      const route = routeOf('POST', target);
      expect(admit(ask('POST', target, [host(), origin(), bearer()]), PORT)).toEqual({ route, credential: CREDENTIAL });
      for (const headers of FOREIGN_HOSTS) expect(status(admit(ask('POST', target, [...headers, origin(), bearer()]), PORT))).toBe(421);
      for (const headers of [[], ...FOREIGN_ORIGINS]) expect(status(admit(ask('POST', target, [host(), ...headers, bearer()]), PORT)), JSON.stringify(headers)).toBe(403);
      expect(status(admit(ask('POST', target, [host(), origin()]), PORT))).toBe(401);
      expect(status(admit(ask('POST', target, [host(), origin(), bearer(), bearer()]), PORT))).toBe(401);
    }
  });

  it('GET /media/<ticket>: the Host and no other’s Origin, with no credential; what is no ticket is 404', () => {
    const target = `/media/${'t'.repeat(43)}`;
    expect(admit(ask('GET', target, [host()]), PORT)).toEqual({ route: { kind: 'media', ticket: 't'.repeat(43) }, credential: null });
    for (const headers of FOREIGN_HOSTS) expect(status(admit(ask('GET', target, headers), PORT))).toBe(421);
    for (const headers of FOREIGN_ORIGINS) expect(status(admit(ask('GET', target, [host(), ...headers]), PORT))).toBe(403);
    for (const other of ['/media/', '/media/x', `${target}/..`]) expect(status(admit(ask('GET', other, [host()]), PORT))).toBe(404);
  });

  it('anything else: the Host, then 404, or 405 for a known path with another method', () => {
    expect(status(admit(ask('GET', '/api/nothing', [host()]), PORT))).toBe(404);
    expect(status(admit(ask('GET', '/api/nothing', [host('localhost')]), PORT))).toBe(421);
    expect(status(admit(ask('OPTIONS', '/api/pair', [host(), origin()]), PORT))).toBe(405);
    expect(status(admit(ask('OPTIONS', '/api/pair', [host('localhost')]), PORT))).toBe(421); // the Host first, so a stranger learns no path
  });

  it('refuses more than HEADERS_MAX headers, 431, before anything reads one', () => {
    const filler = (n: number): [string, string][] => Array.from({ length: n }, (_, i) => [`X-Filler-${i}`, 'x']);
    expect(status(admit(ask('GET', '/', [host(), ...filler(63)]), PORT))).toBe(200); // 64
    expect(status(admit(ask('GET', '/', [host(), ...filler(64)]), PORT))).toBe(431); // 65
    expect(status(admit(ask('GET', '/live', [host(), origin(), ...filler(62)], true), PORT))).toBe(200);
    expect(status(admit(ask('GET', '/live', [host(), origin(), ...filler(63)], true), PORT))).toBe(431);
    // a cut list's last header is never read as absent: a foreign Origin, or a second Host, past the bound
    expect(status(admit(ask('POST', '/api/pair', [host(), origin(), ...filler(67), origin('http://evil.example')]), PORT))).toBe(431);
    expect(status(admit(ask('GET', '/', [host(), ...filler(68), host('rebound.example')]), PORT))).toBe(431);
  });
});
