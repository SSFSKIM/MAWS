// A surface's memory of one session's sheet (S13 to S15; the C3 plan's §G): the drafts, the revision of each question
// the person last saw, the questions marked updated, the header of each question it drew, the acts this surface sent,
// and a Send in flight. A consumer keeps it per session, outside the components, so it survives a tab's unmount; it may
// be shown by two mounts at once, or by none, so every change below is a function of the memory as it is when applied,
// and a Send in flight is named by its attempt and settled only against that attempt. `reconcile` is the one place a new
// model changes it; the acts below are the person's.
import type { SheetLine, SheetModel, SheetPutResult, SheetQuestion, SheetSent, SheetSentState } from '@shared/sheet/model';
import { hasAnswer, type QuestionDraft } from '@shared/sheet/words';
import { SHEET_WORDS } from './copy';

export interface SentAct {
  key: string;
  kind: 'answer' | 'dismiss' | 'retract';
  id: string | null; // the question: an answer's or a dismissal's own, a retract's target's
  draft: QuestionDraft | null; // an answer's draft as it was sent: restored when the answer is refused as stale
  sentAt: number;
  state: 'sending' | SheetSentState | 'failed'; // 'sending' until the model knows the key (S15)
  note: string | null; // what the sheet's head says of it: an act that came second, a retract too late
  header?: string; // H7's KS12: its question's header as drawn when sent, which a note names once the question is gone
}

export interface SheetMemory {
  drafts: ReadonlyMap<string, QuestionDraft>;
  seen: ReadonlyMap<string, number>;
  marked: ReadonlySet<string>;
  headers: ReadonlyMap<string, string>; // the header of each question drawn, while it is listed or hidden: the hidden line's (the model's `hidden` has none)
  acts: readonly SentAct[];
  // the lines of one Send, held from the press until the door answers; `attempt` names the call that carries them now
  sending: { attempt: string; lines: readonly SheetLine[]; state: 'sending' | 'failed'; note: string | null } | null;
}

export const EMPTY_MEMORY: SheetMemory = { drafts: new Map(), seen: new Map(), marked: new Set(), headers: new Map(), acts: [], sending: null };

const MAX_IMAGES = 8; // an inbox line's bound (the composite's §4.1)
const withImages = (draft: QuestionDraft, images: readonly string[]): QuestionDraft => {
  const all = [...new Set([...draft.images, ...images])].slice(0, MAX_IMAGES);
  return all.length === draft.images.length ? draft : { ...draft, images: all };
};
// A draft that is the one an act in flight carries, or one whose lines are held to be sent again: what the person sent,
// not what they may still change. An act whose Send the door released carries nothing.
const inFlight = (memory: SheetMemory, id: string, draft: QuestionDraft | undefined): boolean =>
  draft !== undefined &&
  memory.acts.some((act) => act.id === id && act.draft === draft && (act.state === 'sending' || (memory.sending?.lines.some((line) => line.key === act.key) ?? false)));

function noteOf(act: SentAct, sent: SheetSent): string | null {
  const id = act.id ?? ('id' in sent && typeof sent.id === 'string' ? sent.id : '');
  if (sent.state === 'too-late') return SHEET_WORDS.notes.tooLate(id);
  if (sent.state !== 'closed') return null;
  return SHEET_WORDS.notes[sent.how === 'answered' ? 'answered' : sent.how === 'dismissed' ? 'dismissed' : sent.how === 'withdrawn' ? 'withdrawn' : 'unknown'](id);
}

/**
 * The memory as it stands against a new model. A question listed for the first time has its revision seen; one whose
 * revision passed the seen one is marked, its draft left at the revision it was typed against. Each act reads its state
 * from the model's `sent` by key: one the model knows drops the draft it carried, if the person typed nothing since; one
 * refused as stale puts that draft back and marks its question; one delivered or retracted is forgotten; one closed or
 * too late keeps its note until the person closes it. A question the model no longer lists loses its draft, its seen
 * revision and its mark. Answers the same memory when nothing changed.
 */
export function reconcile(memory: SheetMemory, model: SheetModel): SheetMemory {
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
    if (entry.state === 'delivered' || entry.state === 'retracted') {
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
    const note = act.note ?? noteOf(act, entry);
    if (act.state === entry.state && act.note === note) acts.push(act);
    else {
      actsChanged = true;
      acts.push({ ...act, state: entry.state, note });
    }
  }

  for (const id of [...drafts.keys()]) if (!listed.has(id)) drafts.delete(id);
  for (const id of [...seen.keys()]) if (!listed.has(id)) seen.delete(id);
  for (const id of [...marked]) if (!listed.has(id)) marked.delete(id);
  const hidden = new Set(model.hidden.map((entry) => entry.id));
  for (const id of [...headers.keys()]) if (!listed.has(id) && !hidden.has(id)) headers.delete(id);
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
 * (`over`, its attempt); otherwise the memory is answered unchanged, and the caller makes no call.
 */
export function startSend(
  memory: SheetMemory,
  lines: readonly SheetLine[],
  now: number,
  attempt: string,
  { drafts, over = null, targets = new Map() }: { drafts: ReadonlyMap<string, QuestionDraft>; over?: string | null; targets?: ReadonlyMap<string, string> },
): SheetMemory {
  if ((memory.sending?.attempt ?? null) !== over) return memory; // another Send holds the slot, or the one drawn for is gone
  const acts = [...memory.acts];
  lines.forEach((line, i) => {
    const at = acts.findIndex((act) => act.key === line.key);
    if (at >= 0) {
      acts[at] = { ...acts[at], state: 'sending', sentAt: now };
      return;
    }
    const next = lines[i + 1];
    const travelsWith = next?.kind === 'answer' ? (next.id ?? null) : null;
    const id = line.kind === 'retract' ? (travelsWith ?? targets.get(line.target ?? '') ?? null) : (line.id ?? null);
    const draft = line.kind === 'answer' && id !== null ? (drafts.get(id) ?? null) : null;
    acts.push({ key: line.key, kind: line.kind, id, draft, sentAt: now, state: 'sending', note: null });
  });
  return { ...memory, acts, sending: { attempt, lines, state: 'sending', note: null } };
}

const RELEASED: readonly string[] = ['refused', 'no-sheet', 'unavailable'];

/**
 * The door's answer to one attempt, settled once, against the memory as it is now: an answer to an attempt that no
 * longer holds the lines (a late answer, after another attempt or none), or to one already settled, changes nothing.
 * Sent: nothing is held, and what became of each act is the model's to say (S15). Refused, no sheet, or no door:
 * nothing was appended and the same lines would be refused again, so the hold is released, every draft kept (one a late
 * image waits beside joins it again), and the reason stands as a note. Busy, failed: the same lines are held to be sent
 * again, keys and all.
 */
export function settle(memory: SheetMemory, attempt: string, result: SheetPutResult): SheetMemory {
  const held = memory.sending;
  if (held === null || held.attempt !== attempt || held.state !== 'sending') return memory;
  if (result.ok) return { ...memory, sending: null };
  const keys = new Set(held.lines.map((line) => line.key));
  if (!RELEASED.includes(result.why)) {
    const acts = memory.acts.map((act) => (keys.has(act.key) ? { ...act, state: 'failed' as const } : act));
    return { ...memory, acts, sending: { ...held, state: 'failed', note: result.message } };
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
 * An image saved for a question's draft after the person pasted it: it joins the draft as it is now, at the revision
 * that draft was typed against, and confirms nothing. A draft already sent is what the person sent, so the image waits
 * in a draft of its own, which an answer released by the door joins again. Eight at most.
 */
export function attach(memory: SheetMemory, question: SheetQuestion, path: string): SheetMemory {
  const now = memory.drafts.get(question.id);
  const base = now === undefined || inFlight(memory, question.id, now) ? { revision: now?.revision ?? question.revision, picks: [], text: '', images: [] } : now;
  if (base.images.length >= MAX_IMAGES || base.images.includes(path)) return memory;
  return { ...memory, drafts: new Map(memory.drafts).set(question.id, { ...base, images: [...base.images, path] }) };
}

/** The person closed an act's note. */
export const closeNote = (memory: SheetMemory, key: string): SheetMemory => ({ ...memory, acts: memory.acts.filter((act) => act.key !== key) });
