// The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P4): the index's bindings
// of engine sessions as the endpoint reads them, synchronously, in the step of a hand-over. The spine runs in `mawsd`'s
// own process and loads and releases on its own clock, so this is a stable object over whatever is loaded in that step:
// ready only while a spine is loaded, its sheet service registered and its index available; else not, and the endpoint
// answers the sheet `unavailable` (a spine released meanwhile, or yielded to an older app, is no proof of anything). It
// reads the very object the spine's `sheet.session` answers from (`SpineRoot.sheetBindings`), so the two never differ.
import type { SheetBindingSource } from '../endpoint/index';
import type { SpineRoot } from '../services/spine-root';

export function sheetSeam(root: () => SpineRoot | null): SheetBindingSource {
  return {
    ready: () => root()?.sheetBindings?.ready() === true,
    of: (session) => {
      const bound = root()?.sheetBindings?.of(session) ?? null;
      return bound === null ? null : { appSessionId: bound.appSessionId, ...(bound.launchedBy === null ? {} : { launchedBy: { member: bound.launchedBy } }) };
    },
  };
}
