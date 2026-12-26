// The board's routes (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §9; P10, P15), in the chunk beside
// handler.ts, sheet-routes.ts's sibling with its three habits: a request comes here only after handler.ts passed it
// through the three checks, found the board on and checked its credential; each answer holds the daemon while it is
// made (an operation's hold); and the act asks `paired()` once more after its body is read and its service is had,
// and the service asks it again immediately before it starts the door, since a body, and then finding the command, can
// finish after an unpair.
//
// The service never refuses by throwing: its negative value is passed on with 200. A spine that cannot be had is 503
// with its reason. The four data routes of B2 answer JSON alone (P15).
//
// B7's two file routes (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §33; the holder's J1), which end
// P15's "no body route":
// - `GET /api/tasks/files/<id>` answers a file's bytes, written page by page from the service's held copy (never built
//   whole in memory), each page asked only once the socket has taken the last. Its `Content-Type` is the kind the service
//   read from the bytes, one of the seven, and never anything of the request or a name (J1 a). `gone` is 404; a file
//   that cannot be read now is 503 `{"why":"failed"}`. A page that does not match the first (another size or kind, or
//   none) ends the answer with its connection, since its status is already sent.
// - `POST /api/tasks/files` stages its body, the file's bytes as they came, whatever the request's `Content-Type`:
//   at most VIDEO_MAX, refused 413 by its `Content-Length` before a byte of it is read and, with none, as it reaches the
//   bound. One staging a browser at a time, from its admission to its answer: a second meanwhile is 429
//   `{"why":"busy"}`, so the daemon never holds several such bodies for one browser (J1 b). `paired()` is asked once the
//   body came, and again immediately before the command starts, as the act's is. The page server's own deadlines stand
//   (J1 c): nothing here has a deadline of its own.
//
// B9's linked route (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51; the holder's J9):
// `GET /api/tasks/links/<id>` answers a linked copy's bytes, written page by page from the service's held copy as a
// file's are, always as `application/octet-stream` with `Content-Disposition: attachment`: nothing an agent linked
// decides a header, and the page judges the kind from the bytes itself. Two rules of its own, the holder's: it serves
// only a copy a task the board lists still names, by a `links` record of the task or of one of its comments, read from
// the open and the closed tasks as the page lists them and only from a read that gives linked copies (its `set` and the
// service's word, `readTakesLinks`), so a copy kept for its day after nothing names it is not served by id during that
// day (B7's files route checks no naming, and is not changed); and a first page past its kind's bound (`linkedBoundOf`)
// is 404, so no byte over is written. Named by none in two lists that both answered, or `gone`, is 404; named by none
// where either list did not answer (an absence not confirmed), or a copy that cannot be read now, 503 `{"why":"failed"}`.
// An empty copy is answered, its length 0. The two routes share one transfer of pages (`transfer`); each keeps its own
// admission, bounds and headers.
//
// A video plays as it loads (docs/doperpowers/specs/2026-12-25-page-files-design.md): `POST /api/tasks/files/<id>/play` reads
// the file's first page and answers `{"url","kind"}`, the address media.ts serves its bytes at, each page from the
// service as this route's sibling has one.
//
// The act's body is the door's input as the tab wrote it, one line an act, and is never parsed here: it is split at
// each line feed (one at its end is the last line's) and each line goes to the service as the text it is, which reads
// a copy of it before the door is handed the same text (P10). A body that is empty, or is not UTF-8, is 400; a
// byte-order mark is kept, as every other byte is, for the service to refuse.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ATTACHED_HEAD_BYTES, ATTACHED_PAGE_BYTES, extensionOf, VIDEO_MAX } from '@shared/attached-files/kinds';
import { linkedBoundOf } from '@shared/attached-files/linked';
import { readTakesLinks, type BoardLinkedRead, type BoardRead } from '@shared/task-board/model';
import type { BoardAccess } from './board-access';
import type { Route } from './checks';
import { refusal, STANDING_HEADERS, type Refusal } from './headers';
import type { Media } from './media';
import { written } from './respond';
import type { BodyRead } from './sheet-routes';
import { SheetsUnavailable } from './sheets';

export const ACT_BODY_MAX = 4 * 1024 * 1024; // fifty lines of 10,000 code points, four bytes each, with room

export type BoardRoute = Extract<Route, { kind: 'board' | 'boardClosed' | 'boardTask' | 'boardAct' | 'boardFile' | 'boardStage' | 'boardPlay' | 'boardLinked' }>;

export interface BoardRoutesDeps {
  port(): number;
  board: BoardAccess;
  media: Pick<Media, 'mint'>;
  hold(reason: string, standing?: boolean): () => void;
  readBody(req: IncomingMessage, max: number): Promise<BodyRead>;
  json(res: ServerResponse, status: number, value: unknown): void;
  refuse(res: ServerResponse, refused: Refusal): void;
}

// The eight data routes. The shell at `/tasks` (`boardShell`) never comes here: the handler answers it as the shell.
const BOARD_ROUTES: ReadonlySet<Route['kind']> = new Set(['board', 'boardClosed', 'boardTask', 'boardAct', 'boardFile', 'boardStage', 'boardPlay', 'boardLinked']);
export const isBoardRoute = (route: Route): route is BoardRoute => BOARD_ROUTES.has(route.kind);

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** The act's lines, each the text it arrived as; null for a body that is empty or not UTF-8. */
export function actLines(body: Buffer): string[] | null {
  if (body.length === 0) return null;
  let text: string;
  try {
    text = UTF8.decode(body);
  } catch {
    return null;
  }
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop(); // the line feed that ends the last line
  return lines;
}

/**
 * Whether a board read names the linked copy `id` (J9 a): it answered, gives linked copies (`readTakesLinks`), and holds
 * a task whose `links`, or one of whose comments' `links`, has a record of that id. Null where it did not answer.
 */
export function readNamesLinked(read: BoardRead, id: string): boolean | null {
  if (!read.ok) return null;
  if (!readTakesLinks(read.board.set, read.links)) return false;
  return read.board.tasks.some((task) => [task, ...task.comments].some((holder) => holder.links?.some((link) => link.id === id) === true));
}

export function createBoardRoutes(deps: BoardRoutesDeps): (route: BoardRoute, req: IncomingMessage, res: ServerResponse, paired: () => boolean, browser: string) => Promise<void> {
  const { json, refuse } = deps;
  const staging = new Set<string>(); // the browsers with a staging between its admission and its answer

  // The pages of a held copy after its headers, the files route's and the linked route's alike: `first` the page at 0,
  // `read` each later one. An empty copy ends at once; otherwise a page that makes no progress, passes the size the answer
  // began with, or comes from a copy that changed under it destroys the response rather than end it short
  async function transfer(res: ServerResponse, first: { kind: string; bytes: number; content: string }, read: (offset: number, length: number) => Promise<BoardLinkedRead>): Promise<void> {
    const { kind, bytes } = first;
    let page = Buffer.from(first.content, 'base64');
    if (bytes === 0 && page.length === 0) return void res.end();
    for (let at = 0; ; ) {
      if (page.length === 0 || at + page.length > bytes) return void res.destroy(); // no progress, or past the size it began with
      await written(res, page);
      at += page.length;
      if (at === bytes) return void res.end();
      if (res.destroyed) return;
      const next = await read(at, Math.min(ATTACHED_PAGE_BYTES, bytes - at));
      if (!next.ok || next.kind !== kind || next.bytes !== bytes) return void res.destroy(); // the copy changed under the answer
      page = Buffer.from(next.content, 'base64');
    }
  }

  // A file's bytes, page by page from the service's held copy
  async function file(id: string, res: ServerResponse): Promise<void> {
    const service = await deps.board.service();
    const first = await service.file(id, 0, ATTACHED_PAGE_BYTES);
    if (!first.ok) return first.why === 'gone' ? refuse(res, refusal(404)) : json(res, 503, { why: 'failed' });
    res.writeHead(200, { ...STANDING_HEADERS(deps.port()), 'Content-Type': first.kind, 'Content-Length': String(first.bytes), 'Cache-Control': 'no-store' });
    await transfer(res, first, (offset, length) => service.file(id, offset, length));
  }

  // A file's address, for an element to read it by; a page of another size or kind than the first ends the answer
  async function play(id: string, res: ServerResponse, paired: () => boolean, browser: string): Promise<void> {
    const service = await deps.board.service();
    const first = await service.file(id, 0, ATTACHED_HEAD_BYTES);
    if (!first.ok) return first.why === 'gone' ? refuse(res, refusal(404)) : json(res, 503, { why: 'failed' });
    if (!paired()) return refuse(res, refusal(401)); // unpaired while the file was had
    const { kind, bytes } = first;
    const url = deps.media.mint(browser, {
      kind,
      bytes,
      name: `${id.slice(0, 8)}.${extensionOf(kind)}`,
      async read(offset, length) {
        const page = await (await deps.board.service()).file(id, offset, length);
        return page.ok && page.kind === kind && page.bytes === bytes ? Buffer.from(page.content, 'base64') : null;
      },
    });
    json(res, 200, { url, kind });
  }

  // A linked copy's bytes, page by page from the service's held copy, under fixed headers, only where a listed task names
  // it: 404 only where both lists answered and neither names it, 503 where neither names it and either did not answer
  async function linked(id: string, res: ServerResponse): Promise<void> {
    const service = await deps.board.service();
    const [open, closed] = await Promise.all([service.board(), service.closed()]);
    const named = [readNamesLinked(open, id), readNamesLinked(closed, id)];
    if (!named.includes(true)) return named.includes(null) ? json(res, 503, { why: 'failed' }) : refuse(res, refusal(404));
    const first = await service.linked(id, 0, ATTACHED_PAGE_BYTES);
    if (!first.ok) return first.why === 'gone' ? refuse(res, refusal(404)) : json(res, 503, { why: 'failed' });
    if (first.bytes > linkedBoundOf(first.kind)) return refuse(res, refusal(404)); // past its kind's bound: no byte of it written (J9 b)
    res.writeHead(200, { ...STANDING_HEADERS(deps.port()), 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment', 'Content-Length': String(first.bytes), 'Cache-Control': 'no-store' });
    await transfer(res, first, (offset, length) => service.linked(id, offset, length));
  }

  // A staging: its body, at most VIDEO_MAX, handed to the service whole
  async function stage(req: IncomingMessage, res: ServerResponse, paired: () => boolean, browser: string): Promise<void> {
    if (Number(req.headers['content-length'] ?? 0) > VIDEO_MAX) return refuse(res, refusal(413)); // before a byte of it is read
    if (staging.has(browser)) return json(res, 429, { why: 'busy' });
    staging.add(browser);
    try {
      const read = await deps.readBody(req, VIDEO_MAX);
      if (read === 'aborted') return;
      if (read === 'too-large') return refuse(res, refusal(413));
      const service = await deps.board.service();
      if (!paired()) return refuse(res, refusal(401)); // unpaired while its body came
      let unpaired = false;
      const result = await service.stageBytes(read, () => {
        if (paired()) return true;
        unpaired = true;
        return false;
      });
      if (unpaired) return refuse(res, refusal(401));
      return json(res, 200, result);
    } finally {
      staging.delete(browser);
    }
  }

  async function answer(route: BoardRoute, req: IncomingMessage, res: ServerResponse, paired: () => boolean, browser: string): Promise<void> {
    switch (route.kind) {
      case 'board':
        return json(res, 200, await (await deps.board.service()).board());
      case 'boardClosed':
        return json(res, 200, await (await deps.board.service()).closed());
      case 'boardTask':
        return json(res, 200, await (await deps.board.service()).task(route.task));
      case 'boardAct': {
        const read = await deps.readBody(req, ACT_BODY_MAX);
        if (read === 'aborted') return;
        if (read === 'too-large') return refuse(res, refusal(413));
        const lines = actLines(read);
        if (lines === null) return refuse(res, refusal(400));
        const service = await deps.board.service();
        if (!paired()) return refuse(res, refusal(401)); // unpaired while its body came
        // asked again immediately before the door starts: finding the command can take seconds, and an unpair meanwhile
        // starts nothing
        let unpaired = false;
        const result = await service.act(lines, () => {
          if (paired()) return true;
          unpaired = true;
          return false;
        });
        if (unpaired) return refuse(res, refusal(401));
        return json(res, 200, result);
      }
      case 'boardFile':
        return file(route.id, res);
      case 'boardStage':
        return stage(req, res, paired, browser);
      case 'boardPlay':
        return play(route.id, res, paired, browser);
      case 'boardLinked':
        return linked(route.id, res);
    }
  }

  return async (route, req, res, paired, browser) => {
    const release = deps.hold(`the task board: ${route.kind}`);
    try {
      await answer(route, req, res, paired, browser);
    } catch (error) {
      if (!(error instanceof SheetsUnavailable)) throw error; // not the spine's: the handler's 500
      // a file's answer whose head and length went out can no longer say 503: its connection ends, as a changed copy's does
      if (!res.headersSent) json(res, 503, { why: error.why });
      else res.destroy();
    } finally {
      release();
    }
  };
}
