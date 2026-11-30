// The board's routes (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §9; P10, P15), in the chunk beside
// handler.ts, sheet-routes.ts's sibling with its three habits: a request comes here only after handler.ts passed it
// through the three checks, found the board on and checked its credential; each answer holds the daemon while it is
// made (an operation's hold); and the act asks `paired()` once more after its body is read and its service is had,
// and the service asks it again immediately before it starts the door, since a body, and then finding the command, can
// finish after an unpair.
//
// The service never refuses by throwing: its negative value is passed on with 200. A spine that cannot be had is 503
// with its reason. The board has no body route (P15): its four data routes answer JSON alone.
//
// The act's body is the door's input as the tab wrote it, one line an act, and is never parsed here: it is split at
// each line feed (one at its end is the last line's) and each line goes to the service as the text it is, which reads
// a copy of it before the door is handed the same text (P10). A body that is empty, or is not UTF-8, is 400; a
// byte-order mark is kept, as every other byte is, for the service to refuse.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BoardAccess } from './board-access';
import type { Route } from './checks';
import { refusal, type Refusal } from './headers';
import type { BodyRead } from './sheet-routes';
import { SheetsUnavailable } from './sheets';

export const ACT_BODY_MAX = 4 * 1024 * 1024; // fifty lines of 10,000 code points, four bytes each, with room

export type BoardRoute = Extract<Route, { kind: 'board' | 'boardClosed' | 'boardTask' | 'boardAct' }>;

export interface BoardRoutesDeps {
  board: BoardAccess;
  hold(reason: string, standing?: boolean): () => void;
  readBody(req: IncomingMessage, max: number): Promise<BodyRead>;
  json(res: ServerResponse, status: number, value: unknown): void;
  refuse(res: ServerResponse, refused: Refusal): void;
}

// The four data routes. The shell at `/tasks` (`boardShell`) never comes here: the handler answers it as the shell.
export const isBoardRoute = (route: Route): route is BoardRoute => route.kind === 'board' || route.kind === 'boardClosed' || route.kind === 'boardTask' || route.kind === 'boardAct';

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

export function createBoardRoutes(deps: BoardRoutesDeps): (route: BoardRoute, req: IncomingMessage, res: ServerResponse, paired: () => boolean) => Promise<void> {
  const { json, refuse } = deps;

  async function answer(route: BoardRoute, req: IncomingMessage, res: ServerResponse, paired: () => boolean): Promise<void> {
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
    }
  }

  return async (route, req, res, paired) => {
    const release = deps.hold(`the task board: ${route.kind}`);
    try {
      await answer(route, req, res, paired);
    } catch (error) {
      if (!(error instanceof SheetsUnavailable)) throw error; // not the spine's: the handler's 500
      if (!res.headersSent) json(res, 503, { why: error.why });
    } finally {
      release();
    }
  };
}
