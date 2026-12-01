// A quiet machine (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md V15 to V19;
// the composite's §6, "A quiet machine"): a question asked in a terminal session while the spine is released and no
// channel is open is counted and pushed once, and not again at the endpoint's next start. The chain is the product's
// from the record on disk to the notify frame: the watch outside the spine (sheet-watch.ts) over `mawsd`'s seam
// (sheet-seam.ts' `sheetWaitingSeam`) asks for a load; the load's real sheet service (its first scan, its inventory)
// tells the endpoint's sheet source (sheet-count.ts), which places the sheet by the resolver and hands the notifier
// (notify.ts) what waits; the notifier's frame is confirmed as the hub link would confirm it. The spine itself is a
// stand-in that loads and releases when the test says (its load counted), since the daemon hands the seam only to the
// endpoint module it loads itself.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { sheetItemId } from '@shared/attention/sheet-item';
import type { SessionId } from '@shared/graph/ids';
import type { WatchTreeHandle } from '@shared/fs/watch-tree';
import { MawsdScene, sleep, until } from '../../test/support/mawsd-scene';
import { summary } from '../../test/support/index-fixture';
import { asked, fixtureSession, rewriteState, seedRecord } from '../../test/support/sheet-records';
import { Notifier } from '../endpoint/notify';
import { SheetCount } from '../endpoint/sheet-count';
import type { SessionTarget } from '../endpoint/sources';
import type { NotifiedFile, SheetCountedFile } from '../endpoint/state/store';
import { Index } from '../services/index/index';
import type { SpineRoot } from '../services/spine-root';
import { createSheetService, type SheetService } from '../services/sheet/service';
import type { DaemonServices, EndpointExtras, EndpointModule } from './endpoint-seam';
import { sheetWaitingSeam } from './sheet-seam';
import type { SheetWatchDeps } from './sheet-watch';
import type { SpineState } from './spine-seam';

vi.setConfig({ testTimeout: 20_000 });

const TWO = fixtureSession('two-surfaces'); // a terminal session's record: q1 open, nothing queued once seeded

type Files = { notified: NotifiedFile; sheets: SheetCountedFile | null };
type Frame = { frame: number; session: string; kind: string; pending: number };

const scratch: string[] = [];
const ends: Array<() => void> = [];
afterEach(() => {
  for (const end of ends.splice(0)) end();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * One process of the daemon with its endpoint, over a sminos home and the endpoint's files that outlive it: a stand-in
 * spine whose load composes the real sheet service (its emit routed to the source as the machine's `sheet.changed`),
 * the seam over it, the real notifier and sheet source, sminos's lane A record of the terminal session, and a hub that
 * takes every frame (`confirm()` is its answer to a heartbeat). `deaf`: the watch hears no file event, only its slow
 * pass every `pollMs`. `spine.refuses`: a load is refused (another process holds the spine's lock), counted `refused`;
 * `spine.bindings` false: the index's bindings cannot be read while it is loaded. `clock`: the watch's clock.
 */
function daemon(sminos: string, files: Files, options: { deaf?: boolean; pollMs?: number; spine?: { refuses: boolean; bindings: boolean }; clock?: { at: number } } = {}) {
  const frames: Frame[] = [];
  const loads: string[] = [];
  let numbered = 0;
  let state: SpineState = 'cold';
  let service: SheetService | null = null;
  const notifier = new Notifier({
    send: (frame) => {
      numbered += 1;
      frames.push({ frame: numbered, session: frame.session, kind: frame.kind, pending: frame.pending });
      return numbered;
    },
    listed: () => ({ project: 'p1' }),
    store: { read: () => files.notified, write: (next) => void (files.notified = next) },
    sheets: { read: () => files.sheets, write: (next) => void (files.sheets = next) },
    log: () => {},
  });
  let count: SheetCount | null = null;
  const deaf = (() => ({ close: () => {}, on: () => undefined, reconcileNow: () => {} }) as unknown as WatchTreeHandle) as unknown as NonNullable<SheetWatchDeps['watch']>;
  const seam = sheetWaitingSeam({
    root: () => (state === 'loaded' && service !== null ? ({ sheet: service } as unknown as SpineRoot) : null),
    watch: {
      home: async () => sminos,
      loaded: () => state === 'loaded' || state === 'loading',
      // the daemon's `spine.ensure('event')`: a load that wakes no engine host
      load: () => {
        if (state !== 'cold') return;
        if (options.spine?.refuses) return void loads.push('refused');
        loads.push('event');
        state = 'loading';
        service = createSheetService({
          home: Promise.resolve(sminos),
          shell: Promise.resolve({ PATH: '' }),
          env: {},
          configHome: Promise.resolve(join(sminos, 'no-config')),
          sessionOf: () => null,
          onSessionsChanged: () => () => {},
          emit: (name, payload) => count?.event('machine', { name, payload }),
          timing: { pollMs: 60_000, debounceMs: 10 },
        });
        state = 'loaded';
        seam.spineState('loaded');
      },
      ...(options.deaf ? { watch: deaf } : {}),
      pollMs: options.pollMs ?? 60_000,
      ...(options.clock ? { now: () => options.clock!.at } : {}),
      log: () => {},
    },
  });
  count = new SheetCount({
    sheets: seam,
    bindings: { ready: () => state === 'loaded' && (options.spine?.bindings ?? true), of: () => null }, // a terminal session: no app session names it
    records: { record: (target: SessionTarget) => (target.lane === 'A' && target.session === TWO ? { session: TWO, lane: 'A', owners: ['m-owner'] } : null), onChange: () => () => {} },
    notifier,
    members: { joinPlaced: async () => true, releaseKept: async () => {} },
    retry: { get: () => files.sheets?.retry ?? null, set: (retry) => void (files.sheets = { v: 1, sheets: files.sheets?.sheets ?? null, retry }) },
    log: () => {},
  });
  count.start();
  const release = () => {
    service?.stop();
    service = null;
    state = 'cold';
    seam.spineState('cold');
  };
  const end = () => {
    count?.stop();
    release();
  };
  ends.push(end);
  return {
    notifier,
    frames,
    loads,
    release,
    end,
    /** The hub's relay took every frame sent so far. */
    confirm: () => notifier.confirmed(numbered),
    take: () => frames.splice(0).map(({ session, kind, pending }) => [session, kind, pending]),
  };
}

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), 'maws-sheet-quiet-'));
  scratch.push(dir);
  seedRecord(dir, 'two-surfaces');
  return dir;
}

/** The first start of a build that counts: nothing kept, one load at once, the baseline told as a settlement and confirmed. */
async function firstStart(sminos: string, files: Files, options: Parameters<typeof daemon>[2] = {}) {
  const p = daemon(sminos, files, options);
  await vi.waitFor(() => expect(p.frames.length).toBe(1), { timeout: 3_000, interval: 10 });
  expect(p.loads).toEqual(['event']);
  expect(p.take()).toEqual([[TWO, 'settled', 1]]); // V19: found waiting at the first start, counted without a push
  p.confirm();
  expect(files.sheets?.sheets?.[TWO]).toMatchObject({ listing: TWO, told: 1, ids: ['q1'] });
  p.release(); // the quiet period passed: `[spine] released`
  return p;
}

describe('a quiet machine (V15 to V19)', () => {
  it('a question written while the spine is released loads it as an event and is pushed once; the next start sends nothing and loads nothing', async () => {
    const sminos = home();
    const files: Files = { notified: {}, sheets: null };
    const p = await firstStart(sminos, files);
    rewriteState(sminos, TWO, asked('Which one?', '2026-11-30T10:00:00.000Z', 'call-2'));
    await vi.waitFor(() => expect(p.frames.length).toBe(1), { timeout: 3_000, interval: 10 });
    expect(p.loads).toEqual(['event', 'event']);
    expect(p.take()).toEqual([[TWO, 'waiting', 2]]);
    p.confirm();
    await new Promise((resolve) => setTimeout(resolve, 200)); // a later announcement of the same record pushes nothing more
    expect(p.take()).toEqual([]);
    expect(files.sheets?.sheets?.[TWO]?.ids).toEqual(['q1', 'q2']);
    p.end(); // the daemon stopped (or re-executed after the release)

    const next = daemon(sminos, files);
    await new Promise((resolve) => setTimeout(resolve, 300)); // its first pass, and more
    expect(next.loads).toEqual([]);
    expect(next.take()).toEqual([]);
  });

  it('with the file events deaf, the same within one slow pass', async () => {
    const sminos = home();
    const files: Files = { notified: {}, sheets: null };
    const p = await firstStart(sminos, files, { deaf: true, pollMs: 150 });
    rewriteState(sminos, TWO, asked('Which one?', '2026-11-30T10:00:00.000Z', 'call-2'));
    const at = Date.now();
    await vi.waitFor(() => expect(p.frames.length).toBe(1), { timeout: 3_000, interval: 10 });
    expect(Date.now() - at).toBeLessThan(1_500);
    expect(p.take()).toEqual([[TWO, 'waiting', 2]]);
  });

  it('a frame in flight when the process stops is told again by the next one: the kept stamp is behind the disk, so its watch loads, on the backoff of the ask before', async () => {
    const sminos = home();
    const files: Files = { notified: {}, sheets: null };
    const p = await firstStart(sminos, files);
    rewriteState(sminos, TWO, asked('Which one?', '2026-11-30T10:00:00.000Z', 'call-2'));
    await vi.waitFor(() => expect(p.frames.length).toBe(1), { timeout: 3_000, interval: 10 });
    expect(p.take()).toEqual([[TWO, 'waiting', 2]]);
    p.end(); // stopped before the hub's confirmation: the stated window in which an ask can push twice (V16)

    // the stopped process asked a load for this same difference (the stamp moved) a moment ago, and kept that ask in
    // `retry`: the next one asks again once its wait passed, not at once (V18)
    const clock = { at: Date.now() };
    const next = daemon(sminos, files, { pollMs: 40, clock });
    // sminos restates its (empty) set at its welcome: the requests' part is known again, the sheet's confirmed part carried
    next.notifier.pendingSet('p1', []);
    expect(next.take()).toEqual([[TWO, 'settled', 1]]);
    await sleep(200);
    expect(next.loads).toEqual([]);
    clock.at += 61_000;
    await vi.waitFor(() => expect(next.frames.length).toBe(1), { timeout: 3_000, interval: 10 });
    expect(next.loads).toEqual(['event']);
    expect(next.take()).toEqual([[TWO, 'waiting', 2]]);
  });
});

describe('the watch’s retry (V18): a difference is retired by its disposition, not by having asked', () => {
  const MINUTE = 60_000;

  it('a load refused, then one whose bindings cannot be read, then one where they read: the push goes after the third, the asks spaced by the backoff', async () => {
    const sminos = home();
    const files: Files = { notified: {}, sheets: null };
    const clock = { at: Date.UTC(2026, 10, 30) };
    const spine = { refuses: false, bindings: true };
    const p = await firstStart(sminos, files, { pollMs: 40, spine, clock });
    const start = clock.at;
    spine.refuses = true;
    rewriteState(sminos, TWO, asked('Which one?', '2026-11-30T10:00:00.000Z', 'call-2'));
    await vi.waitFor(() => expect(p.loads).toEqual(['event', 'refused']), { timeout: 3_000, interval: 10 });
    clock.at = start + 59_000;
    await sleep(200); // passes on the slow pass, inside the first minute's wait: no ask
    expect(p.loads).toEqual(['event', 'refused']);

    spine.refuses = false;
    spine.bindings = false;
    clock.at = start + MINUTE + 1_000;
    await vi.waitFor(() => expect(p.loads).toEqual(['event', 'refused', 'event']), { timeout: 3_000, interval: 10 });
    await sleep(200); // its first scan was taken: the sheet not placed, its stamp not taken, nothing sent
    expect(p.take()).toEqual([]);
    p.release();
    clock.at = start + MINUTE + 1_000 + 2 * MINUTE - 1_000;
    await sleep(200); // inside the second wait (two minutes): no ask
    expect(p.loads).toEqual(['event', 'refused', 'event']);

    spine.bindings = true;
    clock.at = start + MINUTE + 1_000 + 2 * MINUTE;
    await vi.waitFor(() => expect(p.frames.length).toBe(1), { timeout: 3_000, interval: 10 });
    expect(p.loads).toEqual(['event', 'refused', 'event', 'event']);
    expect(p.take()).toEqual([[TWO, 'waiting', 2]]);
    p.confirm();
    p.release();
    clock.at += 60 * MINUTE;
    await sleep(200); // the difference was disposed of: no ask, whatever the clock
    expect(p.loads).toHaveLength(4);
    expect(files.sheets?.retry).toBeNull();
  });

  it('a record the service holds unreadable is a disposition: one load, its stamp taken, no second', async () => {
    const sminos = home();
    const files: Files = { notified: {}, sheets: null };
    const clock = { at: Date.UTC(2026, 10, 30) };
    const p = await firstStart(sminos, files, { pollMs: 40, clock });
    writeFileSync(join(sminos, 'sheet', TWO, 'state.json'), JSON.stringify({ v: 2 })); // a state this build cannot read
    await vi.waitFor(() => expect(p.loads).toEqual(['event', 'event']), { timeout: 3_000, interval: 10 });
    await sleep(200);
    expect(p.take()).toEqual([]); // V20: nothing settled, its counted question kept
    expect(files.sheets?.sheets?.[TWO]).toMatchObject({ told: 1, ids: ['q1'] });
    p.release();
    clock.at += 60 * MINUTE;
    await sleep(200);
    expect(p.loads).toEqual(['event', 'event']);
  });
});

// The same on the daemon's own shape: `mawsd` in this process with the product's options (test/support/mawsd-scene.ts),
// its spine the services entry, its engine host a stand-in that stays parked, no app and no channel. The endpoint module
// is a stand-in the daemon builds with the extras it gives its own (`sheets`: the real seam over the daemon's lazy
// spine), which runs the real notifier and sheet source over the daemon's services and files that outlive the process
// (an enrolled endpoint's own start of the source is sheet-push.local.test.ts'). The machine's index holds the terminal
// session's record (as a discovery of its transcript would have made it), so its questions are items of the attention
// lists and the load's snapshot holds the asked question's item, silent.
describe('a quiet machine, on the daemon’s shape', () => {
  const QUIET_MS = 3_000; // the spine's quiet period (MAWS_SPINE_QUIET_MS): long enough to read the snapshot in its load
  let scene: MawsdScene;
  let sminos: string;

  /** The stand-in endpoint module over `files` (the endpoint's state, kept across processes), its frames numbered. */
  function countingEndpoint(files: Files) {
    const frames: Frame[] = [];
    let numbered = 0;
    let notifier: Notifier | null = null;
    let services: DaemonServices | null = null;
    const factory = (extras: EndpointExtras): EndpointModule => {
      let count: SheetCount | null = null;
      let off = () => {};
      return {
        start: async (seam) => {
          services = seam;
          notifier = new Notifier({
            send: (frame) => {
              numbered += 1;
              frames.push({ frame: numbered, session: frame.session, kind: frame.kind, pending: frame.pending });
              return numbered;
            },
            listed: () => ({ project: 'p1' }),
            store: { read: () => files.notified, write: (next) => void (files.notified = next) },
            sheets: { read: () => files.sheets, write: (next) => void (files.sheets = next) },
            log: () => {},
          });
          count = new SheetCount({
            sheets: extras.sheets!,
            bindings: extras.sheetBindings!,
            // sminos's lane A record of the terminal session
            records: { record: (target: SessionTarget) => (target.lane === 'A' && target.session === TWO ? { session: TWO, lane: 'A', owners: ['m-owner'] } : null), onChange: () => () => {} },
            notifier,
            members: { joinPlaced: async () => true, releaseKept: async () => {} },
            retry: { get: () => files.sheets?.retry ?? null, set: (retry) => void (files.sheets = { v: 1, sheets: files.sheets?.sheets ?? null, retry }) },
            log: () => {},
          });
          off = seam.onEvent((owner, message) => count?.event(owner, message));
          count.start();
        },
        stop: async () => {
          count?.stop();
          off();
        },
        status: () => null,
        enrollment: () => null,
        cli: async () => ({ code: 0, out: '' }),
      };
    };
    return {
      factory,
      frames,
      services: () => services!,
      confirm: () => notifier?.confirmed(numbered),
      take: () => frames.splice(0).map(({ session, kind, pending }) => [session, kind, pending]),
    };
  }

  const start = (endpoint: (extras: EndpointExtras) => EndpointModule) =>
    scene.start({
      endpoint,
      permanentClient: true,
      claimSpine: true,
      spine: { load: () => import('../services/entry'), wakeOnEvents: true },
      // SMINOS_HOME in the daemon's environment: the watch and the spine's sheet service find the home with no shell capture
      env: { MAWS_USER_DATA: scene.root, HOME: scene.root, SMINOS_HOME: sminos, MAWS_E2E: '1', MAWS_SPINE_QUIET_MS: String(QUIET_MS) },
    });
  const loadingLines = () => scene.logs.filter((line) => line.startsWith('[spine] loading'));
  const released = () => scene.logs.filter((line) => line === '[spine] released').length;

  it('a question asked while the spine is released loads it as an event, wakes no engine host and pushes once; the next start sends nothing and loads nothing', async () => {
    scene = new MawsdScene('maws-sheet-quiet-');
    scene.engineSpawn = { onExitIdle: (host) => void host.die(), answers: { 'engine.ping': () => ({ pid: 1, uptimeMs: 1, hostVersion: 'stand-in' }) } };
    sminos = mkdtempSync(join(tmpdir(), 'maws-sheet-quiet-sminos-'));
    seedRecord(sminos, 'two-surfaces');
    const seeded = new Index(join(scene.root, 'index.sqlite')); // the terminal session's record in the machine's index
    seeded.sessions.upsertFromSummary(summary({ sessionId: TWO as SessionId }));
    seeded.close();
    onTestFailed(() => void globalThis.process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
    for (const method of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {}); // the spine's own lines
    try {
      const files: Files = { notified: {}, sheets: null };
      const endpoint = countingEndpoint(files);
      const daemon = await start(endpoint.factory);

      // the first start of a build that counts: nothing kept, one load at once (an event), the baseline a settlement
      await until(() => endpoint.frames.length === 1, 10_000, 'the baseline');
      expect(loadingLines()).toEqual(['[spine] loading (event)']);
      expect(endpoint.take()).toEqual([[TWO, 'settled', 1]]);
      endpoint.confirm();
      await until(() => released() === 1, QUIET_MS + 10_000, 'the release');

      // released, no app, no channel: the terminal session's agent asks one more question
      rewriteState(sminos, TWO, asked('Which one?', '2026-11-30T10:00:00.000Z', 'call-2'));
      await until(() => endpoint.frames.length === 1, 10_000, 'the push');
      expect(endpoint.take()).toEqual([[TWO, 'waiting', 2]]);
      // V15a: the attention service's silence is the app's rule for its own notice, never the push's. The question was
      // asked while the spine was released, so this load's first scan found it: its item is in the snapshot, silent, and
      // the push went regardless.
      const item = sheetItemId(TWO, 'q2');
      let held: { items: Array<{ id: string }>; silent: string[] } | null = null;
      for (const deadline = Date.now() + QUIET_MS / 2; held === null || !held.items.some((candidate) => candidate.id === item); ) {
        if (Date.now() > deadline) throw new Error(`no item ${item} in this load's attention snapshot: ${JSON.stringify(held)}`);
        const snapshot = await endpoint.services().dispatch('machine', 'attention.snapshot', {});
        expect(snapshot).toMatchObject({ ok: true });
        held = (snapshot as { value: { items: Array<{ id: string }>; silent: string[] } }).value;
        if (!held.items.some((candidate) => candidate.id === item)) await sleep(50);
      }
      expect(held?.silent).toContain(item);
      expect(loadingLines()).toEqual(['[spine] loading (event)', '[spine] loading (event)']);
      expect(daemon.hosts.parked('engine-host')).toBe(true);
      expect(scene.spawn).not.toHaveBeenCalled();
      endpoint.confirm();
      await sleep(300);
      expect(endpoint.take()).toEqual([]); // the same ask never twice
      expect(files.sheets?.sheets?.[TWO]?.ids).toEqual(['q1', 'q2']);

      // the daemon started again over the same profile, home and endpoint state
      await daemon.stop('a restart');
      scene.logs.length = 0;
      const next = countingEndpoint(files);
      const again = await start(next.factory);
      await sleep(1_500); // its watch's first pass, and the start's settling
      expect(loadingLines()).toEqual([]);
      expect(next.take()).toEqual([]);
      expect(again.hosts.parked('engine-host')).toBe(true);
      expect(scene.spawn).not.toHaveBeenCalled();
    } finally {
      await scene.dispose();
      rmSync(sminos, { recursive: true, force: true });
      vi.restoreAllMocks();
    }
  }, 60_000);
});
