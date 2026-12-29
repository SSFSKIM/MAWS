// A daemon with its spine released loads it for a message sminos gave up on since, and for news alone.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tempDir } from '../../test/support/index-fixture';
import { watchUndeliveredForSpine } from './undelivered-watch';

const SESSION = '3f1c2a90-5b7e-4d21-9c3a-6e8f0a1b2c3d';
const entry = (over: object = {}) => ({ id: '9c0d1e2f', session: SESSION, outcome: 'ended', why: 'the session\u2019s thread ended before it could be delivered', at: '2026-12-29T01:02:03.004Z', ...over });

let home: ReturnType<typeof tempDir>;
const stops: { stop(): void }[] = [];
beforeEach(() => (home = tempDir('maws-undelivered-')));
afterEach(() => {
  for (const each of stops.splice(0)) each.stop();
  home.dispose();
});
// As sminos writes it: whole, by a rename
function publish(...undelivered: object[]): void {
  const dir = join(home.path, 'undelivered');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'tmp'), JSON.stringify({ v: 1, undelivered }), { mode: 0o600 });
  renameSync(join(dir, 'tmp'), join(dir, 'undelivered.json'));
}

it('loads a released spine for one given up on since the daemon started, and for none listed before', async () => {
  publish(entry());
  const load = vi.fn(async () => {});
  const loaded = vi.fn(() => false);
  stops.push(watchUndeliveredForSpine({ home: Promise.resolve(home.path), loaded, load, log: () => {} }));
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(load).not.toHaveBeenCalled();
  publish(entry(), entry({ id: '00000001', at: '2026-12-29T02:00:00.000Z' }));
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
  loaded.mockReturnValue(true);
  publish(entry({ id: '00000002', at: '2026-12-29T03:00:00.000Z' }));
  await vi.waitFor(() => expect(loaded).toHaveBeenCalledTimes(2));
  const watch = stops[0] as ReturnType<typeof watchUndeliveredForSpine>;
  expect(load).toHaveBeenCalledTimes(1);
  watch.spineReleased(); // which may have gone before it read that
  watch.spineReleased();
  expect(load).toHaveBeenCalledTimes(2);
});
