// The channel's standing (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, F9; Interfaces, "The
// threads' source and the channel's standing"): what the store's press check reads of the machine's threads to judge a
// press aimed at a thread. M2 holds only the source it reads, which the reader of src/endpoint/fleet/ fills; M3 adds the
// standing itself. Beside sheet-standing.ts and not inside src/endpoint/fleet/, since the engine's side may not import
// from the reader's: this file knows no kind.

/** What the standing reads of the machine's threads; the reader of src/endpoint/fleet/ fills it. */
export interface ThreadSource {
  /** Makes `of` answer from a listing begun after the endpoint's sessions and sminos's link last moved (the pace's
   *  rule for rows). Rejects ChannelUnavailable while sminos is not linked, and when the listing cannot be read. */
  ask(): Promise<void>;
  /** Null while the reader is not linked (the pace's word: a link ended, or a restatement not yet done), read in the
   *  step that asks: the endpoint's records are then what the link left behind, and prove nothing. Null too while the
   *  listing in hand is older than the last change (one landed after `ask` settled), where `of` answers null as well.
   *  Else a mark of `N` and of which listing `of` answers from: it moves whenever either does. */
  mark(): string | null;
  /** The session this machine's listing holds for the thread: the one local row, not ended, whose `thread` it is. Null: none, or more than one. */
  of(thread: string): { session: string } | null;
}

/** The machine's threads cannot be read now: sminos is not linked, or its listing cannot be read. A wait, not a refusal. */
export class ChannelUnavailable extends Error {
  constructor(why: string) {
    super(`the machine's threads cannot be read now (${why})`);
    this.name = 'ChannelUnavailable';
  }
}
