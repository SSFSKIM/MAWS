// The row timers' one clock (perf-under-load M7, board 951; the spec's Design §6): every label that ticks once a second (a
// working turn's duration, a thinking block's, an activity's wait) reads this clock, which moves at each whole second on
// one timer, and runs only while a label that ticks is mounted and shown. A label not shown holds its last reading, and
// moves at the first tick after it is shown again: it follows its host's scope without re-rendering for it, so a return
// costs the label no draw of its own. T3 Code measured three background chats falling from 3 frames a second to 1
// this way; here a label behind a page or in a hidden window does no work at all.
import { useCallback, useRef, useSyncExternalStore } from 'react';
import { useShownScope } from './shown';

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

// The clock's reading: the wall clock to the whole second, so a label that starts or returns reads what the ticking ones
// read, and two reads within a second agree.
const read = () => Math.floor(Date.now() / 1_000) * 1_000;

// An interval to the next whole second, then one a second, aligned again whenever a tick lands late. Intervals alone, no
// timeouts, so a suite that fakes the interval clock alone drives it.
function schedule(): void {
  const align = setInterval(() => {
    clearInterval(align);
    timer = setInterval(() => {
      if (Date.now() % 1_000 >= DRIFT_MS) {
        clearInterval(timer!);
        schedule();
      }
      fire();
    }, 1_000);
    fire();
  }, 1_000 - (Date.now() % 1_000));
  timer = align;
}
const DRIFT_MS = 100;
const fire = () => {
  for (const listener of [...listeners]) listener();
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null) schedule();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

const NOT_TICKING = () => () => {};

/**
 * The wall clock to the whole second, moving while `active` and shown; held while not. `periodMs` (a whole number of
 * seconds): how often the caller draws again, so a slow label (an "ago") rides the same timer and draws once a period,
 * reading the current second when it does.
 */
export function useSecondClock(active: boolean, periodMs = 1_000): number {
  const scope = useShownScope();
  const follow = useCallback(
    (listener: () => void) => {
      if (!active) return NOT_TICKING();
      let off: (() => void) | null = null;
      const place = () => {
        if (scope.get()) {
          if (off === null) off = subscribe(listener);
        } else if (off !== null) {
          off();
          off = null;
        }
      };
      place();
      const unscope = scope.subscribe(place);
      return () => {
        unscope();
        off?.();
      };
    },
    [active, scope],
  );
  // The reading is the snapshot itself, taken once per period: a value read beside the hook, not from it, is one the
  // compiler may keep from the first render. Periods count from the whole second the label first read, so a slow label
  // draws again a full period after it appears, as its own timer did.
  const origin = useRef<number | null>(null);
  const last = useRef<{ period: number; at: number } | null>(null);
  const snapshot = useCallback(() => {
    if (origin.current === null) origin.current = read();
    const period = Math.floor((Date.now() - origin.current) / periodMs);
    if (last.current?.period !== period) last.current = { period, at: read() };
    return last.current.at;
  }, [periodMs]);
  return useSyncExternalStore(follow, snapshot, snapshot); // draws when the period moves on
}

/** Tests: how many timers the clock runs now (one or none). */
export const secondClockTimers = (): number => (timer === null ? 0 : 1);
