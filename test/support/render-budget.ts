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
/** The cases whose surfaces are shown again after the window: their catch-up is read apart (`RETURN_BUDGET`). */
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

// The right sidebar (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md): its Now card counts the seconds of the
// session in front while it works, whichever session a case streams; a leaf of its own, the one commit the cards add. Two
// or three whole seconds pass in a case's window, by where it starts; the test holds each commit to one of them.
const CLOCK = "the working session's clock only, once a second";
const clock = (): Ceiling => ({ target: CLOCK, max: 3, since: 'b40b426fd' });

export const RENDER_BUDGET: Record<RenderCase, Partial<Record<Reading, Ceiling>>> = {
  A: { sidebar: m7(0, 0), tabs: m7(0, 0), transcript: m7(132, STREAMING_ROW), composer: at(100, 0), channel: at(0, 0), cards: clock(), panel: m7(0, 0) },
  B: {
    sidebar: at(0, 0), tabs: at(0, 0), transcript: at(2, 0), composer: at(0, 0), channel: at(0, 0), cards: clock(), panel: at(0, 0),
    // per batch of deltas alone for a session with no mounted reader: one pre-scan, no validation, no listener run (M3's
    // target, reached; the pre-scans exactly one per batch)
    'ipc.prescan': { target: BATCHES, max: BATCHES, since: M3_READ_AT, exact: true },
    'ipc.validate': { target: 0, max: 0, since: M3_READ_AT },
    'ipc.listener': { target: 0, max: 0, since: M3_READ_AT },
  },
  C: { sidebar: at(100, OWN_ROW), tabs: m7(0, 0), transcript: at(3, 0), composer: at(0, 0), channel: m7(0, 0), cards: clock(), panel: at(0, 0) },
  'A, covered': { sidebar: m7(0, 0), tabs: m7(0, 0), transcript: m7r1(0, 0), composer: m7r1(0, 0), channel: at(0, 0), cards: m7(0, 0), panel: m7(0, 0) },
  'A, hidden': { sidebar: m7(0, 0), tabs: m7(0, 0), transcript: m7r1(0, 0), composer: m7r1(0, 0), channel: at(0, 0), cards: m7(0, 0), panel: m7(0, 0) },
};

/**
 * What a surface may commit in the second after it is shown again (perf-under-load M7, review round 2, board 951), read in
 * phases so each commit has one cause (render-count.test.tsx, `returnPhases`):
 * - `catchUp`: the first commit after it is shown again draws its latest state, once for each instance on screen (two
 *   tab strips, one of every other surface). The transcript and the composer draw exactly once: they held still away.
 * - `measure`: the commits layout adds in the same task, once each: the transcript's virtual list measuring the rows the
 *   catch-up drew, the composer's anchored menus measuring their anchors, and the sidebar's marks (`sidebar/tree.ts`):
 *   the row that is selected again draws by itself, so no other row of the list does.
 * - `highlight`: the code highlighter's answer to a fence the catch-up drew new, a commit of its own after it.
 * - `clockTick`: the working turn's clock, which ticks at each whole second on a shown transcript and on its session's cards.
 * Nothing else commits in that second.
 */
export const RETURN_BUDGET = {
  catchUp: { sidebar: 1, tabs: 2, transcript: 1, composer: 1, channel: 1, cards: 1, panel: 1 } as Record<Surface, number>,
  exactCatchUp: ['transcript', 'composer'] as readonly Surface[],
  measure: { transcript: 1, composer: 1, sidebar: 1 } as Partial<Record<Surface, number>>,
  highlight: { transcript: 1 } as Partial<Record<Surface, number>>,
  clockTick: { transcript: 1, cards: 1 } as Partial<Record<Surface, number>>,
};
