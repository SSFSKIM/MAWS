// The presses a fixture store host holds, for the board's and the sheet's fixture hosts (the hosted store's H7, M1:
// docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md). Written from what Fleet Web's store layer gives a
// host and nothing more: `pressAct`'s three outcomes (a key; `PressUnknown`'s key and retry; `StoreRefused`'s words),
// the index's `StorePressSummary` of an open press, a press's `PressFate` read by its key, and the index's kind for a
// part's copy. It sends nothing: a test moves each press through every standing by handing it those shapes.
import type { PressFate, StoreIndex, StoreIndexKind, StorePressSummary, StorePressView } from 'org-protocol';
import type { PartCopy, Pressed, StorePress } from '../host';

/** What the store layer did with one press: `pressAct` answered its key; it threw `PressUnknown` (its key and its
 *  retry, which sends the same bytes again); it threw `StoreRefused` (its words). */
export type StoreOutcome = { key: string } | { unknown: string; retry(): Promise<{ key: string }> } | { refused: string };

export interface FixturePresses<Line> {
  /** What the part gives as its `presses`: a new array at every change, in the order they were made or first shown. */
  readonly presses: readonly StorePress<Line>[];
  readonly agained: readonly string[]; // each `again` asked, by press key
  readonly cancelled: readonly string[]; // each `cancel` asked, by press key
  /** A press sent: its outcome by the options' `outcome`, the store's own shape, as `Pressed`. */
  press(record: string, lines: readonly Line[]): Promise<Pressed>;
  /** A press of unknown arrival sent again through its retry: `waiting` where the hub answers its key, else unknown still. */
  again(press: string): void;
  /** A `waiting` press ends `cancelled`; one already handed or answered stays as it stands, as the hub keeps it. */
  cancel(press: string): void;
  /** A press the index shows open (`waiting`, `handed`), made by this page or another: kept, or moved to that state.
   *  `lines`: what the host holds of it (MAWS #1087), null where none. An answered summary is read by `fate`. */
  summary(summary: StorePressSummary, lines?: readonly Line[] | null): void;
  /** A press's fate as read by its key: its standing becomes it. The press is one this fixture holds; one whose
   *  arrival was not known is read by `view`, which carries the hub's time for it. */
  fate(fate: PressFate): void;
  /** A press read by its key that this fixture may not hold yet, an answered one among them (a page that did not make
   *  it): kept with the view's record and time, and `lines` where the host holds them. */
  view(view: StorePressView, lines?: readonly Line[] | null): void;
  /** Every `again` asked so far has had its answer. */
  settled(): Promise<void>;
}

export interface FixturePressesOptions<Line> {
  /** How the store layer answers a press; default: recorded under a key no other fixture gives. */
  outcome?: (record: string, lines: readonly Line[]) => StoreOutcome | Promise<StoreOutcome>;
  now?: () => string; // the hub's clock, as ISO
}

let made = 0; // across every fixture, so that a press one makes never takes the key of one another shows

export function fixturePresses<Line>(options: FixturePressesOptions<Line> = {}): FixturePresses<Line> {
  const now = options.now ?? (() => new Date().toISOString());
  let list: readonly StorePress<Line>[] = [];
  const agained: string[] = [];
  const cancelled: string[] = [];
  const retries = new Map<string, () => Promise<{ key: string }>>();
  const pending: Promise<void>[] = [];

  const find = (key: string): StorePress<Line> => {
    const found = list.find((press) => press.key === key);
    if (found === undefined) throw new Error(`no press ${key} in the fixture`);
    return found;
  };
  const put = (next: StorePress<Line>) => {
    list = list.some((press) => press.key === next.key) ? list.map((press) => (press.key === next.key ? next : press)) : [...list, next];
  };

  return {
    get presses() {
      return list;
    },
    agained,
    cancelled,
    async press(record, lines) {
      const outcome = options.outcome ? await options.outcome(record, lines) : { key: `press-fixture-${String((made += 1)).padStart(4, '0')}` };
      if ('refused' in outcome) return { sent: 'no', message: outcome.refused };
      if ('unknown' in outcome) {
        retries.set(outcome.unknown, outcome.retry);
        put({ key: outcome.unknown, record, recorded: null, lines: [...lines], standing: { state: 'unknown' } });
        return { sent: 'unknown', press: outcome.unknown };
      }
      put({ key: outcome.key, record, recorded: now(), lines: [...lines], standing: { state: 'waiting' } });
      return { sent: 'recorded', press: outcome.key };
    },
    again(key) {
      agained.push(key);
      const retry = retries.get(key);
      if (retry === undefined) return;
      pending.push(
        retry().then(
          () => {
            // The copy may have shown it arrived meanwhile (`summary`, `fate`), which stands
            const press = find(key);
            if (retries.delete(key) && press.standing.state === 'unknown') put({ ...press, recorded: now(), standing: { state: 'waiting' } });
          },
          () => undefined, // not known still: the press stays as it stands
        ),
      );
    },
    cancel(key) {
      cancelled.push(key);
      const press = find(key);
      if (press.standing.state === 'waiting') put({ ...press, standing: { key, state: 'answered', at: now(), end: 'cancelled' } });
    },
    summary(summary, lines = null) {
      if (summary.state === 'answered') throw new Error('an answered press is read by its fate');
      if (summary.record === null) throw new Error('a press of a task or a sheet names its record');
      retries.delete(summary.key); // its arrival is known
      const held = list.find((press) => press.key === summary.key);
      put({ key: summary.key, record: summary.record, recorded: summary.recorded, lines: lines ?? held?.lines ?? null, standing: { state: summary.state } });
    },
    fate(fate) {
      const press = find(fate.key);
      retries.delete(fate.key);
      put({ ...press, standing: fate.state === 'answered' ? fate : { state: fate.state } });
    },
    view({ fate, record, recorded }, lines = null) {
      if (record === null) throw new Error('a press of a task or a sheet names its record');
      retries.delete(fate.key);
      const held = list.find((press) => press.key === fate.key);
      put({ key: fate.key, record, recorded, lines: lines ?? held?.lines ?? null, standing: fate.state === 'answered' ? fate : { state: fate.state } });
    },
    async settled() {
      await Promise.all(pending);
    },
  };
}

/** A part's copy from the index (`StoreIndex`'s `heard` and `silent`, and the kind's entry; null where the index lists
 *  no such kind for the machine). */
export function partCopyOf(index: Pick<StoreIndex, 'heard' | 'silent'>, kind: StoreIndexKind | null): PartCopy {
  return {
    listed: kind?.listed ?? null,
    heard: index.heard,
    gone: index.silent,
    on: kind?.status.on ?? false,
    readOnly: kind?.status.readOnly ?? false,
    set: kind?.status.set ?? null,
    private: kind?.private ?? 0,
  };
}
