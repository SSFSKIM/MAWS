// The hosted store's times (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M1), apart from the objects that
// use them so the suites, which run in Node, can read them.

/** A file no copy names is kept this long after the last one stopped naming it; a machine that left the org is purged
 * this long after the Registry first found it gone. */
export const DAY_MS = 86_400_000;
/** A machine silent this long (no store call under its credential) loses its copy. */
export const SILENCE_MS = 30 * DAY_MS;
/** The Worker ends an upload this long after its leave. */
export const UPLOAD_BOUND_MS = 15 * 60_000;
/** A purge lists its objects a last time no sooner than this after it began: after the last upload could end. */
export const PURGE_WAIT_MS = 20 * 60_000;
