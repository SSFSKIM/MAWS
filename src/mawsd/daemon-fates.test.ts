// What became of a session's messages, from the daemon that keeps the session (RW10 G7): answered from the listing
// under its own sminos home for the engine session its index names, and
// a change told to a client that follows it until it lets go.
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, onTestFailed, vi } from 'vitest';
import type { SessionId } from '@shared/graph/ids';
import { Index } from '../services/index/index';
import { registerIndexHandlers } from '../services/index/register';
import { takeSpineLock } from '../services/settings/spine-lock';
import type { SpineEntry } from './spine-seam';
import { summary } from '../../test/support/index-fixture';
import { MawsdScene, until } from '../../test/support/mawsd-scene';

const E = '0c0f3f0e-1111-4111-8111-000000000001' as SessionId;
let scene: MawsdScene;
let home: string;

beforeEach(() => {
  scene = new MawsdScene('maws-mf-');
  home = mkdtempSync('/tmp/mf-s-');
  mkdirSync(join(home, 'fates'));
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  await scene.dispose();
  rmSync(home, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const message = (step: string) => ({ id: 'm:11', project: 'atlas', ref: '0c0f3f0e:11', at: '2026-12-30T05:01:12.040Z', to: [{ n: 0, session: '7a000001-0000-4000-8000-0000000000a7', alias: 'planner', step }] });
function write(step: string) {
  const path = join(home, 'fates', `${E}.json`);
  writeFileSync(`${path}.tmp`, JSON.stringify({ v: 1, session: E, messages: [message(step)] }));
  renameSync(`${path}.tmp`, path);
}

it('is read for the engine session the index names, and each change told while a client follows', async () => {
  let loads = 0;
  const index = new Index(join(home, 'index.db'));
  index.sessions.upsertFromSummary(summary({ sessionId: E, transcriptPath: join(home, `${E}.jsonl`) }));
  const S = index.sessions.getByEngineId(E)!.appId;
  const load = async (): Promise<SpineEntry> => ({
    takeSpineLock,
    openSpineData: async (_profile, { lock }) => ({ lock: lock!, refused: lock!.refused, machineSettings: null as never, paths: { client: '', machine: '' } }),
    startSpine: ({ bus }) => {
      loads += 1;
      registerIndexHandlers(index, bus as never);
      return { view: { engineStatuses: () => [], on: () => () => {}, unavailable: () => null, records: () => [] } as never, settled: async () => {}, busy: () => false, stop: () => {} };
    },
  });
  write('left');
  await scene.start({ spine: { load }, env: { MAWS_USER_DATA: scene.root, SMINOS_HOME: home } });
  const client = await scene.app('machine', { capabilities: [], appPid: 1 });
  client.ready();
  const told = () => client.events('session.fatesChanged');
  expect(await client.request('session.fates.follow', { appSessionId: S, on: true })).toMatchObject({ ok: true });
  expect(await client.request('session.fates', { appSessionId: S })).toMatchObject({ ok: true, value: { session: E, messages: [message('left')] } });
  write('entered');
  await until(() => told().length === 1, 3_000, 'word of the change');
  expect(told()).toEqual([{ appSessionId: S }]);
  expect(await client.request('session.fates', { appSessionId: S })).toMatchObject({ ok: true, value: { messages: [message('entered')] } });
  await client.request('session.fates.follow', { appSessionId: S, on: false });
  write('answered');
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(told()).toHaveLength(1);
  expect(loads).toBe(1);
  index.close();
});
