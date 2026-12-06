// The index's bindings across `mawsd` (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P4): what the endpoint reads in a hand-over's step follows the lazy spine (not ready while its root is null, nor while
// its index is unavailable; ready and answering a binding once it is loaded, from the object `sheet.session` answers
// from), and the endpoint's two reads of the spine reach it on the production route: the daemon's services front, as the
// endpoint's dispatch asks `machine.op`, loading a cold spine on its way (`mawsd` in this process with the product's
// options and the services entry, its engine host a stand-in that stays parked: test/support/mawsd-scene.ts).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { MawsdScene } from '../../test/support/mawsd-scene';
import { fakeBus } from '../../test/support/fake-bus';
import type { SpineRoot } from '../services/spine-root';
import { registerSheetRemote, type SheetBindings } from '../services/sheet/remote';
import type { SheetService } from '../services/sheet/service';
import type { DaemonServices, EndpointModule } from './endpoint-seam';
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

describe('the endpoint’s reads of the spine, on the daemon’s production route', () => {
  let scene: MawsdScene;
  let sminos: string;

  beforeEach(() => {
    scene = new MawsdScene('maws-sheet-seam-');
    scene.engineSpawn = { onExitIdle: (host) => void host.die(), answers: { 'engine.ping': () => ({ pid: 1, uptimeMs: 1, hostVersion: 'stand-in' }) } };
    sminos = mkdtempSync(join(tmpdir(), 'sheet-seam-sminos-'));
    onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
    for (const method of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {}); // the spine's own lines
  });

  afterEach(async () => {
    await scene.dispose();
    rmSync(sminos, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('serves sheet.session and attention.snapshot to the endpoint’s dispatch, as machine.op, loading the cold spine and waking no host', async () => {
    let services: DaemonServices | null = null;
    const endpoint: EndpointModule = { start: async (seam) => void (services = seam), stop: async () => {}, status: () => null, enrollment: () => null, cli: async () => ({ code: 0, out: '' }) };
    const daemon = await scene.start({
      endpoint,
      permanentClient: true,
      claimSpine: true,
      spine: { load: () => import('../services/entry'), wakeOnEvents: true },
      env: { MAWS_USER_DATA: scene.root, HOME: scene.root, SMINOS_HOME: sminos, MAWS_E2E: '1' },
    });
    expect(scene.logs).not.toContainEqual(expect.stringMatching(/^\[spine\] loading/));
    const dispatch = (name: string, input: unknown) => services!.dispatch('machine', name, input);
    expect(await dispatch('sheet.session', {})).toMatchObject({ ok: true, value: { placement: null } });
    expect(scene.logs).toContain('[spine] loading (command)');
    expect(await dispatch('sheet.session', { session: UNKNOWN })).toMatchObject({ ok: true, value: { placement: null } });
    expect(await dispatch('attention.snapshot', {})).toMatchObject({ ok: true, value: { items: [], silent: [] } });
    expect(await dispatch('sheet.session', { session: 'not-a-session' })).toMatchObject({ ok: false });
    expect(daemon.hosts.parked('engine-host')).toBe(true);
    expect(scene.spawn).not.toHaveBeenCalled();
  }, 30_000);
});
