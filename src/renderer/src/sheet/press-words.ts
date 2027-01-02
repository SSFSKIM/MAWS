// What a sheet's cards draw of the presses its store's host holds (the hosted store's H7, "The look", KS6, KS11 and
// KS12, S4, S7: docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md). A press is drawn from where it stands
// and from its lines where the host holds them, whoever made it; a press with no lines draws nothing on a card. Each of
// its answer and dismissal lines names its question, whose card it stands on:
//
// - open: KS11's "Sent · waiting for ‹Mac›" (`waiting`) or "Sent · ‹Mac› has it" (`handed`) in the place of "Queued…", with Take back;
// - of unknown arrival: KS6's sentence, with Send again and no other act;
// - answered by a receipt that appended its lines, where the line has no verdict yet: queued, in the words H4's table
//   gives for the receipt's evidence (KS12), with Take back, and Edit where the copy shows the line queued too.
//
// A line with a verdict, and a press that ended with nothing appended, draw nothing here: the verdict is the model's and
// the memory's (memory.ts, `reconcileStore`), and between a verdict and the copy that shows it the card reads `settling` (KS11), which offers
// neither Take back nor Edit. A later press on a question stands over an earlier one. A part's presses are the whole
// kind's, so only those of this sheet's record are read.
//
// A press the copy already shows queued (`edit`) is drawn as the copy's queued answer is, conflict and Edit and all, in
// its receipt's words. Any other stands over the card's answer: its draft is kept and not drawn, and Send leaves it out
// (`standsOver`, the one rule the card and the Send plan read).
//
// M4: a Take back of a waiting press cancels the whole Send, so where that Send carried more than one answer the card
// says so first (`takeBackAll`). A retract line still out (`retractsOut`) stands on the card whose answer it targets,
// the one a press carries or the copy's queued one: that card offers neither Take back nor Edit until the retract's
// verdict, and where the retract's own arrival is not known, KS6's words with its Send again.
import { dateFormats, formatDateTime } from '@shared/app/date-format';
import { waitingQuestions, type SheetLine, type SheetModel, type SheetSummary } from '@shared/sheet/model';
import { QUESTION_DOOR_SET } from '@shared/sheet/store-host';
import { copyBehind, type PartCopy, type StorePress } from '@shared/store-host/host';
import { SHEET_WORDS } from './copy';

const W = SHEET_WORDS.store;

/** What a question's card draws in the place of its queued answer. `key`: the line's, which Take back names; `again`:
 *  the press Send again names. */
export type CardPress = {
  key: string;
  answer: { picks: readonly string[]; text: string } | 'dismiss' | null; // null: a line whose words this page does not hold
  words: string;
  takeBack: boolean;
  edit: boolean;
  again: string | null;
  takeBackAll?: number; // a Take back cancels a waiting Send of this many answers, more than one: the card says so first
};

export interface SheetPresses {
  presses: readonly StorePress<SheetLine>[];
  settling: ReadonlyMap<string, 'applied' | 'other'>;
  mac: string;
  live: boolean | null; // the session's process, as the sheet's queued words read it today
}

/** A queued line's words by the receipt's evidence (H4's table): stopped; running on a step that cannot apply a
 *  press's line; else as the sheet says a queued line today. */
function queuedWords(receipt: Record<string, unknown>, mac: string, live: boolean | null): string {
  if (receipt.running === false) return SHEET_WORDS.queuedStopped;
  if (receipt.running === true && (receipt.startSet === null || (typeof receipt.startSet === 'number' && receipt.startSet < QUESTION_DOOR_SET))) return W.startWait(mac);
  return live === false ? SHEET_WORDS.queuedStopped : SHEET_WORDS.queued;
}

/** Whether a press stands over its card's answer, so that the card draws no draft and Send takes none for it. */
export const standsOver = (press: CardPress | undefined): press is CardPress => press !== undefined && !press.edit;

const answerOf = (line: SheetLine): CardPress['answer'] => (line.kind === 'dismiss' ? 'dismiss' : { picks: line.picks ?? [], text: line.text ?? '' });

/** What each open question's card draws of the presses, by question id; a question absent draws as the copy has it. */
export function cardPresses(model: Pick<SheetModel, 'session' | 'open'>, { presses, settling, mac, live }: SheetPresses): ReadonlyMap<string, CardPress> {
  const cards = new Map<string, CardPress>();
  const open = new Map(model.open.map((question) => [question.id, question]));
  for (const [id, verdict] of settling) {
    if (!open.has(id)) continue; // a hidden row's: `hiddenSettling` says it
    const queued = open.get(id)!.queued;
    // the copy's queued line, else (a copy older than the line's queueing) the applied verdict a press holds, with its
    // line where the host holds it (a press another page made holds none once answered: the card says it updates all the same)
    const applied = queued === undefined ? appliedVerdict(model.session, presses, id) : undefined;
    if (queued === undefined && applied === undefined) continue; // nothing of the line is known to say it of
    const drawn = queued === undefined ? { key: applied!.key, answer: applied!.line === undefined ? null : answerOf(applied!.line) } : { key: queued.key, answer: { picks: queued.picks, text: queued.text } };
    cards.set(id, { ...drawn, words: verdict === 'applied' ? W.appliedUpdating(mac) : W.updatingFrom(mac), takeBack: false, edit: false, again: null });
  }
  // a line a retract took back, which its own press still holds until its verdict comes: drawn as the copy draws it
  const retracted = new Set<string>();
  for (const { record, standing } of presses) {
    if (record !== model.session || standing.state !== 'answered' || !('verdicts' in standing)) continue;
    for (const verdict of Object.values(standing.verdicts)) if (verdict.verdict === 'retracted' && verdict.kind === 'retract' && typeof verdict.target === 'string') retracted.add(verdict.target);
  }
  for (const press of presses) {
    if (press.record !== model.session) continue; // another sheet's, whose question ids are its own
    const { standing } = press;
    const together = (press.lines ?? []).filter((line) => line.kind !== 'retract').length;
    for (const line of press.lines ?? []) {
      if (line.kind === 'retract' || line.id === undefined || !open.has(line.id) || retracted.has(line.key)) continue;
      const answer = answerOf(line);
      if (standing.state === 'waiting') cards.set(line.id, { key: line.key, answer, words: W.waitingFor(mac), takeBack: true, edit: false, again: null, ...(together > 1 ? { takeBackAll: together } : {}) });
      else if (standing.state === 'handed') cards.set(line.id, { key: line.key, answer, words: W.handedTo(mac), takeBack: true, edit: false, again: null });
      else if (standing.state === 'unknown') cards.set(line.id, { key: line.key, answer, words: W.notKnown, takeBack: false, edit: false, again: press.key });
      else if ('receipt' in standing && standing.receipt.sheet === 'appended' && !Object.hasOwn(standing.verdicts, line.key) && !settling.has(line.id)) {
        const shown = open.get(line.id)!.queued?.key === line.key;
        const words = answer === 'dismiss' ? SHEET_WORDS.queuedWord : queuedWords(standing.receipt, mac, live);
        cards.set(line.id, { key: line.key, answer, words, takeBack: true, edit: shown, again: null });
      }
    }
  }
  for (const [target, again] of retractsOut(model.session, presses)) {
    const id = [...cards].find(([, card]) => card.key === target)?.[0] ?? model.open.find((question) => question.queued?.key === target)?.id;
    if (id === undefined) continue;
    const card = cards.get(id);
    if (card !== undefined && card.key !== target) continue; // the question's answer is a later one (an Edit's)
    const queued = open.get(id)!.queued;
    const base: CardPress = card ?? { key: target, answer: { picks: queued?.picks ?? [], text: queued?.text ?? '' }, words: live === false ? SHEET_WORDS.queuedStopped : SHEET_WORDS.queued, takeBack: false, edit: false, again: null };
    cards.set(id, { key: base.key, answer: base.answer, words: again === null ? base.words : W.notKnown, takeBack: false, edit: false, again });
  }
  return cards;
}

/**
 * H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6): what a sheet drawn from its Mac's link draws of
 * this window's own presses still under way at the hub, once the sheet is the link's again: where each stands, and Send
 * again, which sends the same lines over the link under their own keys; a take back's stands on the card of the answer it
 * names. A line the link's model shows is drawn as it has it.
 */
export function carriedCards(model: Pick<SheetModel, 'session' | 'open' | 'sent' | 'pending'>, presses: readonly StorePress<SheetLine>[], mac: string, live: boolean | null): ReadonlyMap<string, CardPress> {
  const there = new Set([...model.open.flatMap((question) => question.queued?.key ?? []), ...model.sent.map((entry) => entry.key), ...model.pending.map((outcome) => outcome.key)]);
  const under = presses.filter((press) => press.lines?.every((line) => !there.has(line.key)) === true);
  const again = new Map(under.flatMap((press) => (press.standing.state === 'answered' || press.standing.state === 'lost' ? [] : (press.lines ?? []).map((line) => [line.kind === 'retract' ? line.target! : line.key, press.key] as const))));
  const cards = cardPresses(model, { presses: under, settling: new Map(), mac, live });
  return new Map([...cards].map(([id, card]) => [id, { key: card.key, answer: card.answer, words: card.words, takeBack: false, edit: false, again: again.get(card.key) ?? null }]));
}

/**
 * A copied sheet's summary as the presses leave it: a question whose card says its answer or its dismissal was sent waits
 * on the person no more, though the copy still shows it open, until the press is refused or given up and its card takes an
 * answer again. One whose press may not have arrived waits on, since its card asks to send it again; so does one the
 * record shows answered or dismissed whose Take back may not have. Every list and count of several sheets reads this one,
 * so no two of them disagree with each other or with the cards.
 */
export function summaryUnder(summary: SheetSummary, sheet: { model: SheetModel; settling: SheetPresses['settling'] }, presses: readonly StorePress<SheetLine>[]): SheetSummary {
  const cards = cardPresses(sheet.model, { presses, settling: sheet.settling, mac: '', live: null });
  const unsure = new Set([...retractsOut(sheet.model.session, presses)].flatMap(([target, again]) => (again === null ? [] : [target])));
  if (cards.size + unsure.size === 0) return summary;
  const waiting = waitingQuestions(sheet.model);
  const left = waiting.filter(({ id }) => !isSent(cards.get(id)));
  const dismissed = waiting.filter(({ id }) => isSent(cards.get(id)) && cards.get(id)!.answer === 'dismiss').length;
  const queued = sheet.model.open.filter((question) => question.queued !== undefined && unsure.has(question.queued.key)).length;
  const hidden = sheet.model.hidden.filter(({ key }) => unsure.has(key)).length;
  return {
    ...summary,
    open: left.length + queued + hidden,
    openIds: left.map(({ id }) => id),
    oldestAskedAt: left.map(({ askedAt }) => askedAt).sort()[0] ?? null,
    queued: summary.queued + waiting.length - left.length - dismissed - queued,
    hidden: summary.hidden + dismissed - hidden,
  };
}
const isSent = (card: CardPress | undefined): boolean => card !== undefined && card.again === null;

/** The key of a line the presses hold an `applied` verdict for that names question `id`, with the line where the host
 *  holds it. */
function appliedVerdict(session: string, presses: readonly StorePress<SheetLine>[], id: string): { key: string; line?: SheetLine } | undefined {
  for (const { record, standing, lines } of presses) {
    if (record !== session || standing.state !== 'answered' || !('verdicts' in standing)) continue;
    const key = Object.keys(standing.verdicts).find((line) => standing.verdicts[line]?.verdict === 'applied' && standing.verdicts[line]?.id === id);
    if (key !== undefined) return { key, line: lines?.find((entry) => entry.key === key) };
  }
  return undefined;
}

/**
 * The question each key a retract may name stands on, in one order wherever it is read (a retract's act as it is sent,
 * and a too-late verdict's note on a page that did not send it, so that both name the same question): an answer or a
 * dismissal this sheet's presses carry, handed or appended before the copy lists it; a queued answer's; a queued
 * dismissal's. A later source stands over an earlier one. A Map: a key named `__proto__` is a valid inbox key.
 */
export function targetsOf(model: Pick<SheetModel, 'session' | 'open' | 'hidden'>, presses: readonly StorePress<SheetLine>[]): Map<string, string> {
  const targets = new Map<string, string>();
  for (const press of presses) for (const line of press.lines ?? []) if (press.record === model.session && line.kind !== 'retract' && line.id !== undefined) targets.set(line.key, line.id);
  for (const question of model.open) if (question.queued) targets.set(question.queued.key, question.id);
  for (const hidden of model.hidden) targets.set(hidden.key, hidden.id);
  return targets;
}

/** The targets of this sheet's retract lines still out (their press waiting, handed or of unknown arrival, or appended
 *  with no verdict for the line yet), each with its press's key where that arrival is not known, else null. */
export function retractsOut(session: string, presses: readonly StorePress<SheetLine>[]): ReadonlyMap<string, string | null> {
  const out = new Map<string, string | null>();
  for (const press of presses) {
    if (press.record !== session) continue;
    const { standing } = press;
    for (const line of press.lines ?? []) {
      if (line.kind !== 'retract' || line.target === undefined) continue;
      if (standing.state === 'lost') continue; // H8: the hub never had it
      if (standing.state === 'unknown') out.set(line.target, press.key);
      else if (standing.state !== 'answered' || ('receipt' in standing && standing.receipt.sheet === 'appended' && !Object.hasOwn(standing.verdicts, line.key))) out.set(line.target, null);
    }
  }
  return out;
}

/** KS11: the words of a hidden row whose dismissal has a verdict the copy does not show yet, by question id. */
export function hiddenSettling(model: Pick<SheetModel, 'hidden'>, settling: ReadonlyMap<string, 'applied' | 'other'>, mac: string): ReadonlyMap<string, string> {
  return new Map(model.hidden.filter((hidden) => settling.has(hidden.id)).map((hidden) => [hidden.id, W.updatingFrom(mac)]));
}

/** KS3: the line a part whose copy is behind draws, at the sheet's head and the overview's, or null. The time it
 *  claims is the copy's (S9), its exact time `exact`; a part the hub dropped says that instead (KS10). Where the surface
 *  knows that the Mac cannot be reached (H8) it says so, and since when, as the board does. */
export function behindLine(copy: PartCopy, mac: string, now: number): { text: string; exact?: string } | null {
  if (copy.gone || !copyBehind(copy, now)) return null;
  if (copy.listed === null) return { text: W.noCopy(mac) };
  const ageOf = (at: string) => (now - Date.parse(at) < 60_000 ? null : dateFormats().age(now - Date.parse(at)));
  if (copy.reachable !== undefined && copy.reachable !== true) {
    const { since } = copy.reachable;
    return since === null ? { text: W.offline(mac, undefined) } : { text: W.offline(mac, ageOf(since)), exact: formatDateTime(Date.parse(since)) };
  }
  const age = ageOf(copy.listed);
  return { text: age === null ? W.copyJustNow(mac) : W.copyFrom(mac, age), exact: formatDateTime(Date.parse(copy.listed)) };
}
