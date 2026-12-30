// A press's road on the machine (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M3; the composite's section
// 4, in H0's order, apps/org-protocol/src/store-answer.ts): the sweep that asks the hub for presses, each press taken to
// its door once, and the answers sent until the hub confirms them. This file is the one place a kind's `known`, `stage`
// and `door` are called (test/endpoint/store-one-door.test.ts holds it to that).
//
// The sweep is H0's: from `after: null`, page by page, each press in the order handed, one at a time; one asked for
// during a sweep runs after it. It starts only where the link is named, the org's state was read afresh on it and the
// head is not too old: the presses call makes a waiting press handed, and a handed press cannot be cancelled. For the same
// reason it starts only while sminos's link is whole (`linked`): without it no kind can judge or apply a press, so one
// stays waiting at the hub, where its owner can still take it back, and is asked for once sminos has linked
// (`doorsBack`). A sweep that left a press waiting is tried again from `pressRetry`, and sooner where the kind that could
// not judge it reads again (`readable`).
//
// One press, in H0's order:
//   (1) who: `judgePress` (press-check.ts), the one judge. A wait sends nothing; `moved` is judged again at once, once.
//   (2) the key, first in the record of answers (answered.ts): the same press by its fingerprint is answered as it first
//       was, sent again whether or not an earlier copy was confirmed (a hub that hands a press again does not hold its
//       answer), and nothing more is done; another press under that key is neither applied nor answered. A refusal of
//       (1) is dropped where an answer is held: a key's first answer is the only one. Then at the door, by the kind's
//       `known`, called in the step of the first judgment as a door is: an answer there is the press's, written and sent
//       as a door's is, with no file fetched and nothing staged. A kind with no `known` takes no file, and its door is
//       the lookup (Z6: a door answers a known key before it reads the record), run in that same step.
//   (3) for a key that is new: each file fetched to a private scratch directory, its SHA-256 and size checked, removed
//       when the attempt ends; then a judgment, its step, and in that step `stage`; then a judgment, its step, and in
//       that step `door`. A judgment is good for one synchronous step (press-check.ts), so each hand-over is judged anew.
//   (4) the door's answer written to the record of answers before it is sent; one not written is not sent, and the press
//       waits (its door remembers the key, and answers the same at the next handing).
//
// What ends a press is Z3's and nothing is added: a refusal is sent only for what will not come right. A fetch that failed
// for the network, a door or `stage` that says wait, and every wait of the check send nothing. A file the hub does not
// have, whose bytes are not its name's, or over `STORE_FILE_MAX_BYTES`, is `file-missing`.
//
// An answer leaves only while its kind lets it: a receipt given with `about` keeps it in its entry, across a restart, and
// before each send of that entry's parts, a retry's included, the kind's `leaves(about)` is asked in the step the call
// goes; false keeps the part queued, unsent, and tried again from `answerRetry`, as does an entry with `about` whose kind
// is not built or gives no `leaves`. A receipt with no `about` sends as it always did.
//
// A line's verdict is read with the kind's `verdict` after a pass of its kind that found its stamp moved, and at a sweep's
// end; it is sent only once its press's receipt was confirmed. Parts not confirmed are sent after each page of a sweep and
// from `answerRetry` while any remain, each answer of the hub held to its guard and to its call.
//
// Work started under one enrollment never lands under another: the record of answers has a generation that an
// enrollment's change moves, and a press's answer, a verdict read and a confirmation are each kept only under the
// generation they began in. A door that finishes after a reconnect of the same enrollment is still recorded (it applied
// the press); one that finishes after the enrollment changed is dropped. Every hand-over and every call is made only
// while the link the sweep or the send began on is the present one, checked in the step of the hand-over itself; a link
// carries the enrollment it was named under, and is no longer the present one once another is written (engine.ts).
//
// What is kept is owned: a receipt or a verdict is copied through its canonical form when it is taken, which refuses
// what is not plain JSON (a non-finite number, an object not plain) rather than mending it, and that copy is what is
// held to its guard, written and sent, so a kind that changes the object it returned changes nothing sent.
//
// Nothing logs content: a line names a kind, a press's key and a refusal's name, never a receipt, a line or a detail a
// kind gave, and of an error a kind threw nothing at all.
import * as fs from 'node:fs';
import { join } from 'node:path';
import {
  canonicalize,
  isPress,
  isPressAnswer,
  isStoreAnswersAnswer,
  isStoreAnswersCall,
  isStorePressesAnswer,
  pressFingerprint,
  STORE_FILE_MAX_BYTES,
  STORE_PATHS,
  STORE_RECORDS_MAX,
  storeCallFits,
  type HandedPress,
  type Hex64,
  type Press,
  type PressAnswer,
  type PressRefusal,
} from 'org-protocol';
import type { HubDeps } from '../hub-http';
import { ANSWER_ABOUT_MAX } from '../state/store';
import type { HubTarget } from '../hub-link';
import { judgePress, type PressCheckContext, type PressHeld, type PressJudged } from '../press-check';
import type { AnswerBook, AnsweredEntry } from './answered';
import { getFile, storeCall } from './calls';
import type { DoorAnswer, DoorContext, StoreKind } from './kind';
import { backoffMs, jittered, type StoreTiming } from './timing';

export type RoadDeps = {
  kinds: ReadonlyMap<string, StoreKind>;
  /** The press check's context: one object for the engine's life (press-check.ts logs an unread sheet once a context). */
  check: PressCheckContext;
  book: AnswerBook;
  http: HubDeps;
  /**
   * The named link, whether the org's state was read afresh on it, and the enrollment's target it was named under (every
   * call of the link is made with it); null while none is named, and from the moment the written enrollment is not the
   * link's (engine.ts).
   */
  link(): { epoch: number; fresh: boolean; target: HubTarget | null } | null;
  /** Whether sminos's link to the endpoint is whole, asked with no await. */
  linked(): boolean;
  /** A private directory for a press's fetched files. */
  scratch(): string;
  hold(reason: string): () => void;
  log(line: string): void;
  timing: StoreTiming;
};

/** What a sweep or a send runs under: its link, and the enrollment's target that link was named under. */
type Sweep = { epoch: number; target: HubTarget };
/** What a press's attempt began under: its sweep, and the record of answers' enrollment. */
type Begun = Sweep & { generation: number };
/** What one press came to: answered (or its answer queued again), left waiting, passed over, or cut off by the link's end. */
type Outcome = 'answered' | 'wait' | 'passed' | 'ended';
type Judged = Extract<PressJudged, { ok: true }>;
type Holds = Extract<PressHeld, { is: 'holds' }>;
type Refused = { refusal: PressRefusal; detail?: string };
type Handed<T> = { gave: Promise<T> } | Refused | { wait: string } | { ended: true };

/** A kind's `detail` that may be passed on: lower-case letters, digits, `.` and `-`, at most 64 characters (press-check.ts's rule). */
const PLAIN_WORD = /^[a-z0-9.-]{1,64}$/;
const plain = (detail: unknown): string | undefined => (typeof detail === 'string' && PLAIN_WORD.test(detail) ? detail : undefined);
const refusalOf = (refusal: PressRefusal, detail?: string): Refused => (detail === undefined ? { refusal } : { refusal, detail });
/** A kind's call, settled: its value, or that it threw (nothing of the error is kept: it is the kind's, and may quote a record). */
async function settled<T>(call: Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  try {
    return { ok: true, value: await call };
  } catch {
    return { ok: false };
  }
}

/** Whether `fingerprint` (null: a press out of shape) is the press `held` answered. */
const samePress = (held: AnsweredEntry, fingerprint: Hex64 | null) => ('shapeless' in held ? fingerprint === null : held.fingerprint === fingerprint);

/** A press's place in the hub's order, `(recorded, key)`. */
const placeOf = (handed: HandedPress) => `${handed.recorded}\n${handed.press.key}`;

/**
 * An owned copy of a kind's JSON object, made through its canonical form, or null where it is not plain JSON: a
 * non-finite number, an object not plain, a cycle, anything `canonicalize` refuses is refused here, never mended.
 */
function owned(value: unknown): Record<string, unknown> | null {
  try {
    const copy: unknown = JSON.parse(canonicalize(value));
    return typeof copy === 'object' && copy !== null && !Array.isArray(copy) ? (copy as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export class PressRoad {
  readonly #deps: RoadDeps;
  #sweeping = false;
  #sweepAgain = false;
  #pressTimer: ReturnType<typeof setTimeout> | null = null;
  #pressTries = 0;
  /** The kinds that could not judge a press of the last sweep, and those that read again while a sweep goes. */
  readonly #unjudged = new Set<string>();
  readonly #readAgainIn = new Set<string>();
  #sending = false;
  #sendAgain = false;
  #answerTimer: ReturnType<typeof setTimeout> | null = null;
  #answerTries = 0;
  /** Kinds whose verdicts are being read, and those asked to be read again once that read ends. */
  readonly #reading = new Set<string>();
  readonly #readAgain = new Set<string>();
  #stopped = false;
  #scratchSwept = false;
  readonly #logged = new Set<string>();
  /** The keys the sweep going now saw handed under another press than the one answered (`AnswerBook.holdBack`). */
  #seen: Set<string> | null = null;

  constructor(deps: RoadDeps) {
    this.#deps = deps;
  }

  /** A sweep is asked for: now, or after the one that runs. */
  request(): void {
    if (this.#stopped) return;
    if (this.#sweeping) {
      this.#sweepAgain = true;
      return;
    }
    void this.#sweeps();
  }

  /** sminos's link is whole again: the presses that waited for it are asked for now. */
  doorsBack(): void {
    this.#pressTries = 0;
    this.request();
  }

  /** `kind` reads after it could not, or was read anew: where a press waits on its judgment, a sweep now, in place of the backoff's. */
  readable(kind: string): void {
    if (this.#sweeping) this.#readAgainIn.add(kind);
    if (this.#unjudged.has(kind)) this.request();
  }

  /** The link ended: its timers go; what runs drops its results at its next step. */
  linkEnded(): void {
    this.#clearTimers();
    this.#sweepAgain = false;
    this.#pressTries = 0;
    this.#answerTries = 0;
  }

  stop(): void {
    this.#stopped = true;
    this.linkEnded();
  }

  /**
   * The lines of `kind` (or of every kind) still owed a verdict, read; what was found is sent once its receipt is
   * confirmed. A kind already being read is read once more when that read ends, so a stamp that moved during it is seen.
   */
  async verdicts(kind?: string): Promise<void> {
    const names = new Set(this.#deps.book.owed().map((line) => line.kind).filter((name) => kind === undefined || name === kind));
    const found = await Promise.all([...names].map((name) => this.#readVerdicts(name)));
    if (found.some(Boolean)) await this.#sendAnswers();
  }

  /** One kind's owed verdicts read, again while a read was asked for during it; true where any was found. */
  async #readVerdicts(name: string): Promise<boolean> {
    const of = this.#deps.kinds.get(name);
    if (of?.verdict === undefined) return false;
    if (this.#reading.has(name)) {
      this.#readAgain.add(name);
      return false;
    }
    this.#reading.add(name);
    let found = false;
    try {
      do {
        this.#readAgain.delete(name);
        if (await this.#readOnce(name, of)) found = true;
      } while (this.#readAgain.has(name) && !this.#stopped);
    } finally {
      this.#reading.delete(name);
    }
    return found;
  }

  async #readOnce(name: string, of: StoreKind): Promise<boolean> {
    const book = this.#deps.book;
    const generation = book.generation;
    let found = false;
    for (const line of book.owed().filter((l) => l.kind === name)) {
      let verdict: Awaited<ReturnType<NonNullable<StoreKind['verdict']>>>;
      try {
        verdict = await of.verdict!({ key: line.key, record: line.record }, line.line);
      } catch {
        this.#once(`verdict:${line.key}`, `endpoint: the store's ${name} kind could not read a verdict of press ${line.key}; read again later`);
        continue;
      }
      // read under another enrollment than the one held now: nothing of it is kept
      if (book.generation !== generation) return false;
      if (verdict === null) continue;
      if (verdict === 'never') {
        book.verdict(line.key, line.line, 'never', generation);
        continue;
      }
      const copy = owned(verdict);
      const answer = copy === null ? null : ({ v: 1, key: line.key, at: this.#iso(), part: 'verdict', line: line.line, verdict: copy } as const);
      if (answer === null || !isPressAnswer(answer)) {
        // a verdict the hub would refuse whatever is done: the wait for it ends, said once
        this.#once(`verdict-shape:${line.key}`, `endpoint: the store's ${name} kind gave a verdict of press ${line.key} the hub does not take; it is not sent`);
        book.verdict(line.key, line.line, 'never', generation);
        continue;
      }
      book.verdict(line.key, line.line, answer, generation);
      found = true;
    }
    return found;
  }

  #clearTimers(): void {
    if (this.#pressTimer !== null) clearTimeout(this.#pressTimer);
    if (this.#answerTimer !== null) clearTimeout(this.#answerTimer);
    this.#pressTimer = null;
    this.#answerTimer = null;
  }

  #iso(): string {
    return new Date(this.#deps.check.now()).toISOString();
  }

  /** The sweep's link is the present one, under the enrollment written: read with no await. */
  #on(sweep: Sweep): boolean {
    return !this.#stopped && this.#deps.link()?.epoch === sweep.epoch;
  }

  /**
   * What a door is given in the step that judged it: the pair and the step the verdict named, and `holds`, that judgment
   * asked again on the sweep's link, which a kind's launch look asks last (MAWS #1074).
   */
  #doorContext(handed: HandedPress, sweep: Sweep, files: ReadonlyMap<Hex64, string>, judged: Judged, held: Holds): DoorContext {
    return { recorded: handed.recorded, files, ...pairOf(held), holds: () => this.#on(sweep) && judged.holds(held.kept) };
  }

  #once(key: string, line: string): void {
    if (this.#logged.has(key)) return;
    this.#logged.add(key);
    this.#deps.log(line);
  }

  async #sweeps(): Promise<void> {
    this.#sweeping = true;
    try {
      do {
        this.#sweepAgain = false;
        try {
          await this.#sweep();
        } catch {
          this.#deps.log('endpoint: the store’s sweep of presses failed; tried again');
          this.#armPresses();
        }
      } while (this.#sweepAgain && !this.#stopped);
    } finally {
      this.#sweeping = false;
    }
  }

  /** One sweep, from the first page to the last. */
  async #sweep(): Promise<void> {
    const at = this.#deps.link();
    if (at === null || !at.fresh) return;
    const org = this.#deps.check.org();
    if (org === null) return;
    // a head too old holds every press back: none is asked for, and the sweep is tried again until a newer one is held
    if (org.tooOld) return this.#armPresses();
    if (at.target === null) return;
    // no door: no press is asked for (`doorsBack` asks); what is answered already is sent all the same
    if (!this.#deps.linked()) return this.#sendAnswers();
    const sweep: Sweep = { epoch: at.epoch, target: at.target };
    if (this.#pressTimer !== null) clearTimeout(this.#pressTimer);
    this.#pressTimer = null;
    const release = this.#deps.hold('the hosted store presses');
    const seen = new Set<string>();
    this.#seen = seen;
    this.#unjudged.clear();
    this.#readAgainIn.clear();
    const generation = this.#deps.book.generation;
    try {
      let after: { recorded: string; key: string } | null = null;
      let waited = false;
      for (;;) {
        if (!this.#on(sweep)) return;
        // the head is looked at again before every page: a page asked for makes its presses handed, which cannot be
        // undone, so a head grown too old meanwhile stops the sweep, which starts again from the first page
        const head = this.#deps.check.org();
        if (head === null || head.tooOld) return this.#armPresses();
        if (!this.#deps.linked()) return; // sminos's link ended under the sweep: `doorsBack` starts it again
        const result = await storeCall(this.#deps.http, sweep.target, STORE_PATHS.presses, { v: 1, after });
        if (!this.#on(sweep)) return;
        const answer = result.ok ? result.answer : null;
        // held to its call: every press handed after the place asked from, in the hub's order
        const from: string = after === null ? '' : `${after.recorded}\n${after.key}`;
        if (!isStorePressesAnswer(answer) || !answer.presses.every((handed, i) => placeOf(handed) > (i === 0 ? from : placeOf(answer.presses[i - 1])))) {
          this.#deps.log(`endpoint: the store's presses were not answered (${result.ok ? 'an answer out of shape or out of its call' : 'refused' in result ? result.refused : result.failed}); tried again`);
          return this.#armPresses();
        }
        // the hub marked the whole page handed: every key on it under another press than the one answered is held back now,
        // before any press of it is awaited, so no send meanwhile (the answers' retry among them) carries the answered one
        for (const handed of answer.presses) {
          const held = this.#deps.book.get(handed.press.key);
          if (held !== undefined && !samePress(held, isPress(handed.press) ? pressFingerprint(handed.press) : null)) {
            this.#deps.book.holdBack(handed.press.key);
            seen.add(handed.press.key);
          }
        }
        for (const handed of answer.presses) {
          const outcome = await this.#press(handed, sweep);
          if (outcome === 'ended') return;
          if (outcome === 'wait') waited = true;
        }
        await this.#sendAnswers();
        if (!answer.more) break;
        const last: HandedPress = answer.presses.at(-1)!;
        after = { recorded: last.recorded, key: last.press.key };
      }
      // the whole sweep was read: a key it did not see handed under another press is released, and what it owed goes; only
      // while the link and the enrollment are still the sweep's, since its view says nothing of another's
      if (!this.#on(sweep) || this.#deps.book.generation !== generation) return;
      if (this.#deps.book.release((key) => seen.has(key))) await this.#sendAnswers();
      await this.verdicts();
      if (!this.#on(sweep)) return;
      if (waited) this.#armPresses();
      else this.#pressTries = 0;
      if ([...this.#unjudged].some((kind) => this.#readAgainIn.has(kind))) this.#sweepAgain = true;
    } finally {
      this.#seen = null;
      release();
    }
  }

  /** A sweep asked for again from `pressRetry`. */
  #armPresses(): void {
    if (this.#stopped || this.#pressTimer !== null || this.#deps.link() === null) return;
    this.#pressTries += 1;
    this.#pressTimer = setTimeout(() => {
      this.#pressTimer = null;
      this.request();
    }, jittered(backoffMs(this.#deps.timing.pressRetry, this.#pressTries)));
    this.#pressTimer.unref?.();
  }

  /** One press along the road. */
  async #press(handed: HandedPress, sweep: Sweep): Promise<Outcome> {
    const key = handed.press.key;
    const shaped = isPress(handed.press) ? handed.press : null;
    const fingerprint = shaped === null ? null : pressFingerprint(shaped);
    const at: Begun = { ...sweep, generation: this.#deps.book.generation };
    // another press under a key answered, whatever its judgment: held back before anything waits on it
    const answered = this.#deps.book.get(key);
    if (answered !== undefined && !samePress(answered, fingerprint)) return this.#other(key);
    // (1) who
    let judged = await judgePress(handed, this.#deps.check);
    if (!this.#on(sweep)) return 'ended';
    if (!judged.ok && 'wait' in judged && judged.wait === 'moved') judged = await judgePress(handed, this.#deps.check);
    if (!this.#on(sweep)) return 'ended';
    if (!judged.ok && 'wait' in judged) {
      if (shaped !== null) this.#unjudged.add(shaped.kind);
      return this.#waits(key, judged.wait);
    }
    // (2) the key: first in the record of answers, where a refusal of (1) is dropped
    const held = this.#deps.book.get(key);
    if (held !== undefined) return this.#again(key, held, fingerprint);
    if (!judged.ok) return 'refusal' in judged ? this.#answer(handed, shaped, fingerprint, at, refusalOf(judged.refusal, judged.detail)) : 'wait';
    const { kind } = judged;
    // a file is staged only by a kind that takes files; a press naming one to another is out of its shape
    if (judged.press.bytes.length > 0 && kind.stage === undefined) return this.#answer(handed, shaped, fingerprint, at, refusalOf('malformed', 'takes-no-file'));
    if (kind.known === undefined) {
      // the door is the lookup: run in the step of the first judgment
      const ran = await this.#handOver(handed, sweep, judged, (j, h) => kind.door(j.press, this.#doorContext(handed, sweep, new Map(), j, h)));
      return this.#doorDone(handed, shaped, fingerprint, at, kind, ran);
    }
    // ...then at the door, by `known`, in the step of the first judgment, handed the same pair and step
    const looked = await this.#handOver(handed, sweep, judged, (j, h) => kind.known!(j.press, pairOf(h)));
    if ('ended' in looked) return 'ended';
    // a lookup handed over is settled whatever became of the link: its error handled here, its answer dropped if it moved
    const found = 'gave' in looked ? await settled(looked.gave) : null;
    if (!this.#on(sweep)) return 'ended';
    if ('refusal' in looked) return this.#answer(handed, shaped, fingerprint, at, looked);
    if ('wait' in looked) return this.#waits(key, looked.wait);
    if (found === null || !found.ok) {
      this.#deps.log(`endpoint: the store's ${kind.name} kind could not look up press ${key}; it waits`);
      return 'wait';
    }
    const answer = found.value;
    if (answer !== null) return this.#doorAnswered(handed, shaped, fingerprint, at, kind, answer);
    // (3) a key that is new: its files, then `stage`, then the door, each handed over in the step of a judgment of its own
    let dir: string | null = null;
    try {
      const files = new Map<Hex64, string>();
      if (judged.press.bytes.length > 0) {
        dir = this.#scratchDir();
        for (const sha256 of judged.press.bytes) {
          if (!this.#on(sweep)) return 'ended';
          const path = join(dir, sha256);
          const got = await getFile(this.#deps.http, sweep.target, sha256, path, { stallMs: this.#deps.timing.stallMs, maxBytes: STORE_FILE_MAX_BYTES });
          if (!this.#on(sweep)) return 'ended';
          if (!got.ok) {
            if ('missing' in got) return this.#answer(handed, shaped, fingerprint, at, refusalOf('file-missing', got.missing));
            this.#once(`fetch:${key}`, `endpoint: a file of the store's ${kind.name} press ${key} could not be fetched (${got.failed}); it waits`);
            return 'wait';
          }
          files.set(sha256, path);
        }
        const staged = await this.#handOver(handed, sweep, null, (j, h) => kind.stage!(j.press, files, () => this.#on(sweep) && j.holds(h.kept)));
        if ('ended' in staged) return 'ended';
        // `stage` handed over is settled before anything else, the scratch it reads removed only after it
        const done = 'gave' in staged ? await settled(staged.gave) : null;
        if (!this.#on(sweep)) return 'ended';
        if ('refusal' in staged) return this.#answer(handed, shaped, fingerprint, at, staged);
        if ('wait' in staged) return this.#waits(key, staged.wait);
        if (done === null || !done.ok) {
          this.#deps.log(`endpoint: the store's ${kind.name} kind could not stage the files of press ${key}; it waits`);
          return 'wait';
        }
        const result = done.value;
        if (!result.ok) {
          if ('wait' in result) return this.#waits(key, 'stage');
          return this.#answer(handed, shaped, fingerprint, at, refusalOf(result.refusal, plain(result.detail)));
        }
      }
      const ran = await this.#handOver(handed, sweep, null, (j, h) => kind.door(j.press, this.#doorContext(handed, sweep, files, j, h)));
      return await this.#doorDone(handed, shaped, fingerprint, at, kind, ran);
    } finally {
      if (dir !== null) fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  /**
   * A judgment and its step, and in the step that answered `holds`, `give`: the hand-over. `first` is a judgment already
   * made, whose step is called afresh; null: one is made now. A step or a judgment that says `moved` is judged again from
   * the top, once, and then waits. Nothing is handed over, and nothing judged again, once the sweep's link is not the
   * present one or its enrollment not the one written: a judgment made on a later link would hold there, and the sweep
   * is not that link's.
   */
  async #handOver<T>(handed: HandedPress, sweep: Sweep, first: Judged | null, give: (judged: Judged, held: Holds) => Promise<T>): Promise<Handed<T>> {
    let judged: PressJudged | null = first;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (!this.#on(sweep)) return { ended: true };
      judged ??= await judgePress(handed, this.#deps.check);
      if (!judged.ok) {
        if ('refusal' in judged) return refusalOf(judged.refusal, judged.detail);
        if (judged.wait !== 'moved' || attempt === 1) return { wait: judged.wait };
        judged = null;
        continue;
      }
      const ok = judged;
      let step = ok.step();
      if (step instanceof Promise) step = (await step)();
      // the hand-over, in the step that answered, and only on the sweep's own link and enrollment: nothing awaits between
      if (!this.#on(sweep)) return { ended: true };
      if (step.is === 'holds') {
        try {
          return { gave: give(ok, step) };
        } catch (error) {
          return { gave: Promise.reject(error as Error) };
        }
      }
      if (step.is === 'refused') return refusalOf(step.refusal, step.detail);
      if (step.is === 'wait') return { wait: step.why };
      judged = null;
    }
    return { wait: 'moved' };
  }

  /**
   * What a door (or a door run as the lookup) came to. A door that ran is recorded even where the link ended while it
   * ran, as long as the enrollment it began under is the one held: it applied the press, and the record is what answers
   * the next handing without it. Under another enrollment it is dropped (`#record`).
   */
  async #doorDone(handed: HandedPress, shaped: Press | null, fingerprint: Hex64 | null, at: Begun, kind: StoreKind, ran: Handed<DoorAnswer>): Promise<Outcome> {
    const key = handed.press.key;
    if ('ended' in ran) return 'ended';
    if (!('gave' in ran)) {
      if (!this.#on(at)) return 'ended';
      return 'refusal' in ran ? this.#answer(handed, shaped, fingerprint, at, ran) : this.#waits(key, ran.wait);
    }
    let answer: DoorAnswer;
    try {
      answer = await ran.gave;
    } catch {
      this.#deps.log(`endpoint: the store's ${kind.name} door did not answer press ${key}; it waits`);
      return this.#on(at) ? 'wait' : 'ended';
    }
    const outcome = this.#doorAnswered(handed, shaped, fingerprint, at, kind, answer);
    return this.#on(at) ? outcome : 'ended';
  }

  /** A door's answer (or `known`'s, which is the door's first): a receipt or a refusal is the press's; a wait sends nothing. */
  #doorAnswered(handed: HandedPress, shaped: Press | null, fingerprint: Hex64 | null, at: Begun, kind: StoreKind, answer: DoorAnswer): Outcome {
    const key = handed.press.key;
    if (answer.is === 'wait') return this.#waits(key, 'door');
    if (answer.is === 'refusal') return this.#answer(handed, shaped, fingerprint, at, refusalOf(answer.refusal, plain(answer.detail)));
    // the receipt as it is now, owned: what is checked is what is written and sent, whatever the kind does to its object
    const copy = owned(answer.receipt);
    const receipt = copy === null ? null : ({ v: 1, key, at: this.#iso(), part: 'receipt', receipt: copy } as const);
    if (receipt === null || !isPressAnswer(receipt)) {
      // a receipt the hub would refuse whatever is done: nothing is sent, and the hub expires the press
      this.#once(`receipt:${key}`, `endpoint: the store's ${kind.name} door gave press ${key} a receipt the hub does not take; it is not sent`);
      return 'passed';
    }
    // the lines whose verdict follows: the press's own lines, where the kind can read a verdict
    const own = new Set(shaped?.lines.map((line) => line.key) ?? []);
    const named = Array.isArray(answer.verdicts) ? answer.verdicts.filter((line): line is string => typeof line === 'string') : [];
    const lines = kind.verdict === undefined ? [] : [...new Set(named)].filter((line) => own.has(line));
    const about = typeof answer.about === 'string' && answer.about.length >= 1 && answer.about.length <= ANSWER_ABOUT_MAX ? answer.about : undefined;
    return this.#record(handed, shaped, fingerprint, at, receipt, Object.fromEntries(lines.map((line) => [line, null])), about);
  }

  /** A refusal as the press's answer. */
  #answer(handed: HandedPress, shaped: Press | null, fingerprint: Hex64 | null, at: Begun, refused: Refused): Outcome {
    const detail = refused.detail === undefined ? {} : { detail: refused.detail };
    const answer = { v: 1, key: handed.press.key, at: this.#iso(), part: 'refusal', refusal: refused.refusal, ...detail } as const;
    this.#once(`refused:${handed.press.key}`, `endpoint: the store's press ${handed.press.key} is refused ${refused.refusal}`);
    return this.#record(handed, shaped, fingerprint, at, answer, {});
  }

  /**
   * A press's first answer, written to the record before it is sent, under the enrollment the press began under; one
   * not written (a write refused, or the enrollment changed meanwhile) leaves the press waiting.
   */
  #record(handed: HandedPress, shaped: Press | null, fingerprint: Hex64 | null, at: Begun, answer: PressAnswer, lines: Record<string, null>, about?: string): Outcome {
    const first = { answer, confirmed: null };
    const entry: AnsweredEntry =
      shaped === null || fingerprint === null
        ? { shapeless: true, recorded: handed.recorded, first }
        : { fingerprint, kind: shaped.kind, record: shaped.record, signed: shaped.signed, first, lines, ...(about === undefined ? {} : { about }) };
    return this.#deps.book.first(handed.press.key, entry, at.generation) ? 'answered' : 'wait';
  }

  /** A press handed again under a key the record holds. */
  #again(key: string, held: AnsweredEntry, fingerprint: Hex64 | null): Outcome {
    if (!samePress(held, fingerprint)) return this.#other(key);
    // the press answered, handed again: it, and not another, is what the hub hands under the key now
    this.#deps.book.release((other) => other !== key);
    this.#deps.book.again(key);
    return 'answered';
  }

  /** Another press than the one answered, under its key. */
  #other(key: string): Outcome {
    // another press under a key answered: the hub broke its own rule; neither applied nor answered, until it expires, and
    // nothing of the answered one is sent under the key while the hub hands this one (its receipt or a verdict would
    // answer the other press with what was cut for the first), across a restart too
    this.#deps.book.holdBack(key);
    this.#seen?.add(key);
    this.#once(`other:${key}`, `endpoint: the store was handed another press under the answered key ${key}; it is neither applied nor answered`);
    return 'passed';
  }

  #waits(key: string, why: string): Outcome {
    this.#once(`wait:${key}:${why}`, `endpoint: the store's press ${key} waits (${why})`);
    return 'wait';
  }

  /** A fresh directory for one attempt's files, under the scratch directory; what an attempt cut off by a crash left is swept once. */
  #scratchDir(): string {
    const root = this.#deps.scratch();
    if (!this.#scratchSwept) {
      this.#scratchSwept = true;
      for (const name of fs.readdirSync(root)) fs.rmSync(join(root, name), { recursive: true, force: true });
    }
    return fs.mkdtempSync(join(root, 'press-'));
  }

  /** Parts not yet confirmed, sent; one call at a time, and one asked for meanwhile runs after it. */
  async #sendAnswers(): Promise<void> {
    if (this.#sending) {
      this.#sendAgain = true;
      return;
    }
    this.#sending = true;
    try {
      do {
        this.#sendAgain = false;
        await this.#sendOnce();
      } while (this.#sendAgain && !this.#stopped);
    } finally {
      this.#sending = false;
    }
  }

  async #sendOnce(): Promise<void> {
    const at = this.#deps.link();
    // as the presses, the answers wait for the state read afresh on the link; a sweep sends them once it is
    if (at === null || !at.fresh || at.target === null) return;
    const sweep: Sweep = { epoch: at.epoch, target: at.target };
    const book = this.#deps.book;
    book.prune();
    const tried = new Set<PressAnswer>();
    const release = this.#deps.hold('the hosted store answers');
    try {
      await this.#sendParts(sweep, book.generation, tried);
    } finally {
      release();
    }
  }

  /**
   * Each part not yet confirmed, in batches; a verdict whose receipt this round confirmed goes in the same round. A batch
   * is sent only under the enrollment it was made in, holds only parts still owed when it goes, and is held to its
   * call's guard; the hub's answer disposes of a part only as the send of it it answers (`AnswerBook.disposed`).
   */
  async #sendParts(sweep: Sweep, generation: number, tried: Set<PressAnswer>): Promise<void> {
    const book = this.#deps.book;
    for (;;) {
      if (book.generation !== generation) return;
      const parts = book.unsent().filter((part) => !tried.has(part));
      if (parts.length === 0) break;
      for (const made of answerBatches(parts)) {
        for (const part of made) tried.add(part);
        if (book.generation !== generation || !this.#on(sweep)) return;
        // its kind's leave asked last, in the step the call goes, with no await between
        const batch = made.filter((part) => book.owes(part) && this.#leaves(part));
        if (batch.length === 0) continue;
        const call = { v: 1, answers: batch } as const;
        if (!isStoreAnswersCall(call)) {
          this.#once('answers-shape', 'endpoint: the store’s answers make a call out of its shape; they are not sent');
          return this.#armAnswers();
        }
        const sends = book.sends(batch);
        const result = await storeCall(this.#deps.http, sweep.target, STORE_PATHS.answers, call);
        if (!this.#on(sweep) || book.generation !== generation) return;
        // held to its call: each part it names is one this call sent
        if (!result.ok || !isStoreAnswersAnswer(result.answer) || !book.disposed(batch, result.answer.confirmed, result.answer.gone, sends)) {
          this.#deps.log(`endpoint: the store's answers were not answered (${result.ok ? 'an answer out of shape or out of its call' : 'refused' in result ? result.refused : result.failed}); sent again`);
          return this.#armAnswers();
        }
      }
    }
    if (book.unsent().length > 0) return this.#armAnswers(); // named in neither list: sent again
    this.#answerTries = 0;
  }

  /**
   * Whether `part` may leave now: an entry whose receipt was given with `about` leaves only where its kind is built,
   * gives `leaves` and says yes (a throw is no); a receipt kept for a decision nobody can make now stays queued. An
   * entry with no `about` leaves as it is owed.
   */
  #leaves(part: PressAnswer): boolean {
    const entry = this.#deps.book.get(part.key);
    if (entry === undefined || 'shapeless' in entry || entry.about === undefined) return true;
    const kind = this.#deps.kinds.get(entry.kind);
    let leaves: boolean;
    try {
      leaves = kind?.leaves?.(entry.about) === true;
    } catch {
      leaves = false;
    }
    if (!leaves) this.#once(`held:${part.key}`, `endpoint: the store's answer to press ${part.key} is held: its ${kind?.name ?? 'absent'} kind lets it leave not now`);
    else this.#logged.delete(`held:${part.key}`);
    return leaves;
  }

  #armAnswers(): void {
    if (this.#stopped || this.#answerTimer !== null || this.#deps.link()?.fresh !== true) return;
    this.#answerTries += 1;
    this.#answerTimer = setTimeout(() => {
      this.#answerTimer = null;
      void this.#sendAnswers();
    }, jittered(backoffMs(this.#deps.timing.answerRetry, this.#answerTries)));
    this.#answerTimer.unref?.();
  }
}

/** A sheet target's pair and step, which `known` and `door` are given. */
function pairOf(held: Holds): { kept?: Holds['kept']; standing?: Holds['standing'] } {
  return { ...(held.kept === undefined ? {} : { kept: held.kept }), ...(held.standing === undefined ? {} : { standing: held.standing }) };
}

/** Parts in batches of at most `STORE_RECORDS_MAX`, each call within a call's bytes (a part alone always is). */
function answerBatches(parts: PressAnswer[]): PressAnswer[][] {
  const out: PressAnswer[][] = [];
  let batch: PressAnswer[] = [];
  for (const part of parts) {
    const next = [...batch, part];
    if (batch.length > 0 && (next.length > STORE_RECORDS_MAX || !storeCallFits({ v: 1, answers: next }))) {
      out.push(batch);
      batch = [part];
    } else batch = next;
  }
  if (batch.length > 0) out.push(batch);
  return out;
}
