// The frame host's tickets and its two routes (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-
// html.md §33, Y24, Y25; the question sheet's holder's J2). In the chunk, beside handler.ts.
//
// A page hands a document (`POST /api/frames`, after the three checks and its credential's) and is answered the address
// `http://sealed-frame.localhost:<port>/<ticket>`, where the document is served as it was handed, under FRAME_HEADERS and
// on no other route. Nothing here parses or changes a document: what a frame is, and what is in it, is the page's own.
// The routes are the page server's, not the board's, served whatever the board's switch says, since the sheet frames
// by them too.
//
// A ticket is 32 random bytes in base64url. It answers while the browser that minted it is still paired and the table
// holds it: at most FRAME_TICKETS_MAX a browser, the oldest dropped for a new one. A browser's go at its unpair, and at
// the first mint or serve after its pairing is no longer valid (idle past its bound, which the pairing tells no one):
// each sweeps the table of every browser `paired` no longer holds, so no expired browser's documents outlast the next
// frame request. Serving a ticket never counts as the browser's use, so a framed page does not keep its pairing alive.
// The stop is final: every ticket goes, and a mint whose body was still coming then stores nothing. No ticket, document
// or line of one is ever written to a log.
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { SEALED_DOCUMENT_MAX } from '@shared/sealed-frame/policy';
import { FRAME_HEADERS, frameOrigin, refusal, type Refusal } from './headers';
import { sendBytes } from './respond';

export const FRAME_TICKETS_MAX = 64; // a browser's, shared by the board and the sheet (J2 c)

export interface FramesDeps {
  port(): number;
  readBody(req: IncomingMessage, max: number): Promise<Buffer | 'too-large' | 'aborted'>;
  json(res: ServerResponse, status: number, value: unknown): void;
  refuse(res: ServerResponse, refused: Refusal): void;
  hold(reason: string): () => void;
  paired(browser: string): boolean; // the browser is still paired, read without counting a use: its ticket answers only then
}

export interface Frames {
  /** `POST /api/frames`, for a request admitted with a credential of `browser`; `stillPaired` is asked once its body came. */
  mint(req: IncomingMessage, res: ServerResponse, browser: string, stillPaired: () => boolean): Promise<void>;
  /** `GET /<ticket>` on the frame host. */
  serve(res: ServerResponse, ticket: string): void;
  forget(browser: string): void; // its unpair
  stop(): void; // the page server's stop: every ticket dropped, and no mint after it stores one
}

export function createFrames(deps: FramesDeps): Frames {
  const documents = new Map<string, { browser: string; document: Buffer }>();
  const byBrowser = new Map<string, string[]>(); // a browser's tickets, the oldest first
  let stopped = false;

  const forget = (browser: string) => {
    for (const ticket of byBrowser.get(browser) ?? []) documents.delete(ticket);
    byBrowser.delete(browser);
  };
  // Every browser no longer paired loses its tickets: the table holds at most the browsers that minted since their last
  // unpair, so this reads a handful of pairings at most
  const sweep = () => {
    for (const browser of [...byBrowser.keys()]) if (!deps.paired(browser)) forget(browser);
  };

  return {
    async mint(req, res, browser, stillPaired) {
      const release = deps.hold('the sealed frame: a ticket');
      try {
        const body = await deps.readBody(req, SEALED_DOCUMENT_MAX);
        if (body === 'aborted') return;
        if (body === 'too-large') return deps.refuse(res, refusal(413));
        if (stopped) return deps.refuse(res, refusal(503)); // the page server stopped while its body came
        if (!stillPaired()) return deps.refuse(res, refusal(401)); // unpaired while its body came
        sweep();
        const ticket = randomBytes(32).toString('base64url');
        documents.set(ticket, { browser, document: body });
        const tickets = byBrowser.get(browser) ?? [];
        tickets.push(ticket);
        while (tickets.length > FRAME_TICKETS_MAX) documents.delete(tickets.shift()!);
        byBrowser.set(browser, tickets);
        deps.json(res, 200, { url: `${frameOrigin(deps.port())}/${ticket}` });
      } finally {
        release();
      }
    },

    serve(res, ticket) {
      sweep();
      const held = documents.get(ticket);
      if (held === undefined) return deps.refuse(res, refusal(404)); // unknown, or its browser's pairing gone: swept
      sendBytes(res, 200, FRAME_HEADERS(deps.port()), held.document);
    },

    forget,

    stop() {
      stopped = true;
      documents.clear();
      byBrowser.clear();
    },
  };
}
