// The page's SheetHost (§P; T17): what C3's components ask of a surface, answered through the page's requests (api.ts),
// each of which carries the credential only on a proven connection. A Send is one put, answered `failed` where it was
// not made, failed, met a 5xx or had no answer in 30 seconds, so C3's sheet offers the same lines again. A link opens in
// a new tab that has no opener. A pasted image is scaled as the app scales one, then uploaded; the record's service
// checks its bytes and writes it. A browser opens no file of the machine, so there is no `openFile`.
//
// Every write to the inbox (a Send, and a card's Dismiss and Take back, all of them `send`) is refused here while the
// model of the session on screen is not fresh (`writable`: from a connection's `paired` until the read after its
// `ready` is applied, T14), answered `failed` as a Send not made, so C3's sheet offers it again once it can. Editing a
// draft stays possible, a pasted image's upload included: it writes nothing the door reads until a Send names it.
//
// The question sheet's C9 (its MAWS plan's E6, §I4; Q3): an option's HTML preview is framed at a ticket the page mints for
// its document with the credential (`POST /api/frames`, the one call the board's host makes too), asked at every mount
// and none kept: a ticket the frame host dropped as its credential's oldest answers 404, and the frame part mints again.
// Its release forgets it, which asks nothing; a frame's pressed web link opens as `openLink` opens one.
//
// Track V (E5, E6, §I4): a question's file is fetched whole with the credential, a picture by the body route's `ref=` and
// a video by its `video=`, and drawn from an object URL of its bytes, made only once their first bytes are read as the
// kind asked and their length is within its bound: anything else is `gone`, whatever type the answer declared. A read its
// signal ended, or a body that ended short of its length, makes no URL.
//
// The question sheet's C11: the page has the record's history, the session's previous questions, each read by a route of
// its own with the credential; a picture one captured is asked through the question that names it, and drawn as above.
import type { AttachedFileLoad } from '@shared/attached-files/host';
import { ATTACHED_HEAD_BYTES, boundOf, isVideo, kindOfBytes, type AttachedKind } from '@shared/attached-files/kinds';
import type { SheetImageType, SheetPutResult } from '@shared/sheet/model';
import { downscaleImage } from '../../../src/renderer/src/composer/editor/attachments';
import type { SheetHost } from '../../../src/renderer/src/sheet';
import type { Api, BytesAnswer } from './api';
import { SEND } from './copy';

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

/** 'page-' and 26 characters of base32 from 16 random bytes */
function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return `page-${out}`;
}

// A file drawn from an object URL of the bytes an answer brought, by the rules of Track V above
async function fileOf(asked: Promise<BytesAnswer>, kind: AttachedKind, signal: AbortSignal): Promise<AttachedFileLoad> {
  const answer = await asked;
  if (signal.aborted) return { ok: false, why: 'failed' };
  if (!answer.ok) return answer;
  if (answer.bytes.size > boundOf(kind)) return { ok: false, why: 'gone' };
  const head = new Uint8Array(await answer.bytes.slice(0, ATTACHED_HEAD_BYTES).arrayBuffer());
  if (kindOfBytes(head) !== kind) return { ok: false, why: 'gone' };
  if (signal.aborted) return { ok: false, why: 'failed' };
  const url = URL.createObjectURL(new Blob([answer.bytes], { type: kind }));
  return { ok: true, url, release: () => URL.revokeObjectURL(url) };
}

const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

export function pageSheetHost(deps: {
  api: Api;
  downscale?: (blob: Blob, mediaType: string) => Promise<{ mediaType: string; data: string }>;
  open?: (url: string, target: string, features: string) => unknown;
  writable?: (session: string) => boolean; // the session is the one on screen and its model is fresh; a refusal reads as a Send made while no connection was proven
}): SheetHost {
  const { api } = deps;
  const writable = deps.writable ?? (() => true);
  const downscale = deps.downscale ?? downscaleImage;
  return {
    by: 'page',
    newKey,
    send: (session, lines) => (writable(session) ? api.put(session, lines) : Promise.resolve<SheetPutResult>({ ok: false, why: 'failed', message: SEND.notConnected })),
    openLink: (url) => void (deps.open ? deps.open(url, '_blank', 'noopener,noreferrer') : window.open(url, '_blank', 'noopener,noreferrer')),
    body: (session, of) => api.body(session, of),
    async frame(document) {
      const answer = await api.frame(document);
      return answer.ok ? { ok: true, url: answer.url, release: () => {} } : { ok: false };
    },
    file: (session, { sha256, kind }, signal) => fileOf(api.bodyBytes(session, isVideo(kind) ? { video: sha256 } : { ref: sha256 }, signal), kind, signal),
    history: {
      list: (session) => api.previous(session),
      question: (session, id) => api.previousQuestion(session, id),
      body: (session, id, ref) => api.previousBody(session, id, ref),
      file: (session, id, { sha256, kind }, signal) => fileOf(api.previousBytes(session, id, sha256, signal), kind, signal),
    },
    async saveImage(session, image) {
      let scaled: { mediaType: string; data: string };
      try {
        scaled = await downscale(new Blob([image.bytes.slice()], { type: image.mediaType }), image.mediaType);
      } catch {
        return { ok: false, why: SEND.imageNotSaved };
      }
      return api.upload(session, { mediaType: scaled.mediaType as SheetImageType, bytes: bytesOf(scaled.data) });
    },
  };
}
