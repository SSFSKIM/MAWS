// What MAWS's index holds of each sheet's session, as far as the question kind needs it: whether it is archived (the
// hosted store's H8, Q1; docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6). An archived session's
// questions stay out of attention over the link, by the index's word on the session the sheet is joined to, a terminal
// session's as well as one MAWS runs; so the word is the index's here too, never the endpoint's records', which hold it
// for MAWS's own sessions alone.
//
// The index is in the spine, which a stamp may not load. So what the kind's last read found is held here and on disk
// (`sheet-sessions.json`), and follows `session.changed`, which the index says while the spine is loaded, the one time
// the word can move. On disk, because a unit daemon executes again after every release of the spine: a word held in
// memory alone would leave each start's stamp another than the kept list's, and every start would load the spine to read.
import type { SheetSessions } from '../state/store';
import type { QuestionIndexed } from '@shared/sheet/store-source';

export type SheetSessionsKept = { read(): SheetSessions | null; write(sheets: SheetSessions): void };
type Held = SheetSessions[string];

/**
 * `held` as the index's word on one record leaves it, `ids` being every engine session the record answers for: the
 * keeper's before the storage session's, any other session's nothing.
 */
function following(storage: string, held: Held, ids: readonly string[], archived: boolean): Held {
  if (ids.includes(held.keeper)) return { keeper: held.keeper, session: held.keeper, archived };
  if (ids.includes(storage) && held.session !== held.keeper) return { keeper: held.keeper, session: storage, archived };
  return held;
}

export class SheetSessionWords {
  #sheets: SheetSessions | null = null;
  /** The index's words heard since the last read that was taken, by engine session, numbered as they came. */
  readonly #heard = new Map<string, { at: number; archived: boolean }>();
  #count = 0;
  #unwritten = false;

  constructor(
    private readonly kept: SheetSessionsKept,
    private readonly log: (line: string) => void,
  ) {}

  /** Nothing until the endpoint's state is open; then what the last read left, or nothing. */
  #held(): SheetSessions {
    return (this.#sheets ??= this.kept.read()) ?? {};
  }

  /** The storage sessions of the sheets whose session is archived, sorted: what the stamp carries. */
  archived(): string[] {
    return Object.entries(this.#held()).flatMap(([storage, held]) => (held.archived ? [storage] : [])).sort();
  }

  /**
   * The index said a session's record changed; whether a sheet's word moved. The record's word is each earlier engine
   * session's too (`continuedFrom`): the index finds a conversation that went on by any id it had, as a read does.
   */
  changed(record: unknown): boolean {
    if (typeof record !== 'object' || record === null) return false;
    const { engineSessionId, continuedFrom, archived } = record as { engineSessionId?: unknown; continuedFrom?: unknown; archived?: unknown };
    const ids = [engineSessionId, ...(Array.isArray(continuedFrom) ? (continuedFrom as unknown[]) : [])].filter((id): id is string => typeof id === 'string' && id !== '');
    if (ids.length === 0 || typeof archived !== 'boolean') return false;
    this.#count += 1;
    for (const id of ids) this.#heard.set(id, { at: this.#count, archived });
    const before = this.archived().join();
    this.#set(Object.fromEntries(Object.entries(this.#held()).map(([storage, held]) => [storage, following(storage, held, ids, archived)])));
    return this.archived().join() !== before;
  }

  /** The moment a read begins, which `learn` is given: a word heard after it is newer than what the read found. */
  now(): number {
    return this.#count;
  }

  /** What a read begun at `since` found of every sheet it answers for; `indexed` null (the index not read) keeps what was held of the same keeper. */
  learn(sheets: ReadonlyArray<{ storage: string; keeper: string; indexed: QuestionIndexed | null }>, since: number): void {
    const held = this.#held();
    const next: SheetSessions = {};
    for (const { storage, keeper, indexed } of sheets) {
      const was = held[storage];
      let word: Held = indexed !== null ? { keeper, ...indexed } : was?.keeper === keeper ? was : { keeper, session: null, archived: false };
      for (const session of [storage, keeper]) {
        const said = this.#heard.get(session);
        if (said !== undefined && said.at > since) word = following(storage, word, [session], said.archived);
      }
      next[storage] = word;
    }
    for (const [session, said] of this.#heard) if (said.at <= since) this.#heard.delete(session);
    this.#set(next);
  }

  #set(sheets: SheetSessions): void {
    const same = JSON.stringify(Object.entries(this.#held()).sort()) === JSON.stringify(Object.entries(sheets).sort());
    this.#sheets = sheets;
    if (same && !this.#unwritten) return;
    try {
      this.kept.write(sheets);
      this.#unwritten = false;
    } catch (error) {
      if (!this.#unwritten) this.log(`endpoint: what the index holds of the sheets' sessions could not be kept (${(error as NodeJS.ErrnoException).code ?? 'unknown'}); a restart reads the sheets again`);
      this.#unwritten = true;
    }
  }
}
