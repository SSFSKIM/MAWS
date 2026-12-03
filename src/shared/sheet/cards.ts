// The phone's cut of a sheet (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// §Q1, §Q4, V4, V14 and V15; the composite's §6, "What it reads" and "The count"): the view's items with each pending
// outcome carrying its receipt and not the answer's text, which may be another surface's and long; the references a
// phone may fetch a body for; the ids the notifier counts; a door's word as the model's `sent` would hold it; and one
// message of the part on a `cards` subscription. C6.1's `cutPages` cuts the items (src/shared/sheet/view.ts). Pure.
import * as z from 'zod';
import { SheetSentSchema, type SheetModel, type SheetOutcome, type SheetPutEntry, type SheetSent } from './model';
import { SheetViewPageSchema, viewItems, type SheetViewItem, type SheetViewPage } from './view';
import { outcomeReceiptCut, receiptOf } from './words';

/**
 * A pending outcome as the phone's part carries it (V14): a dismissal as it is; an answer whose text is what its card's
 * receipt draws of it (nothing where it has picks, which the receipt draws instead; else the text's receipt), with no
 * image and no text file, and `receiptCut` where that receipt cut a longer text, which the phone can no longer tell.
 * `OutcomeCard` draws the same receipt, its cut's mark included, from it as from the original.
 */
export function cardsOutcome(outcome: SheetOutcome): SheetOutcome {
  if (outcome.kind !== 'answer') return outcome;
  const mapped = {
    ...outcome,
    text: outcome.picks.length > 0 ? '' : receiptOf([], outcome.text),
    images: [],
    ...(outcomeReceiptCut(outcome) ? { receiptCut: true as const } : {}),
  };
  delete mapped.textFile;
  return mapped;
}

/**
 * C8 (the branch review): a phone that lists this in its `h1` reads a page's `withdrawn` (the questions a fallback
 * withdrew). An older phone's page schema is strict and refuses a page that carries it, so the endpoint sends the field
 * only to a phone that listed this name; to any other, the page goes without it.
 */
export const SHEET_WITHDRAWN = 'rl2.sheet-withdrawn';

/** The phone's items: viewItems(model) with each `pending` item's outcome mapped by cardsOutcome. C6.1's cutPages cuts them. */
export function cardsItems(model: SheetModel): SheetViewItem[] {
  return viewItems(model).map((item): SheetViewItem => (item.part === 'pending' ? { part: 'pending', outcome: cardsOutcome(item.outcome) } : item));
}

/** The hashes a phone may fetch a body for: every reference of every question of model.open (V4). */
export function cardsReferences(model: SheetModel): ReadonlySet<string> {
  return new Set(model.open.flatMap((question) => question.references.map((reference) => reference.sha256)));
}

/** The ids the count counts: every question of model.open with no `queued` on it, in the model's order. */
export function waitingIds(model: SheetModel): string[] {
  return model.open.filter((question) => question.queued === undefined).map((question) => question.id);
}

/** The ids of every question not closed: model.open's and model.hidden's. A counted question stays counted while it is here (V16). */
export function liveIds(model: SheetModel): string[] {
  return [...model.open.map((question) => question.id), ...model.hidden.map((hidden) => hidden.id)];
}

/**
 * A door's entry for one line as the model's `sent` would hold it: null for `queued` (the view's own queued lines say
 * that); `applied` as `accepted`; any other state under its own name, with the verdict's fields the entry carries. An
 * entry that does not carry what the model's entry for its state holds is null too: no verdict is claimed that the
 * door did not give.
 */
export function sentOfPut(entry: SheetPutEntry): SheetSent | null {
  if (entry.state === 'queued') return null;
  const sent = SheetSentSchema.safeParse({ ...entry, state: entry.state === 'applied' ? 'accepted' : entry.state });
  return sent.success ? sent.data : null;
}

/**
 * One message of the part on a `cards` subscription (§Q4). A page's `fresh` (the branch review): every page of its cut
 * was read from a model the machine verified by that read (`sheet.cards`' `fresh`); a cut that is not fresh is drawn and
 * settles no act by what it no longer holds.
 */
export type SheetCardsBody = { sheet: { state: 'page'; page: SheetViewPage; unreadable: boolean; fresh: boolean } | { state: 'unavailable' } };
export const SheetCardsBodySchema: z.ZodType<SheetCardsBody> = z.strictObject({
  sheet: z.discriminatedUnion('state', [z.strictObject({ state: z.literal('page'), page: SheetViewPageSchema, unreadable: z.boolean(), fresh: z.boolean() }), z.strictObject({ state: z.literal('unavailable') })]),
});
