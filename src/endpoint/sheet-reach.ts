// The question sheet's C6.4 (docs/doperpowers/plans/2026-12-01-question-sheet-c6-4-reach.md R6, R8, §S4; the composite's
// section 7): the cards registration's beat. The endpoint answers whether this machine can carry a session's sheet to the
// phone now, and what its cards address and its relayed projects are (`reach`, R6's condition read in one step); this
// hands that answer to `mawsd`'s sink (src/mawsd/sheet-reach.ts), which owns the file. It is judged every
// SHEET_REACH_BEAT_MS on a timer that holds nothing awake, and at once whenever the endpoint says one of its conditions or
// its list moved (`judge`); `stop` ends the timer and withdraws the file with a last `set(null)`.
//
// The list is cut to what the published schema holds (R8): an id that cannot be a project's is left out, the rest are
// sorted by code unit, and at most SHEET_REACH_PROJECTS_MAX are named; a cut is one log line each time the number left
// out changes.

/** How often the registration is judged again, whatever moved: X4's liveness rule, inside its 30 s. */
export const SHEET_REACH_BEAT_MS = 10_000;
/** At most this many project ids are named (the cards registration's schema, `schema/surface.v2.schema.json`). */
export const SHEET_REACH_PROJECTS_MAX = 256;
/** A project id the schema admits (`projects`' items). */
export const SHEET_REACH_PROJECT = /^[A-Za-z0-9._-]{1,64}$/;
/** A url the schema admits: an address with no query, no fragment and no white space, at most 2000 characters. */
const URL_RULE = /^https?:\/\/[^\s?#]+$/;
const URL_MAX = 2000;

/** What the cards registration says: the machine's cards address, and the ids of the projects it reaches. */
export type SheetReach = { url: string; projects: readonly string[] };

/**
 * Where the endpoint's judgment goes (`mawsd`'s, src/mawsd/sheet-reach.ts): a value is written as the registration with a
 * fresh heartbeat, null withdraws it. The last call wins.
 */
export interface SheetReachSink {
  set(reach: SheetReach | null): void;
}

/** The registration's address for the machine `ref` in the web app served from `origin`: a reader appends `/s/<session>`. */
export function cardsUrl(origin: string, ref: string): string {
  return `${origin}/cards/${ref}`;
}

/** The relayed ids as the registration names them (R8): those a project's id can be, sorted by code unit, at most the bound. */
export function reachProjects(relayed: readonly string[]): { projects: string[]; left: number } {
  const named = [...new Set(relayed.filter((id) => SHEET_REACH_PROJECT.test(id)))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const projects = named.slice(0, SHEET_REACH_PROJECTS_MAX);
  return { projects, left: relayed.length - projects.length };
}

export class SheetReachBeat {
  readonly #sink: SheetReachSink;
  readonly #reach: () => { origin: string; ref: string; relayed: readonly string[] } | null;
  readonly #beatMs: number;
  readonly #log: (line: string) => void;
  #timer: ReturnType<typeof setInterval> | null = null;
  #stopped = false;
  #left = 0;

  /**
   * `reach`: the endpoint's R6 condition read now, null where it does not hold; else the web app's origin, the machine's
   * ref and the projects its hub link relays.
   */
  constructor(deps: { sink: SheetReachSink; reach(): { origin: string; ref: string; relayed: readonly string[] } | null; beatMs?: number; log(line: string): void }) {
    this.#sink = deps.sink;
    this.#reach = deps.reach;
    this.#beatMs = deps.beatMs ?? SHEET_REACH_BEAT_MS;
    this.#log = deps.log;
  }

  /** Judged now, then at every beat. */
  start(): void {
    if (this.#stopped || this.#timer !== null) return;
    this.judge();
    this.#timer = setInterval(() => this.judge(), this.#beatMs);
    this.#timer.unref?.();
  }

  /** The registration as the endpoint's state says it now, handed to the sink. Nothing once stopped. */
  judge(): void {
    if (this.#stopped) return;
    this.#sink.set(this.#now());
  }

  /** The timer ended and the registration withdrawn; nothing more is judged. */
  stop(): void {
    if (this.#stopped) return;
    this.#stopped = true;
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
    this.#sink.set(null);
  }

  #now(): SheetReach | null {
    const reach = this.#reach();
    if (reach === null) return null;
    const url = cardsUrl(reach.origin, reach.ref);
    if (url.length > URL_MAX || !URL_RULE.test(url)) return null; // an address the schema refuses is no registration
    const { projects, left } = reachProjects(reach.relayed);
    if (left !== this.#left) {
      this.#left = left;
      this.#log(left === 0 ? 'endpoint: the cards registration names every relayed project again' : `endpoint: the cards registration leaves out ${left} of ${reach.relayed.length} relayed project(s): ids the schema refuses, or past ${SHEET_REACH_PROJECTS_MAX}`);
    }
    return { url, projects };
  }
}
