// The record a session has a role on (the question sheet's C8, docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md
// §T7), from the records the sheet service holds: one whose keeper or former keepers name it (the pointer sminos keeps,
// read from the record itself), else its own directory's. A record that cannot be read is named by its own session and
// by the keeper its state still names (the C6 recomposition, A-F1), else by its own session alone, as its keeper.
//
// The question sheet's C7 makes the sheet the default way a session asks, so nearly every session has a record and a
// busy machine holds hundreds; the endpoint resolves every record held at each inventory and at every `session.changed`.
// The records held therefore keep a reverse map of the sessions they name, and a lookup reads only the records that name
// the session asked, never every record (keepers.test.ts measures both and pins the map's answers to the scan's).
import { isSheetSession, keeperOf, type SheetModel } from '@shared/sheet/model';
import type { RecordKept } from './reader';

/**
 * The record a session has a role on (C8, §T7): its storage session, its keeper and the keeper's generation (0 where the
 * record names none), and whether the session asked is that keeper or a predecessor (the storage session once another
 * keeps the record, a former keeper, or any of them on a record that fell back, which has no deliverer).
 */
// C8 (M4's fix round): `fellBack`, the record fell back (its keeper takes no more answers); `unreadable`, the session's own
// record cannot be read and nothing in it names a keeper: its storage session stands in, and no answer is judged on it.
// The C6 recomposition (A-F1): a record that cannot be read but whose state still names its keeper resolves as a
// readable one does, under that keeper (reader.ts' `keptOfState`), and carries no `unreadable`.
export type SheetResolved = { storage: string; keeper: string; keeperGen: number; role: 'keeper' | 'predecessor'; fellBack?: true; unreadable?: true };

/** What a lookup reads of a record held: its model (null: this build cannot read it), and the keeper the state of one it cannot read still names (A-F1). */
export type Held = { readonly model: SheetModel | null; readonly kept?: RecordKept };

// The role of `session` on a readable record that names it (its storage session, its keeper or a former keeper)
const roleOf = (session: string, model: SheetModel): SheetResolved => {
  const keeper = keeperOf(model);
  return { storage: model.session, keeper, keeperGen: model.keeperGen ?? 0, role: model.fallback === undefined && session === keeper ? 'keeper' : 'predecessor', ...(model.fallback === undefined ? {} : { fellBack: true as const }) };
};
// A-F1: the role of `session` on a record this build cannot read, whose state names `kept`
const unreadableRole = (session: string, storage: string, kept: RecordKept): SheetResolved => ({
  storage,
  keeper: kept.keeper,
  keeperGen: kept.keeperGen,
  role: kept.fellBack !== true && session === kept.keeper ? 'keeper' : 'predecessor',
  ...(kept.fellBack === true ? { fellBack: true as const } : {}),
});

// What names a record's keeper and the keepers before it: its model, else the state it cannot read (A-F1)
const keepingOf = (entry: Held): { keeper?: string | undefined; formerKeepers?: string[] | undefined } | undefined => entry.model ?? entry.kept;

/**
 * The records held, by storage session, in the order each was first held (a Map's), with the reverse map of the sessions
 * each names as its keeper or a former keeper (never its own storage session, which its own directory answers). A
 * record's model and kept are replaced only by `set`, which keeps the map.
 */
export class HeldRecords<E extends Held> extends Map<string, E> {
  readonly #naming = new Map<string, Set<string>>(); // a session named → the records that name it
  readonly #at = new Map<string, number>(); // each record's place in the Map's order
  #next = 0;

  constructor() {
    super(); // no entries: `set` is not called before the fields above exist
  }

  override set(storage: string, entry: E): this {
    const was = this.get(storage);
    if (was === undefined) this.#at.set(storage, this.#next++);
    else this.#unname(storage, was);
    super.set(storage, entry);
    const keeping = keepingOf(entry);
    for (const named of [keeping?.keeper, ...(keeping?.formerKeepers ?? [])]) {
      if (named === undefined || named === storage) continue;
      const naming = this.#naming.get(named);
      if (naming === undefined) this.#naming.set(named, new Set([storage]));
      else naming.add(storage);
    }
    return this;
  }

  override delete(storage: string): boolean {
    const was = this.get(storage);
    if (was === undefined) return false;
    this.#unname(storage, was);
    this.#at.delete(storage);
    return super.delete(storage);
  }

  override clear(): void {
    super.clear();
    this.#naming.clear();
    this.#at.clear();
  }

  /**
   * The record `session` has a role on: of the records that name it, the first held that names it its keeper, else the
   * first held that names it a former keeper; else its own record; null for a session no record held names.
   */
  resolve(session: string): SheetResolved | null {
    if (!isSheetSession(session)) return null;
    let keeper: string | undefined;
    let former: string | undefined;
    for (const storage of this.#naming.get(session) ?? []) {
      if (keepingOf(this.get(storage)!)?.keeper === session) {
        if (keeper === undefined || this.#at.get(storage)! < this.#at.get(keeper)!) keeper = storage;
      } else if (former === undefined || this.#at.get(storage)! < this.#at.get(former)!) former = storage;
    }
    const named = keeper ?? former;
    if (named !== undefined) {
      const entry = this.get(named)!;
      return entry.model !== null ? roleOf(session, entry.model) : unreadableRole(session, named, entry.kept!);
    }
    const own = this.get(session);
    if (own === undefined) return null;
    if (own.model !== null) return roleOf(session, own.model);
    return own.kept === undefined ? { storage: session, keeper: session, keeperGen: 0, role: 'keeper', unreadable: true } : unreadableRole(session, session, own.kept);
  }

  #unname(storage: string, entry: E): void {
    const keeping = keepingOf(entry);
    for (const named of [keeping?.keeper, ...(keeping?.formerKeepers ?? [])]) {
      if (named === undefined) continue;
      const naming = this.#naming.get(named);
      naming?.delete(storage);
      if (naming?.size === 0) this.#naming.delete(named);
    }
  }
}
