// The sheet's routes (docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md, §N; T15 to T17; rule 4), in
// the chunk beside handler.ts, which has passed each request through the three checks and checked its credential
// before it comes here. Each holds the daemon while it is answered (an operation's hold, T15) and reaches C3's service
// through the spine; a spine that cannot be had is 503 with its reason.
//
// The service never refuses by throwing: it answers its own negative value, and this passes it on. A `read` of a name it
// does not hold is `{ model: null }`; a `put` or an `upload` it refuses is its own `refused` or `{ ok: false, why }`, each
// with 200; only a body that is gone is 404. A `put` sets `by: 'page'` on every line whatever the browser wrote and adds
// no check of its own: the service holds each line to a surface's. A body goes out as plain text or as one of the four
// raster types, by the record's own account of it and never by its bytes or a name (rule 4): a captured HTML or SVG
// file is text. An upload arrives as the image's bytes under one of those four types, held to 5 MiB here before the
// service, which checks them against the type's signature, sees them. A video (the question sheet's C9, Track V) is
// asked by its own name, `?video=`, and goes out as its stored type only once its first bytes have been read as that
// type, a page at a time. A session's previous questions (the question sheet's C11) are the service's own answers, null
// for none, and a text or an image one captured goes out as any body does. An answer to a question asked with the tool
// before the sheet (docs/doperpowers/specs/2026-12-25-other-questions-design.md) is lane A's, by its own service.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ATTACHED_HEAD_BYTES, ATTACHED_PAGE_BYTES, kindOfBytes } from '@shared/attached-files/kinds';
import { AskGivenSchema } from '@shared/sheet/asks';
import { SheetImageTypeSchema, type SheetBody, type SheetLine } from '@shared/sheet/model';
import type { AsksAccess } from './asks-access';
import type { Route } from './checks';
import { refusal, STANDING_HEADERS, type Refusal } from './headers';
import { sendBytes, written } from './respond';
import { SheetsUnavailable, type SheetAccess } from './sheets';

export const PUT_BODY_MAX = 8 * 1024 * 1024; // fifty lines of 20,000 code points, with room
export const ASK_BODY_MAX = 256 * 1024; // one ask's answers
export const UPLOAD_BODY_MAX = 5 * 1024 * 1024; // the service's own bound, after the page's downscaling

export type SheetRoute = Extract<Route, { kind: 'read' | 'body' | 'closed' | 'closedQuestion' | 'closedBody' | 'put' | 'upload' | 'ask' }>;
export type BodyRead = Buffer | 'too-large' | 'aborted';

export interface SheetRoutesDeps {
  port(): number;
  sheets: SheetAccess;
  asks: AsksAccess;
  hold(reason: string, standing?: boolean): () => void;
  readBody(req: IncomingMessage, max: number): Promise<BodyRead>;
  json(res: ServerResponse, status: number, value: unknown): void;
  refuse(res: ServerResponse, refused: Refusal): void;
}

const SHEET_ROUTES: ReadonlySet<Route['kind']> = new Set<SheetRoute['kind']>(['read', 'body', 'closed', 'closedQuestion', 'closedBody', 'put', 'upload', 'ask']);
export const isSheetRoute = (route: Route): route is SheetRoute => SHEET_ROUTES.has(route.kind);

// `paired()` asks again whether the credential the request was admitted with is still a paired browser's: a write's body
// can finish after `mawsd sheet unpair`, so a put, an upload or an ask's answer checks it once more immediately before the mutation is
// handed to the service, and is refused 401 when it no longer holds.
export function createSheetRoutes(deps: SheetRoutesDeps): (route: SheetRoute, req: IncomingMessage, res: ServerResponse, paired: () => boolean) => Promise<void> {
  const { json, refuse } = deps;

  const bytes = (res: ServerResponse, type: string, body: Buffer) => sendBytes(res, 200, { ...STANDING_HEADERS(deps.port()), 'Content-Type': type, 'Cache-Control': 'no-store' }, body);

  // A body by the record's own account of it: plain text, one of the four raster types, or none (rule 4)
  const send = (res: ServerResponse, body: SheetBody) => {
    if (body.kind === 'text') return bytes(res, 'text/plain; charset=utf-8', Buffer.from(body.text, 'utf8'));
    if (body.kind === 'image' && SheetImageTypeSchema.safeParse(body.mediaType).success) return bytes(res, body.mediaType, Buffer.from(body.data, 'base64'));
    return refuse(res, refusal(404));
  };

  // The question sheet's C9, Track V (E5, §I3): a video's bytes, a page at a time from the service, never held whole and
  // never ranged. The stored type and length go out only once the first page has been read and its first bytes are that
  // type's; a page is read only once the last has drained, a client that closes ends the read, and a page that fails or
  // disagrees with the first ends the response short of its length, which the page's script reads as a failure.
  async function video(session: string, hash: string, res: ServerResponse): Promise<void> {
    const service = await deps.sheets.service();
    if (res.destroyed) return; // its client left while the service was had: no page is read for it
    const first = await service.file(session, hash, 0, ATTACHED_PAGE_BYTES);
    if (!first.ok) return first.why === 'gone' ? refuse(res, refusal(404)) : json(res, 503, { why: 'failed' });
    let page = Buffer.from(first.content, 'base64');
    if (kindOfBytes(page.subarray(0, ATTACHED_HEAD_BYTES)) !== first.kind) return refuse(res, refusal(404));
    const { kind, bytes } = first;
    res.writeHead(200, { ...STANDING_HEADERS(deps.port()), 'Content-Type': kind, 'Content-Length': String(bytes), 'Cache-Control': 'no-store' });
    for (let at = 0; ; ) {
      if (page.length === 0 || at + page.length > bytes) return void res.destroy(); // no progress, or past the length it began with
      await written(res, page);
      at += page.length;
      if (at === bytes) return void res.end();
      if (res.destroyed) return;
      const next = await service.file(session, hash, at, Math.min(ATTACHED_PAGE_BYTES, bytes - at));
      if (!next.ok || next.kind !== kind || next.bytes !== bytes) return void res.destroy(); // the video changed under the answer
      page = Buffer.from(next.content, 'base64');
    }
  }

  async function answer(route: SheetRoute, req: IncomingMessage, res: ServerResponse, paired: () => boolean): Promise<void> {
    switch (route.kind) {
      case 'read': {
        const service = await deps.sheets.service();
        const model = await service.read(route.session);
        return json(res, 200, { model, door: service.door() });
      }
      case 'body': {
        if (route.of === null) return refuse(res, refusal(404));
        if ('video' in route.of) return video(route.session, route.of.video, res);
        const service = await deps.sheets.service();
        return send(res, await service.body(route.session, route.of));
      }
      case 'closed': {
        const service = await deps.sheets.service();
        return json(res, 200, { closed: await service.closed(route.session) });
      }
      case 'closedQuestion': {
        const service = await deps.sheets.service();
        return json(res, 200, { question: await service.closedQuestion(route.session, route.id) });
      }
      case 'closedBody': {
        if (route.ref === null) return refuse(res, refusal(404));
        const service = await deps.sheets.service();
        return send(res, await service.closedBody(route.session, route.id, route.ref));
      }
      case 'put': {
        const read = await deps.readBody(req, PUT_BODY_MAX);
        if (read === 'aborted') return;
        if (read === 'too-large') return refuse(res, refusal(413));
        let lines: unknown;
        try {
          lines = (JSON.parse(read.toString('utf8')) as { lines?: unknown } | null)?.lines;
        } catch {
          return refuse(res, refusal(400));
        }
        if (!Array.isArray(lines)) return refuse(res, refusal(400));
        const stamped = lines.map((line: unknown) => (typeof line === 'object' && line !== null && !Array.isArray(line) ? { ...line, by: 'page' } : line)) as SheetLine[];
        const service = await deps.sheets.service();
        if (!paired()) return refuse(res, refusal(401)); // unpaired while its body came
        return json(res, 200, await service.put(route.session, stamped));
      }
      case 'upload': {
        const type = SheetImageTypeSchema.safeParse((req.headers['content-type'] ?? '').split(';', 1)[0]!.trim().toLowerCase());
        if (!type.success) return refuse(res, refusal(400));
        const read = await deps.readBody(req, UPLOAD_BODY_MAX);
        if (read === 'aborted') return;
        if (read === 'too-large') return refuse(res, refusal(413));
        const service = await deps.sheets.service();
        if (!paired()) return refuse(res, refusal(401));
        return json(res, 200, await service.upload(route.session, { mediaType: type.data, data: read.toString('base64') }));
      }
      case 'ask': {
        const read = await deps.readBody(req, ASK_BODY_MAX);
        if (read === 'aborted') return;
        if (read === 'too-large') return refuse(res, refusal(413));
        let body: unknown;
        try {
          body = JSON.parse(read.toString('utf8'));
        } catch {
          return refuse(res, refusal(400));
        }
        const given = AskGivenSchema.safeParse(body);
        if (!given.success) return refuse(res, refusal(400));
        const service = await deps.asks.service();
        if (!paired()) return refuse(res, refusal(401));
        return json(res, 200, await service.answer(given.data));
      }
    }
  }

  return async (route, req, res, paired) => {
    const release = deps.hold(`the sheet page: ${route.kind}`);
    try {
      await answer(route, req, res, paired);
    } catch (error) {
      if (!(error instanceof SheetsUnavailable)) throw error; // not the spine's: the handler's 500
      // a video's answer whose head and length went out can no longer say 503: its connection ends, as a changed one's does
      if (!res.headersSent) json(res, 503, { why: error.why });
      else res.destroy();
    } finally {
      release();
    }
  };
}

