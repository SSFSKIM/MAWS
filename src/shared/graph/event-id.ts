// The engine host's id of a live event: `${appSessionId}:${launchId}:${seq}:${n}` (src/engine-host/normalizer.ts), the
// launch that produced it, the journal row it came from and its place among that row's events. Read from the right,
// since an app session id is opaque to its readers. The one reading of the form for main and the renderer: the services'
// fold (`launchOf`, src/services/sessions/resync.ts), the agents store's walk of a launch's events, and the transcript's
// Edit above a compaction (UX wave U3b, docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 35,
// Interfaces §P). Every other id form (a transcript file's backfill, main's own events) reads as null.

export interface LiveEventId {
  launchId: string;
  seq: number;
  n: number;
}

const COUNT = /^\d+$/;

/** The launch, journal row and place a live event's id names; null for an id of another form. */
export function liveEventIdOf(id: string): LiveEventId | null {
  const parts = id.split(':');
  if (parts.length < 4) return null;
  const [launchId, seq, n] = parts.slice(-3) as [string, string, string];
  if (launchId === '' || !COUNT.test(seq) || !COUNT.test(n)) return null;
  return { launchId, seq: Number(seq), n: Number(n) };
}

/** RW10 G13. The launch's event is a witness, not a row. App events have no journal place. `from` that says its launch leaves the events of the one after it be. */
export function beforePlace(event: { seq: number | null; id: string }, from: { seq: number; idx: number; launchId?: string }): boolean {
  if (event.seq === null || event.seq > from.seq) return false;
  const at = liveEventIdOf(event.id);
  return (event.seq < from.seq || (at?.n ?? 0) < from.idx) && (from.launchId === undefined || at === null || at.launchId === from.launchId);
}
