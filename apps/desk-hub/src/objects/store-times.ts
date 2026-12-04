// The hosted store's times (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M1 and M3), apart from the objects
// that use them so the suites, which run in Node, can read them.

/** A file no copy names is kept this long after the last one stopped naming it; a machine that left the org is purged
 * this long after the Registry first found it gone. */
export const DAY_MS = 86_400_000;
/** A machine silent this long (no store call under its credential) loses its copy, and its open presses end. */
export const SILENCE_MS = 30 * DAY_MS;
/** The Worker ends an upload this long after its leave. */
export const UPLOAD_BOUND_MS = 15 * 60_000;
/** A purge lists its objects a last time no sooner than this after it began: after the last upload could end. */
export const PURGE_WAIT_MS = 20 * 60_000;
/** A press still open this long after it was signed is ended `expired` (H0's `STORE_PRESS_MAX_AGE_MS`). */
export const PRESS_OPEN_MS = 30 * DAY_MS;
/** A press ended by the hub or by a machine's refusal keeps its row this long after it ended. */
export const PRESS_ENDED_MS = 7 * DAY_MS;
/** A press a receipt answered keeps its row until this long after it was signed, so a line's verdict that comes days
 * after the receipt still finds it: the latest an open press can end, and a week more. */
export const PRESS_RECEIPT_MS = 37 * DAY_MS;
/** A press's key, once its row went, is refused to another press until this long after the press was signed. Every part
 * the hub would take for it is made by the end of a receipt's row (`PRESS_RECEIPT_MS`), and a machine sends its parts in
 * every answers call it makes, so one that still holds a part a further `SILENCE_MS` on has been silent past its bound:
 * the hub takes it for a machine that holds nothing. Past this, a part for the key cannot close another's press. */
export const PRESS_KEY_SPENT_MS = PRESS_RECEIPT_MS + SILENCE_MS;
