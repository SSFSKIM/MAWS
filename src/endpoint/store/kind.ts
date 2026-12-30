// A kind of the hosted store, the engine's side (Z6 of docs/doperpowers/specs/2026-12-03-hosted-store-design.md; its H2
// execution document, docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, Interfaces). The engine knows
// nothing more of a kind than this: a mark of whether a read might differ, a watch from outside the spine, a whole read,
// a stub's title, a file's path, and, for a press, the kind's own reading of it, its files staged, the door's first
// answer and the door. A kind names what a press is aimed at and never judges it: press-check.ts alone does.
//
// What a kind must hold to, which the engine relies on and cannot check:
//   - its door applies a key once and answers its first verdict again, before it reads the record, for longer than a
//     press can arrive (30 days); the engine's own record of answers can be lost, the door's cannot;
//   - `read` is whole or nothing, at one moment of the source, and bound to the kind's last `stamp` (on `read`); `stamp`
//     moves whenever a read would differ, what waits and what a read computes among it; `stamp` and `watch` load no
//     spine, and `watch` alone moves nothing;
//   - the envelope is the kind's: `whose` with the owners as the machine reads them, `lapses`, `bytes`, and a notice
//     whose id is the same every time the record is sent for the same cause;
//   - whose each record is, is on its envelope: a record whose owners the machine cannot tell is not in a read, and a
//     session's `access` keeps none out (private hides a session from others in the org, never from its owners);
//   - a receipt is the door's printed object, returned already cut to what the pressing member may be sent, by `door`
//     and by `known` alike; `wait` is for whatever may still come right;
//   - `admit` reads nothing the press did not sign beyond the kind's own switch and door version, and `stands()` says,
//     with no await, whether those are as it read them; it names a sheet by its storage session, never by a pair the
//     press was shown, and a thread by the session its signed line says the owner was shown, which the check holds to
//     the machine's own listing and records;
//   - `known` answers what running the door again would, for a key the door applied; `door` runs the door and nothing
//     before it, and a door that awaits before its command starts asks `DoorContext.holds()` last, in the step it starts.
import type { Hex64, Press, PressRefusal, StoreRecord, StoreWaits, StoreWhose } from 'org-protocol';
import type { SheetKept, SheetStanding } from '../sheet-standing';

/**
 * `waits` (H5's MS14): for each owner set, how many of the kind's things wait on it now, by
 * `waitsOf`; given only where the hub said it reads them (the kind's own `hubReads`, in its stamp) and the kind counted
 * everything it holds. Absent, the hub cannot tell what waits here. A kind that says it is off gives none.
 */
export type KindStatus = { on: boolean; set: number | null; waits?: StoreWaits[] };
export type KindRead =
  | { form: 'whole'; status: KindStatus; records: StoreRecord[] }
  | { form: 'streams'; status: KindStatus; streams: Array<{ project: string; writer: string; whose: StoreWhose; records: StoreRecord[] }> };

/** What a press is aimed at. The kind names it; press-check.ts alone judges it. */
export type PressTarget =
  | { of: 'machine' } // an owner of the machine
  | { of: 'sheet'; session: string } // an owner of the record's keeper as the machine holds it, by sheet-standing.ts
  | { of: 'channel'; thread: string; session: string; machine?: true } // an owner of the session the machine holds for the thread, which must be `session` (with `machine`, of the machine too), by channel-standing.ts
  | { of: 'converse'; session: string; machine?: true }; // one who may converse with the session (with `machine`, an owner of the machine too), by converse-standing.ts (H5's MS11)
export type KindAdmit =
  | { ok: true; target: PressTarget; stands(): boolean } // stands: synchronous; false once anything admit read has moved
  | { ok: false; refusal: 'malformed' | 'switched-off' | 'old-door'; detail?: string }
  | { ok: false; wait: string };

export type DoorContext = {
  recorded: string; // the hub's clock at the press: the pressed time a door is given
  files: ReadonlyMap<Hex64, string>; // each file the press names, fetched and checked, by its path
  kept?: SheetKept; // a sheet target's: the pair the verdict named, which the door is given
  standing?: SheetStanding; // a sheet target's: the step prepared for the member, for the receipt's cut
  /**
   * The engine's judgment of the press asked again, with no await: false once anything it rested on moved (the link and
   * its `sites`, the head, the press's age, read-only, the kind's `stands()`, the standing, a sheet's pair). A door that
   * awaits before it acts asks it last in its launch look, in the step it launches (MAWS #1074).
   */
  holds(): boolean;
};
export type DoorAnswer =
  // verdicts: line keys whose verdict follows. about: what the receipt says something of, in the kind's own words, kept
  // beside it and handed to the kind's `leaves` before each send of the press's answer (road.ts)
  | { is: 'receipt'; receipt: Record<string, unknown>; verdicts?: string[]; about?: string }
  | { is: 'refusal'; refusal: PressRefusal; detail?: string }
  | { is: 'wait'; why: string };

export type StoreKind = {
  readonly name: string; // isStoreKind
  readonly form: 'whole' | 'streams';
  /** A mark of everything a read could show differently, made without the spine and without reading a record; null: cannot tell now. */
  stamp(): Promise<string | null>;
  /** Tells of a possible change, from outside the spine; returns its stop. A lost call costs at most the slow pass. */
  watch(changed: () => void): () => void;
  /**
   * One whole read at one moment of the source, in the order records should reach the hub; null or a throw: no list.
   * Bound to its stamp: a read answers only from exactly the inputs the kind's last `stamp()` captured, or answers null.
   * The engine keeps a read under the stamp it asked just before, and before it sends from that read checks only that
   * the stamp is the same again: a record whose owners widened and narrowed back between the stamp and the check passes
   * that check, and only the kind can see the moment between. Where a
   * ruling lets the stamp leave a change out (Fleet View's paced state), a read may show that change; never one of
   * whether a record is sent, or to whom. A record given is never changed after: the same object given again is taken as
   * the same record (./list.ts).
   */
  read(): Promise<KindRead | null>;
  /** The title and the state a record too large for the hub is shown by. */
  stub(record: StoreRecord): { title: string; state: string };
  /** The path of one of the kind's files, to be streamed to the hub; null: not held. */
  open(sha256: Hex64): Promise<string | null>;
  /** The kind's own reading of a press already proved: its shape, its switch, its door's version, and what it is aimed at. */
  admit(press: Press): Promise<KindAdmit>;
  /** Puts a press's files where the door expects them; absent, the kind takes no file and a press naming one is malformed. */
  stage?(press: Press, files: ReadonlyMap<Hex64, string>, holds: () => boolean): Promise<{ ok: true } | { ok: false; refusal: 'malformed' | 'file-missing' | 'switched-off'; detail?: string } | { ok: false; wait: string }>;
  /** What the door first answered for this press's keys, read without applying anything; null: the door does not know them. A kind with `stage` must give it. */
  known?(press: Press, ctx: Pick<DoorContext, 'kept' | 'standing'>): Promise<DoorAnswer | null>;
  /** Runs the door, and does nothing else before it. */
  door(press: Press, ctx: DoorContext): Promise<DoorAnswer>;
  /**
   * Whether an answer whose receipt was given with `about` may leave now, asked synchronously in the step of each send
   * of it, a retry's and one after a restart's among them; false keeps it queued, unsent. A receipt given with no
   * `about` asks nothing and leaves as it is owed; one given with `about` leaves only on an explicit true, so a kind
   * that tags its receipts must give this hook, and a tagged receipt whose kind is absent or has none stays queued.
   */
  leaves?(about: string): boolean;
  /** A line's verdict from the record, by its key; null: not yet; 'never': it will not come. Absent where no receipt names one. */
  verdict?(press: { key: string; record: string | null }, line: string): Promise<Record<string, unknown> | null | 'never'>;
};
