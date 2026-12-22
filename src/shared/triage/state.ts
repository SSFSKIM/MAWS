import * as z from 'zod';

// What the person did with a session last (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Stored
// state"): put it away until a time or until they wake it, completed it, or took it back by hand (`open`: woken, reopened,
// or moved to Working). `none`: nothing stands, an act having been undone. Everything else about where a session is
// listed is derived (./place.ts).
export const TRIAGE_STATES = ['none', 'snoozed', 'completed', 'open'] as const;
export const TriageStateSchema = z.enum(TRIAGE_STATES);
export type TriageState = z.infer<typeof TriageStateSchema>;

// What of the session the person had in front of them when they acted: each wait by its occurrence (`occurrenceOf`), and
// the times of the last address and of a standing error, null for none known. What an act covers brings nothing back.
export const COVERED_WAITS_MAX = 200;
export const CoversSchema = z.strictObject({
  waits: z.array(z.string().max(500)).max(COVERED_WAITS_MAX),
  addressedAt: z.string().nullable(),
  errorAt: z.string().nullable(),
});
export type Covers = z.infer<typeof CoversSchema>;
export const COVERS_NOTHING: Covers = { waits: [], addressedAt: null, errorAt: null };

export const TriageSchema = z.strictObject({
  state: TriageStateSchema,
  until: z.string().nullable(), // a snooze's end; null, until the person wakes it
  at: z.string(), // when it was done
  covers: CoversSchema,
});
export type Triage = z.infer<typeof TriageSchema>;
