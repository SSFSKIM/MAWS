// The page's requests (§P). The exchange of a code carries no credential and is not gated. Every request that carries
// the credential asks the live connection first, at that moment, which pairing it proved (T28), and sends that pairing's
// credential and no other: where none is proven, the request is not made and the caller is told so, as it is told of a
// network failure. The credential goes in an
// `Authorization: Bearer` header, never a cookie (`credentials: 'omit'`) and never in the address. The sheet's own (§N):
// a session's model and the door's state, a Send's inbox lines, a body as text or an image's bytes, and a pasted
// image's bytes; each answer is held to its shape before the page uses it. The Task Board's (docs/doperpowers/plans/
// 2026-11-28-task-board-b2-local-page.md §9, §12): the snapshot, the closed tasks, one task, and an act, whose body is
// each line as `lineText` writes it, one a line, so the same line sent again is the same bytes (P10, P11). And a task's
// file (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §33, §35, Y18): its bytes with
// the kind the service read from them, which the page draws from memory. And a sealed frame's ticket (§33, §36, Y25): the
// address the frame host serves a document at, which the page frames; never the board's own route, so the board on or off.
// The question sheet's C9 takes the frame's call for its HTML previews: it is the sheet's as well as the board's (`FrameApi`).
// And a file staged (§33, §37, J1 b): its bytes as they were chosen, the body of `POST /api/tasks/files`, answered with
// the id, kind and size the service staged it under, or why not: `busy` while another staging of this browser's is read.
// And a linked copy (the Task Board's B9, docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51; the
// holder's J9): its bytes as plain data, `application/octet-stream`, whose kind the page judges from the bytes itself.
// And a session's previous questions (the question sheet's C11): the list, one as it stood when it closed, and a text or an
// image that one captured, asked under the question that names it.
import { DoorStateSchema, type DoorState } from '@shared/ipc/schema/sheet';
import { SheetClosedLineSchema, SheetClosedQuestionSchema, type SheetClosedLine, type SheetClosedQuestion } from '@shared/sheet/closed';
import { AskAnsweredSchema, type AskAnswered, type AskGiven } from '@shared/sheet/asks';
import { SheetImageTypeSchema, SheetModelSchema, SheetPutResultSchema, type SheetBody, type SheetBodyRequest, type SheetImageType, type SheetLine, type SheetModel, type SheetPutResult } from '@shared/sheet/model';
import * as z from 'zod';
import { MessageFileSchema, MessageRepliedSchema, MessagesOverviewSchema, MessagesPageSchema, type MessageFile, type MessageReplied, type MessageReply, type MessagesOverview, type MessagesPage, type MessagesRead } from '@shared/messages/model';
import { lineText } from '@shared/task-board/lines';
import { ATTACHED_KINDS, VIDEO_MAX, type AttachedKind } from '@shared/attached-files/kinds';
import type { StageAnswer } from '@shared/attached-files/stage';
import { BoardActResultSchema, BoardReadSchema, BoardStageSchema, isFileId, isTaskId, TaskReadSchema, type BoardActLine, type BoardActResult, type BoardRead, type TaskRead } from '@shared/task-board/model';
import { isPairing, type StoredPairing } from './credential';
import { BOARD, SEND } from './copy';

export type PairAnswer =
  | { ok: true; id: string; credential: string }
  | { ok: false; why: 'wrong'; left: number }
  | { ok: false; why: 'expired' | 'none' | 'busy' | 'not-saved' | 'failed' };

export type Done = { ok: true } | { ok: false; why: 'unproven' | 'not-saved' | 'failed' };

export type ReadAnswer = { ok: true; model: SheetModel | null; door: DoorState } | { ok: false; why: 'unproven' | 'unavailable' | 'failed' };
export type UploadAnswer = { ok: true; path: string } | { ok: false; why: string };
// The board's reads: what the service answered (its own negative values among them), or why it was not had: no proven
// connection, a spine that could not be had (503), or anything else
export type BoardAnswer = { ok: true; read: BoardRead } | { ok: false; why: 'unproven' | 'unavailable' | 'failed' };
export type TaskAnswer = { ok: true; read: TaskRead } | { ok: false; why: 'unproven' | 'unavailable' | 'failed' };
// A task's file: its bytes and the kind the service read from them, or `gone` (no such file, 404), or `failed` (no proven
// connection, a failure, an answer of another kind or none, or a read ended by its signal)
export type FileAnswer = { ok: true; kind: AttachedKind; bytes: Blob } | { ok: false; why: 'gone' | 'failed' };
export type PlayAnswer = { ok: true; kind: AttachedKind; url: string } | { ok: false; why: 'gone' | 'failed' };
const PlaySchema = z.strictObject({ url: z.string().regex(/^\/media\/[\w-]{43}$/), kind: z.enum(ATTACHED_KINDS) }); // this server's own address and no other
// The question sheet's C9, Track V (its MAWS plan's E5, §I3): a question's file by its hash, a picture as a reference's
// body (`ref=`) or a video by its own name (`video=`); its bytes whole as the body route sent them, or `gone` (no such
// file, 404, or a hash that is none), or `failed` (no proven connection, a failure, a body that did not run to the length
// it declared or declared none, or a read ended by its signal). The kind is the caller's to read from the bytes.
export type SheetFileOf = { ref: string } | { video: string };
export type BytesAnswer = { ok: true; bytes: Blob } | { ok: false; why: 'gone' | 'failed' };
// A linked copy's bytes (B9), whose kind the caller judges from them, or `gone` (no such copy, or one no listed task
// names, 404), or `failed` (no proven connection, a failure, an answer of another type or none, or a read ended by its
// signal)
export type LinkedAnswer = { ok: true; bytes: Uint8Array } | { ok: false; why: 'gone' | 'failed' };
// A sealed frame's address on the frame host, or `failed`
export type FrameAnswer = { ok: true; url: string } | { ok: false; why: 'failed' };

// A sealed frame's ticket, which both the board's host and the sheet's ask for (C9, §I4): one call, one implementation
export interface FrameApi {
  frame(document: string): Promise<FrameAnswer>; // a ticket for a sealed frame's document; not made, refused or not answered: `failed`
}

// The Messages page's requests (docs/doperpowers/specs/2026-12-24-messages-page-design.md), each answer held to its schema
export type MessagesAnswer<T> = { ok: true; read: T } | { ok: false; why: 'unproven' | 'unavailable' | 'failed' };
export interface MessagesApi {
  messages(): Promise<MessagesAnswer<MessagesOverview>>;
  project(id: string, asked: { unread: boolean; before: string | null }): Promise<MessagesAnswer<MessagesPage>>;
  read(mark: MessagesRead): Promise<MessagesAnswer<MessagesOverview>>; // what was read, answered with the counts since
  reply(asked: MessageReply): Promise<MessageReplied | 'unsure'>; // `unsure`: it left, and no answer came; the same key asked again sends nothing twice
  open(session: string): Promise<boolean>; // MAWS asked to show it; false where its app is not open, or it was not asked
  file(message: string, path: string): Promise<MessageFile>; // a file the message links, `failed` where it was not asked
}

export interface Api extends FrameApi {
  pair(code: string): Promise<PairAnswer>;
  unpair(expected?: StoredPairing): Promise<Done>; // `expected`: made only while the live proof is that pairing's
  read(session: string): Promise<ReadAnswer>;
  put(session: string, lines: SheetLine[]): Promise<SheetPutResult>; // not made, a failure, a 5xx or no answer in time: `failed`
  body(session: string, of: SheetBodyRequest): Promise<SheetBody>; // rejects where it could not be asked or read
  upload(session: string, image: { mediaType: SheetImageType; bytes: Uint8Array }): Promise<UploadAnswer>;
  bodyBytes(session: string, of: SheetFileOf, signal: AbortSignal): Promise<BytesAnswer>; // C9, Track V: a question's file, whole
  // The question sheet's C11: a session's previous questions, and one as it stood when it closed; null where it was not
  // had: no proven connection, a failure, or none of that name
  previous(session: string): Promise<SheetClosedLine[] | null>;
  previousQuestion(session: string, id: string): Promise<SheetClosedQuestion | null>;
  previousBody(session: string, id: string, ref: string): Promise<SheetBody>; // a text or an image that question captured; rejects as `body` does
  previousBytes(session: string, id: string, ref: string, signal: AbortSignal): Promise<BytesAnswer>; // the same image, whole, as `bodyBytes` has one
}

// An answer to a question asked with the tool before the sheet, or its dismissal; one with no answer in time is `unsure`
export interface AskApi {
  ask(given: AskGiven): Promise<AskAnswered>;
}

// The Task Board's requests, made by the same createApi
export interface BoardApi extends FrameApi {
  board(): Promise<BoardAnswer>; // the open tasks
  closed(): Promise<BoardAnswer>; // the tasks closed within their 30 days
  task(id: string): Promise<TaskAnswer>; // one task; an id that is no task's id is no such task, and nothing is asked
  act(lines: readonly BoardActLine[]): Promise<BoardActResult>; // not made, a failure, a 5xx or no answer in time: `failed`
  play(id: string, signal: AbortSignal): Promise<PlayAnswer>; // an address an element reads the file by, a video as it plays
  file(id: string, signal: AbortSignal): Promise<FileAnswer>; // a task's file's bytes; an id that is no file's id is `gone`, and nothing is asked
  linked(id: string, signal: AbortSignal): Promise<LinkedAnswer>; // B9: a linked copy's bytes; an id that is no copy's id is `gone`, and nothing is asked
  stage(file: Blob): Promise<StageAnswer>; // a file's bytes staged; past VIDEO_MAX `too-large` and nothing is sent
}

export const PUT_WAIT_MS = 30_000; // a Send with no answer by then failed, and is offered again under the same keys
const REPLY_WAIT_MS = 45_000; // one run of sminos's send, its finding included
export const UNPAIR_WAIT_MS = 10_000; // an Unpair with no answer by then is not confirmed (the pairing is forgotten already)
export const ACT_WAIT_MS = 30_000; // an act with no answer by then failed, and is offered again under the same key (P11)
const FRAME_HOST = 'sealed-frame.localhost'; // the page server's frame host (src/mawsd/sheet-page/headers.ts)
function isTicketAddress(url: string, port: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' && parsed.host === (port === '' ? FRAME_HOST : `${FRAME_HOST}:${port}`) && parsed.username === '' && parsed.password === '';
  } catch {
    return false;
  }
}

const sheetPath = (session: string) => `/api/sheets/${encodeURIComponent(session)}`;
const closedPath = (session: string, id: string) => `${sheetPath(session)}/closed/${encodeURIComponent(id)}`;
const HASH = /^[0-9a-f]{64}$/;
const bodyQuery = (of: SheetBodyRequest) => ('ref' in of ? `ref=${of.ref}` : 'text' in of ? `text=${of.text}` : `upload=${encodeURIComponent(of.upload.slice('uploads/'.length))}`);
const failed = (message: string): SheetPutResult => ({ ok: false, why: 'failed', message });

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export interface ApiDeps {
  proven(): StoredPairing | null; // the pairing the live connection proved, read at each request
  leaving?(): boolean; // the page is going (a reload, a close): a Send cut off by it settles nothing
  fetch?: typeof fetch;
  port?: string; // the page's own port, which a frame ticket's origin shares (`location.port` where not named)
}

const REFUSED_CODE = new Set(['expired', 'none']);

export function createApi(deps: ApiDeps): Api & BoardApi & AskApi & { inbox: MessagesApi } {
  const send = (url: string, init: RequestInit) => (deps.fetch ?? fetch)(url, { ...init, credentials: 'omit', cache: 'no-store' });
  const read = async (response: Response): Promise<Record<string, unknown>> => {
    try {
      const value: unknown = await response.json();
      return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };

  // A request that carries the credential, made only on a proven connection, and, where `expected` is named, only while
  // that connection proved that very pairing
  async function authorized(url: string, init: RequestInit, expected?: StoredPairing): Promise<Response | 'unproven'> {
    const pairing = deps.proven();
    if (pairing === null || (expected !== undefined && (expected.id !== pairing.id || expected.credential !== pairing.credential))) return 'unproven';
    return send(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${pairing.credential}` } });
  }

  // A read of the board's or of Messages: the service's answer held to its schema
  async function boardGet<T>(url: string, schema: z.ZodType<T>): Promise<{ ok: true; read: T } | { ok: false; why: 'unproven' | 'unavailable' | 'failed' }> {
    let response: Response | 'unproven';
    try {
      response = await authorized(url, { method: 'GET' });
    } catch {
      return { ok: false, why: 'failed' };
    }
    if (response === 'unproven') return { ok: false, why: 'unproven' };
    if (response.status === 503) return { ok: false, why: 'unavailable' };
    if (response.status !== 200) return { ok: false, why: 'failed' };
    const parsed = schema.safeParse(await read(response));
    return parsed.success ? { ok: true, read: parsed.data } : { ok: false, why: 'failed' };
  }

  // A JSON body posted, its answer held to its schema
  async function post<T>(url: string, body: unknown, schema: z.ZodType<T>): Promise<MessagesAnswer<T>> {
    try {
      const response = await authorized(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true });
      if (response === 'unproven') return { ok: false, why: 'unproven' };
      if (response.status === 503) return { ok: false, why: 'unavailable' };
      const parsed = schema.safeParse(response.status === 200 ? await read(response) : null);
      return parsed.success ? { ok: true, read: parsed.data } : { ok: false, why: 'failed' };
    } catch {
      return { ok: false, why: 'failed' };
    }
  }

  // One member of a read's answer held to its schema, or null where it was not had
  async function readMember<T>(url: string, member: string, schema: z.ZodType<T>): Promise<T | null> {
    try {
      const response = await authorized(url, { method: 'GET' });
      if (response === 'unproven' || response.status !== 200) return null;
      const parsed = schema.safeParse((await read(response))[member]);
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  // A body as text or an image's bytes; rejects where it could not be asked or read
  async function bodyAt(url: string): Promise<SheetBody> {
    const response = await authorized(url, { method: 'GET' });
    if (response === 'unproven') throw new Error('not connected');
    if (response.status === 404) return { kind: 'gone' };
    if (response.status !== 200) throw new Error(`answered ${response.status}`);
    const type = (response.headers.get('content-type') ?? '').split(';', 1)[0]!.trim().toLowerCase();
    if (type === 'text/plain') return { kind: 'text', text: await response.text() };
    const image = SheetImageTypeSchema.safeParse(type);
    if (!image.success) return { kind: 'gone' }; // rule 4: no other type is a body
    return { kind: 'image', mediaType: image.data, data: base64(new Uint8Array(await response.arrayBuffer())) };
  }

  // A file's bytes whole
  async function bytesAt(url: string, signal: AbortSignal): Promise<BytesAnswer> {
    try {
      const response = await authorized(url, { method: 'GET', signal });
      if (response === 'unproven') return { ok: false, why: 'failed' };
      if (response.status === 404) return { ok: false, why: 'gone' };
      const length = Number(response.headers.get('Content-Length') ?? Number.NaN);
      if (response.status !== 200 || !Number.isSafeInteger(length)) return { ok: false, why: 'failed' };
      const bytes = await response.blob();
      // a body cut short of the length it declared is no file: the route ends an answer that failed so
      return bytes.size === length ? { ok: true, bytes } : { ok: false, why: 'failed' };
    } catch {
      return { ok: false, why: 'failed' };
    }
  }

  return {
    async pair(code) {
      let response: Response;
      try {
        response = await send('/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      } catch {
        return { ok: false, why: 'failed' };
      }
      const body = await read(response);
      if (response.status === 200) return isPairing(body) ? { ok: true, id: body.id, credential: body.credential } : { ok: false, why: 'failed' };
      if (response.status === 403 && body.why === 'wrong' && typeof body.left === 'number') return { ok: false, why: 'wrong', left: body.left };
      if (response.status === 403 && REFUSED_CODE.has(body.why as string)) return { ok: false, why: body.why as 'expired' | 'none' };
      if (response.status === 429 && body.why === 'busy') return { ok: false, why: 'busy' };
      if (response.status === 503 && body.why === 'not-saved') return { ok: false, why: 'not-saved' };
      return { ok: false, why: 'failed' };
    },

    async unpair(expected) {
      // one deadline for the whole of it, the body of a refusal included
      const gave = new AbortController();
      const timer = setTimeout(() => gave.abort(), UNPAIR_WAIT_MS);
      try {
        let response: Response | 'unproven';
        try {
          response = await authorized('/api/unpair', { method: 'POST', signal: gave.signal }, expected);
        } catch {
          return { ok: false, why: 'failed' };
        }
        if (response === 'unproven') return { ok: false, why: 'unproven' };
        if (response.status === 204) return { ok: true };
        if (response.status === 500 && (await read(response)).why === 'not-saved') return { ok: false, why: 'not-saved' };
        return { ok: false, why: 'failed' };
      } finally {
        clearTimeout(timer);
      }
    },

    async read(session) {
      let response: Response | 'unproven';
      try {
        response = await authorized(sheetPath(session), { method: 'GET' });
      } catch {
        return { ok: false, why: 'failed' };
      }
      if (response === 'unproven') return { ok: false, why: 'unproven' };
      if (response.status === 503) return { ok: false, why: 'unavailable' };
      if (response.status !== 200) return { ok: false, why: 'failed' };
      const body = await read(response);
      const model = body.model === null ? { success: true as const, data: null } : SheetModelSchema.safeParse(body.model);
      const door = DoorStateSchema.safeParse(body.door);
      return model.success && door.success ? { ok: true, model: model.data, door: door.data } : { ok: false, why: 'failed' };
    },

    async put(session, lines) {
      let response: Response | 'unproven';
      try {
        response = await authorized(`${sheetPath(session)}/put`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lines }), signal: AbortSignal.timeout(PUT_WAIT_MS) });
      } catch {
        // A request the page's own going cut off is not a failure to record: its stored Send stays in flight, and the
        // next window offers it again past the door's limit (availability.ts), under the same keys
        if (deps.leaving?.()) return new Promise<SheetPutResult>(() => {});
        return failed(SEND.noAnswer);
      }
      if (response === 'unproven') return failed(SEND.notConnected);
      if (response.status !== 200) return failed(SEND.noAnswer);
      const result = SheetPutResultSchema.safeParse(await read(response));
      return result.success ? result.data : failed(SEND.noAnswer);
    },

    async ask(given) {
      try {
        const response = await authorized('/api/asks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(given), signal: AbortSignal.timeout(PUT_WAIT_MS) });
        if (response === 'unproven') return { ok: false, why: 'refused', message: SEND.notConnected };
        if (response.status === 503) return { ok: false, why: 'refused', message: SEND.servicesDown };
        const answered = AskAnsweredSchema.safeParse(response.status === 200 ? await read(response) : null);
        return answered.success ? answered.data : { ok: false, why: 'unsure' };
      } catch {
        return { ok: false, why: 'unsure' }; // it left, and no answer came
      }
    },

    body: (session, of) => bodyAt(`${sheetPath(session)}/body?${bodyQuery(of)}`),

    async upload(session, image) {
      let response: Response | 'unproven';
      try {
        response = await authorized(`${sheetPath(session)}/uploads`, { method: 'POST', headers: { 'Content-Type': image.mediaType }, body: image.bytes.slice().buffer });
      } catch {
        return { ok: false, why: SEND.imageNotSaved };
      }
      if (response === 'unproven' || response.status !== 200) return { ok: false, why: SEND.imageNotSaved };
      const body = await read(response);
      if (body.ok === true && typeof body.path === 'string') return { ok: true, path: body.path };
      return { ok: false, why: typeof body.why === 'string' ? body.why : SEND.imageNotSaved };
    },

    async bodyBytes(session, of, signal) {
      const hash = 'video' in of ? of.video : of.ref;
      return HASH.test(hash) ? bytesAt(`${sheetPath(session)}/body?${'video' in of ? 'video' : 'ref'}=${hash}`, signal) : { ok: false, why: 'gone' };
    },

    previous: (session) => readMember(`${sheetPath(session)}/closed`, 'closed', SheetClosedLineSchema.array()),
    previousQuestion: (session, id) => readMember(closedPath(session, id), 'question', SheetClosedQuestionSchema),
    previousBody: (session, id, ref) => bodyAt(`${closedPath(session, id)}/body?ref=${ref}`),
    previousBytes: async (session, id, ref, signal) => (HASH.test(ref) ? bytesAt(`${closedPath(session, id)}/body?ref=${ref}`, signal) : { ok: false, why: 'gone' }),

    inbox: {
      messages: () => boardGet('/api/messages', MessagesOverviewSchema),
      project: (id, { unread, before }) => boardGet(`/api/messages/project/${encodeURIComponent(id)}?unread=${unread ? 1 : 0}${before === null ? '' : `&before=${before}`}`, MessagesPageSchema),
      read: (mark) => post('/api/messages/read', mark, MessagesOverviewSchema),
      async reply(asked) {
        try {
          const response = await authorized('/api/messages/reply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(asked), signal: AbortSignal.timeout(REPLY_WAIT_MS) });
          if (response === 'unproven' || response.status === 401) return { ok: false, why: SEND.notConnected };
          if (response.status === 503) return { ok: false, why: SEND.servicesDown };
          const replied = MessageRepliedSchema.safeParse(response.status === 200 ? await read(response) : null);
          return replied.success ? replied.data : 'unsure';
        } catch {
          return 'unsure';
        }
      },
      open: async (session) => {
        const answer = await post('/api/messages/open', { session }, z.strictObject({ opened: z.boolean() }));
        return answer.ok && answer.read.opened;
      },
      file: async (message, path) => {
        const answer = await post('/api/messages/file', { message, path }, MessageFileSchema);
        return answer.ok ? answer.read : { ok: false, why: 'failed' };
      },
    },

    board: () => boardGet('/api/tasks', BoardReadSchema),
    closed: () => boardGet('/api/tasks/closed', BoardReadSchema),
    task: (id) => (isTaskId(id) ? boardGet(`/api/tasks/${id}`, TaskReadSchema) : Promise.resolve({ ok: true, read: { ok: true, task: null } })),

    async play(id, signal) {
      if (!isFileId(id)) return { ok: false, why: 'gone' };
      try {
        const response = await authorized(`/api/tasks/files/${id}/play`, { method: 'POST', signal });
        if (response === 'unproven') return { ok: false, why: 'failed' };
        if (response.status === 404) return { ok: false, why: 'gone' };
        const played = PlaySchema.safeParse(response.status === 200 ? await read(response) : null);
        return played.success ? { ok: true, ...played.data } : { ok: false, why: 'failed' };
      } catch {
        return { ok: false, why: 'failed' };
      }
    },

    async file(id, signal) {
      if (!isFileId(id)) return { ok: false, why: 'gone' };
      try {
        const response = await authorized(`/api/tasks/files/${id}`, { method: 'GET', signal });
        if (response === 'unproven') return { ok: false, why: 'failed' };
        if (response.status === 404) return { ok: false, why: 'gone' };
        const kind = response.headers.get('Content-Type');
        if (response.status !== 200 || !ATTACHED_KINDS.includes(kind as AttachedKind)) return { ok: false, why: 'failed' };
        return { ok: true, kind: kind as AttachedKind, bytes: await response.blob() };
      } catch {
        return { ok: false, why: 'failed' };
      }
    },

    async linked(id, signal) {
      if (!isFileId(id)) return { ok: false, why: 'gone' };
      try {
        const response = await authorized(`/api/tasks/links/${id}`, { method: 'GET', signal });
        if (response === 'unproven') return { ok: false, why: 'failed' };
        if (response.status === 404) return { ok: false, why: 'gone' };
        if (response.status !== 200 || response.headers.get('Content-Type') !== 'application/octet-stream') return { ok: false, why: 'failed' };
        return { ok: true, bytes: new Uint8Array(await response.arrayBuffer()) };
      } catch {
        return { ok: false, why: 'failed' };
      }
    },

    async frame(document) {
      try {
        const response = await authorized('/api/frames', { method: 'POST', headers: { 'Content-Type': 'text/html; charset=utf-8' }, body: document });
        if (response === 'unproven' || response.status !== 200) return { ok: false, why: 'failed' };
        const { url } = await read(response);
        // an address under the frame host's origin at the page's own port and nothing else: no other scheme (a `blob:`
        // of that origin included), host, port or user
        return typeof url === 'string' && isTicketAddress(url, deps.port ?? location.port) ? { ok: true, url } : { ok: false, why: 'failed' };
      } catch {
        return { ok: false, why: 'failed' };
      }
    },

    async stage(file) {
      if (file.size > VIDEO_MAX) return { ok: false, why: 'too-large', message: BOARD.stageTooLarge };
      try {
        const response = await authorized('/api/tasks/files', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
        if (response === 'unproven') return { ok: false, why: 'failed', message: BOARD.notConnected };
        if (response.status === 429) return { ok: false, why: 'busy', message: BOARD.stageBusy };
        if (response.status === 413) return { ok: false, why: 'too-large', message: BOARD.stageTooLarge };
        if (response.status !== 200) return { ok: false, why: 'failed', message: BOARD.noAnswer };
        const answer = BoardStageSchema.safeParse(await read(response));
        if (!answer.success) return { ok: false, why: 'failed', message: BOARD.noAnswer };
        const staged = answer.data;
        if (staged.ok) return 'file' in staged ? { ok: true, file: staged.file } : { ok: false, why: 'failed', message: BOARD.noAnswer };
        // the service's own refusal: what a card can say of it, and the rest as a failure to try again
        const why = staged.why === 'busy' || staged.why === 'kind' || staged.why === 'too-large' || staged.why === 'full' ? staged.why : 'failed';
        return { ok: false, why, message: staged.message };
      } catch {
        return { ok: false, why: 'failed', message: BOARD.noAnswer };
      }
    },

    async act(lines) {
      // one deadline for the whole of it, the answer's body included
      const gave = new AbortController();
      const timer = setTimeout(() => gave.abort(), ACT_WAIT_MS);
      try {
        const response = await authorized('/api/tasks/act', { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: lines.map(lineText).join('\n'), signal: gave.signal });
        if (response === 'unproven') return { ok: false, why: 'failed', message: BOARD.notConnected };
        if (response.status !== 200) return { ok: false, why: 'failed', message: BOARD.noAnswer };
        const result = BoardActResultSchema.safeParse(await read(response));
        return result.success ? result.data : { ok: false, why: 'failed', message: BOARD.noAnswer };
      } catch {
        return { ok: false, why: 'failed', message: BOARD.noAnswer };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
