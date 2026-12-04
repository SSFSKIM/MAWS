// A quiet machine and the hosted store (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, acceptance 1 and
// 2): a record written while the spine is released and no engine host runs reaches the hub whole, its file with it,
// having loaded the spine once as an event; with the file watch deaf, the slow pass alone does the same. A machine with
// nothing changed loads no spine: not at a restart of the engine over the same state, not at a reconnect, not at a slow
// pass.
//
// The chain is the product's from the kind's directory to the hub's copy: the watch outside the spine (store-watch.ts),
// the kind made through mawsd's seam (store-seam.ts, whose `load` is the daemon's `spine.ensure('event')`), and the
// endpoint's store engine over a real state directory, against the hub's double held to H0. The spine is a stand-in
// whose loads are counted with their trigger, and which the test releases.
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreHub } from '../../test/endpoint/store-hub';
import { TestKind } from '../../test/endpoint/store-kind';
import { daemon, enrolledState, ENROLLED, scratch, sleep, until } from '../../test/endpoint/store-rig';
import type { SpineRoot } from '../services/spine-root';
import type { SpineTrigger } from './spine-seam';
import { storeExtras } from './store-seam';

vi.setConfig({ testTimeout: 20_000 });

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** The daemon's spine as the seam sees it: loaded by `ensure` (each load counted with its trigger), released by the test. */
function spine() {
  const loads: SpineTrigger[] = [];
  let loaded = false;
  return {
    loads,
    ensure: async (reason: SpineTrigger) => {
      if (!loaded) loads.push(reason);
      loaded = true;
      return {} as SpineRoot;
    },
    root: () => (loaded ? ({} as SpineRoot) : null),
    release: () => void (loaded = false),
  };
}

/** A machine enrolled with the hub's double, and its kind's directory; `start` is one daemon's engine over that state. */
async function world(options: { watch: 'real' | 'deaf' }) {
  const root = scratch(cleanups as Array<() => void>, 'maws-store-quiet-');
  const stateDir = join(root, 'endpoint');
  await enrolledState(stateDir, ENROLLED);
  const hub = new StoreHub();
  const held = spine();
  const lines: string[] = [];
  const start = (timing: { pollMs?: number } = {}) => {
    // each daemon makes its kind through the seam, as `startDaemon` does
    const extras = storeExtras(held, [(deps) => new TestKind(join(root, 'kind'), { watch: options.watch, load: () => deps.load() })], (line) => void lines.push(line));
    const kind = extras.store!.kinds[0] as TestKind;
    const d = daemon(stateDir, hub, [kind], { timing });
    cleanups.push(() => d.stop());
    return { ...d, kind };
  };
  return { hub, spine: held, start, writer: new TestKind(join(root, 'kind')) };
}

const whole = (hub: StoreHub, ids: string[]) => {
  const held = hub.records('test');
  return held.length === ids.length && held.every((r) => ids.includes(r.id) && r.whole);
};

describe('a change on a quiet machine (acceptance 1)', () => {
  for (const watch of ['real', 'deaf'] as const) {
    it(`reaches the hub whole, its file with it, having loaded the spine once as an event (${watch === 'real' ? 'the file watch' : 'the slow pass alone'})`, async () => {
      const { hub, spine, start, writer } = await world({ watch });
      const d = start(watch === 'deaf' ? { pollMs: 200 } : {});
      d.connect();
      await until(() => hub.list('test') !== null, 'the first list');
      await d.idle();
      // the spine released, no engine host running: a session's record written on disk
      spine.release();
      spine.loads.length = 0;
      writer.file('f1.png', 'a picture');
      writer.write('t1', { title: 'Review the change', state: 'open', revision: 1, files: ['f1.png'] });
      await until(() => whole(hub, ['t1']), 'the record whole on the hub', 10_000);
      await d.idle();
      expect(spine.loads).toEqual(['event']);
      expect(hub.files.size).toBe(1);
    });
  }
});

describe('a quiet machine stays quiet (acceptance 2)', () => {
  it('a restart over the same state, a reconnect and a slow pass, with nothing changed, each send no read and load no spine', async () => {
    const { hub, spine, start, writer } = await world({ watch: 'real' });
    writer.file('f1.png', 'a picture');
    writer.write('t1', { title: 'Review the change', state: 'open', revision: 1, files: ['f1.png'] });
    const first = start();
    first.connect();
    await until(() => whole(hub, ['t1']), 'the first sync');
    await first.idle();
    expect(spine.loads).toEqual(['event']);
    spine.release();
    spine.loads.length = 0;
    const lists = () => hub.calls('list').length;
    // the daemon re-executed after a release: a second engine over the same state
    first.drop();
    await first.stop();
    const second = start({ pollMs: 100 });
    second.connect();
    await until(() => lists() === 2, 'the list on the new link');
    await second.idle();
    // a reconnect
    second.drop();
    second.connect();
    await until(() => lists() === 3, 'the list on the link after');
    await second.idle();
    // slow passes
    await sleep(400);
    await second.idle();
    expect(lists()).toBe(3);
    expect(second.kind.reads).toBe(0);
    expect(spine.loads).toEqual([]);
    expect(whole(hub, ['t1'])).toBe(true);
  });
});
