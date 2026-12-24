// The index's bindings across `mawsd` (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P4): what the endpoint reads in a hand-over's step follows the lazy spine (not ready while its root is null, nor while
// its index is unavailable; ready and answering a binding once it is loaded, from the object `sheet.session` answers
// from).
import { describe, expect, it } from 'vitest';
import { fakeBus } from '../../test/support/fake-bus';
import type { SpineRoot } from '../services/spine-root';
import { registerSheetRemote, type SheetBindings } from '../services/sheet/remote';
import type { SheetService } from '../services/sheet/service';
import { sheetSeam } from './sheet-seam';

const [BOUND, SPAWNED, UNKNOWN] = ['5eed0000-0000-4000-8000-0000000000b1', '5eed0000-0000-4000-8000-0000000000b2', '5eed0000-0000-4000-8000-0000000000b3'];

describe('the sheet seam, over the spine as it is loaded now', () => {
  it('is not ready while no spine is loaded, nor while its index is unavailable; once loaded it reads the bindings sheet.session answers from', async () => {
    let ready = true;
    const rows = new Map([
      [BOUND, { appSessionId: 'app-bound', launchedBy: null, engineSessionId: BOUND }],
      [SPAWNED, { appSessionId: 'app-spawned', launchedBy: 'member-spawner', engineSessionId: SPAWNED }],
    ]);
    const bindings: SheetBindings = { ready: () => ready, of: (session) => rows.get(session) ?? null };
    let root: SpineRoot | null = null;
    const seam = sheetSeam(() => root);
    expect(seam.ready()).toBe(false); // cold
    root = {} as SpineRoot; // a run refused the spine: no sheet service, no bindings
    expect(seam.ready()).toBe(false);
    root = { sheetBindings: bindings } as SpineRoot;
    expect(seam.ready()).toBe(true);
    expect(seam.of(BOUND)).toEqual({ appSessionId: 'app-bound', engineSessionId: BOUND }); // MAWS #974: the engine session the record names now
    expect(seam.of(SPAWNED)).toEqual({ appSessionId: 'app-spawned', launchedBy: { member: 'member-spawner' }, engineSessionId: SPAWNED });
    expect(seam.of(UNKNOWN)).toBeNull();
    ready = false; // the index unavailable
    expect(seam.ready()).toBe(false);
    ready = true;
    // one object with what `sheet.session` answers
    const bus = fakeBus();
    registerSheetRemote({ resolve: () => null } as unknown as SheetService, bus.register, { bindings }); // C8: no record, so each session keeps itself
    for (const session of [BOUND, SPAWNED, UNKNOWN]) {
      const answered = await bus.main('sheet.session', { session });
      const placement = answered.ok ? answered.value.placement : 'failed';
      const bound = seam.of(session);
      expect(bound === null ? null : { appSessionId: bound.appSessionId, ...(bound.launchedBy === undefined ? {} : { launchedBy: bound.launchedBy }) }, session).toEqual(placement); // the placement's fields; the engine session is the endpoint's alone
    }
    root = null; // released, or yielded to an older app
    expect(seam.ready()).toBe(false);
  });
});
