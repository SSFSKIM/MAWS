// A Send of the hosted page as a press of the `question` kind (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md,
// M4; QS10 to QS13 and QS16; Interfaces, "The kind"): the kind's `admit`, `stage`, `known`, `door` and `verdict`, each
// the table under Interfaces and the whole of it. Whether the member may press is press-check.ts's alone, on the sheet
// target; whether a line's bound still holds is the session's step's alone, under the record's lock. The kind reads a
// press's shape (`questionPressError`), the door's version (QS12), and whether the store carries the sheet (QS16).
//
// **Carried** (QS16) is one test, read with no await: sminos's link to the endpoint is whole (`linked()`), and QS4 would
// send the sheet: the endpoint's record of the keeper is there, is not `private`, and its owners resolve, the machine's
// owners by the head for `@machine`, to between one and `STORE_OWNERS_MAX` members. The machine's owners await
// (`machineOwnerMembers`), so they are read before the step, at each admission, and asked whether their head still
// stands in it: a head that moved since is not carried, and the press is judged again. Nothing is started for a press
// whose sheet is not carried: it waits, bounded by its thirty days, and is never refused for it. What the door already
// did is always told: `known` answers `appended` where the record lists every line's key whatever the sheet is now, a
// door that ran is answered by its outcome, and `verdict` reads a line's verdict carried or not, since the step applies
// every line the door appended whatever the hub is told afterwards.
//
// A run of the door is bound to the door the admission proved, by the token of the installed sminos (QS12): the token
// last read goes with the run, and the source runs nothing where the sminos is another by then.
//
// Nothing logs content: a press's key, an exit code, a kind's name.
import { STORE_OWNERS_MAX, type DeviceClass, type Press } from 'org-protocol';
import { isSheetSession, SheetPutEntrySchema } from '@shared/sheet/model';
import { pressBy, pressUploadHash, QUESTION_DOOR_SET, questionPressError, type QuestionReceipt } from '@shared/sheet/store';
import type { QuestionDoorSet, QuestionKeys, QuestionSource } from '@shared/sheet/store-source';
import { resolveOwners } from '../fleet/select';
import { outcomeAsSeen } from '../sheet-handover';
import type { DoorAnswer, DoorContext, KindAdmit, StoreKind } from '../store/kind';
import type { SheetBindingSource } from '../targets';
import type { QuestionRecords } from './kind';

export type QuestionPressDeps = {
  source: QuestionSource;
  on: boolean;
  records: Pick<QuestionRecords, 'linked' | 'recordOf'>;
  /** The machine's owners as member ids under the head held now, and whether that head still stands (no spine). */
  machineOwners(): { owners: Promise<readonly string[]>; stands(): boolean };
  /** The sheet's bindings the endpoint holds (`SheetBindingSource.record`, as the standing check reads it in its step). */
  bindings: Pick<SheetBindingSource, 'ready' | 'record'>;
  /** The class the head lists for `member`'s `device` now; null where it lists none. */
  deviceClass(member: string, device: string): DeviceClass | null;
  log(line: string): void;
};

/** How many presses' log lines are remembered, so a press is told of once without the set growing for ever. */
const LOGGED_MAX = 1_000;
const MALFORMED: KindAdmit = { ok: false, refusal: 'malformed' };
const OLD_DOOR: KindAdmit = { ok: false, refusal: 'old-door', detail: `set-${QUESTION_DOOR_SET}` };
const BUSY: QuestionKeys = { is: 'busy' };
const NONE: DoorAnswer = { is: 'receipt', receipt: { sheet: 'none' } satisfies QuestionReceipt };
const wait = (why: string): DoorAnswer => ({ is: 'wait', why });
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

/** The kind's status `set` from a probe's answer (QS12): its set, one below the press's for an earlier door, null for unknown. */
export const statusSet = (door: QuestionDoorSet): number | null => (door.is === 'set' && door.set >= QUESTION_DOOR_SET ? door.set : door.is === 'earlier' ? QUESTION_DOOR_SET - 1 : null);

export class QuestionPresses {
  readonly #deps: QuestionPressDeps;
  /** The token of the door last read: an admission stands while it is the one that admission read. */
  #seen: string | null = null;
  /** The machine's owners as last read, with whether their head still stands. */
  #owners: { owners: readonly string[]; stands(): boolean } | null = null;
  readonly #logged = new Set<string>();

  constructor(deps: QuestionPressDeps) {
    this.#deps = deps;
  }

  /** QS12: the door's version, the token it names kept as the one last seen. */
  async doorSet(): Promise<QuestionDoorSet> {
    const door = await this.#deps.source.doorSet().catch((): QuestionDoorSet => ({ is: 'unknown' }));
    this.#seen = door.is === 'unknown' ? null : door.token; // a door that cannot be read now is not the one an earlier admission read
    return door;
  }

  /** QS16's one test, with no await. */
  carried(keeper: string): boolean {
    const { records } = this.#deps;
    if (!records.linked()) return false;
    const record = records.recordOf(keeper);
    if (record === null || record.access === 'private') return false;
    const machine = this.#owners;
    if (machine === null || !machine.stands()) return false;
    const owners = resolveOwners(record.owners, machine.owners);
    return owners.length >= 1 && owners.length <= STORE_OWNERS_MAX;
  }

  /** The machine's owners read again, for the steps that follow (`stage`, `known`, `door`) to ask with no await. */
  async #readOwners(): Promise<void> {
    const read = this.#deps.machineOwners();
    const owners = await read.owners.catch(() => null);
    this.#owners = owners === null ? null : { owners, stands: read.stands };
  }

  #once(key: string, line: string): void {
    if (this.#logged.has(key)) return;
    if (this.#logged.size >= LOGGED_MAX) this.#logged.clear();
    this.#logged.add(key);
    this.#deps.log(line);
  }

  /** Interfaces, `admit`: the switch, the shape, the link, the door's version, then the sheet by its storage session. */
  async admit(press: Press): Promise<KindAdmit> {
    if (!this.#deps.on) return { ok: false, refusal: 'switched-off' };
    if (questionPressError(press) !== null) return MALFORMED;
    const { records } = this.#deps;
    if (!records.linked()) return { ok: false, wait: 'not-linked' };
    await this.#readOwners();
    const door = await this.doorSet();
    if (door.is === 'unknown' || (door.is === 'set' && door.set < QUESTION_DOOR_SET)) return { ok: false, wait: 'door-unknown' };
    if (door.is === 'earlier') return OLD_DOOR;
    const token = door.token;
    return { ok: true, target: { of: 'sheet', session: press.record! }, stands: () => records.linked() && this.#seen === token };
  }

  /**
   * Interfaces, `stage`: each image a line names saved under its name from the file fetched for its hash, each write in
   * the step of a judgment of its own: the endpoint's binding for the record names the record pressed (`#bound`), its
   * keeper is carried, and the press's member is still among that keeper's owners, else a wait with nothing more written.
   * The source is given the binding's pair and writes only where the record's state on the disk still names it: the
   * binding is the service's last inventory, which can lag a move. A record whose directory is gone stages nothing, and
   * its door answers `none`.
   */
  async stage(press: Press, files: ReadonlyMap<string, string>): ReturnType<NonNullable<StoreKind['stage']>> {
    const storage = press.record!;
    const { source } = this.#deps;
    const names = [...new Set(press.lines.flatMap((line) => (Array.isArray(line.images) ? (line.images as string[]) : [])))];
    for (let at = 0; ; at += 1) {
      // judged again before each write, with no await between the judgment and the write: a first write held for long is
      // no warrant for the next
      const bound = this.#bound(storage);
      if (bound === 'elsewhere') return (await this.#absent(storage)) ? { ok: true } : { ok: false, wait: 'moved' };
      if (bound === null) return { ok: false, wait: 'sheet-unavailable' };
      if (!this.carried(bound.keeper)) return { ok: false, wait: 'not-carried' };
      if (!this.#owns(press.member, bound.keeper)) return { ok: false, wait: 'not-theirs' };
      if (at === names.length) return { ok: true };
      const name = names[at]!;
      const from = files.get(pressUploadHash(name) ?? '');
      if (from === undefined) return { ok: false, wait: 'file' };
      const staged = await source.stage(storage, name, from, { keeper: bound.keeper, keeperGen: bound.keeperGen }).catch(() => 'failed' as const);
      if (staged === 'no-record') return { ok: true }; // the door's exit 3 is the press's answer, which a wait would withhold
      if (staged === 'refused') return { ok: false, refusal: 'malformed', detail: 'image' };
      if (staged === 'failed') return { ok: false, wait: 'stage' };
      if (staged === 'moved') return { ok: false, wait: 'moved' };
    }
  }

  /** Whether `member` is among `keeper`'s owners as the endpoint resolves them now, the machine's by the head held (no await). */
  #owns(member: string, keeper: string): boolean {
    const record = this.#deps.records.recordOf(keeper);
    const machine = this.#owners;
    return record !== null && machine !== null && machine.stands() && resolveOwners(record.owners, machine.owners).includes(member);
  }

  /**
   * The record the endpoint's binding names for the storage session, read with no await: its keeper and generation where
   * the binding names that very record (the storage session itself, at 0, where it names none); `elsewhere` where it names another record,
   * which the session keeps or kept (`SheetService.resolve` prefers that one), whose address and pair must never carry
   * this press; null where the bindings cannot be read now.
   */
  #bound(storage: string): { keeper: string; keeperGen: number } | 'elsewhere' | null {
    const { bindings } = this.#deps;
    try {
      if (!bindings.ready()) return null;
      const record = bindings.record?.(storage) ?? null;
      if (record === null) return { keeper: storage, keeperGen: 0 };
      if (record.storage !== storage) return 'elsewhere';
      return record.unreadable === true ? null : { keeper: record.keeper, keeperGen: record.keeperGen };
    } catch {
      return null;
    }
  }

  /** Whether the record's own directory is seen absent (`keys`' `none`, storage-exact), so the press lands nowhere (QS11). */
  async #absent(storage: string): Promise<boolean> {
    return (await this.#deps.source.keys(storage, []).catch(() => BUSY)).is === 'none';
  }

  /** Interfaces, `known`: what the record lists of the press's keys; it never runs the door. */
  async known(press: Press, ctx: Pick<DoorContext, 'kept' | 'standing'>): Promise<DoorAnswer | null> {
    const kept = ctx.kept;
    if (kept === undefined) return wait('no-pair');
    const keys = press.lines.map((line) => line.key);
    const read = await this.#deps.source.keys(press.record!, keys).catch(() => BUSY);
    if (read.is === 'busy' || read.is === 'unreadable') return wait('record');
    if (read.is === 'read' && read.keeper !== kept.keeper) return wait('moved');
    // the door took these lines at an earlier handing: what it did is told, whatever the sheet is now (QS16)
    if (read.is === 'read' && keys.every((key) => Object.hasOwn(read.keys, key))) return { is: 'receipt', receipt: { sheet: 'appended', lines: keys.length } satisfies QuestionReceipt, verdicts: keys };
    if (!this.carried(kept.keeper)) return wait('not-carried');
    return null;
  }

  /** Interfaces, `door`: one `sminos sheet put` of the press's lines with `by` and `press` added, its exit read by QS11. */
  async door(press: Press, ctx: DoorContext): Promise<DoorAnswer> {
    const storage = press.record!;
    const kept = ctx.kept;
    if (kept === undefined) return wait('no-pair');
    const deviceClass = this.#deps.deviceClass(press.member, press.device);
    if (deviceClass === null) return wait('no-class');
    const bound = this.#bound(storage);
    if (bound === 'elsewhere') return (await this.#absent(storage)) ? NONE : wait('moved');
    if (bound === null) return wait('sheet-unavailable');
    if (!this.carried(kept.keeper)) return wait('not-carried');
    const token = this.#seen; // read before anything awaits: the token the step's `stands()` held to
    if (token === null) return wait('door-unknown');
    const by = pressBy(deviceClass);
    const lines = press.lines.map((line) => ({ ...line, by, press: { at: ctx.recorded } }));
    const keys = lines.map((line) => line.key);
    const { source } = this.#deps;
    // the launch look, asked once the command is found and before it is spawned: the keeper still carried, and the
    // engine's judgment last (MAWS #1074)
    const launch = () => this.carried(kept.keeper) && ctx.holds();
    const ran = await source.put(storage, lines, { keeper: kept.keeper, keeperGen: kept.keeperGen }, token, launch).catch(() => ({ started: false as const }));
    if (!ran.started) return wait('not-started');
    if (ran.timedOut) return wait('timed-out');
    switch (ran.code) {
      case 0: {
        if (!this.#printedFor(ran.stdout, storage, keys)) {
          this.#once(`${press.key}:0`, `endpoint: the store's question door printed no result of press ${press.key} (exit 0); it waits`);
          return wait('no-result');
        }
        const receipt: QuestionReceipt = { sheet: 'appended', lines: keys.length };
        // QS13: what the session's step knew, as evidence, only where the keeper judged is still carried and the
        // command says it looked at that keeper (a move between the append and the probe is another session)
        if (this.carried(kept.keeper)) {
          const start = await source.start(storage).catch(() => null);
          if (start !== null && start.keeper === kept.keeper && this.carried(kept.keeper)) Object.assign(receipt, { running: start.running, startSet: start.startSet });
        }
        return { is: 'receipt', receipt, verdicts: keys };
      }
      case 5: {
        const fallback = this.#fallbackOf(ran.stdout, storage);
        if (fallback === null) {
          this.#once(`${press.key}:5`, `endpoint: the store's question door printed no fallback of press ${press.key} (exit 5); it waits`);
          return wait('no-fallback');
        }
        // the successor only where the pressing member owns it (the composite's section 4) and the store would carry its
        // sheet's name: the endpoint's record of it is there and not `private` (owning a session is no test of its privacy)
        // (`outcomeAsSeen` drops a successor the step does not admit, whatever the type says)
        const seen: { why: 'asked' | 'today'; successor?: string } = ctx.standing === undefined ? { why: fallback.why } : outcomeAsSeen(ctx.standing, fallback, 'own');
        const named = seen.successor !== undefined && this.#named(seen.successor);
        return { is: 'receipt', receipt: { sheet: 'fell-back', fallback: named ? { why: seen.why, successor: seen.successor! } : { why: seen.why } } satisfies QuestionReceipt };
      }
      case 3:
        return NONE;
      case 2: {
        // QS11: nothing appended, for a line that is no line or a record that holds nothing a press can land on
        const read = await source.keys(storage, []).catch(() => BUSY);
        if (read.is === 'none' || (read.is === 'read' && read.empty)) return NONE;
        if (read.is === 'read') return { is: 'refusal', refusal: 'malformed', detail: 'door' };
        return wait('record');
      }
      default:
        return wait(`exit-${ran.code ?? 'none'}`); // 6, 75, 1, a run killed: nothing the hub can be told yet
    }
  }

  /** Interfaces, `verdict`: one line's verdict as the record holds it, carried or not (QS16). */
  async verdict(press: { key: string; record: string | null }, line: string): Promise<Record<string, unknown> | null | 'never'> {
    if (press.record === null || !isSheetSession(press.record)) return 'never';
    const read = await this.#deps.source.keys(press.record, [line]).catch(() => BUSY);
    if (read.is === 'busy' || read.is === 'unreadable') return null; // no evidence that the line is gone
    if (read.is === 'none' || !Object.hasOwn(read.keys, line)) return 'never';
    const found = read.keys[line]!;
    return found === 'queued' ? null : found;
  }

  /**
   * Whether a session a receipt would name is one whose record the endpoint holds, not `private`, read while sminos's link
   * is whole: the records of a link that ended are kept, and prove nothing of the session's privacy now (RL10).
   */
  #named(session: string): boolean {
    const { records } = this.#deps;
    if (!records.linked()) return false;
    const record = records.recordOf(session);
    return record !== null && record.access !== 'private';
  }

  /**
   * Exit 0's standard output: the door's object, naming the record asked, with one result for each line by its key, each
   * a result the door prints (`SheetPutEntrySchema`, the pinned stale dismissal's among them).
   */
  #printedFor(stdout: string, storage: string, keys: readonly string[]): boolean {
    const printed = parsed(stdout);
    if (!isObject(printed) || printed.session !== storage || !Array.isArray(printed.results) || printed.results.length !== keys.length) return false;
    const named: string[] = [];
    for (const result of printed.results) {
      const entry = SheetPutEntrySchema.safeParse(result);
      if (!entry.success) return false;
      named.push(entry.data.key);
    }
    return new Set(named).size === keys.length && keys.every((key) => named.includes(key));
  }

  /**
   * Exit 5's standard output: `{ session, fallback: { successor, why } }` naming the record asked, its successor a session
   * id (the pinned `examples/door/fell-back.json` always names one; only the receipt drops it, at `#named`); null otherwise.
   */
  #fallbackOf(stdout: string, storage: string): { why: 'asked' | 'today'; successor: string } | null {
    const printed = parsed(stdout);
    if (!isObject(printed) || printed.session !== storage || !isObject(printed.fallback)) return null;
    const { why, successor } = printed.fallback;
    if (why !== 'asked' && why !== 'today') return null;
    return typeof successor === 'string' && isSheetSession(successor) ? { why, successor } : null;
  }
}
