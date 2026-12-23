// `mods.list` with a session (X20; the P2-C document, §9): its override, its last applied state and whether a lane change
// is still pending. The switches and the row without a session, over main's wiring: ./register.test.ts.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { BUILT_IN_MODS } from '@shared/mods/registry';
import { summary, tempDir } from '../../../test/support/index-fixture';
import { Index } from '../index/index';
import { modsList, setSessionOverride, type ModsDeps } from './mods';
import type { LaunchRecord } from './store';

const AT = '2026-10-09T10:00:00.000Z';
const SUPPLEMENTED = 'external-style-plus-supplement';
const launch = (over: Partial<LaunchRecord>): LaunchRecord => ({
  launchId: 'l1', at: AT, laneOn: true, desired: SUPPLEMENTED, recorded: 'unrecorded', appended: true, snapshotOff: false, offUnavailable: false, applied: SUPPLEMENTED, style: 'to-human', ...over,
});
// P4-R7z: contract 8; the UX wave, U2b: 9, the number a launch advertises where the mod draws; the summaries' switch on
const MOD = { id: 'maws.to-human', name: BUILT_IN_MODS[0]!.name, description: BUILT_IN_MODS[0]!.description, version: 9, summaries: true };

describe('mods.list with a session', () => {
  let root: string;
  let configHome: string;
  let dir: ReturnType<typeof tempDir>;
  let index: Index;
  let deps: ModsDeps;
  let a: AppSessionId;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-mods-')));
    configHome = join(root, 'config');
    mkdirSync(configHome, { recursive: true });
    dir = tempDir();
    index = new Index(join(dir.path, 'index.sqlite'));
    a = index.sessions.upsertFromSummary(summary({ directory: join(root, 'work') })).record.appId;
    deps = { store: index.ownerChannel, sessions: index.sessions, appEnabled: () => true, configHome: async () => configHome, systemRoot: join(root, 'system') };
  });
  afterEach(() => {
    index.close();
    dir.dispose();
    rmSync(root, { recursive: true, force: true });
  });

  it('its last applied state; a lane switched since reads pending at the next launch', async () => {
    index.ownerChannel.recordLaunch(a, launch({}));
    expect(await modsList(deps, a)).toEqual([{ ...MOD, enabled: true, source: SUPPLEMENTED, perSession: 'inherit' }]);
    setSessionOverride(deps, { appSessionId: a, id: 'maws.to-human', value: 'off' });
    expect(await modsList(deps, a)).toEqual([{ ...MOD, enabled: true, source: SUPPLEMENTED, perSession: 'off', pending: 'next-launch' }]);
    index.ownerChannel.recordLaunch(a, launch({ launchId: 'l2', laneOn: false, desired: 'off', recorded: 'supplement:3', appended: false, snapshotOff: true, applied: 'off' }));
    expect(await modsList(deps, a)).toEqual([{ ...MOD, enabled: true, source: 'off', perSession: 'off' }]);
  });

  it('a change the last launch could not honour (no flag) reads pending at the next compaction', async () => {
    setSessionOverride(deps, { appSessionId: a, id: 'maws.to-human', value: 'off' });
    index.ownerChannel.recordLaunch(a, launch({ laneOn: false, desired: 'off', recorded: 'supplement:3', appended: false, snapshotOff: false, offUnavailable: true, applied: SUPPLEMENTED }));
    expect(await modsList(deps, a)).toEqual([{ ...MOD, enabled: true, source: SUPPLEMENTED, perSession: 'off', pending: 'next-compaction' }]);
    setSessionOverride(deps, { appSessionId: a, id: 'maws.to-human', value: 'inherit' });
    expect(await modsList(deps, a)).toEqual([{ ...MOD, enabled: true, source: SUPPLEMENTED, perSession: 'inherit' }]);
  });
});
