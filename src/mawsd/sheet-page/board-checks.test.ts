// The three checks for the Task Board's routes (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §9; the
// sheet page's §L): the five route kinds, where each path lands, and the Origin and credential each requires, read
// through `admit` in its fixed order. The sheet's own cases are checks.test.ts's and stand as they are.
// B7's file routes and B9's linked route (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51; J9) are
// read the same way, below.
import { describe, expect, it } from 'vitest';
import { admit, routeOf, type Route } from './checks';

const PORT = 47599;
const HOST = ['Host', `sheet.localhost:${PORT}`];
const PAGE = ['Origin', `http://sheet.localhost:${PORT}`];
const OTHER = ['Origin', `http://localhost:${PORT}`];
const BEARER = ['Authorization', `Bearer ${'A'.repeat(43)}`];
const asked = (method: string, target: string, ...headers: string[][]) => admit({ method, target, rawHeaders: headers.flat(), upgrade: false }, PORT);

describe('the board’s paths', () => {
  it('lands /tasks and anything under /tasks/ on the shell of the board, the query dropped, and nothing else that begins with the word', () => {
    for (const target of ['/tasks', '/tasks/', '/tasks/t7', '/tasks/anything/at/all', '/tasks/t7?wake=1']) expect(routeOf('GET', target), target).toEqual({ kind: 'boardShell' });
    expect(routeOf('GET', '/taskset')).toEqual({ kind: 'file', path: '/taskset' });
    expect(routeOf('POST', '/tasks')).toEqual({ status: 405, body: expect.any(String) });
  });

  it('lands the four data routes, a task by a whole t[1-9][0-9]* segment alone', () => {
    const cases: [string, string, Route][] = [
      ['GET', '/api/tasks', { kind: 'board' }],
      ['GET', '/api/tasks?seq=4', { kind: 'board' }],
      ['GET', '/api/tasks/closed', { kind: 'boardClosed' }],
      ['GET', '/api/tasks/t1', { kind: 'boardTask', task: 't1' }],
      ['GET', '/api/tasks/t907', { kind: 'boardTask', task: 't907' }],
      ['POST', '/api/tasks/act', { kind: 'boardAct' }],
    ];
    for (const [method, target, route] of cases) expect(routeOf(method, target), target).toEqual(route);
    for (const target of ['/api/tasks/', '/api/tasks/t0', '/api/tasks/t01', '/api/tasks/T1', '/api/tasks/t1/', '/api/tasks/t1/body', '/api/tasks/%74%31', '/api/tasks//t1', '/api/tasks/closed/x', '/api/tasks/acts', '/api/tasksx']) expect(routeOf('GET', target), target).toMatchObject({ status: 404 });
  });

  it('answers a known path with another method 405, OPTIONS among them', () => {
    for (const [method, target] of [['POST', '/api/tasks'], ['POST', '/api/tasks/closed'], ['POST', '/api/tasks/t1'], ['GET', '/api/tasks/act'], ['OPTIONS', '/api/tasks/act'], ['OPTIONS', '/tasks'], ['PUT', '/api/tasks/act']]) expect(routeOf(method!, target!), `${method} ${target}`).toMatchObject({ status: 405 });
  });
});

describe('the board’s routes through admit, in the checks’ order', () => {
  it('serves the board’s shell on the Host alone: no Origin read and no credential', () => {
    expect(asked('GET', '/tasks/t3', HOST)).toEqual({ route: { kind: 'boardShell' }, credential: null });
    expect(asked('GET', '/tasks', HOST, OTHER)).toEqual({ route: { kind: 'boardShell' }, credential: null });
    expect(asked('GET', '/tasks', ['Host', `127.0.0.1:${PORT}`])).toMatchObject({ status: 421 });
  });

  it('lets the three reads come with the page’s Origin or none, refuses another’s with 403, and requires the credential', () => {
    for (const target of ['/api/tasks', '/api/tasks/closed', '/api/tasks/t2']) {
      expect(asked('GET', target, HOST, BEARER)).toMatchObject({ credential: 'A'.repeat(43) });
      expect(asked('GET', target, HOST, PAGE, BEARER)).toMatchObject({ credential: 'A'.repeat(43) });
      expect(asked('GET', target, HOST, OTHER, BEARER), target).toMatchObject({ status: 403 });
      expect(asked('GET', target, HOST, PAGE, OTHER, BEARER), target).toMatchObject({ status: 403 }); // two Origins are another's
      expect(asked('GET', target, HOST), target).toMatchObject({ status: 401 });
    }
  });

  it('requires the page’s Origin on the act, then the credential', () => {
    expect(asked('POST', '/api/tasks/act', HOST, PAGE, BEARER)).toEqual({ route: { kind: 'boardAct' }, credential: 'A'.repeat(43) });
    for (const origin of [[], OTHER, ['Origin', 'null'], ['Origin', `https://sheet.localhost:${PORT}`]]) expect(asked('POST', '/api/tasks/act', HOST, origin, BEARER), JSON.stringify(origin)).toMatchObject({ status: 403 });
    expect(asked('POST', '/api/tasks/act', HOST, PAGE)).toMatchObject({ status: 401 });
  });

  it('refuses a wrong Host before the route is read, and the count of headers before the Host', () => {
    expect(asked('GET', '/api/tasks/nothing', ['Host', 'localhost'])).toMatchObject({ status: 421 }); // not 404: nothing of the paths is told
    expect(asked('GET', '/api/tasks', HOST, HOST, BEARER)).toMatchObject({ status: 421 });
    const filler = Array.from({ length: 64 }, (_, i) => [`X-Filler-${i}`, 'x']);
    expect(asked('GET', '/api/tasks', HOST, BEARER, ...filler)).toMatchObject({ status: 431 });
  });
});

// B7's two file routes (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §33; J1)
const FILE_ID = 'ab'.repeat(32);

describe('the board’s file routes', () => {
  it('lands a file’s read by a whole 64 lower-case hex id, and the staging at /api/tasks/files', () => {
    expect(routeOf('GET', `/api/tasks/files/${FILE_ID}`)).toEqual({ kind: 'boardFile', id: FILE_ID });
    expect(routeOf('GET', `/api/tasks/files/${FILE_ID}?name=console.png`)).toEqual({ kind: 'boardFile', id: FILE_ID }); // the query is dropped
    expect(routeOf('POST', '/api/tasks/files')).toEqual({ kind: 'boardStage' });
    for (const target of ['/api/tasks/files/', `/api/tasks/files/${FILE_ID.toUpperCase()}`, `/api/tasks/files/${FILE_ID.slice(1)}`, `/api/tasks/files/${FILE_ID}0`, `/api/tasks/files/${FILE_ID}/`, `/api/tasks/files/${FILE_ID}.png`, '/api/tasks/files/..%2F..%2Fstate.json', '/api/tasks/filesx']) expect(routeOf('GET', target), target).toMatchObject({ status: 404 });
    for (const [method, target] of [['GET', '/api/tasks/files'], ['POST', `/api/tasks/files/${FILE_ID}`], ['OPTIONS', '/api/tasks/files'], ['PUT', '/api/tasks/files']]) expect(routeOf(method!, target!), `${method} ${target}`).toMatchObject({ status: 405 });
  });

  it('lets a file’s read come with the page’s Origin or none, refuses another’s, and requires the credential', () => {
    const target = `/api/tasks/files/${FILE_ID}`;
    expect(asked('GET', target, HOST, BEARER)).toEqual({ route: { kind: 'boardFile', id: FILE_ID }, credential: 'A'.repeat(43) });
    expect(asked('GET', target, HOST, PAGE, BEARER)).toMatchObject({ credential: 'A'.repeat(43) });
    expect(asked('GET', target, HOST, OTHER, BEARER)).toMatchObject({ status: 403 });
    expect(asked('GET', target, HOST)).toMatchObject({ status: 401 });
  });

  it('requires the page’s Origin on a staging, then the credential', () => {
    expect(asked('POST', '/api/tasks/files', HOST, PAGE, BEARER)).toEqual({ route: { kind: 'boardStage' }, credential: 'A'.repeat(43) });
    for (const origin of [[], OTHER, ['Origin', 'null']]) expect(asked('POST', '/api/tasks/files', HOST, origin, BEARER), JSON.stringify(origin)).toMatchObject({ status: 403 });
    expect(asked('POST', '/api/tasks/files', HOST, PAGE)).toMatchObject({ status: 401 });
  });
});

// B9's linked route (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51; J9): a linked copy's read, as a
// file's read is admitted
describe('the board’s linked route', () => {
  it('lands a linked copy’s read by a whole 64 lower-case hex id, and nothing else under /api/tasks/links', () => {
    expect(routeOf('GET', `/api/tasks/links/${FILE_ID}`)).toEqual({ kind: 'boardLinked', id: FILE_ID });
    expect(routeOf('GET', `/api/tasks/links/${FILE_ID}?name=report.md`)).toEqual({ kind: 'boardLinked', id: FILE_ID }); // the query is dropped
    for (const target of ['/api/tasks/links', '/api/tasks/links/', `/api/tasks/links/${FILE_ID.toUpperCase()}`, `/api/tasks/links/${FILE_ID.slice(1)}`, `/api/tasks/links/${FILE_ID}0`, `/api/tasks/links/${FILE_ID}/`, `/api/tasks/links/${FILE_ID}.linked`, '/api/tasks/links/..%2F..%2Fstate.json', '/api/tasks/linksx']) expect(routeOf('GET', target), target).toMatchObject({ status: 404 });
    for (const method of ['POST', 'PUT', 'OPTIONS', 'DELETE']) expect(routeOf(method, `/api/tasks/links/${FILE_ID}`), method).toMatchObject({ status: 405 });
  });

  it('lets a linked copy’s read come with the page’s Origin or none, refuses another’s with 403, and requires the credential', () => {
    const target = `/api/tasks/links/${FILE_ID}`;
    expect(asked('GET', target, HOST, BEARER)).toEqual({ route: { kind: 'boardLinked', id: FILE_ID }, credential: 'A'.repeat(43) });
    expect(asked('GET', target, HOST, PAGE, BEARER)).toMatchObject({ credential: 'A'.repeat(43) });
    expect(asked('GET', target, HOST, OTHER, BEARER)).toMatchObject({ status: 403 });
    expect(asked('GET', target, HOST, PAGE, OTHER, BEARER)).toMatchObject({ status: 403 }); // two Origins are another's
    expect(asked('GET', target, HOST)).toMatchObject({ status: 401 });
  });
});
