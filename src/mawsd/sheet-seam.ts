// The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P4): the index's bindings
// of engine sessions as the endpoint reads them, synchronously, in the step of a hand-over. The spine runs in `mawsd`'s
// own process and loads and releases on its own clock, so this is a stable object over whatever is loaded in that step:
// ready only while a spine is loaded, its sheet service registered and its index available; else not, and the endpoint
// answers the sheet `unavailable` (a spine released meanwhile, or yielded to an older app, is no proof of anything). It
// reads the very object the spine's `sheet.session` answers from (`SpineRoot.sheetBindings`), so the two never differ.
import type { SheetBindingSource, SheetWaiting, SheetWaitingSource } from '../endpoint/index';
import type { SheetService } from '../services/sheet/service';
import type { SpineRoot } from '../services/spine-root';
import { liveIds, waitingIds } from '@shared/sheet/cards';
import type { SpineState } from './spine-seam';
import { watchSheets, type SheetWatchDeps } from './sheet-watch';

//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N21, §T7): beside the
// binding, the record a session has a role on and its keeper, from the loaded spine's sheet service (`resolve`), the
// same object `sheet.session` resolves through; none while no spine is loaded (the bindings are not ready then).
export function sheetSeam(root: () => SpineRoot | null): SheetBindingSource {
  return {
    ready: () => root()?.sheetBindings?.ready() === true,
    conversationOf: app => root()?.sheetBindings?.conversationOf?.(app) ?? null,
    of: (session) => {
      const bound = root()?.sheetBindings?.of(session) ?? null;
      return bound === null ? null : { appSessionId: bound.appSessionId, ...(bound.continuedFrom && { continuedFrom: bound.continuedFrom }), ...(bound.launchedBy === null ? {} : { launchedBy: { member: bound.launchedBy } }), ...(typeof bound.engineSessionId === 'string' ? { engineSessionId: bound.engineSessionId } : {}) }; // MAWS #974
    },
    stale: (session) => root()?.sheet?.stale(session) === true, // C8 (M4's fix round 2)
    record: (session) => {
      const resolved = root()?.sheet?.resolve(session) ?? null;
      return resolved === null ? null : { storage: resolved.storage, keeper: resolved.keeper, keeperGen: resolved.keeperGen, ...(resolved.fellBack === true ? { fellBack: true as const } : {}), ...(resolved.unreadable === true ? { unreadable: true as const } : {}) };
    },
  };
}

/**
 * The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q5, V15, V18): what the
 * loaded spine's sheet service holds, read synchronously in the endpoint's step (each record's waiting and live question
 * ids from the model the service last verified, and its stamp; loading nothing, waking nothing), its inventories as each
 * load's service makes them (`spineState`, which daemon.ts calls at each of the spine's states), and the watch outside
 * the spine (sheet-watch.ts), which the endpoint starts while it counts.
 */
export function sheetWaitingSeam(deps: { root: () => SpineRoot | null; watch: Omit<SheetWatchDeps, 'kept' | 'retry' | 'home'> & { home(): Promise<string | null> } }): SheetWaitingSource & { spineState(state: SpineState): void } {
  const listeners = new Set<() => void>();
  let attached: { service: SheetService; off: () => void } | null = null;
  const inventory = () => {
    for (const listener of [...listeners]) listener();
  };
  const waitingOf = (service: SheetService, session: string, stamp: string | null): SheetWaiting => {
    const model = service.verified(session);
    return model === null ? { ids: null, live: null, stamp } : { ids: waitingIds(model), live: liveIds(model), stamp };
  };
  return {
    all() {
      const service = deps.root()?.sheet;
      const held = service?.held() ?? null;
      if (service === undefined || held === null) return null;
      const records = new Map<string, SheetWaiting>();
      for (const [session, stamp] of held.records) records.set(session, waitingOf(service, session, stamp));
      return { complete: held.complete, records };
    },
    of(session) {
      const service = deps.root()?.sheet;
      const held = service?.held() ?? null;
      if (service === undefined || held === null) return null;
      if (!held.records.has(session)) return undefined;
      return waitingOf(service, session, held.records.get(session) ?? null);
    },
    onInventory(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    watch: (kept, retry) => watchSheets({ ...deps.watch, home: deps.watch.home(), kept, retry }), // the home found only once a watch starts
    load: () => {
      if (!deps.watch.loaded()) deps.watch.load();
    },
    spineState(state) {
      const service = state === 'loaded' ? (deps.root()?.sheet ?? null) : null;
      if (attached !== null && attached.service === service) return;
      attached?.off();
      attached = null;
      if (service === null) return;
      attached = { service, off: service.onInventory(inventory) };
      if (service.held() !== null) inventory(); // its first scan was done before the load was
    },
  };
}
