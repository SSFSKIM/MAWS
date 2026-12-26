// UX wave U1b (docs/doperpowers/plans/2026-11-15-ux-wave-U1b-requests-in-transcript.md, Interfaces §A; decisions 4, 5
// and 15): the one definition of a session's waiting requests that every drawing of them reads (a transcript's rows and
// its end, the card column's card, the jump button), and where each is drawn in one transcript. The list is U1a's
// predicate, `waitsOnAnswer`: an item of the to-human view names no request and is not in it. Pure; no wire.
import type { AttentionItem } from '../graph/attention';
import type { ToolUseId } from '../graph/ids';
import { waitsOnAnswer } from './kinds';
import { isSheetItem } from './sheet-item';
import { isBoardItem } from './board-item';
import { questionSentence } from '../sheet/words';

const at = (item: AttentionItem) => Date.parse(item.createdAt);

const inOrder = (a: AttentionItem, b: AttentionItem) => at(a) - at(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const aged = new WeakMap<AttentionItem, AttentionItem>(); // an item with an older one's age, the same object while neither changes
function withAge(item: AttentionItem, other: AttentionItem): AttentionItem {
  if (at(other) >= at(item)) return item;
  const held = aged.get(item);
  if (held?.createdAt === other.createdAt) return held;
  const older = { ...item, createdAt: other.createdAt };
  aged.set(item, older);
  return older;
}

/**
 * One question of a session once. A question asked without waiting reaches this list by up to three ways: its place on
 * the session's sheet, its request over the terminal's bridge, and the dialog the terminal opens for it when the person
 * presses answer there. Listed beside each other they are one question asked twice, so the one that is open to be answered
 * stands for all of them, the dialog before the request before the sheet, with the age of the oldest: a request's time is
 * when this app first saw it, not when it was asked.
 *
 * The same question is: on the sheet and over the bridge, one call and one sentence (a call may ask several, and each keeps
 * its line but the one the request names); a dialog and a request, one asker and the first question word for word. Two that
 * differ in any of it both stay.
 */
export function askedOnce(items: readonly AttentionItem[]): AttentionItem[] {
  const asked = (item: AttentionItem) => item.kind === 'async_input' && !isSheetItem(item.id) && !isBoardItem(item.id);
  if (!items.some(asked)) return [...items];
  const list = new Map(items.map((item) => [item.id, item]));
  const join = (kept: AttentionItem, dropped: AttentionItem) => {
    list.set(kept.id, withAge(list.get(kept.id)!, list.get(dropped.id)!));
    list.delete(dropped.id);
  };
  const opened = new Set<string>(); // a dialog answers one request: another of the same words waits beside it
  for (const request of items.filter(asked).sort(inOrder)) {
    const sentence = questionSentence(request.summary);
    const listed = items.find((item) => isSheetItem(item.id) && item.appSessionId === request.appSessionId && item.request.toolUseId !== null && item.request.toolUseId === request.request.toolUseId && item.summary === sentence);
    if (listed !== undefined && list.has(listed.id)) join(request, listed);
    const dialog = items.find((item) => item.kind === 'question' && !opened.has(item.id) && item.appSessionId === request.appSessionId && item.request.agentId === request.request.agentId && item.summary === request.summary);
    if (dialog === undefined) continue;
    opened.add(dialog.id);
    join(dialog, request);
  }
  return [...list.values()];
}

/** A session's waiting requests, oldest first (`createdAt`, then id): its items for which `waitsOnAnswer` holds, each question once. */
export function waitingRequests(items: readonly AttentionItem[]): AttentionItem[] {
  return askedOnce(items.filter(waitsOnAnswer)).sort(inOrder);
}

/** The kinds answered in a form in the call's row: `question`, `plan`, `async_input`. Every other kind of the list is a card at the end. */
export const FORM_KINDS: ReadonlySet<AttentionItem['kind']> = new Set<AttentionItem['kind']>(['question', 'plan', 'async_input']);

// The question sheet's C3 M4 (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §H, S10; the composite's
// §8.1): a sheet question's item is in the list, so the "Waiting for you" card lists it, and is placed nowhere in a
// transcript: its call's row draws no form, the end no card, and the jump button, which reads the placed list, is not
// raised by it (the look's L4).
// The Task Board's B3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §19, Q12): a board item likewise, listed
// and placed nowhere: it names no call, and every way to it opens the board at its task.

/** The calls a transcript marks as waiting rows: the call each form-kind request of the list names, a sheet question's and a board item's none. */
export function waitingForms(items: readonly AttentionItem[]): ReadonlySet<ToolUseId> {
  const calls = new Set<ToolUseId>();
  for (const item of items) if (FORM_KINDS.has(item.kind) && item.request.toolUseId !== null && waitsOnAnswer(item) && !isSheetItem(item.id) && !isBoardItem(item.id)) calls.add(item.request.toolUseId);
  return calls;
}

export interface Placed { item: AttentionItem; place: 'row' | 'end' }
/**
 * The list with each request's place in one transcript.
 * `drawn`: the calls whose waiting row that transcript draws now (after its view's projection and its first-row cut).
 * `agent`: null for a session's own transcript, which lists every request of the session; an agent's id for that
 * agent's transcript, which lists only the requests whose `request.agentId` is the id.
 * A form-kind request is at `row` when `drawn` has its call, else at `end`; every other kind is at `end`. A sheet
 * question's item and a board item are not placed. A transcript draws a question at its call and the dialog opened for it at
 * the end, each where it is, so nothing is joined here (`askedOnce`).
 */
export function placeWaiting(items: readonly AttentionItem[], drawn: ReadonlySet<ToolUseId>, agent: string | null): Placed[] {
  return items
    .filter(waitsOnAnswer)
    .sort(inOrder)
    .filter((item) => !isSheetItem(item.id) && !isBoardItem(item.id) && (agent === null || item.request.agentId === agent))
    .map((item) => ({ item, place: FORM_KINDS.has(item.kind) && item.request.toolUseId !== null && drawn.has(item.request.toolUseId) ? 'row' : 'end' }));
}
