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
// The act's body is the door's input as the tab wrote it, one line an act, and is never parsed here: it is split at
// each line feed (one at its end is the last line's) and each line goes to the service as the text it is, which reads
// a copy of it before the door is handed the same text (P10). A body that is empty, or is not UTF-8, is 400; a
// byte-order mark is kept, as every other byte is, for the service to refuse.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ATTACHED_PAGE_BYTES, VIDEO_MAX } from '@shared/attached-files/kinds';
import type { BoardAccess } from './board-access';
import type { Route } from './checks';
import { refusal, STANDING_HEADERS, type Refusal } from './headers';
import type { BodyRead } from './sheet-routes';
import { SheetsUnavailable } from './sheets';

export const ACT_BODY_MAX = 4 * 1024 * 1024; // fifty lines of 10,000 code points, four bytes each, with room

export type BoardRoute = Extract<Route, { kind: 'board' | 'boardClosed' | 'boardTask' | 'boardAct' | 'boardFile' | 'boardStage' }>;

export interface BoardRoutesDeps {
  port(): number;
  board: BoardAccess;
  hold(reason: string, standing?: boolean): () => void;
  readBody(req: IncomingMessage, max: number): Promise<BodyRead>;
  json(res: ServerResponse, status: number, value: unknown): void;
  refuse(res: ServerResponse, refused: Refusal): void;
}

// The six data routes. The shell at `/tasks` (`boardShell`) never comes here: the handler answers it as the shell.
const BOARD_ROUTES: ReadonlySet<Route['kind']> = new Set(['board', 'boardClosed', 'boardTask', 'boardAct', 'boardFile', 'boardStage']);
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

// Writes `bytes` and waits until the socket has taken them, or the response is gone
const written = (res: ServerResponse, bytes: Buffer): Promise<void> =>
  new Promise((done) => {
    if (res.destroyed || res.write(bytes)) return done();
    const settle = () => {
      res.off('drain', settle);
      res.off('close', settle);
      done();
    };
    res.on('drain', settle);
    res.on('close', settle);
  });

export function createBoardRoutes(deps: BoardRoutesDeps): (route: BoardRoute, req: IncomingMessage, res: ServerResponse, paired: () => boolean, browser: string) => Promise<void> {
  const { json, refuse } = deps;
  const staging = new Set<string>(); // the browsers with a staging between its admission and its answer

  // A file's bytes, page by page from the service's held copy
  async function file(id: string, res: ServerResponse): Promise<void> {
    const service = await deps.board.service();
    const first = await service.file(id, 0, ATTACHED_PAGE_BYTES);
    if (!first.ok) return first.why === 'gone' ? refuse(res, refusal(404)) : json(res, 503, { why: 'failed' });
    const { kind, bytes } = first;
    res.writeHead(200, { ...STANDING_HEADERS(deps.port()), 'Content-Type': kind, 'Content-Length': String(bytes), 'Cache-Control': 'no-store' });
    let page = Buffer.from(first.content, 'base64');
    for (let at = 0; ; ) {
      if (page.length === 0 || at + page.length > bytes) return void res.destroy(); // no progress, or past the size it began with
      await written(res, page);
      at += page.length;
      if (at === bytes) return void res.end();
      if (res.destroyed) return;
      const next = await service.file(id, at, Math.min(ATTACHED_PAGE_BYTES, bytes - at));
      if (!next.ok || next.kind !== kind || next.bytes !== bytes) return void res.destroy(); // the copy changed under the answer
      page = Buffer.from(next.content, 'base64');
    }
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
