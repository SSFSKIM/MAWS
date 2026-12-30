// A surface's memory of one session's sheet (S13 to S15; the C3 plan's §G): the drafts, the revision of each question
// the person last saw, the questions marked updated, the header of each question it drew, the acts this surface sent,
// and a Send in flight. A consumer keeps it per session, outside the components, so it survives a tab's unmount; it may
// be shown by two mounts at once, or by none, so every change below is a function of the memory as it is when applied,
// and a Send in flight is named by its attempt and settled only against that attempt. `reconcile` is the one place a new
// model changes it; the acts below are the person's.
import { isSheetSession, readsVerdict, type SheetLine, type SheetModel, type SheetPutResult, type SheetQuestion, type SheetSent, type SheetSentState } from '@shared/sheet/model';
import { pressable, type SheetShown } from '@shared/sheet/store-host';
import { hasAnswer, type QuestionDraft } from '@shared/sheet/words';
import type { Pressed, PressStanding, StorePress } from '@shared/store-host/host';
import type { DraftPicture } from './host';
import { SHEET_WORDS } from './copy';
import { targetsOf } from './press-words';

export interface SentAct {
  key: string;
  kind: 'answer' | 'dismiss' | 'retract';
  id: string | null; // the question: an answer's or a dismissal's own, a retract's target's
  draft: QuestionDraft | null; // an answer's draft as it was sent: restored when the answer is refused as stale
  sentAt: number;
  state: 'sending' | SheetSentState | 'failed'; // 'sending' until the model knows the key (S15)
  note: string | null; // what the sheet's head says of it: an act that came second, a retract too late
  header?: string; // H7's KS12: its question's header as drawn when sent, which a note names once the question is gone
  successor?: string; // H7's KS12: the session a conversation moved on to, where a press's `fell-back` receipt names it
  // H7: on a store's host, the press its host answered `recorded` or `unknown` with, until the host's presses show it:
  // its question waits meanwhile, so it is not sent again under a new key (`seenPresses` lets it go)
  press?: string;
  // H8: it went through the store, so a sheet drawn from the Mac's link waits for it only where the store still shows its
  // press: nothing the link says may ever name it
  stored?: true;
  // H8: its line was tried over a link whose answer never came, so it may be in the record already, or arrive there
  // later: a Take back of the press that carries it now must also withdraw the line itself
  tried?: true;
  // H8: what it sent could not go back into its field, which holds another answer: its note shows it
  apart?: true;
}

export interface SheetMemory {
  pictures?: ReadonlyMap<string, DraftPicture>;
  drafts: ReadonlyMap<string, QuestionDraft>;
  seen: ReadonlyMap<string, number>;
  marked: ReadonlySet<string>;
  headers: ReadonlyMap<string, string>; // the header of each question drawn, while it is listed or hidden: the hidden line's (the model's `hidden` has none)
  acts: readonly SentAct[];
  // the lines of one Send, held from the press until the door answers; `attempt` names the call that carries them now;
  // `unsure` (H8): a failed one its machine may have taken, which is not said to be unsent
  sending: { attempt: string; lines: readonly SheetLine[]; state: 'sending' | 'failed'; note: string | null; unsure?: true } | null;
  // H7: on a store's host, the verdicts' keys this memory made an act of or whose note the person closed, so that a
  // verdict the hub still holds is folded once (`foldVerdicts`, `closeStoreNote`); absent: none. A door's sheet sets it only
  // for a line of a press (H8, `reconcileLink`).
  folded?: ReadonlySet<string>;
  // H8: a Send held to be sent again that the copy cannot carry (its question is not there as it was answered), set aside
  // while the sheet is the store's, so the sheet's other questions can be answered; held again where it can be sent
  parked?: { attempt: string; lines: readonly SheetLine[]; state: 'failed'; note: string | null; unsure?: true };
  // H8: this device's presses whose lines the Mac has judged, by its link's word: nothing of them is under way, whatever
  // the hub still says, so the link's sheet draws them no more, until main has noted it for every window and both roads
  over?: ReadonlySet<string>;
}

export const EMPTY_MEMORY: SheetMemory = { drafts: new Map(), seen: new Map(), marked: new Set(), headers: new Map(), acts: [], sending: null };

const NOWHERE: ReadonlySet<string> = new Set();
const MAX_IMAGES = 8; // an inbox line's bound (the composite's §4.1)
const withImages = (draft: QuestionDraft, images: readonly string[]): QuestionDraft => {
  const all = [...new Set([...draft.images, ...images])].slice(0, MAX_IMAGES);
  return all.length === draft.images.length ? draft : { ...draft, images: all };
};
const sameAnswer = (a: QuestionDraft, b: QuestionDraft): boolean => a.text.trim() === b.text.trim() && a.picks.length === b.picks.length && a.picks.every((pick) => b.picks.includes(pick));
// A draft that is the one an act in flight carries, or one whose lines are held to be sent again: what the person sent,
// not what they may still change. An act whose Send the door released carries nothing.
const inFlight = (memory: SheetMemory, id: string, draft: QuestionDraft | undefined): boolean =>
  draft !== undefined &&
  memory.acts.some((act) => act.id === id && act.draft === draft && (act.state === 'sending' || (memory.sending?.lines.some((line) => line.key === act.key) ?? false)));

function noteOf(act: SentAct, sent: SheetSent, store: StoreReconcile | undefined): string | null {
  const id = act.id ?? ('id' in sent && typeof sent.id === 'string' ? sent.id : '');
  if (sent.state === 'too-late') return SHEET_WORDS.notes.tooLate(id);
  if (sent.state !== 'closed') return null;
  if (store !== undefined) return SHEET_WORDS.store.notApplied.closed(store.mac); // the owner's F4, on a store's sheet
  return SHEET_WORDS.notes[sent.how === 'answered' ? 'answered' : sent.how === 'dismissed' ? 'dismissed' : sent.how === 'withdrawn' ? 'withdrawn' : 'unknown'](id);
}

/** H7: a sheet drawn from a store's copy, whose model's `sent` holds the verdicts its presses carry (`sheetOfRecord`). */
export interface StoreReconcile {
  mac: string; // the machine's name, in the words that name it
}

/**
 * The memory as it stands against a new model. A question listed for the first time has its revision seen; one whose
 * revision passed the seen one is marked, its draft left at the revision it was typed against. Each act reads its state
 * from the model's `sent` by key: one the model knows drops the draft it carried, if the person typed nothing since; one
 * refused as stale puts that draft back and marks its question; one delivered or retracted is forgotten; one closed or
 * too late keeps its note until the person closes it. A question the model no longer lists loses its draft, its seen
 * revision and its mark. Answers the same memory when nothing changed.
 *
 * H7 (`store`, M4): on a store's sheet an applied line is forgotten at its verdict as well, since a copy never says
 * `delivered` and what follows is drawn from its outcomes alone; `closed` reads the owner's F4 words with the Mac's
 * name; and an act that gains a note keeps its question's header, which the note names once the question is gone.
 *
 * H8 (`elsewhere`): the questions this model does not list and the machine's other road does (its link, or its copy at the
 * hub), which it may be drawn from next: what the person did there is kept.
 */
export function reconcile(memory: SheetMemory, model: SheetModel, store?: StoreReconcile, elsewhere: ReadonlySet<string> = NOWHERE): SheetMemory {
  const listed = new Map(model.open.map((question) => [question.id, question]));
  const sent = new Map(model.sent.map((entry) => [entry.key, entry]));
  const drafts = new Map(memory.drafts);
  const seen = new Map(memory.seen);
  const marked = new Set(memory.marked);
  const headers = new Map(memory.headers);
  let actsChanged = false;

  const acts: SentAct[] = [];
  for (const act of memory.acts) {
    const entry = sent.get(act.key);
    if (!entry) {
      acts.push(act);
      continue;
    }
    // The first verdict seen retires the draft the act sent, if the person wrote nothing since: whatever the verdict,
    // a retracted one included, that draft was sent and is no longer theirs to send.
    const awaiting = act.state === 'sending' || act.state === 'failed';
    if (awaiting && act.id !== null && act.draft !== null && drafts.get(act.id) === act.draft) drafts.delete(act.id);
    if (entry.state === 'delivered' || entry.state === 'retracted' || (store !== undefined && entry.state === 'accepted')) {
      actsChanged = true;
      continue;
    }
    if (entry.state === 'stale' && act.state !== 'stale' && act.id !== null) {
      // The sent draft comes back unless the person wrote a newer answer meanwhile, which stands; any image pasted
      // since joins the one that comes back.
      const now = drafts.get(act.id);
      if (act.draft !== null && !hasAnswer(now)) drafts.set(act.id, withImages(act.draft, now?.images ?? []));
      marked.add(act.id);
    }
    const note = act.note ?? noteOf(act, entry, store);
    if (act.state === entry.state && act.note === note) acts.push(act);
    else {
      actsChanged = true;
      const header = store !== undefined && note !== null && act.header === undefined && act.id !== null ? memory.headers.get(act.id) : undefined;
      acts.push({ ...act, state: entry.state, note, ...(header === undefined ? {} : { header }) });
    }
  }

  const gone = (id: string) => !listed.has(id) && !elsewhere.has(id);
  for (const id of [...drafts.keys()]) if (gone(id)) drafts.delete(id);
  for (const id of [...seen.keys()]) if (gone(id)) seen.delete(id);
  for (const id of [...marked]) if (gone(id)) marked.delete(id);
  const hidden = new Set(model.hidden.map((entry) => entry.id));
  for (const id of [...headers.keys()]) if (gone(id) && !hidden.has(id)) headers.delete(id);
  for (const question of model.open) {
    if (question.header !== undefined && question.header !== '') headers.set(question.id, question.header);
    else headers.delete(question.id); // a revision without a header
  }
  for (const question of model.open) {
    const was = seen.get(question.id);
    if (was === undefined) seen.set(question.id, question.revision);
    else if (was < question.revision) marked.add(question.id);
  }

  const sameMap = <V>(a: ReadonlyMap<string, V>, b: ReadonlyMap<string, V>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
  const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((k) => b.has(k));
  const sameDrafts = sameMap(memory.drafts, drafts);
  const sameSeen = sameMap(memory.seen, seen);
  const sameMarked = sameSet(memory.marked, marked);
  const sameHeaders = sameMap(memory.headers, headers);
  if (sameDrafts && sameSeen && sameMarked && sameHeaders && !actsChanged) return memory;
  return {
    drafts: sameDrafts ? memory.drafts : drafts,
    seen: sameSeen ? memory.seen : seen,
    marked: sameMarked ? memory.marked : marked,
    headers: sameHeaders ? memory.headers : headers,
    acts: actsChanged ? acts : memory.acts,
    sending: memory.sending,
    ...(memory.folded === undefined ? {} : { folded: memory.folded }),
    ...(memory.parked === undefined ? {} : { parked: memory.parked }),
    ...(memory.over === undefined ? {} : { over: memory.over }),
  };
}

/**
 * The person's act on a card: its draft set (null: none), which confirms what they see. The question's revision is seen
 * again, and its mark, with the stale act behind it, clears (S14).
 */
export function editDraft(memory: SheetMemory, question: SheetQuestion, next: QuestionDraft | null): SheetMemory {
  const drafts = new Map(memory.drafts);
  if (next === null) drafts.delete(question.id);
  else drafts.set(question.id, next);
  const seen = new Map(memory.seen).set(question.id, question.revision);
  const marked = new Set(memory.marked);
  marked.delete(question.id);
  const acts = memory.acts.filter((act) => !(act.id === question.id && act.state === 'stale'));
  return { ...memory, drafts, seen, marked, acts };
}

/**
 * A Send pressed, or sent again: its exact lines held under the attempt that carries them, and an act per line, an act
 * already recorded under the key (a Send sent again) taken back to `sending`. Every act names its question: an answer's
 * or a dismissal's own, a retract's by the answer it travels with (an edit) or by `targets`, the question each queued
 * key stands on (a take back). Each answer's act records the draft its line was built from (`drafts`, the drafts the
 * person saw when they pressed Send), not the draft as it is when the Send is applied: a draft changed in between (an
 * image landed) is not the one sent, and stays a draft when the model shows the answer. One Send holds the memory at a
 * time: a new Send is applied only where none is held, and a Send sent again only over the very hold it was drawn for
 * (`over`, its attempt); otherwise the memory is answered unchanged, and the caller makes no call. `tried` (H8): the
 * lines were sent over the machine's link before, with no answer, and go by another road now.
 */
export function startSend(
  memory: SheetMemory,
  lines: readonly SheetLine[],
  now: number,
  attempt: string,
  { drafts, over = null, targets = new Map(), tried = false }: { drafts: ReadonlyMap<string, QuestionDraft>; over?: string | null; targets?: ReadonlyMap<string, string>; tried?: boolean },
): SheetMemory {
  if ((memory.sending?.attempt ?? null) !== over) return memory; // another Send holds the slot, or the one drawn for is gone
  const acts = [...memory.acts];
  lines.forEach((line, i) => {
    const at = acts.findIndex((act) => act.key === line.key);
    if (at >= 0) {
      const was = { ...acts[at]! };
      delete was.stored; // it goes by the road of this Send from now
      acts[at] = { ...was, state: 'sending', sentAt: now, ...(tried ? { tried: true as const } : {}) };
      return;
    }
    const next = lines[i + 1];
    const travelsWith = next?.kind === 'answer' ? (next.id ?? null) : null;
    const id = line.kind === 'retract' ? (travelsWith ?? targets.get(line.target ?? '') ?? null) : (line.id ?? null);
    const draft = line.kind === 'answer' && id !== null ? (drafts.get(id) ?? null) : null;
    acts.push({ key: line.key, kind: line.kind, id, draft, sentAt: now, state: 'sending', note: null, ...(tried ? { tried: true as const } : {}) });
  });
  // one its machine may have taken stays so, whatever becomes of the next try
  return { ...memory, acts, sending: { attempt, lines, state: 'sending', note: null, ...(memory.sending?.unsure && { unsure: true as const }) } };
}

const RELEASED: readonly string[] = ['refused', 'no-sheet', 'unavailable'];

/**
 * The door's answer to one attempt, settled once, against the memory as it is now: an answer to an attempt that no
 * longer holds the lines (a late answer, after another attempt or none), or to one already settled, changes nothing.
 * Sent: nothing is held, and what became of each act is the model's to say (S15). Refused, no sheet, or no door:
 * nothing was appended and the same lines would be refused again, so the hold is released, every draft kept (one a late
 * image waits beside joins it again), and the reason stands as a note. Busy, failed: the same lines are held to be sent
 * again, keys and all. `press` (H7): on a store's host, the press that carries the lines, which each of their acts names
 * until the host's presses show it.
 */
export function settle(memory: SheetMemory, attempt: string, result: SheetPutResult & { unsure?: true }, press: string | null = null): SheetMemory {
  const held = memory.sending;
  if (held === null || held.attempt !== attempt || held.state !== 'sending') return memory;
  if (result.ok && press !== null) {
    const keys = new Set(held.lines.map((line) => line.key));
    return { ...memory, sending: null, acts: memory.acts.map((act) => (keys.has(act.key) && act.state === 'sending' ? { ...act, press, stored: true as const } : act)) };
  }
  if (result.ok) return { ...memory, sending: null };
  const keys = new Set(held.lines.map((line) => line.key));
  if (!RELEASED.includes(result.why)) {
    const acts = memory.acts.map((act) => (keys.has(act.key) ? { ...act, state: 'failed' as const } : act));
    return { ...memory, acts, sending: { ...held, state: 'failed', note: result.message, ...(result.unsure && { unsure: true as const }) } };
  }
  const drafts = new Map(memory.drafts);
  const mine = memory.acts.filter((act) => keys.has(act.key));
  for (const act of mine) {
    if (act.id === null || act.draft === null) continue;
    const now = drafts.get(act.id);
    if (now === undefined || !hasAnswer(now)) drafts.set(act.id, withImages(act.draft, now?.images ?? []));
  }
  const noted = mine[0] ? [{ ...mine[0], state: 'failed' as const, note: SHEET_WORDS.notSentNote(result.message) }] : [];
  return { ...memory, drafts, acts: [...memory.acts.filter((act) => !keys.has(act.key)), ...noted], sending: null };
}

/**
 * H7: a store's Send whose call this window no longer has (a reload with the memory kept), let go once. A line the host's
 * presses or the copy show arrived (`arrived`, by key) is not lost: its act stays, for its press or the copy's queue to
 * draw and its verdict to settle. The rest are released as `settle` releases a refused put, their drafts kept, under one
 * note in `message`'s words. Nothing where the memory holds another attempt, or none.
 */
export function letGoLost(memory: SheetMemory, attempt: string, arrived: ReadonlySet<string>, message: string): SheetMemory {
  const held = memory.sending;
  if (held === null || held.attempt !== attempt || held.state !== 'sending') return memory;
  const unconfirmed = held.lines.filter((line) => !arrived.has(line.key));
  if (unconfirmed.length === 0) return { ...memory, sending: null };
  const keys = new Set(unconfirmed.map((line) => line.key));
  const settled = settle({ ...memory, sending: { ...held, lines: unconfirmed } }, attempt, { ok: false, why: 'refused', message });
  // the note is `message` whole: it does not say the Send failed, since it may have arrived
  return { ...settled, acts: settled.acts.map((act) => (keys.has(act.key) && act.state === 'failed' ? { ...act, note: message } : act)) };
}

/**
 * An image saved for a question's draft after the person pasted it: it joins the draft as it is now, at the revision
 * that draft was typed against, and confirms nothing. A draft already sent is what the person sent, so the image waits
 * in a draft of its own, which an answer released by the door joins again. Eight at most.
 */
export function attach(memory: SheetMemory, question: SheetQuestion, path: string, picture?: DraftPicture): SheetMemory {
  const now = memory.drafts.get(question.id);
  const base = now === undefined || inFlight(memory, question.id, now) ? { revision: now?.revision ?? question.revision, picks: [], text: '', images: [] } : now;
  if (base.images.length >= MAX_IMAGES || base.images.includes(path)) return memory;
  return { ...memory, ...(picture && { pictures: new Map(memory.pictures).set(path, picture) }), drafts: new Map(memory.drafts).set(question.id, { ...base, images: [...base.images, path] }) };
}

/** The person closed an act's note. */
export const closeNote = (memory: SheetMemory, key: string): SheetMemory => ({ ...memory, acts: memory.acts.filter((act) => act.key !== key) });

// ---- The hosted store's H7, M4 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "M4", KS12; S4, S7):
// a sheet given a store's host. A Send is one press, held by the slot only while the host's `press` is out (`startSend`
// and `settle` as a door's, the host's answer read as a put that queued every line or was refused); its acts stay as
// `startSend` made them while the press waits. What the copy and the presses say later is folded here, by the lines'
// keys, since the attempt is long done: a line's verdict through `reconcile`'s store mode, a press that ended with
// nothing appended by `endPresses`, and a verdict of a press no act of this memory holds by `foldVerdicts`. Each act
// keeps its question's header from the moment it is made (`withHeaders`), since the question may leave the sheet before
// the answer that settles the act is read.

type Answered = Extract<PressStanding, { state: 'answered' }>;
const NA = SHEET_WORDS.store.notApplied;

/** The words for a press refused because the sheet's session moved to another machine, which they name; null for any other. */
export const movedAway = (standing: PressStanding): string | null =>
  standing.state === 'answered' && 'refusal' in standing && standing.refusal === 'not-theirs' && standing.detail?.startsWith('@') === true ? NA.moved(standing.detail.slice(1)) : null;

/** Why a press ended with nothing appended, in KS12's words (H4's table): null for the hub's `cancelled`, which says
 *  nothing; undefined for a receipt that appended its lines, which each line's verdict settles. `lost` (H8): one the hub
 *  never had. */
export function endWords(standing: Answered | { state: 'lost' }, mac: string): string | null | undefined {
  if (standing.state === 'lost') return NA.neverArrived(mac);
  if ('end' in standing) return standing.end === 'cancelled' ? null : standing.end === 'expired' ? NA['too-old'](mac) : NA['machine-gone'](mac);
  if ('refusal' in standing) {
    const { refusal } = standing;
    if (refusal === 'malformed' || refusal === 'not-here') return NA.unread(mac);
    if (refusal === 'switched-off' && standing.detail === 'no-record') return NA['no-record'](mac);
    const away = movedAway(standing);
    if (away !== null) return away;
    return NA[refusal](mac);
  }
  const { sheet } = standing.receipt;
  if (sheet === 'appended') return undefined;
  if (sheet === 'none') return NA.none(mac);
  if (sheet === 'fell-back') return NA['fell-back'];
  return NA.unreadable(mac);
}

/** The session a `fell-back` receipt names as the one the conversation moved on to, where it names a sheet's session;
 *  no other receipt names one (H4's table: the successor is linked only where the `fell-back` receipt names it). */
function successorOf(receipt: Record<string, unknown>): string | undefined {
  if (receipt.sheet !== 'fell-back') return undefined;
  const { fallback } = receipt;
  const successor = typeof fallback === 'object' && fallback !== null ? (fallback as Record<string, unknown>).successor : undefined;
  return typeof successor === 'string' && isSheetSession(successor) ? successor : undefined;
}

/** Each act that names a question the sheet still draws keeps that question's header, which a note names later. */
function withHeaders(memory: SheetMemory): SheetMemory {
  if (!memory.acts.some((act) => act.header === undefined && act.id !== null && memory.headers.has(act.id))) return memory;
  return { ...memory, acts: memory.acts.map((act) => (act.header === undefined && act.id !== null && memory.headers.has(act.id) ? { ...act, header: memory.headers.get(act.id)! } : act)) };
}

/**
 * Each press of this sheet that ended with nothing appended (a receipt `none` or `fell-back`, or one this build cannot
 * read; a machine's refusal; the hub's `expired`, `machine-gone` or `cancelled`) ends the acts of its lines this memory
 * holds and still awaits, found by the lines' keys, as `settle`'s released branch ends a refused put's: each draft is
 * kept, back on its question where the question is still listed, and the press says why in one note, none for
 * `cancelled`. An act whose question is gone keeps its own draft and note, which shows the answer that was sent, since
 * `reconcile` would drop a draft put back. A line with a verdict, or one a Send in flight still holds, is not touched.
 * A `fell-back` receipt that names the session the conversation moved on to leaves it on each note (`successor`).
 * A press the hub never had (`lost`, H8) ended so as well, and a line whose verdict this build does not read. Where the
 * field holds another answer (H8: typed here before the question was answered elsewhere), that one stands, and a note
 * shows the one that was sent, for `cancelled` too.
 */
function endPresses(memory: SheetMemory, model: SheetModel, presses: readonly StorePress<SheetLine>[], mac: string): SheetMemory {
  const listed = new Set(model.open.map((question) => question.id));
  const held = new Set(memory.sending?.lines.map((line) => line.key) ?? []);
  let acts = memory.acts;
  let drafts: Map<string, QuestionDraft> | null = null;
  for (const press of presses) {
    const { standing } = press;
    if (press.record !== model.session || press.lines === null || (standing.state !== 'answered' && standing.state !== 'lost')) continue;
    const verdicts = 'verdicts' in standing ? standing.verdicts : {};
    const over = endWords(standing, mac);
    if (over === undefined && !hasUnread(press)) continue;
    const why = over === undefined ? NA.unreadable(mac) : over;
    const successor = 'receipt' in standing ? successorOf(standing.receipt) : undefined;
    let noted = false;
    for (const line of press.lines) {
      if (held.has(line.key) || (Object.hasOwn(verdicts, line.key) ? readsVerdict(verdicts[line.key]!.verdict) : over === undefined)) continue;
      const act = acts.find((entry) => entry.key === line.key && entry.state === 'sending');
      if (act === undefined) continue;
      const gone = act.kind !== 'retract' && act.id !== null && !listed.has(act.id);
      let apart = false;
      if (!gone && act.id !== null && act.draft !== null) {
        drafts ??= new Map(memory.drafts);
        const now = drafts.get(act.id);
        if (now === undefined || !hasAnswer(now)) drafts.set(act.id, withImages(act.draft, now?.images ?? []));
        else apart = !sameAnswer(now, act.draft);
      }
      const keep = apart || (why !== null && (gone || !noted));
      if (keep && !gone && !apart) noted = true;
      acts = keep ? acts.map((entry): SentAct => (entry === act ? { ...act, state: 'failed', note: why ?? NA.takenBack, ...(gone ? {} : apart ? { apart: true as const } : { draft: null }), ...(successor === undefined ? {} : { successor }) } : entry)) : acts.filter((entry) => entry !== act);
    }
  }
  return acts === memory.acts && drafts === null ? memory : { ...memory, acts, drafts: drafts ?? memory.drafts };
}

/**
 * A verdict no act of this memory holds (of a press another page or device made, or this page before a reload), read
 * from the model's `sent` (`sheetOfRecord` puts every verdict the presses carry there), made an act of its own, as a
 * door's verdict of this page's would be, once by its key: closed by the person, or acknowledged by an edit, it is not
 * made again for the page's life (`folded`, which also takes the key of each verdict an act of this memory holds, so
 * that one the person cleared is not made anew).
 * - `closed`: a note in F4's words with the Mac's name, its question named by the verdict's `id`;
 * - `too-late`: a note naming the question whose line the retract targets (`targetsOf`, as the sending page's act names
 *   it), else KS12's "A Take back sent from another page came too late.";
 * - `stale`, where its question is listed: the card's stale mark, which the person's edit clears (`editDraft`), as for a
 *   door's refused answer, with no draft to give back.
 * `applied` and `retracted` make nothing: the copy and the card say them. Nor does a verdict of a press that is told
 * elsewhere or not yet (`StorePress.quiet`, H8).
 */
function foldVerdicts(memory: SheetMemory, model: SheetModel, presses: readonly StorePress<SheetLine>[], mac: string, now: number): SheetMemory {
  const held = new Set(memory.acts.map((act) => act.key));
  const listed = new Set(model.open.map((question) => question.id));
  const targets = targetsOf(model, presses);
  const made: SentAct[] = [];
  const quiet = new Set(presses.flatMap(({ quiet: still, standing }) => (still === true && 'verdicts' in standing ? Object.keys(standing.verdicts) : [])));
  const seen: string[] = []; // a verdict an act of this memory holds is folded by `reconcile`, and once
  for (const sent of model.sent) {
    if (sent.state === 'queued' || memory.folded?.has(sent.key)) continue;
    if (held.has(sent.key)) {
      seen.push(sent.key);
      continue;
    }
    if (quiet.has(sent.key)) continue;
    const header = 'id' in sent && typeof sent.id === 'string' ? memory.headers.get(sent.id) : undefined;
    const kind = sent.kind === 'dismiss' ? ('dismiss' as const) : ('answer' as const);
    if (sent.state === 'closed') made.push({ key: sent.key, kind, id: sent.id, draft: null, sentAt: now, state: 'closed', note: NA.closed(mac), ...(header === undefined ? {} : { header }) });
    else if (sent.state === 'stale' && listed.has(sent.id)) made.push({ key: sent.key, kind, id: sent.id, draft: null, sentAt: now, state: 'stale', note: null });
    else if (sent.state === 'too-late') {
      const id = targets.get(sent.target) ?? null;
      made.push({ key: sent.key, kind: 'retract', id, draft: null, sentAt: now, state: 'too-late', note: id === null ? NA.tooLateElsewhere : SHEET_WORDS.notes.tooLate(id) });
    } else continue;
    held.add(sent.key);
  }
  if (made.length === 0 && seen.length === 0) return memory;
  return { ...memory, acts: made.length === 0 ? memory.acts : [...memory.acts, ...made], folded: new Set([...(memory.folded ?? []), ...seen, ...made.map((act) => act.key)]) };
}

/** Each act whose line can now be drawn or is settled lets its press go: the host's presses show the press with the act's
 *  line, or answered; the copy lists the line (queued, hidden, or with a verdict); or the act has its own verdict. A press
 *  shown only as a summary, with no lines, draws nothing of its question, which waits on. From then on the press stands
 *  over its card, or its verdict settles the act, and a press the hub later erases holds nothing back. */
function seenPresses(memory: SheetMemory, model: SheetModel, presses: readonly StorePress<SheetLine>[]): SheetMemory {
  const drawable = (act: SentAct) =>
    act.state !== 'sending' ||
    presses.some((entry) => entry.key === act.press && (entry.standing.state === 'answered' || (entry.lines?.some((line) => line.key === act.key) ?? false))) ||
    model.open.some((question) => question.queued?.key === act.key) ||
    model.hidden.some((entry) => entry.key === act.key) ||
    model.sent.some((entry) => entry.key === act.key);
  const shown = (act: SentAct) => act.press !== undefined && drawable(act);
  if (!memory.acts.some(shown)) return memory;
  return {
    ...memory,
    acts: memory.acts.map((act) => {
      if (!shown(act)) return act;
      const rest = { ...act };
      delete rest.press;
      return rest;
    }),
  };
}

/** A store's sheet's memory against its model and its host's presses: each act's header kept, each press now shown let
 *  go, what ended, what the verdicts no act holds make, then `reconcile`'s store mode. Answers the same memory when
 *  nothing changed. */
export function reconcileStore(memory: SheetMemory, model: SheetModel, presses: readonly StorePress<SheetLine>[], mac: string, now = Date.now(), elsewhere?: ReadonlySet<string>): SheetMemory {
  // headers kept before `reconcile` drops a question that left, and after it lists one newly drawn
  return withHeaders(reconcile(foldVerdicts(endPresses(seenPresses(withHeaders(memory), model, presses), model, presses, mac), model, presses, mac, now), model, { mac }, elsewhere));
}

// ---- The hosted store's H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6, "A Send keeps its lines
// and their keys until it is settled"): one memory of a sheet that is drawn from another Mac's link while that Mac is
// awake and from its copy at the hub while it is offline. A line keeps its key across the two, so the door applies it once
// whichever way it comes.

/**
 * A Send held to be sent again, met by the sheet on either road. Its lines are let go where the sheet already shows
 * every one of them in the record: it arrived, and its card says so; and, on a sheet drawn from the store, where a press
 * still under way carries them, whose card then stands for
 * them, with its Take back. One the copy cannot carry as it was answered is set aside (`parked`) until
 * it can be, or (`shown` null) until the sheet is the link's again.
 */
export function carryHold(memory: SheetMemory, model: SheetModel, shown: SheetShown | null, presses: readonly StorePress<SheetLine>[] = []): SheetMemory {
  const { sending, parked } = memory;
  const hold = parked ?? (sending?.state === 'failed' ? sending : undefined);
  if (shown !== null && hold !== undefined && presses.some((press) => press.record === model.session && isOut(press) && hold.lines.every((line) => press.lines?.some((entry) => entry.key === line.key)))) {
    const rest = { ...memory };
    delete rest.parked;
    const keys = new Set(hold.lines.map((line) => line.key));
    return { ...rest, sending: hold === sending ? null : sending, acts: memory.acts.map((act) => (keys.has(act.key) && act.state === 'failed' ? { ...act, state: 'sending' as const, note: null, stored: true as const } : act)) };
  }
  if (sending?.state === 'failed') {
    const there = keysIn(model);
    if (sending.lines.every((line) => there.has(line.key))) return { ...memory, sending: null };
    if (shown !== null && parked === undefined && !pressable(sending.lines, shown)) return { ...memory, sending: null, parked: { ...sending, state: 'failed' } };
  }
  if (parked !== undefined && sending === null && (shown === null || pressable(parked.lines, shown))) {
    const { parked: held, ...rest } = memory;
    return { ...rest, sending: held! };
  }
  return memory;
}

/** Whether a press's answer names a verdict this build does not read. */
const hasUnread = ({ lines, standing }: StorePress<SheetLine>): boolean =>
  'verdicts' in standing && (lines ?? []).some((line) => Object.hasOwn(standing.verdicts, line.key) && !readsVerdict(standing.verdicts[line.key]!.verdict));

/** Whether a press may still reach its Mac. */
const isOut = ({ standing }: StorePress<SheetLine>): boolean => standing.state === 'waiting' || standing.state === 'handed' || standing.state === 'unknown';

/** The lines a model shows in its record: queued on a question or as a dismissal, or judged. */
const keysIn = (model: SheetModel): Set<string> =>
  new Set([...model.open.flatMap((question) => (question.queued === undefined ? [] : [question.queued.key])), ...model.hidden.map((entry) => entry.key), ...model.sent.map((entry) => entry.key), ...model.pending.map((outcome) => outcome.key)]);

/**
 * The memory of a sheet drawn from a Mac's link, against its model, where presses of its own may still stand at the hub
 * (`presses`, this device's of this record): each press's answers are acts of this memory, whichever window or run of the
 * app made it, so the link is asked what became of them and a Send again carries their words; one of which the link gives a
 * verdict is over (`over`) and drawn no more; a press taken back when the sheet returned to the link gives its words back to their
 * field, as any press that ended with nothing appended does, and the rest is the door's `reconcile`.
 */
export function reconcileLink(memory: SheetMemory, model: SheetModel, presses: readonly StorePress<SheetLine>[], mac: string, elsewhere?: ReadonlySet<string>): SheetMemory {
  const judged = new Set([...model.sent.flatMap((entry) => (entry.state === 'queued' ? [] : [entry.key])), ...model.pending.map((outcome) => outcome.key)]);
  const mine = presses.filter((press) => press.record === model.session && press.lines !== null && memory.over?.has(press.key) !== true);
  const over = mine.filter((press) => press.lines!.some((line) => judged.has(line.key)));
  const under = mine.filter((press) => !over.includes(press));
  const held = under.filter((press) => isOut(press) || (endWords(press.standing as Answered | { state: 'lost' }, mac) === undefined && !hasUnread(press)));
  const recalled = held.reduce((current, press) => recallSend(current, press.lines!, press.recorded === null ? Date.now() : Date.parse(press.recorded)), memory);
  // the link's verdict is the one folded, so the same one from the hub later makes nothing
  const said = over.flatMap((press) => press.lines!.map((line) => line.key));
  const known = over.length === 0 ? recalled : { ...recalled, over: new Set([...(memory.over ?? []), ...over.map((press) => press.key)]), folded: new Set([...(memory.folded ?? []), ...said]) };
  const carried = under.length === 0 ? seenPresses(known, model, presses) : endPresses(seenPresses(withHeaders(known), model, presses), model, under, mac);
  return reconcile(carryHold(carried, model, null), model, undefined, elsewhere);
}

/**
 * A Send of a run of the app before this one, told now as not applied, put back into the memory as if this window had made
 * it: folded with its press's answer, its words return to their questions where those still wait, and else stand under
 * their note. A line this memory knows is left as it is.
 */
export function recallSend(memory: SheetMemory, lines: readonly SheetLine[], sentAt: number): SheetMemory {
  const known = new Set(memory.acts.map((act) => act.key));
  const acts = lines.flatMap((line): SentAct[] => {
    if (line.kind === 'retract' || line.id === undefined || known.has(line.key) || memory.folded?.has(line.key)) return [];
    const draft = line.kind === 'answer' ? { revision: line.revision ?? 1, picks: line.picks ?? [], text: line.text ?? '', images: line.images ?? [] } : null;
    return [{ key: line.key, kind: line.kind, id: line.id, draft, sentAt, state: 'sending', note: null, stored: true }];
  });
  return acts.length === 0 ? memory : { ...memory, acts: [...memory.acts, ...acts] };
}

/** Takes out again what `recallSend` put in (`recalled`, its acts) where another window gave the words back first: those not
 * edited since. */
export function unrecallSend(memory: SheetMemory, recalled: readonly SentAct[]): SheetMemory {
  const keys = new Set(recalled.map((act) => act.key));
  const words = new Set(recalled.map((act) => act.draft));
  const acts = memory.acts.filter((act) => !(keys.has(act.key) && (act.state === 'sending' || act.apart === true)));
  const drafts = new Map([...memory.drafts].filter(([, draft]) => !words.has(draft)));
  return acts.length === memory.acts.length && drafts.size === memory.drafts.size ? memory : { ...memory, acts, drafts };
}

/** The lines a Take back of a press must withdraw beside it: its answers and dismissals tried over a link before, by this
 * memory or, for a press of another window or run of the app, by what was kept with the press. */
export const triedLines = (memory: SheetMemory, press: Pick<StorePress<SheetLine>, 'lines' | 'tried'>): string[] =>
  (press.lines ?? []).flatMap((line) => (line.kind !== 'retract' && (press.tried === true || memory.acts.some((act) => act.key === line.key && act.tried === true)) ? [line.key] : []));

/** The person closed a note on a store's sheet: as `closeNote`, and its key is not noted again for the page's life. */
export const closeStoreNote = (memory: SheetMemory, key: string): SheetMemory => ({ ...closeNote(memory, key), folded: new Set(memory.folded).add(key) });

/** A store host's answer to one Send as the door's put `settle` reads: recorded, or of unknown arrival, is a put that
 *  queued every line (the press is the part's from then on, S4); `no` is a refused put, the hub's words its message. */
export const putOfPressed = (lines: readonly SheetLine[], pressed: Pressed): SheetPutResult =>
  pressed.sent === 'no' ? { ok: false, why: 'refused', message: pressed.message } : { ok: true, results: lines.map((line) => ({ key: line.key, state: 'queued' as const })) };
