// The hosted store engine's clocks (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, Interfaces,
// `STORE_TIMING`), each a suite's seam.

/** A wait that doubles from `firstMs` at each try, to `capMs`. */
export type Backoff = { firstMs: number; capMs: number };

export type StoreTiming = {
  /** The slow pass: every kind's stamp compared, nothing read (the sheet watch's own minute). */
  pollMs: number;
  /** A pass that failed, and a hole's file tried again. */
  retry: Backoff;
  /** How many times a pass sends its list again (a stale list, a record not taken, a stream not yet equal) before it falls to `retry`. */
  repass: number;
  /** The read of the org's state while the link is named and the state is not yet fresh on it. */
  orgRetry: Backoff;
  /** A sweep that left a press waiting (M3). */
  pressRetry: Backoff;
  /** Answer parts not yet confirmed (M3). */
  answerRetry: Backoff;
  /** How long a confirmed answer is kept (M3; Z3's week). */
  keepMs: number;
  /** A file's transfer with no byte moved this long is given up. */
  stallMs: number;
  /** How old a press's judgment may be at its step (M2). */
  judgedMs: number;
  /** How long a kind's site stands once the link that named it is lost (`StoreEngine.site`). */
  siteMs: number;
};

export const STORE_TIMING: StoreTiming = {
  pollMs: 60_000,
  retry: { firstMs: 5_000, capMs: 10 * 60_000 },
  repass: 3,
  orgRetry: { firstMs: 2_000, capMs: 60_000 },
  pressRetry: { firstMs: 15_000, capMs: 10 * 60_000 },
  answerRetry: { firstMs: 15_000, capMs: 10 * 60_000 },
  keepMs: 7 * 86_400_000,
  stallMs: 30_000,
  judgedMs: 10_000,
  siteMs: 10 * 60_000,
};

/** The wait before try `tries` (1, 2, …) is made again: `firstMs` doubling to `capMs`. */
export function backoffMs(backoff: Backoff, tries: number): number {
  return Math.min(backoff.capMs, backoff.firstMs * 2 ** Math.min(Math.max(0, tries - 1), 30));
}

/** The same with up to a quarter more, so machines that failed together do not ask together. */
export function jittered(ms: number, random: () => number = Math.random): number {
  return Math.round(ms * (1 + 0.25 * random()));
}
