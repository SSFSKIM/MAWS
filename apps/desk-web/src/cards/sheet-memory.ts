// The phone's memory of each session's sheet (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// §Q6, V23; the composite's §6, "The sheet on the cards screen"), in the browser's storage, modelled on the local page's
// (apps/sheet-page/src/memory.ts): one entry a thing, every change an update (the components' `onMemory`) applied to the
// memory as stored at that moment and written as the difference it makes, the same draft objects restored on a read.
// The web app's origin serves every member and every machine, so every key is under the member, the device's pairing,
// the machine and the engine session together:
//
//   desk.sheet.<member>.<device>.<machine>.<session>.draft.<question>   { v: 1, touchedAt, draft }
//                                                   .seen.<question>    { v: 1, touchedAt, revision, marked }
//                                                   .header.<question>  { v: 1, touchedAt, header }
//                                                   .act.<key>          { v: 1, touchedAt, act }           a SentAct
//                                                   .send               { v: 1, touchedAt, attempt, at, lines, state, note, opId, opCreated, bound }
//                                                   .verdict.<key>      { v: 1, touchedAt, sent }          the door's or the query's word
//                                                   .queued.<key>       { v: 1, touchedAt, at }            the key was queued by `at`
//
// One Send holds a session's memory at a time (the components' `sending`), so its entry is one per session: written at
// its press, given the act's operation and its bound before the act's bytes leave (`markSend`), and removed when the
// memory's `sending` no longer holds those lines, never by an outcome alone; a Send pressed again over the same keys
// keeps the bound it was first sent with. The phone has no lookup, so what the door or a query said of a key is kept
// (`verdict.`) until the act it is of leaves the memory, and is what the model's `sent` is made of (`knownSent`); a key
// the door said was queued, or a whole view showed queued, is kept as such (`queued.`) with the time by which its line
// was in the inbox, so a whole view cut after that, which no longer holds it queued, settles its act by what is true in
// every history (`settleByView`). Forget and the device's start remove keys whole (sheet-keys.ts, which imports none of
// the sheet, so the device's start does not load the components); a pairing forgotten, in this tab or another, is
// written under no more (`scopeLive`, read before each write), whatever was in flight.
import { SheetSentSchema, type SheetLine, type SheetModel, type SheetPutEntry, type SheetSent } from '@shared/sheet/model';
import { sentOfPut } from '@shared/sheet/cards';
import { SheetBoundSchema, type SheetBound } from '@shared/sheet/bound';
import { hasAnswer, type QuestionDraft } from '@shared/sheet/words';
import { dropAttempt } from '../../../../src/renderer/src/sheet/attempts';
import { EMPTY_MEMORY, type SentAct, type SheetMemory } from '../../../../src/renderer/src/sheet/memory';
import { keysOf, parsed, scopeLive, scopePrefix, storageOf, type SheetScope } from './sheet-keys';
import { SHEET_CARDS_WORDS } from './sheet-words';

export { forgetSheets, onSheetsRevoked, restoreSheets, revokeSheets, scopeLive, scopePrefix, SHEET_REVOKED_KEY, SHEET_STORAGE_PREFIX, SHEET_SWEEP_MS, sweepSheets, type SheetRevoke, type SheetScope } from './sheet-keys';

/** A Send as stored: the components' hold and the act that carries it now. */
export type StoredSend = {
  attempt: string;
  at: number;
  lines: SheetLine[];
  state: 'sending' | 'failed';
  note: string | null;
  opId: string | null;
  opCreated: string | null;
  bound: SheetBound[] | null;
};

type Kind = 'draft' | 'seen' | 'header' | 'act' | 'verdict' | 'queued';
const CHANGED = 'desk-sheet-memory';

const keyOf = (scope: SheetScope, kind: Kind | 'send', name = ''): string => `${scopePrefix(scope)}${kind}${kind === 'send' ? '' : `.${name}`}`;


/** A scope's entries of `kind`, by name. */
function entriesOf(storage: Storage, scope: SheetScope, kind: Kind): Map<string, Record<string, unknown>> {
  const prefix = `${scopePrefix(scope)}${kind}.`;
  const found = new Map<string, Record<string, unknown>>();
  for (const key of keysOf(storage)) {
    if (!key.startsWith(prefix)) continue;
    const name = key.slice(prefix.length);
    const value = parsed(storage.getItem(key));
    if (name !== '' && value !== null) found.set(name, value);
  }
  return found;
}

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');
function isDraft(value: unknown): value is QuestionDraft {
  const draft = value as Partial<QuestionDraft> | null;
  return typeof draft === 'object' && draft !== null && typeof draft.revision === 'number' && isStrings(draft.picks) && typeof draft.text === 'string' && isStrings(draft.images) && (draft.replaces === undefined || typeof draft.replaces === 'string');
}
function isAct(value: unknown): value is SentAct {
  const act = value as Partial<SentAct> | null;
  return (
    typeof act === 'object' &&
    act !== null &&
    typeof act.key === 'string' &&
    typeof act.kind === 'string' &&
    (act.id === null || typeof act.id === 'string') &&
    (act.draft === null || isDraft(act.draft)) &&
    typeof act.sentAt === 'number' &&
    typeof act.state === 'string' &&
    (act.note === null || typeof act.note === 'string')
  );
}
const sameDraft = (a: QuestionDraft, b: QuestionDraft) => JSON.stringify(a) === JSON.stringify(b);
const sameKeys = (a: readonly SheetLine[], b: readonly SheetLine[]) => a.length === b.length && a.every((line, i) => line.key === b[i]!.key);

function sendOf(storage: Storage, scope: SheetScope): StoredSend | null {
  const value = parsed(storage.getItem(keyOf(scope, 'send')));
  if (value === null) return null;
  const { attempt, at, lines, state, note, opId, opCreated, bound } = value;
  if (typeof attempt !== 'string' || attempt === '' || typeof at !== 'number' || !Array.isArray(lines) || lines.length === 0 || (state !== 'sending' && state !== 'failed')) return null;
  if (!lines.every((line) => typeof (line as SheetLine | null)?.key === 'string') || (note !== null && typeof note !== 'string')) return null;
  const bounds = Array.isArray(bound) && bound.every((entry) => SheetBoundSchema.safeParse(entry).success) ? (bound as SheetBound[]) : null;
  return { attempt, at, lines: lines as SheetLine[], state, note: note as string | null, opId: typeof opId === 'string' ? opId : null, opCreated: typeof opCreated === 'string' ? opCreated : null, bound: bounds };
}

/** One session's memory as stored; EMPTY_MEMORY with none. An entry that does not parse is skipped. */
export function readMemory(scope: SheetScope, storage?: Storage | null): SheetMemory {
  const store = storageOf(storage);
  if (store === null) return EMPTY_MEMORY;
  const drafts = new Map<string, QuestionDraft>();
  for (const [name, value] of entriesOf(store, scope, 'draft')) if (isDraft(value.draft)) drafts.set(name, value.draft);
  const seen = new Map<string, number>();
  const marked = new Set<string>();
  for (const [name, value] of entriesOf(store, scope, 'seen')) {
    if (typeof value.revision === 'number') seen.set(name, value.revision);
    if (value.marked === true) marked.add(name);
  }
  const headers = new Map<string, string>();
  for (const [name, value] of entriesOf(store, scope, 'header')) if (typeof value.header === 'string') headers.set(name, value.header);
  const acts: SentAct[] = [];
  for (const value of entriesOf(store, scope, 'act').values()) {
    if (!isAct(value.act)) continue;
    const act = value.act;
    const shown = act.id === null || act.draft === null ? undefined : drafts.get(act.id);
    acts.push(shown !== undefined && sameDraft(shown, act.draft!) ? { ...act, draft: shown } : act); // the components compare drafts by identity
  }
  acts.sort((a, b) => a.sentAt - b.sentAt || (a.key < b.key ? -1 : 1));
  const send = sendOf(store, scope);
  const sending = send === null ? null : { attempt: send.attempt, lines: send.lines, state: send.state, note: send.note };
  if (drafts.size + seen.size + marked.size + headers.size + acts.length === 0 && sending === null) return EMPTY_MEMORY;
  return { drafts, seen, marked, headers, acts, sending };
}

/** The Send a session's memory holds, as stored. */
export function readSend(scope: SheetScope, storage?: Storage | null): StoredSend | null {
  const store = storageOf(storage);
  return store === null ? null : sendOf(store, scope);
}

const entry = (now: number, value: Record<string, unknown>) => JSON.stringify({ v: 1, touchedAt: now, ...value });

/** The difference between two memories, written: the Send's entry first, so a press the store will not keep writes nothing. */
function writeDiff(store: Storage, scope: SheetScope, before: SheetMemory, after: SheetMemory, now: number): void {
  if (before.sending !== after.sending) {
    const key = keyOf(scope, 'send');
    if (after.sending === null) store.removeItem(key);
    else {
      const held = sendOf(store, scope);
      const same = held !== null && sameKeys(held.lines, after.sending.lines) ? held : null; // the same Send, pressed again or settled
      const press = after.sending.state === 'sending' && after.sending.attempt !== before.sending?.attempt;
      store.setItem(
        key,
        entry(now, {
          attempt: after.sending.attempt,
          at: press || same === null ? now : same.at,
          lines: after.sending.lines,
          state: after.sending.state,
          note: after.sending.note,
          opId: same?.opId ?? null,
          opCreated: same?.opCreated ?? null,
          bound: same?.bound ?? null,
        }),
      );
    }
  }
  for (const id of new Set([...before.drafts.keys(), ...after.drafts.keys()])) {
    const is = after.drafts.get(id);
    if (before.drafts.get(id) === is) continue;
    if (is === undefined) store.removeItem(keyOf(scope, 'draft', id));
    else store.setItem(keyOf(scope, 'draft', id), entry(now, { draft: is }));
  }
  for (const id of new Set([...before.seen.keys(), ...after.seen.keys(), ...before.marked, ...after.marked])) {
    const revision = after.seen.get(id);
    const marked = after.marked.has(id);
    if (before.seen.get(id) === revision && before.marked.has(id) === marked) continue;
    if (revision === undefined && !marked) store.removeItem(keyOf(scope, 'seen', id));
    else store.setItem(keyOf(scope, 'seen', id), entry(now, { revision: revision ?? null, marked }));
  }
  for (const id of new Set([...before.headers.keys(), ...after.headers.keys()])) {
    const header = after.headers.get(id);
    if (before.headers.get(id) === header) continue;
    if (header === undefined) store.removeItem(keyOf(scope, 'header', id));
    else store.setItem(keyOf(scope, 'header', id), entry(now, { header }));
  }
  const acts = new Map(after.acts.map((act) => [act.key, act]));
  const had = new Map(before.acts.map((act) => [act.key, act]));
  for (const key of new Set([...had.keys(), ...acts.keys()])) {
    const act = acts.get(key);
    if (had.get(key) === act) continue;
    if (act === undefined) store.removeItem(keyOf(scope, 'act', key));
    else store.setItem(keyOf(scope, 'act', key), entry(now, { act }));
  }
  // What was said of a key lives as long as an act of it does
  const live = new Set([...after.acts.map((act) => act.key), ...(after.sending?.lines.map((line) => line.key) ?? [])]);
  for (const kind of ['verdict', 'queued'] as const) for (const name of entriesOf(store, scope, kind).keys()) if (!live.has(name)) store.removeItem(keyOf(scope, kind, name));
}

const changed = (scope: SheetScope) => globalThis.dispatchEvent?.(Object.assign(new Event(CHANGED), { prefix: scopePrefix(scope) }));

/**
 * One update of a session's memory: applied to the memory as stored now, and its difference written. A press the store
 * will not keep (no room) is written nothing of, and its call is never made: the components see no Send.
 */
export function updateMemory(scope: SheetScope, update: (current: SheetMemory) => SheetMemory, { storage, now = Date.now() }: { storage?: Storage | null; now?: number } = {}): void {
  const store = storageOf(storage);
  if (store === null || !scopeLive(scope, store)) return;
  const before = readMemory(scope, store);
  const after = update(before);
  if (after === before) return;
  try {
    writeDiff(store, scope, before, after, now);
  } catch (error) {
    if (after.sending?.state === 'sending' && after.sending.attempt !== before.sending?.attempt) dropAttempt(after.sending.attempt);
    console.error('desk: keeping the sheet’s memory', error);
  }
  changed(scope);
}

/**
 * The act that carries the Send now, written into its entry before the act leaves: its operation and its bound. Only
 * into a Send the memory still holds over these lines, under a pairing not forgotten: a hold that went while the act
 * was made (Forget, another tab's settling) is not made again. Whether it was written.
 */
export function markSend(scope: SheetScope, lines: readonly SheetLine[], act: { opId: string; opCreated: string; bound: readonly SheetBound[] }, { storage, now = Date.now() }: { storage?: Storage | null; now?: number } = {}): boolean {
  const store = storageOf(storage);
  if (store === null || !scopeLive(scope, store)) return false;
  const held = sendOf(store, scope);
  if (held === null || !sameKeys(held.lines, lines)) return false;
  try {
    store.setItem(keyOf(scope, 'send'), entry(now, { ...held, opId: act.opId, opCreated: act.opCreated, bound: act.bound }));
  } catch {
    return false;
  }
  changed(scope);
  return true;
}

/**
 * What the door said of each line (`ok`'s entries), as it arrives (`now`: its line was in the inbox by then): a verdict
 * by its key, a `queued` as "this key was queued by `now`". Nothing under a pairing forgotten.
 */
export function storeVerdicts(scope: SheetScope, results: readonly SheetPutEntry[], { storage, now = Date.now() }: { storage?: Storage | null; now?: number } = {}): void {
  const store = storageOf(storage);
  if (store === null || !scopeLive(scope, store)) return;
  try {
    for (const result of results) {
      const sent = sentOfPut(result);
      if (sent !== null) store.setItem(keyOf(scope, 'verdict', result.key), entry(now, { sent }));
      else if (result.state === 'queued') queuedBy(store, scope, result.key, now);
    }
  } catch (error) {
    console.error('desk: keeping a Send’s verdicts', error);
  }
  changed(scope);
}

/** The verdicts kept for a session's keys: the model's `sent` (the phone has no lookup). */
export function knownSent(scope: SheetScope, storage?: Storage | null): SheetSent[] {
  const store = storageOf(storage);
  if (store === null) return [];
  const sent: SheetSent[] = [];
  for (const value of entriesOf(store, scope, 'verdict').values()) {
    const read = SheetSentSchema.safeParse(value.sent);
    if (read.success) sent.push(read.data);
  }
  return sent.sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** Keeps "`key` was queued by `at`", unless an earlier time is kept already. */
function queuedBy(store: Storage, scope: SheetScope, key: string, at: number): void {
  const held = parsed(store.getItem(keyOf(scope, 'queued', key)))?.at;
  if (typeof held === 'number' && held <= at) return;
  store.setItem(keyOf(scope, 'queued', key), entry(at, { at }));
}

/** What the page knows of the keys of a whole view: by when each key queued was in the inbox, and the keys with a verdict. */
export type ViewWords = { queuedAt: ReadonlyMap<string, number>; verdicts: ReadonlySet<string> };

/**
 * Where a whole view stands against the lines it may judge: `since`, when the subscription that sent it was asked for
 * (each of its views was cut after), and `before`, the keys an earlier view of that subscription held queued (each later
 * view was cut after their lines were appended); and `fresh` (the branch review), the machine verified the record by
 * the read that cut it.
 */
export type ViewFreshness = { since: number; before: ReadonlySet<string>; fresh: boolean };

/**
 * Whether `view` was cut after `key`'s line was appended: a verified boundary, never a cut's hash. A view the machine drew
 * from the model it last verified (not `fresh`: the record was being written) is never: that model may predate the line.
 */
const cutAfter = (key: string, view: ViewFreshness, words: ViewWords): boolean => view.fresh && (view.before.has(key) || view.since > (words.queuedAt.get(key) ?? Infinity));

/**
 * The memory as a whole view leaves it (§Q6, "What the view no longer holds"): each act whose key was queued, by the
 * door's word or a view's, that this view no longer holds queued, and that has no verdict, is settled by what is true in
 * every history, where the view was cut after the line was appended (`cutAfter`; a view that may have been cut before
 * it judges nothing). An answer or a dismissal whose question is open (at any revision) and not hidden was not applied:
 * it leaves the memory, an answer's draft is put back where the card holds none, and one note stands. One whose question
 * is neither open nor hidden leaves with no note; one whose question is hidden (another line's dismissal) stays as it is;
 * a retraction leaves with no note. An answer or a dismissal with a verdict whose question is neither open nor hidden
 * leaves with no note too: the phone has no lookup to retire it (its pending outcome's card shows a receipt). Acts whose
 * lines the Send holds are left; an act the door answered and no view has shown yet (still `sending` to the components)
 * is judged as any.
 */
export function settleByView(memory: SheetMemory, model: SheetModel, queued: ReadonlySet<string>, view: ViewFreshness, words: ViewWords): SheetMemory {
  const open = new Set(model.open.map((question) => question.id));
  const hidden = new Set(model.hidden.map((entry) => entry.id));
  const held = new Set(memory.sending?.lines.map((line) => line.key) ?? []);
  const drafts = new Map(memory.drafts);
  let changedActs = false;
  const acts: SentAct[] = [];
  for (const act of memory.acts) {
    const settled = held.has(act.key) || act.note !== null ? 'keep' : judged(act);
    if (settled === 'keep') {
      acts.push(act);
      continue;
    }
    changedActs = true;
    if (settled === 'drop') continue;
    if (act.kind === 'answer' && act.id !== null && act.draft !== null && !hasAnswer(drafts.get(act.id))) drafts.set(act.id, act.draft);
    acts.push({ ...act, draft: null, state: 'failed', note: act.kind === 'answer' ? SHEET_CARDS_WORDS.notApplied(act.id ?? '') : SHEET_CARDS_WORDS.notDismissed(act.id ?? '') });
  }
  if (!changedActs) return memory;
  return { ...memory, drafts, acts };

  function judged(act: SentAct): 'keep' | 'drop' | 'note' {
    const standing = act.id !== null && (open.has(act.id) || hidden.has(act.id));
    if (words.verdicts.has(act.key)) return act.kind !== 'retract' && !standing ? 'drop' : 'keep';
    if (!words.queuedAt.has(act.key) || queued.has(act.key) || !cutAfter(act.key, view, words)) return 'keep';
    if (act.kind === 'retract') return 'drop';
    if (act.id !== null && hidden.has(act.id)) return 'keep';
    return act.id !== null && open.has(act.id) ? 'note' : 'drop';
  }
}

/**
 * The keys of acts this view cannot judge yet: queued by the door's word (or an earlier view's), not held queued by this
 * view, with no verdict and no note, and not held by the Send, where the view may have been cut before their lines were
 * appended. A subscription asked for now answers with a view cut after them (`followCards`' `refresh`).
 */
export function undecided(memory: SheetMemory, queued: ReadonlySet<string>, view: ViewFreshness, words: ViewWords): string[] {
  const held = new Set(memory.sending?.lines.map((line) => line.key) ?? []);
  return memory.acts.flatMap((act) =>
    !held.has(act.key) && act.note === null && !words.verdicts.has(act.key) && words.queuedAt.has(act.key) && !queued.has(act.key) && !cutAfter(act.key, view, words) ? [act.key] : [],
  );
}

/** The keys a whole view holds queued: the page's half of "this key was queued". */
export function queuedIn(items: ReadonlyArray<{ part: string; sent?: SheetSent }>): Set<string> {
  return new Set(items.flatMap((item) => (item.part === 'sent' && item.sent?.state === 'queued' ? [item.sent.key] : [])));
}

/** What the memory keeps of a session's keys: by when each was queued, and which have a verdict. */
export function wordsOf(scope: SheetScope, storage?: Storage | null): ViewWords {
  const store = storageOf(storage);
  const queuedAt = new Map<string, number>();
  if (store === null) return { queuedAt, verdicts: new Set() };
  for (const [name, value] of entriesOf(store, scope, 'queued')) if (typeof value.at === 'number') queuedAt.set(name, value.at);
  return { queuedAt, verdicts: new Set(entriesOf(store, scope, 'verdict').keys()) };
}

/**
 * A whole view taken (its model, the keys it holds queued, where it stands): the keys of this surface's acts it holds
 * queued are kept as queued by `now` (they were appended before it was cut), and the memory is settled by it. Nothing
 * under a pairing forgotten.
 */
export function noteView(scope: SheetScope, model: SheetModel, queued: ReadonlySet<string>, view: ViewFreshness, { storage, now = Date.now() }: { storage?: Storage | null; now?: number } = {}): void {
  const store = storageOf(storage);
  if (store === null || !scopeLive(scope, store)) return;
  const stored = readMemory(scope, store);
  const mine = new Set(stored.acts.map((act) => act.key));
  try {
    for (const key of queued) if (mine.has(key)) queuedBy(store, scope, key, now);
  } catch (error) {
    console.error('desk: keeping what a view showed queued', error);
  }
  const words = wordsOf(scope, store);
  updateMemory(scope, (current) => settleByView(current, model, queued, view, words), { storage: store, now });
}

/** A session's memory changed, in this tab or (the storage event) in another. */
export function onSheetMemory(scope: SheetScope, listener: () => void): () => void {
  const prefix = scopePrefix(scope);
  const here = (event: Event) => (event as Event & { prefix?: string }).prefix === prefix && listener();
  const there = (event: Event) => {
    const key = (event as StorageEvent).key;
    if (key === null || key.startsWith(prefix)) listener();
  };
  globalThis.addEventListener?.(CHANGED, here);
  globalThis.addEventListener?.('storage', there);
  return () => {
    globalThis.removeEventListener?.(CHANGED, here);
    globalThis.removeEventListener?.('storage', there);
  };
}
