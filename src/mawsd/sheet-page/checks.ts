// The three checks, request by request (docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md, §L; §8.2's
// rules 1 and 2, T7). Pure: a request's method, target and raw headers in, a refusal or a route out. The order is fixed
// and each check runs only if the one before passed: the count of headers (§J), then Host, then the route and its
// method, then Origin, then the credential. (The body's bound is the handler's, as the body arrives.)
//
// Every check reads `rawHeaders`, which keeps each header as it came: Node's parsed `headers` keeps one of a repeated
// Host or Authorization and drops the rest. The parser is told one header more than HEADERS_MAX (serve.ts), so a list
// longer than the bound is refused whole and a list these checks read is never one the parser cut.
//
// Rule 2, read for a browser: a browser sends an Origin on every POST and every WebSocket handshake, so the writes and
// the live connection require exactly the page's; it sends none on a same-origin GET, so a read cannot require one (the
// sheet's reads, M3, refuse only another's), and a navigation carries none: the shell stands on the Host alone.
//
// The sheet's routes (M3, §N) pass a session on as the path gave it, decoded once: C3's service is the boundary that
// holds it to the engine's id form. A body is asked by exactly one of `ref`, `upload`, `text` or (the question sheet's C9,
// Track V) `video`, an upload by its name under the record's `uploads/`; anything else asks nothing, which the handler
// answers as a body that is gone. The question sheet's C11: a session's previous questions (`…/closed`), one of them
// (`…/closed/<id>`) and a text or an image that one captured (`…/closed/<id>/body?ref=`), reads as the others are: another's
// Origin refused, the credential required.
//
// The Task Board's routes (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §9) meet the same checks in the
// same order: `/tasks` and anything under `/tasks/` are the shell, as `/` and `/s/` are; the board's three reads refuse
// another's Origin, its act requires the page's, and all four require the credential. A task is named by a segment
// that is a whole `t[1-9][0-9]*`, and any other path under `/api/tasks/` is 404. B7's two file routes (docs/doperpowers/
// plans/2026-12-02-task-board-b7-files-html.md §33; the holder's J1): a file's read, `GET /api/tasks/files/<id>` with
// the id 64 lower-case hex, refuses another's Origin as the reads do; a staging, `POST /api/tasks/files`, requires the
// page's, as the act does; both require the credential. The Task Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-
// board-b9-linked-files.md §51; the holder's J9): a linked copy's read, `GET /api/tasks/links/<id>` with the id 64
// lower-case hex, refuses another's Origin and requires the credential, as a file's read does.
//
// The Messages page's (docs/doperpowers/specs/2026-12-24-messages-page-design.md): `/messages` and anything under it are
// the shell; its two reads refuse another's Origin, its two writes require the page's, and all four the credential. A
// project's read takes `unread` and `before` of its query, `before` an entry's number and anything else none.
//
// A file by its address (docs/doperpowers/specs/2026-12-25-page-files-design.md): a paired page asks for one, a board's
// file by `POST /api/tasks/files/<id>/play` or a file a message links by `POST /api/messages/file`, each requiring the
// page's Origin and the credential, and is answered `/media/<ticket>`. That address refuses another's Origin and takes no
// credential, since the element that reads it can send none: the ticket is the capability, as the frame host's is.
//
// The frame host (B7's §33, Y25; J2): the Host decides before the path does. A request whose one Host is the frame
// host's has one route, `GET /<ticket>`, with no Origin read and no credential (the ticket is the capability); any other
// path, method or upgrade there is 404, so no path under the frame host reaches a route of the page's. Under the page's
// Host a ticket's path is only a path of the bundle, which holds none. `POST /api/frames`, on the page's Host, mints a
// ticket: the page's Origin, then the credential.
import type { SheetBodyRequest } from '@shared/sheet/model';
import { isFileId, isTaskId } from '@shared/task-board/model';
import { FRAME_HOST, HEADERS_MAX, pageOrigin, refusal, SHEET_HOST, type Refusal } from './headers';

export { HEADERS_MAX, pageOrigin, type Refusal };

/** What the body route names: a body as `sheet.body` takes it, or (C9, Track V, E5) a video by its hash, which is no body. */
export type PageBodyRequest = SheetBodyRequest | { video: string };

export type Route =
  | { kind: 'shell' }
  | { kind: 'file'; path: string }
  | { kind: 'pair' }
  | { kind: 'unpair' }
  | { kind: 'live' }
  | { kind: 'read'; session: string }
  | { kind: 'body'; session: string; of: PageBodyRequest | null }
  | { kind: 'closed'; session: string }
  | { kind: 'closedQuestion'; session: string; id: string }
  | { kind: 'closedBody'; session: string; id: string; ref: string | null }
  | { kind: 'put'; session: string }
  | { kind: 'upload'; session: string }
  | { kind: 'ask' }
  | { kind: 'boardShell' }
  | { kind: 'board' }
  | { kind: 'boardClosed' }
  | { kind: 'boardTask'; task: string }
  | { kind: 'boardAct' }
  | { kind: 'boardFile'; id: string }
  | { kind: 'boardStage' }
  | { kind: 'boardPlay'; id: string }
  | { kind: 'boardLinked'; id: string }
  | { kind: 'messages' }
  | { kind: 'messagesProject'; project: string; unread: boolean; before: string | null }
  | { kind: 'messagesRead' }
  | { kind: 'messagesReply' }
  | { kind: 'messagesOpen' }
  | { kind: 'messagesFile' }
  | { kind: 'media'; ticket: string }
  | { kind: 'frameMint' }
  | { kind: 'frame'; ticket: string };

export interface Asked {
  method: string;
  target: string;
  rawHeaders: readonly string[];
  upgrade: boolean; // the request arrived as an upgrade (Node's 'upgrade' event)
}

export interface Admitted {
  route: Route;
  credential: string | null; // the Bearer credential, for a route that requires one; the handler checks it is known
}

// Each value of the header `name` (case folded), in arrival order.
function valuesOf(rawHeaders: readonly string[], name: string): string[] {
  const found: string[] = [];
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) if (rawHeaders[i]!.toLowerCase() === name) found.push(rawHeaders[i + 1]!);
  return found;
}

// Which of the two hosts the request names: exactly one Host header, equal to `sheet.localhost:<port>` (the page) or
// `sealed-frame.localhost:<port>` (the frame host), case folded; anything else is neither.
export function hostOf(rawHeaders: readonly string[], port: number): 'page' | 'frame' | null {
  const hosts = valuesOf(rawHeaders, 'host');
  if (hosts.length !== 1) return null;
  const host = hosts[0]!.toLowerCase();
  return host === `${SHEET_HOST}:${port}` ? 'page' : host === `${FRAME_HOST}:${port}` ? 'frame' : null;
}

// Exactly the page's origin, as a browser serializes it (lower case); only the Host is case folded. 'null' and a repeated
// header are 'other'.
function originOf(rawHeaders: readonly string[], port: number): 'absent' | 'page' | 'other' {
  const origins = valuesOf(rawHeaders, 'origin');
  if (origins.length === 0) return 'absent';
  return origins.length === 1 && origins[0] === pageOrigin(port) ? 'page' : 'other';
}

const BEARER = /^bearer ([A-Za-z0-9_-]{43})$/i; // the credential: 32 bytes in base64url, unpadded (T9)

// The one Authorization header, scheme Bearer; two are none; never a cookie, never the target.
function bearerOf(rawHeaders: readonly string[]): string | null {
  const values = valuesOf(rawHeaders, 'authorization');
  if (values.length !== 1) return null;
  return BEARER.exec(values[0]!)?.[1] ?? null;
}

// A target that is not origin-form (it does not start with '/') is refused. The query is dropped: the page reads its
// path and nothing else (T20).
export function routeOf(method: string, target: string): Route | Refusal {
  if (!target.startsWith('/')) return refusal(400);
  const path = target.split('?', 1)[0]!;
  const only = (allowed: string, route: Route): Route | Refusal => (method === allowed ? route : refusal(405));
  if (method !== 'GET' && method !== 'POST') return refusal(405); // OPTIONS among them: no preflight is ever allowed
  if (path === '/' || path.startsWith('/s/') || path === '/messages' || path.startsWith('/messages/')) return only('GET', { kind: 'shell' });
  if (path === '/tasks' || path.startsWith('/tasks/')) return only('GET', { kind: 'boardShell' });
  if (path === '/api/pair') return only('POST', { kind: 'pair' });
  if (path === '/api/unpair') return only('POST', { kind: 'unpair' });
  if (path === '/live') return only('GET', { kind: 'live' });
  if (path === '/api/frames') return only('POST', { kind: 'frameMint' });
  if (path === '/api/asks') return only('POST', { kind: 'ask' }); // a question asked with the tool before the sheet, answered
  if (path.startsWith('/api/sheets/')) return sheetRouteOf(method, path.slice('/api/sheets/'.length), target);
  if (path === '/api/tasks' || path.startsWith('/api/tasks/')) return boardRouteOf(method, path.slice('/api/tasks'.length));
  if (path === '/api/messages' || path.startsWith('/api/messages/')) return messagesRouteOf(method, path.slice('/api/messages'.length), target);
  if (path.startsWith('/api/')) return refusal(404);
  if (path.startsWith('/media/')) return TICKET.test(path.slice('/media/'.length)) ? only('GET', { kind: 'media', ticket: path.slice('/media/'.length) }) : refusal(404);
  return only('GET', { kind: 'file', path });
}

// `/api/sheets/<session>[/body|/put|/uploads|/closed[/<id>[/body]]]`, `rest` being what follows `/api/sheets/`
function sheetRouteOf(method: string, rest: string, target: string): Route | Refusal {
  const [segment, tail, ...beyond] = rest.split('/');
  if (segment === undefined || segment === '' || (beyond.length > 0 && tail !== 'closed')) return refusal(404);
  let session: string;
  let id: string | undefined;
  try {
    session = decodeURIComponent(segment);
    id = beyond[0] === undefined ? undefined : decodeURIComponent(beyond[0]);
  } catch {
    return refusal(404); // a malformed escape names nothing
  }
  const only = (allowed: string, route: Route): Route | Refusal => (method === allowed ? route : refusal(405));
  if (tail === 'closed') {
    if (id === undefined) return only('GET', { kind: 'closed', session });
    if (beyond.length === 1) return only('GET', { kind: 'closedQuestion', session, id });
    if (beyond.length > 2 || beyond[1] !== 'body') return refusal(404);
    const of = bodyOf(target);
    return only('GET', { kind: 'closedBody', session, id, ref: of !== null && 'ref' in of ? of.ref : null });
  }
  if (tail === undefined) return only('GET', { kind: 'read', session });
  if (tail === 'body') return only('GET', { kind: 'body', session, of: bodyOf(target) });
  if (tail === 'put') return only('POST', { kind: 'put', session });
  if (tail === 'uploads') return only('POST', { kind: 'upload', session });
  return refusal(404);
}

// `/api/tasks`, `/api/tasks/closed`, `/api/tasks/act`, `/api/tasks/<id>`, `/api/tasks/files`,
// `/api/tasks/files/<file id>[/play]` and `/api/tasks/links/<copy id>`, `rest` being what follows `/api/tasks`
function boardRouteOf(method: string, rest: string): Route | Refusal {
  const only = (allowed: string, route: Route): Route | Refusal => (method === allowed ? route : refusal(405));
  if (rest === '') return only('GET', { kind: 'board' });
  if (rest === '/closed') return only('GET', { kind: 'boardClosed' });
  if (rest === '/act') return only('POST', { kind: 'boardAct' });
  if (rest === '/files') return only('POST', { kind: 'boardStage' });
  if (rest.startsWith('/files/')) {
    const [id = '', verb, ...beyond] = rest.slice('/files/'.length).split('/');
    if (verb === 'play' && beyond.length === 0 && isFileId(id)) return only('POST', { kind: 'boardPlay', id });
    return isFileId(id) && verb === undefined ? only('GET', { kind: 'boardFile', id }) : refusal(404);
  }
  if (rest.startsWith('/links/')) {
    const id = rest.slice('/links/'.length);
    return isFileId(id) ? only('GET', { kind: 'boardLinked', id }) : refusal(404);
  }
  const task = rest.slice(1);
  return isTaskId(task) ? only('GET', { kind: 'boardTask', task }) : refusal(404);
}

// `/api/messages`, `/api/messages/read`, `/api/messages/reply`, `/api/messages/open`, `/api/messages/file` and `/api/messages/project/<id>`, `rest` being what follows
// `/api/messages`
function messagesRouteOf(method: string, rest: string, target: string): Route | Refusal {
  const only = (allowed: string, route: Route): Route | Refusal => (method === allowed ? route : refusal(405));
  if (rest === '') return only('GET', { kind: 'messages' });
  if (rest === '/read') return only('POST', { kind: 'messagesRead' });
  if (rest === '/reply') return only('POST', { kind: 'messagesReply' });
  if (rest === '/open') return only('POST', { kind: 'messagesOpen' });
  if (rest === '/file') return only('POST', { kind: 'messagesFile' });
  const project = /^\/project\/([\w.-]{1,200})$/.exec(rest)?.[1];
  if (project === undefined) return refusal(404);
  const at = target.indexOf('?');
  const query = new URLSearchParams(at < 0 ? '' : target.slice(at + 1));
  const before = query.get('before');
  return only('GET', { kind: 'messagesProject', project, unread: query.get('unread') === '1', before: before !== null && /^[1-9]\d{0,15}$/.test(before) ? before : null });
}

// The one body a query asks for, or null. `video` (C9, Track V, E5) is a fourth name and never a `ref`, so a `ref` stays
// what `sheet.body` serves, which no video is.
function bodyOf(target: string): PageBodyRequest | null {
  const at = target.indexOf('?');
  const params = [...new URLSearchParams(at < 0 ? '' : target.slice(at + 1))];
  if (params.length !== 1) return null;
  const [[name, value]] = params as [[string, string]];
  if (value === '') return null;
  if (name === 'ref') return { ref: value };
  if (name === 'text') return { text: value };
  if (name === 'upload') return { upload: `uploads/${value}` };
  if (name === 'video') return { video: value };
  return null;
}

const TICKET = /^[A-Za-z0-9_-]{43}$/; // a frame's or a file's ticket: 32 bytes in base64url, unpadded (Y25)

// The frame host's one route, `GET /<ticket>`; anything else there is 404, whatever its method
export function frameRouteOf(method: string, target: string): Route | Refusal {
  const path = target.split('?', 1)[0]!;
  const ticket = path.slice(1);
  return method === 'GET' && path.startsWith('/') && TICKET.test(ticket) ? { kind: 'frame', ticket } : refusal(404);
}

const ORIGIN_REQUIRED: ReadonlySet<Route['kind']> = new Set(['pair', 'unpair', 'live', 'put', 'upload', 'ask', 'boardAct', 'boardStage', 'boardPlay', 'messagesRead', 'messagesReply', 'messagesOpen', 'messagesFile', 'frameMint']);
const ORIGIN_REFUSED_IF_OTHER: ReadonlySet<Route['kind']> = new Set(['read', 'body', 'closed', 'closedQuestion', 'closedBody', 'board', 'boardClosed', 'boardTask', 'boardFile', 'boardLinked', 'messages', 'messagesProject', 'media']); // a browser sends none on a same-origin GET
const CREDENTIAL_REQUIRED: ReadonlySet<Route['kind']> = new Set(['unpair', 'read', 'body', 'closed', 'closedQuestion', 'closedBody', 'put', 'upload', 'ask', 'board', 'boardClosed', 'boardTask', 'boardAct', 'boardFile', 'boardStage', 'boardPlay', 'boardLinked', 'messages', 'messagesProject', 'messagesRead', 'messagesReply', 'messagesOpen', 'messagesFile', 'frameMint']);

export function admit(asked: Asked, port: number): Admitted | Refusal {
  if (asked.rawHeaders.length / 2 > HEADERS_MAX) return refusal(431);
  const host = hostOf(asked.rawHeaders, port);
  if (host === null) return refusal(421);
  if (host === 'frame') {
    if (asked.upgrade) return refusal(404);
    const route = frameRouteOf(asked.method, asked.target);
    return 'status' in route ? route : { route, credential: null };
  }
  const route = routeOf(asked.method, asked.target);
  if ('status' in route) return route;
  if (asked.upgrade !== (route.kind === 'live')) return refusal(asked.upgrade ? 404 : 400);
  if (ORIGIN_REQUIRED.has(route.kind) && originOf(asked.rawHeaders, port) !== 'page') return refusal(403);
  if (ORIGIN_REFUSED_IF_OTHER.has(route.kind) && originOf(asked.rawHeaders, port) === 'other') return refusal(403);
  if (!CREDENTIAL_REQUIRED.has(route.kind)) return { route, credential: null };
  const credential = bearerOf(asked.rawHeaders);
  return credential === null ? refusal(401) : { route, credential };
}
