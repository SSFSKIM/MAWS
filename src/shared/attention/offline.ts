// The offline rule of a record's questions (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6, "When the
// Mac goes offline"): which of a record's questions wait, and which of them can be answered now, from the two roads that
// told of them: the link's word (its last summary) with its items, and the copy at the hub. Pure, and for one record.
//
// The costs it is weighed by, in order: an open question hidden from the owner; an answer applied twice or lost; a settled
// question offered again, which costs one refusal, since the door judges the question and its revision.
import type { AttentionItem } from '../graph/attention';
import type { SheetMark } from '../sheet/model';
import { questionOfItem } from './sheet-item';

/**
 * The link's word on a record: the mark and the open ids of its last summary, null where the summary had no mark.
 * `heard`: every question any word of the link's ever listed, which tells one it settled from one it had not heard of yet
 * (the items come on a feed of their own, and can be ahead of the summary as well as behind it). `gone`: the feed listed
 * the record and no longer does, so nothing is open there, as of just after its last mark.
 */
export type LinkWord = { mark: SheetMark | null; open: readonly string[]; heard: readonly string[]; gone?: true };

/**
 * The copy's word on a record: the mark of the body it was read from, and its questions that wait, as the items the Mac's
 * own spine would make. `newest`: the number of the newest question the body names, whatever became of it; 0 for none.
 */
export type CopyWord = { mark: SheetMark | null; items: readonly AttentionItem[]; newest: number; archived: boolean };

export type RecordWaits = {
  items: AttentionItem[];
  /** Those of `items` the copy holds at the revision shown, by item id: they can be answered while the hub is in reach. */
  held: ReadonlySet<string>;
  /** The questions the copy lists that a later word of the link's settled. */
  settled: string[];
  /** The link's word is the later. */
  linkLater: boolean;
};

/** Which of two marks is the later: below 0 for `a` before `b`, above for after, 0 for one state; null where they have no
 * order: two nonces, or a mark missing. */
export function markOrder(a: SheetMark | null, b: SheetMark | null): number | null {
  if (a === null || b === null || a.nonce !== b.nonce) return null;
  return a.seq - b.seq || a.bytes - b.bytes;
}

const numberOf = (id: string) => Number(id.slice(1));
/** Whether two items show one wording of the question; its revision is not in an item, so what it changes tells. */
const sameWording = (a: AttentionItem, b: AttentionItem) => a.summary === b.summary && a.request.toolUseId === b.request.toolUseId && a.createdAt === b.createdAt;

/**
 * The questions of one record that wait. `linkItems` are the link's items of the record as last told; `link` and `copy` are
 * null where that road has no word (never heard, a stub, an unreadable or missing record, a kind not sent).
 *
 * - The later word decides which questions are open. At one mark, or with no order between them, or with one word alone, a
 *   question either lists is open; a record the link let go of, at one mark with the copy, is the later.
 * - An item is no word, but the app was told of its question: one whose question no word can have settled stays.
 * - An open question is drawn by the copy where the copy holds it, and by the link's own item elsewhere, or where the link's
 *   word is the later and its item is worded otherwise, which is a revision the copy has not. An open id alone makes no
 *   item: the link's ids include an archived session's. An archived copy makes none either.
 */
export function waitsOfRecord(linkItems: readonly AttentionItem[], link: LinkWord | null, copy: CopyWord | null): RecordWaits {
  const byId = new Map<string, AttentionItem>();
  for (const item of linkItems) {
    const id = questionOfItem(item.id)?.questionId;
    if (id !== undefined) byId.set(id, item);
  }
  const copied = new Map((copy?.items ?? []).map((item) => [questionOfItem(item.id)!.questionId, item]));
  const order = link === null || copy === null ? null : markOrder(link.mark, copy.mark);
  const linkLater = link !== null && order !== null && (order > 0 || (order === 0 && link.gone === true));
  const copyLater = order !== null && order < 0;

  const open = (id: string): boolean => {
    const listed = link?.open.includes(id) === true;
    if (linkLater ? listed : copyLater ? copied.has(id) : listed || copied.has(id)) return true;
    if (!byId.has(id)) return false;
    // The item alone lists it. A word of the link's settles what it once listed; the copy's settles what it names or is past,
    // where the two have an order. With none, a copy older than the item could be all there is, so the item stands.
    if (link?.heard.includes(id) === true) return false;
    return order === null || numberOf(id) > copy!.newest;
  };

  const items: AttentionItem[] = [];
  const held = new Set<string>();
  // The copy's order is the sheet's; what only the link has comes after, in its own.
  for (const id of new Set([...copied.keys(), ...byId.keys()])) {
    if (!open(id)) continue;
    const theirs = byId.get(id);
    const ours = copied.get(id);
    if (ours !== undefined && copy?.archived !== true && !(theirs !== undefined && linkLater && !sameWording(theirs, ours))) {
      items.push(ours);
      held.add(ours.id);
    } else if (theirs !== undefined) items.push(theirs);
  }
  return { items, held, settled: [...copied.keys()].filter((id) => !open(id)), linkLater };
}
