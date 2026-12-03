// The render budget (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M2, Interfaces §D): for each case of
// src/renderer/src/perf/render-count.test.tsx, each surface's ceiling on React commits over the case's 100 batches,
// and for case B the client's work per batch. A ceiling is the count read at the head it names, so the gate passes at
// that behaviour and fails on any increase. M3 to M7 lower the ceilings toward the targets; a milestone that reaches a
// target writes the target in as the ceiling, with its own head.

/** The surfaces whose commits are counted, each a component the test wraps in a `Profiler` (render-count.test.tsx). */
export const SURFACES = ['sidebar', 'tabs', 'transcript', 'composer', 'channel', 'cards', 'panel'] as const;
export type Surface = (typeof SURFACES)[number];

/**
 * The renderer client's work on `session.eventBatch` over a case, counted by the load probe's counters in the page
 * (`collectCounts`; Interfaces §A's H4 names): payloads pre-scanned, validated, and handed to a listener.
 */
export const CLIENT_READINGS = ['ipc.prescan', 'ipc.validate', 'ipc.listener'] as const;
export type ClientReading = (typeof CLIENT_READINGS)[number];
export type Reading = Surface | ClientReading;

/**
 * The cases (Interfaces §D), each 100 frames. Session A's tab is in front of its pane and B's behind it; C has no tab
 * and is the newest session of the project. A's frames carry its batch, its status (`lastEventSeq` moved) and, every
 * tenth, its digest republished unchanged (render-count.tsx `frames`); B's carry its batch alone; C's are appends.
 * "Covered": the Projects page over the main region. "Hidden": the document hidden.
 */
export const RENDER_CASES = ['A', 'B', 'C', 'A, covered', 'A, hidden'] as const;
export type RenderCase = (typeof RENDER_CASES)[number];
/** The frames a case sends; its commits are counted over them and over a second of the clock after, the state held. */
export const BATCHES = 100;
/** The cases whose surfaces are shown again after the window: their catch-up is read apart (`RETURN_ALLOWANCE`). */
export const RETURN_CASES = ['A, covered', 'A, hidden'] as const;
export type ReturnCase = (typeof RETURN_CASES)[number];

/**
 * A reading's bound. `target`: what Interfaces §D asks, a number, or in words where no count of a whole surface can say
 * it. `max` with `since`: the ceiling, a count read at that commit; with `exact`, the count must equal `max`, for a
 * counter a ceiling cannot hold (one that never fired reads 0 inside a counted window, which an upper bound passes).
 * `pending`: nothing produces the reading yet; it asserts nothing until the milestone named records its first count,
 * never read as zero.
 */
export type Ceiling = { target: number | string } & ({ max: number; since: string; exact?: true } | { pending: string });

// The commit the ceilings below were read on: M2's, and M3's for case B's client readings.
const READ_AT = 'd6ccb4c76';
const at = (max: number, target: number | string): Ceiling => ({ target, max, since: READ_AT });
const M3_READ_AT = '1a4276f38';
// M7's (perf-under-load M7, board 951): the quiet shell's head, where every ceiling it lowered was read again.
const M7_READ_AT = '97d8594b8';
const m7 = (max: number, target: number | string): Ceiling => ({ target, max, since: M7_READ_AT });
// M7's review round 1: the transcript's and the composer's freeze, read again at its head.
const M7R1_READ_AT = 'b045f41d8';
const m7r1 = (max: number, target: number | string): Ceiling => ({ target, max, since: M7R1_READ_AT });

// What the transcript may commit while its session streams, and the sidebar for an append (Interfaces §D, A and C): the
// streaming row's subtree and the follow control, and the appended session's own row. A whole surface's count cannot
// tell those apart from the rest of it, so the target is stated, not counted, until a milestone counts the parts.
const STREAMING_ROW = 'the streaming row and the follow control only';
const OWN_ROW = "the appended session's own row only";
// M7: C's sidebar reads 100, every one C's own `SessionRow`; the whole surface's count cannot say so, so its ceiling
// stays the count, and render-count.test.tsx counts each row apart and holds case C to that row alone.

export const RENDER_BUDGET: Record<RenderCase, Partial<Record<Reading, Ceiling>>> = {
  A: { sidebar: m7(0, 0), tabs: m7(0, 0), transcript: m7(132, STREAMING_ROW), composer: at(100, 0), channel: at(0, 0), cards: m7(0, 0), panel: m7(0, 0) },
  B: {
    sidebar: at(0, 0), tabs: at(0, 0), transcript: at(2, 0), composer: at(0, 0), channel: at(0, 0), cards: at(0, 0), panel: at(0, 0),
    // per batch of deltas alone for a session with no mounted reader: one pre-scan, no validation, no listener run (M3's
    // target, reached; the pre-scans exactly one per batch)
    'ipc.prescan': { target: BATCHES, max: BATCHES, since: M3_READ_AT, exact: true },
    'ipc.validate': { target: 0, max: 0, since: M3_READ_AT },
    'ipc.listener': { target: 0, max: 0, since: M3_READ_AT },
  },
  C: { sidebar: at(100, OWN_ROW), tabs: m7(0, 0), transcript: at(3, 0), composer: at(0, 0), channel: m7(0, 0), cards: at(0, 0), panel: at(0, 0) },
  'A, covered': { sidebar: m7(0, 0), tabs: m7(0, 0), transcript: m7r1(0, 0), composer: m7r1(0, 0), channel: at(0, 0), cards: m7(0, 0), panel: m7(0, 0) },
  'A, hidden': { sidebar: m7(0, 0), tabs: m7(0, 0), transcript: m7r1(0, 0), composer: m7r1(0, 0), channel: at(0, 0), cards: m7(0, 0), panel: m7(0, 0) },
};

/**
 * What a surface may commit in the second after it is shown again: one draw of the latest state for each of its
 * instances on screen (two tab strips, one of every other surface). M7 lets a surface that held still while covered or
 * hidden draw its current state once on return (M7, Design §6), so a ceiling read today, while nothing holds still, would
 * refuse the milestone that makes it right. This bounds the catch-up instead; that it caught up is the case's own check.
 */
// The transcript's 3 (perf-under-load M7, review round 1, board 951): its one catch-up draw; that draw's code fence
// highlighted, which the markdown renderer does in a second commit (as it does in a third of case A's frames); and the
// working turn's clock, which ticks once a second on any shown transcript and so lands once in any second's window.
export const RETURN_ALLOWANCE: Record<Surface, number> = { sidebar: 1, tabs: 2, transcript: 3, composer: 1, channel: 1, cards: 1, panel: 1 };
