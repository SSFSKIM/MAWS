// The hosted store's record of answers on the machine (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M3;
// Z3, apps/org-protocol/src/store-answer.ts): each press this machine answered, by its key, with its first answer, the
// lines whose verdict follows, and when the hub confirmed each part. It is what makes a press handed again answered as it
// first was without a door, and what holds a line's verdict until the hub has its press's receipt.
//
// A key's first answer is the only one: an entry is made once and its first part never changes. A press out of shape has
// an entry of its own (`shapeless`): H0's page holds it to its key and the hub's time and no more, so it has no
// fingerprint, kind or signing time to keep.
//
// It is a journal, written whole at every change (`store-answered.json`, which `EndpointState` keeps). Once the hub holds a
// receipt it hands that press no more, so the lines still owed a verdict are known only here: a file that does not hold its
// shape is moved aside, never written over, and the verdicts it owed are lost (a stated limit, docs/tech-debt-tracker.md).
// Two generations fence what arrives late. The record's own (`generation`) moves at every change of enrollment: an answer,
// a verdict or a confirmation begun under one is not kept under another, whose file and hub are not the same. A press's
// send round is new each time its entry is made or handed again, and lives as long as its entry: the hub's reply to a
// send made before is not taken as the reply to the parts queued anew (`sends`, `disposed`).
//
// A part is kept `keepMs` after the hub confirmed it, and an entry no longer than `STORE_PRESS_MAX_AGE_MS` and `keepMs`
// after its press was signed (or, out of shape, recorded), whatever the hub said, so the file is bounded with the hub away.
import { answerRef, STORE_PRESS_MAX_AGE_MS, type PressAnswer, type PressAnswerRef } from 'org-protocol';
import type { StoreAnsweredFile, StoreOf } from '../state/store';

/** One press's entry, as the file keeps it. */
export type AnsweredEntry = StoreAnsweredFile['presses'][string];
/** A press in shape's entry. */
export type ShapedEntry = Exclude<AnsweredEntry, { shapeless: true }>;
type Part = { answer: PressAnswer; confirmed: number | null };

export type AnswerBookDeps = {
  /** The file for the enrollment held now (`presses` empty where nothing is held for it); null while none is held. */
  read(): StoreAnsweredFile | null;
  /** Written whole, under the `of` it was read with; throws where it was not written. */
  write(next: StoreAnsweredFile): void;
  now(): number;
  keepMs: number;
  log(line: string): void;
};

const refName = (ref: PressAnswerRef): string => `${ref.key}\n${ref.part}\n${ref.line ?? ''}`;

export class AnswerBook {
  readonly #deps: AnswerBookDeps;
  #loaded = false;
  /** The enrollment what is held was read under; null: none is held, and nothing is written. */
  #of: StoreOf | null = null;
  #presses: Record<string, AnsweredEntry> = {};
  #writeFailed = false;
  #generation = 0;
  /** Each entry's send round, by key, from one counter, so no round is ever given twice; none for an entry loaded and never handed again. */
  readonly #rounds = new Map<string, number>();
  #round = 0;
  /** Entries made in this process whose answer was never in a call yet: `prune` keeps them for their first send. */
  readonly #new = new Set<string>();

  constructor(deps: AnswerBookDeps) {
    this.#deps = deps;
  }

  /** What is kept, read once an enrollment is held (again after it changes). */
  load(): void {
    if (this.#loaded && this.#of !== null) return;
    this.#loaded = true;
    let held: StoreAnsweredFile | null = null;
    try {
      held = this.#deps.read();
    } catch (error) {
      this.#deps.log(`endpoint: store-answered.json could not be read (${(error as Error).message}); nothing is held`);
    }
    this.#of = held?.of ?? null;
    this.#presses = { ...(held?.presses ?? {}) };
  }

  /** The enrollment changed: nothing of the one before is held, or sent, and nothing begun under it is kept. */
  drop(): void {
    this.#generation += 1;
    this.#loaded = false;
    this.#of = null;
    this.#presses = {};
    this.#rounds.clear();
    this.#new.clear();
    this.#writeFailed = false;
  }

  /** The enrollment generation work begins under: what it brings back is kept only while it is still this one. */
  get generation(): number {
    return this.#generation;
  }

  get(key: string): AnsweredEntry | undefined {
    return Object.hasOwn(this.#presses, key) ? this.#presses[key] : undefined;
  }

  /**
   * A press's first answer, written before it is sent: true where it is written. Where it is not (no enrollment held, a
   * write refused), nothing of it is kept either, so the press stays unanswered and its door is asked again.
   */
  first(key: string, entry: AnsweredEntry, generation: number): boolean {
    if (generation !== this.#generation || this.get(key) !== undefined || this.#of === null) return false;
    const next = { ...this.#presses, [key]: entry };
    try {
      this.#deps.write({ v: 1, of: this.#of, presses: next });
    } catch (error) {
      this.#deps.log(`endpoint: the store's answer to press ${key} could not be written (${(error as Error).message}); it is not sent, and the press waits`);
      return false;
    }
    this.#presses = next;
    this.#rounds.set(key, ++this.#round);
    this.#new.add(key);
    this.#writeFailed = false;
    return true;
  }

  /** The press was handed again: the hub does not hold its answer, so every part goes again, its verdicts after the receipt. */
  again(key: string): void {
    const entry = this.get(key);
    if (entry === undefined) return;
    this.#rounds.set(key, ++this.#round);
    const lines = 'shapeless' in entry ? null : Object.fromEntries(Object.entries(entry.lines).map(([line, part]) => [line, part === null ? null : { ...part, confirmed: null }]));
    this.#presses[key] = lines === null ? { ...entry, first: { ...entry.first, confirmed: null } } : { ...(entry as ShapedEntry), first: { ...entry.first, confirmed: null }, lines };
    this.#save();
  }

  /** Each line still owed a verdict, with its press's key, kind and record. */
  owed(): Array<{ key: string; kind: string; record: string | null; line: string }> {
    const out: Array<{ key: string; kind: string; record: string | null; line: string }> = [];
    for (const [key, entry] of Object.entries(this.#presses)) {
      if ('shapeless' in entry) continue;
      for (const [line, part] of Object.entries(entry.lines)) if (part === null) out.push({ key, kind: entry.kind, record: entry.record, line });
    }
    return out;
  }

  /** A line's verdict read (its part, kept to be sent), or `never` (the wait for it ends). */
  verdict(key: string, line: string, verdict: PressAnswer | 'never', generation: number): void {
    if (generation !== this.#generation) return;
    const entry = this.get(key);
    if (entry === undefined || 'shapeless' in entry || !Object.hasOwn(entry.lines, line) || entry.lines[line] !== null) return;
    const lines = { ...entry.lines };
    if (verdict === 'never') delete lines[line];
    else lines[line] = { answer: verdict, confirmed: null };
    this.#presses[key] = { ...entry, lines };
    this.#save();
  }

  /** The parts the hub has not confirmed: every first part, and a verdict only once its press's receipt was confirmed. */
  unsent(): PressAnswer[] {
    const firsts: PressAnswer[] = [];
    const verdicts: PressAnswer[] = [];
    for (const entry of Object.values(this.#presses)) {
      if (entry.heldBack === true) continue;
      if (entry.first.confirmed === null) firsts.push(entry.first.answer);
      if ('shapeless' in entry || entry.first.answer.part !== 'receipt' || entry.first.confirmed === null) continue;
      for (const part of Object.values(entry.lines)) if (part !== null && part.confirmed === null) verdicts.push(part.answer);
    }
    return [...firsts, ...verdicts];
  }

  /** Whether `part` (one `unsent` gave) is still to be sent now: unconfirmed, still its entry's, a verdict only after its receipt was confirmed. */
  owes(part: PressAnswer): boolean {
    const entry = this.get(part.key);
    if (entry === undefined || entry.heldBack === true) return false;
    if (part.part !== 'verdict') return entry.first.answer === part && entry.first.confirmed === null;
    if ('shapeless' in entry || entry.first.confirmed === null) return false;
    const held = entry.lines[part.line];
    return held !== null && held !== undefined && held.answer === part && held.confirmed === null;
  }

  /** The hub hands another press under `key`: nothing of its entry is sent, retries and verdicts among it, until it is released. */
  holdBack(key: string): void {
    const entry = this.get(key);
    if (entry === undefined || entry.heldBack === true) return;
    this.#presses[key] = { ...entry, heldBack: true };
    this.#save();
  }

  /** Each key held back that `still` does not keep (a whole sweep no longer saw it handed under another press) is released; true where any was. */
  release(still: (key: string) => boolean): boolean {
    let moved = false;
    for (const [key, entry] of Object.entries(this.#presses)) {
      if (entry.heldBack !== true || still(key)) continue;
      const rest = { ...entry };
      delete rest.heldBack;
      this.#presses[key] = rest;
      moved = true;
    }
    if (moved) this.#save();
    return moved;
  }

  /** The send round of each press `parts` names, as the call that sends them goes: what `disposed` holds a reply to. */
  sends(parts: readonly PressAnswer[]): ReadonlyMap<string, number | undefined> {
    for (const part of parts) this.#new.delete(part.key);
    return new Map(parts.map((part) => [part.key, this.#rounds.get(part.key)]));
  }

  /**
   * The hub's answer to a call that sent `sent`: each `confirmed` part kept as it was sent, now confirmed; each `gone`
   * forgotten (a first part with its whole entry: a verdict whose receipt is gone is never sent). A part named in neither
   * stays as it is, to be sent again. An answer that names a part this call did not send is no answer to it: nothing is
   * done, and false is answered. A part of a press handed again since the call went (`sends`, its send round then)
   * is not disposed of: the reply is to the send before, and the part queued anew goes again.
   */
  disposed(sent: readonly PressAnswer[], confirmed: readonly PressAnswerRef[], gone: readonly PressAnswerRef[], sends: ReadonlyMap<string, number | undefined>): boolean {
    const names = new Set(sent.map((answer) => refName(answerRef(answer))));
    if (![...confirmed, ...gone].every((ref) => names.has(refName(ref)))) return false;
    const now = this.#deps.now();
    const current = (key: string) => sends.has(key) && this.#rounds.get(key) === sends.get(key);
    let moved = false;
    for (const ref of confirmed) {
      const entry = this.get(ref.key);
      if (entry === undefined || !current(ref.key)) continue;
      if (ref.part !== 'verdict') {
        if (entry.first.confirmed === null) this.#presses[ref.key] = { ...entry, first: { ...entry.first, confirmed: now } };
      } else if (!('shapeless' in entry) && ref.line !== undefined) {
        const part = entry.lines[ref.line];
        if (part !== null && part !== undefined && part.confirmed === null) this.#presses[ref.key] = { ...entry, lines: { ...entry.lines, [ref.line]: { ...part, confirmed: now } } };
      }
      moved = true;
    }
    for (const ref of gone) {
      const entry = this.get(ref.key);
      if (entry === undefined || !current(ref.key)) continue;
      if (ref.part !== 'verdict') this.#forget(ref.key);
      else if (!('shapeless' in entry) && ref.line !== undefined) {
        const lines = { ...entry.lines };
        delete lines[ref.line];
        this.#presses[ref.key] = { ...entry, lines };
      }
      moved = true;
    }
    if (moved) this.#save();
    return true;
  }

  /** Drops what is kept no longer: confirmed `keepMs` ago with nothing owed, or past its press's age and `keepMs`. */
  prune(): void {
    const now = this.#deps.now();
    const keep = this.#deps.keepMs;
    let moved = false;
    for (const [key, entry] of Object.entries(this.#presses)) {
      // an answer made here goes once before its age can drop it: a press refused `too-old` is past that age already
      if (this.#new.has(key)) continue;
      const from = Date.parse('shapeless' in entry ? entry.recorded : entry.signed);
      const parts: Array<Part | null> = [entry.first, ...('shapeless' in entry ? [] : Object.values(entry.lines))];
      const done = parts.every((part) => part !== null && part.confirmed !== null && now - part.confirmed > keep);
      if (done || !(now - from <= STORE_PRESS_MAX_AGE_MS + keep)) {
        this.#forget(key);
        moved = true;
      }
    }
    if (moved) this.#save();
  }

  /** An entry dropped, its send round with it. */
  #forget(key: string): void {
    delete this.#presses[key];
    this.#rounds.delete(key);
    this.#new.delete(key);
  }

  /** Written whole; a write that fails keeps what is held in memory and is tried again at the next change. */
  #save(): void {
    if (this.#of === null) return;
    try {
      this.#deps.write({ v: 1, of: this.#of, presses: this.#presses });
      this.#writeFailed = false;
    } catch (error) {
      if (!this.#writeFailed) this.#deps.log(`endpoint: store-answered.json could not be written (${(error as Error).message}); what it holds is kept in memory`);
      this.#writeFailed = true;
    }
  }
}
