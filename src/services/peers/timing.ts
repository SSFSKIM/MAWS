// The machine's listing's timing (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §5 and its Constraints),
// apart from the service so the command budgets can read it without the service's imports.
export const PEERS_TIMING = {
  readMs: 60_000, // one run of `sminos list`, finding the command included: a loaded Mac took 11 to 32 s of wall time (M0, question 7)
  freshMs: 10_000, // an ask is answered from a kept listing younger than this, unless it is dirty
  stampMs: 2_000, // the `stat` of `$SMINOS_HOME/session-records`, while held
  trailingMs: 5_000, // after a read the stamp or an arrival started: the signal can come a moment before the row is written
  arrivalMs: 15_000, // once more for an arrival whose session is still in no row after the trailing read
  withheldEveryMs: 20_000, // a seat of another machine whose spawner is published as null: read again this often…
  withheldForMs: 180_000, // …for this long from when it was first seen so
  timeMs: 120_000, // the time signal: since the last read finished, for a hold that asks for it (M0, question 7)
  historyEveryMs: 600_000, // the history read, at most once in this
  sendMs: 30_000, // one run of the wake's `sminos send` (M4; the spec's Constraints)
} as const;
export type PeersTiming = { -readonly [K in keyof typeof PEERS_TIMING]: number };
