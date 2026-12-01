// Whether a pointermove moved the pointer (board 939: a tip arms only for a pointer that moved onto its owner, ui/tip.tsx).
// A movement is a pointermove whose position differs from the last one the document saw, judged once per event in the
// capture phase, before any handler reads it. The position is read from pointermoves, presses and releases, not from
// boundary events: one input's pointerover comes before its pointermove, at the same new position, and would leave that
// move at an unchanged one (Playwright's hover and click, which move in one step, are movements as a hand's are). The
// pointer leaving the window (the html element's pointerleave, which comes with no pointermove) forgets the position, so
// the first move of a pointer that comes back is a movement wherever it lands, the spot it left by included.
//
// One tracker per document, kept on the document itself: a module imported again (a suite's `vi.resetModules`) finds the
// one installed and adds no second set of listeners.
type Tracker = { at: { x: number; y: number } | null; readonly movements: WeakSet<Event> };
const KEY = Symbol.for('maws.pointer-movement');

function install(doc: Document): Tracker {
  const holder = doc as unknown as Record<symbol, Tracker | undefined>;
  const installed = holder[KEY];
  if (installed) return installed;
  const tracker: Tracker = { at: null, movements: new WeakSet() };
  const seen = (event: Event) => {
    const { clientX: x, clientY: y } = event as PointerEvent;
    if (tracker.at !== null && tracker.at.x === x && tracker.at.y === y) return;
    tracker.at = { x, y };
    if (event.type === 'pointermove') tracker.movements.add(event);
  };
  for (const type of ['pointermove', 'pointerdown', 'pointerup']) doc.addEventListener(type, seen, true);
  doc.addEventListener(
    'pointerleave',
    (event) => {
      if (event.target === doc.documentElement) tracker.at = null;
    },
    true,
  );
  holder[KEY] = tracker;
  return tracker;
}

const tracker = typeof document === 'undefined' ? null : install(document);

/** Whether this pointermove moved the pointer. */
export function pointerMoved(event: Event): boolean {
  return tracker?.movements.has(event) === true;
}

/** Forgets the pointer's last position, as its leaving the window does: a test case's start (the happy-dom suites'
 * setup), so no case's pointing depends on where the one before it left the pointer. */
export function forgetPointerPosition(): void {
  if (tracker) tracker.at = null;
}
