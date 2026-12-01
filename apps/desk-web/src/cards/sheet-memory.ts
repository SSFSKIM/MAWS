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
//                                                   .queued.<key>       { v: 1, touchedAt, cut }           the key was queued
//
// One Send holds a session's memory at a time (the components' `sending`), so its entry is one per session: written at
// its press, given the act's operation and its bound before the act's bytes leave (`markSend`), and removed when the
// memory's `sending` no longer holds those lines, never by an outcome alone; a Send pressed again over the same keys
// keeps the bound it was first sent with. The phone has no lookup, so what the door or a query said of a key is kept
// (`verdict.`) until the act it is of leaves the memory, and is what the model's `sent` is made of (`knownSent`); a key
// the door said was queued, or a whole view showed queued, is kept as such (`queued.`), with the cut it was last seen
// under, so a later whole view that no longer holds it queued settles its act by what is true in every history
// (`settleByView`). Forget and the device's start remove keys whole (sheet-keys.ts, which imports none of the sheet, so
// the device's start does not load the components).
import { SheetSentSchema, type SheetLine, type SheetModel, type SheetPutEntry, type SheetSent } from '@shared/sheet/model';
import { sentOfPut } from '@shared/sheet/cards';
import { SheetBoundSchema, type SheetBound } from '@shared/sheet/bound';
import { hasAnswer, type QuestionDraft } from '@shared/sheet/words';
import { dropAttempt } from '../../../../src/renderer/src/sheet/attempts';
import { EMPTY_MEMORY, type SentAct, type SheetMemory } from '../../../../src/renderer/src/sheet/memory';
import { keysOf, parsed, scopePrefix, storageOf, type SheetScope } from './sheet-keys';
import { SHEET_CARDS_WORDS } from './sheet-words';

export { forgetSheets, scopePrefix, SHEET_STORAGE_PREFIX, SHEET_SWEEP_MS, sweepSheets, type SheetScope } from './sheet-keys';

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
  if (store === null) return;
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
 * The act that carries the Send now, written into its entry before the act leaves: its operation and its bound. A Send
 * the memory does not hold (the host asked directly) is written as one pressed elsewhere. Whether storage kept it.
 */
export function markSend(scope: SheetScope, lines: readonly SheetLine[], act: { opId: string; opCreated: string; bound: readonly SheetBound[] }, { storage, now = Date.now() }: { storage?: Storage | null; now?: number } = {}): boolean {
  const store = storageOf(storage);
  if (store === null) return false;
  const held = sendOf(store, scope);
  const base = held !== null && sameKeys(held.lines, lines) ? held : { attempt: `desk:${act.opId}`, at: now, lines: [...lines], state: 'sending' as const, note: null };
  try {
    store.setItem(keyOf(scope, 'send'), entry(now, { ...base, opId: act.opId, opCreated: act.opCreated, bound: act.bound }));
  } catch {
    return false;
  }
  changed(scope);
  return true;
}

/** What the door said of each line (`ok`'s entries): a verdict by its key, a `queued` as "this key was queued" under `cut`. */
export function storeVerdicts(scope: SheetScope, results: readonly SheetPutEntry[], cut: string | null, { storage, now = Date.now() }: { storage?: Storage | null; now?: number } = {}): void {
  const store = storageOf(storage);
  if (store === null) return;
  try {
    for (const result of results) {
      const sent = sentOfPut(result);
      if (sent !== null) store.setItem(keyOf(scope, 'verdict', result.key), entry(now, { sent }));
      else if (result.state === 'queued') store.setItem(keyOf(scope, 'queued', result.key), entry(now, { cut }));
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

/** What the page knows of the keys of a whole view: the keys it was told or saw queued (with the cut), and those with a verdict. */
export type ViewWords = { queuedWords: ReadonlyMap<string, string | null>; verdicts: ReadonlySet<string> };

/**
 * The memory as a whole view leaves it (§Q6, "What the view no longer holds"): each act whose key was queued, by the
 * door's word or a view's, that this view (another cut than the one it was last seen under) no longer holds queued, and
 * that has no verdict, is settled by what is true in every history. An answer or a dismissal whose question is open
 * (at any revision) and not hidden was not applied: it leaves the memory, an answer's draft is put back where the card
 * holds none, and one note stands. One whose question is neither open nor hidden leaves with no note; so does a
 * retraction. An answer or a dismissal with a verdict whose question is neither open nor hidden leaves with no note too:
 * the phone has no lookup to retire it (its pending outcome's card shows a receipt). Acts whose lines the Send holds
 * are left; an act the door answered and no view has shown yet (still `sending` to the components) is judged as any.
 */
export function settleByView(memory: SheetMemory, model: SheetModel, queued: ReadonlySet<string>, cut: string, words: ViewWords): SheetMemory {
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
    if (!words.queuedWords.has(act.key) || queued.has(act.key) || words.queuedWords.get(act.key) === cut) return 'keep';
    if (act.kind === 'retract') return 'drop';
    return act.id !== null && open.has(act.id) && !hidden.has(act.id) ? 'note' : 'drop';
  }
}

/** The keys a whole view holds queued: the page's half of "this key was queued". */
export function queuedIn(items: ReadonlyArray<{ part: string; sent?: SheetSent }>): Set<string> {
  return new Set(items.flatMap((item) => (item.part === 'sent' && item.sent?.state === 'queued' ? [item.sent.key] : [])));
}

/** A whole view taken (its model, the keys it holds queued, its cut): what it says of this surface's acts is written. */
export function noteView(scope: SheetScope, model: SheetModel, queued: ReadonlySet<string>, cut: string, { storage, now = Date.now() }: { storage?: Storage | null; now?: number } = {}): void {
  const store = storageOf(storage);
  if (store === null) return;
  const stored = readMemory(scope, store);
  const mine = new Set(stored.acts.map((act) => act.key));
  try {
    for (const key of queued) if (mine.has(key)) store.setItem(keyOf(scope, 'queued', key), entry(now, { cut }));
  } catch (error) {
    console.error('desk: keeping what a view showed queued', error);
  }
  const queuedWords = new Map<string, string | null>();
  for (const [name, value] of entriesOf(store, scope, 'queued')) queuedWords.set(name, typeof value.cut === 'string' ? value.cut : null);
  const verdicts = new Set(entriesOf(store, scope, 'verdict').keys());
  updateMemory(scope, (current) => settleByView(current, model, queued, cut, { queuedWords, verdicts }), { storage: store, now });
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
