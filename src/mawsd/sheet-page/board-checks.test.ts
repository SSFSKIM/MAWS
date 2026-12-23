// The three checks for the Task Board's routes (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §9; the
// sheet page's §L): the Origin and credential each route requires, read through `admit`. The checks' order and the sheet's
// own routes are checks.test.ts's; where the board's paths land, board.test.ts's.
// B7's file routes and B9's linked route (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51; J9) are
// read the same way, below.
import { describe, expect, it } from 'vitest';
import { admit } from './checks';

const PORT = 47599;
const HOST = ['Host', `sheet.localhost:${PORT}`];
const PAGE = ['Origin', `http://sheet.localhost:${PORT}`];
const OTHER = ['Origin', `http://localhost:${PORT}`];
const BEARER = ['Authorization', `Bearer ${'A'.repeat(43)}`];
const asked = (method: string, target: string, ...headers: string[][]) => admit({ method, target, rawHeaders: headers.flat(), upgrade: false }, PORT);

describe('the board’s routes through admit, in the checks’ order', () => {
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
});

// B7's two file routes (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §33; J1)
const FILE_ID = 'ab'.repeat(32);

describe('the board’s file routes', () => {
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
  it('lets a linked copy’s read come with the page’s Origin or none, refuses another’s with 403, and requires the credential', () => {
    const target = `/api/tasks/links/${FILE_ID}`;
    expect(asked('GET', target, HOST, BEARER)).toEqual({ route: { kind: 'boardLinked', id: FILE_ID }, credential: 'A'.repeat(43) });
    expect(asked('GET', target, HOST, PAGE, BEARER)).toMatchObject({ credential: 'A'.repeat(43) });
    expect(asked('GET', target, HOST, OTHER, BEARER)).toMatchObject({ status: 403 });
    expect(asked('GET', target, HOST, PAGE, OTHER, BEARER)).toMatchObject({ status: 403 }); // two Origins are another's
    expect(asked('GET', target, HOST)).toMatchObject({ status: 401 });
  });
});
