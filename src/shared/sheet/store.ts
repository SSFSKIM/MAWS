// A sheet as a record of the hosted store, the `question` kind (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md,
// QS5 to QS8 and Interfaces, "The record"; the composite's sections 8 and 10): the body a record carries, the files it
// names, the notice its envelope asks for, and the id a private count carries in its stead. The kind that sends them is
// the endpoint's (src/endpoint/question/); Fleet View's sheet place reads a body with `QuestionBodySchema`.
//
// Pure: no Node builtin and no DOM, so a page can import it. The keyed digest is synchronous (the kind makes its records
// in one synchronous step), so it is HMAC over the dependency-free SHA-256 the composer already carries.
import * as z from 'zod';
import { STORE_FILE_MAX_BYTES, STORE_RECORD_MAX_FILES, type StoreBytes, type StoreNotice } from 'org-protocol';
import { sha256Bytes } from '@shared/composer/sha256';
import { waitingIds } from './cards';
import { SheetImageTypeSchema, SheetQuestionSchema, SheetSessionIdSchema, type SheetModel, type SheetQuestion } from './model';
import { SheetViewItemSchema, SheetViewPageSchema, viewItems, withdrawnOf, type SheetViewItem, type SheetWithdrawn } from './view';

export const QUESTION_KIND = 'question'; // STORE_KINDS.question
/** The revision of what a record holds. In the stamp, so a change of the body's shape reaches a machine that synced before it. */
export const QUESTION_PROJECTION = 1;
/** The sheet's set a door must know to take a press. */
export const QUESTION_DOOR_SET = 4;

/** A notice's line: at most this many UTF-16 units (the envelope's guard, `isStoreNotice`). */
const LINE_MAX = 240;
const NUMBER = /^q([1-9][0-9]{0,8})$/;

const Int0 = z.number().int().min(0);
const Keeper = z.string().min(1);
const QuestionId = SheetQuestionSchema.shape.id;

/** A `question` record's body. Its envelope is QS5's. */
export type QuestionBody =
  | {
      v: 1;
      session: string; // the storage session: the envelope's id
      keeper: string;
      keeperGen: number;
      formerKeepers: string[]; // oldest first; empty where no move touched the record
      fellBack?: true; // the record fell back: it takes no more answers. The successor is never named
      seq: number;
      items: SheetViewItem[]; // viewItems(model), whole; each reference's `changed` null, no `notDelivered.successor`
      withdrawn?: SheetWithdrawn[]; // withdrawnOf(model), where there are any
      digests: Record<string, string>; // by question id, for each open question: questionDigest
    }
  | { v: 1; session: string; keeper: string; keeperGen: number; unreadable: true };

/** A body as the kind sends it and a page reads it: closed at its top, each item as the sheet's view states it. */
export const QuestionBodySchema = z.union([
  z.strictObject({
    v: z.literal(1),
    session: SheetSessionIdSchema,
    keeper: Keeper,
    keeperGen: Int0,
    formerKeepers: z.array(Keeper),
    fellBack: z.literal(true).optional(),
    seq: Int0,
    items: z.array(SheetViewItemSchema),
    withdrawn: SheetViewPageSchema.shape.withdrawn.unwrap().min(1).optional(),
    digests: z.record(QuestionId, z.string().regex(/^[0-9a-f]{64}$/)),
  }),
  z.strictObject({ v: z.literal(1), session: SheetSessionIdSchema, keeper: Keeper, keeperGen: Int0, unreadable: z.literal(true) }),
]);

const numberOf = (id: string): number => {
  const match = NUMBER.exec(id);
  return match === null ? 0 : Number(match[1]);
};

/**
 * The newest question the record ever asked: the highest question number among its open, hidden, pending and closed
 * entries, which only a new ask can raise (sminos numbers questions from `nextId`, never reuses one, and keeps a closed
 * entry for the record's life). Null: it asked none.
 */
export function newestQuestion(model: SheetModel): string | null {
  const ids = [...model.open.map((q) => q.id), ...model.hidden.map((h) => h.id), ...model.pending.map((o) => o.id), ...Object.keys(model.closed)];
  let newest = 0;
  for (const id of ids) newest = Math.max(newest, numberOf(id));
  return newest === 0 ? null : `q${newest}`;
}

/** The first `max` UTF-16 units of a string, one fewer where the cut would split a surrogate pair. */
function cutUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/** A question's line (QS7): its header, else its text, cut to the envelope's bound; `Question` where both are empty. */
export function questionLine(question: Pick<SheetQuestion, 'header' | 'question'>): string {
  const text = question.header !== undefined && question.header !== '' ? question.header : question.question;
  return text === '' ? 'Question' : cutUnits(text, LINE_MAX);
}

/**
 * QS7: a notice while any question of the sheet waits (open, with no queued answer), none otherwise. Its id is the newest
 * question the record ever asked, so an older question that comes to be the newest one waiting is no news and an id never
 * goes back; its line is the newest waiting question's.
 */
export function questionNotice(model: SheetModel): StoreNotice | undefined {
  const waiting = new Set(waitingIds(model));
  let newest: SheetQuestion | null = null;
  for (const question of model.open) {
    if (!waiting.has(question.id)) continue;
    if (newest === null || numberOf(question.id) > numberOf(newest.id)) newest = question;
  }
  const id = newestQuestion(model);
  if (newest === null || id === null) return undefined;
  return { id, line: questionLine(newest) };
}

const BLOCK = 64;
const utf8 = new TextEncoder();

function hmacSha256(key: Uint8Array, message: Uint8Array): Uint8Array {
  const block = new Uint8Array(BLOCK);
  block.set(key.length > BLOCK ? sha256Bytes(key) : key);
  const pad = (byte: number, then: Uint8Array) => {
    const out = new Uint8Array(BLOCK + then.length);
    for (let i = 0; i < BLOCK; i++) out[i] = block[i]! ^ byte;
    out.set(then, BLOCK);
    return out;
  };
  return sha256Bytes(pad(0x5c, sha256Bytes(pad(0x36, message))));
}

/**
 * QS8: a private sheet's notice id, the first 32 hexadecimal digits of HMAC-SHA-256 under this machine's secret of the
 * storage session, a line feed and `question` (the newest question the record ever asked). The same at every sync,
 * different between sheets, and no question id; the hub, which knew the session while it was public, cannot match it.
 */
export function privateNoticeId(secret: Uint8Array, storage: string, question: string): string {
  const mac = hmacSha256(secret, utf8.encode(`${storage}\n${question}`));
  return Array.from(mac.subarray(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const IMAGE_TYPES: ReadonlySet<string> = new Set(SheetImageTypeSchema.options);

/**
 * QS6: the files a record names, its open questions' reference bodies, each by the hash the record keeps it under, its
 * `bytes` and its type: an image of the sheet's four types by its own, a text as `text/plain`, any other image as plain
 * bytes. At most `STORE_RECORD_MAX_FILES` distinct hashes, the first in the sheet's order; a body past the store's bound
 * for a file is named by none, and keeps its entry in the body.
 */
export function questionBytes(model: SheetModel): StoreBytes[] {
  const out = new Map<string, StoreBytes>();
  for (const question of model.open) {
    for (const reference of question.references) {
      if (out.size === STORE_RECORD_MAX_FILES) return [...out.values()];
      if (out.has(reference.sha256) || reference.bytes > STORE_FILE_MAX_BYTES) continue;
      const type = reference.kind === 'text' ? 'text/plain' : IMAGE_TYPES.has(reference.mediaType) ? reference.mediaType : 'application/octet-stream';
      out.set(reference.sha256, { sha256: reference.sha256, size: reference.bytes, type });
    }
  }
  return [...out.values()];
}

/**
 * QS5: a readable record's body: the keeper, its generation and its former keepers; the view's items whole, each
 * reference's `changed` sent null (it is computed from a file outside the record) and no outcome naming the successor
 * (`notDelivered` keeps `at` and `sent`); the fallback's withdrawn list; a digest for each open question (`digests`, which
 * the caller awaited). Held to `QuestionBodySchema`.
 */
export function questionBody(model: SheetModel, keeper: string, digests: Record<string, string>): QuestionBody {
  const items = viewItems(model).map((item): SheetViewItem => {
    if (item.part === 'open') return { part: 'open', question: { ...item.question, references: item.question.references.map((reference) => ({ ...reference, changed: null })) } };
    if (item.part === 'pending' && item.outcome.notDelivered !== undefined) {
      const notDelivered = { ...item.outcome.notDelivered };
      delete notDelivered.successor;
      return { part: 'pending', outcome: { ...item.outcome, notDelivered } };
    }
    return item;
  });
  const withdrawn = withdrawnOf(model);
  const body: QuestionBody = {
    v: 1,
    session: model.session,
    keeper,
    keeperGen: model.keeperGen ?? 0,
    formerKeepers: model.formerKeepers ?? [],
    ...(model.fallback === undefined ? {} : { fellBack: true as const }),
    seq: model.seq,
    items,
    ...(withdrawn.length === 0 ? {} : { withdrawn }),
    digests,
  };
  QuestionBodySchema.parse(body); // a body out of shape throws, and the read that made it gives no list
  return body;
}
