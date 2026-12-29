// sminos's listing of what it gave up on (doperpowers `sminos/types/undelivered/`): followed from before its directory is
// there, in the shape sminos publishes.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tempDir } from '../../../test/support/index-fixture';
import { followUndelivered, type Undelivered } from './undelivered';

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

it('tells the listing as it comes, one of an outcome it does not know included', async () => {
  const told: (readonly Undelivered[])[] = [];
  stops.push(followUndelivered({ home: Promise.resolve(home.path), tell: (listing) => void told.push(listing), log: () => {} }));
  await vi.waitFor(() => expect(told).toEqual([[]]));
  publish(entry());
  await vi.waitFor(() => expect(told.at(-1)).toMatchObject([{ id: '9c0d1e2f', session: SESSION, outcome: 'ended' }]));
  publish(entry(), entry({ id: undefined, key: '5b1f7c2e-0d4a-4c6b-9e3f-2a7d8c9b0e1f', outcome: 'lost' }));
  await vi.waitFor(() => expect(told.at(-1)).toMatchObject([{ id: '9c0d1e2f' }, { key: '5b1f7c2e-0d4a-4c6b-9e3f-2a7d8c9b0e1f', outcome: 'failed' }]));
});
