import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionDigest } from '@shared/ipc/schema';
import { digest, item, project, record } from '../../../../test/support/builders';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { needsYou } from '../attention/derive';
import { cardActivity, overviewCards, overviewGroups } from './derive';

const machineName = (machine: MachineRef) => (machine === TEST_MACHINE ? 'This Mac' : 'Studio');
const where = { local: TEST_MACHINE, machineName };

describe('overview grouping', () => {
  // P5 O6 M5 (T3): the sessions of no project are their machine's, one group per machine, named as its sidebar row is
  it('groups the sessions of no project by machine, this machine’s first', () => {
    const studio = (id: string) => addressOf(OTHER_MACHINE, id as AppSessionId);
    const recs = new Map([record(studio('far'), { unread: true }), record(at('near'), { unread: true }), record(studio('gone'), { unread: true, projectId: studio('p') as never })].map((r) => [r.appId, r]));
    const groups = overviewGroups({ records: recs, digests: new Map(), projects: [], rows: [], ...where });
    expect(groups.map((g) => [g.id, g.title, g.sessions.length])).toEqual([
      [`machine:${TEST_MACHINE}`, 'This Mac', 1],
      [`machine:${OTHER_MACHINE}`, 'Studio', 2], // a project no longer known is its machine's too
    ]);
  });

  it('orders a project’s cards by the latest turn activity', () => {
    const p = project('p', 0);
    const recs = new Map([
      ['old' as AppSessionId, record('old', { projectId: p.id, updatedAt: '2026-09-28T01:00:00Z' })],
      ['ended' as AppSessionId, record('ended', { projectId: p.id })],
      ['started' as AppSessionId, record('started', { projectId: p.id })],
    ]);
    const ds = new Map<AppSessionId, SessionDigest>([
      ['old' as AppSessionId, digest('old', { phase: 'idle' })],
      ['ended' as AppSessionId, digest('ended', { phase: 'idle', lastTurnEndedAt: '2026-09-28T05:00:00Z' })],
      ['started' as AppSessionId, digest('started', { phase: 'working', turnStartedAt: '2026-09-28T06:00:00Z' })],
    ]);
    const [group] = overviewGroups({ records: recs, digests: ds, projects: [p], rows: [], ...where });
    expect(group.sessions).toEqual(['started', 'ended', 'old']);
  });

  it('never shows an archived session, and shows an exited one that is unread or waiting', () => {
    const recs = new Map([
      [at('a' as AppSessionId), record(at('a'), { archived: true, unread: true })],
      [at('u' as AppSessionId), record(at('u'), { unread: true })],
      [at('w' as AppSessionId), record(at('w'))],
    ]);
    const ds = new Map<AppSessionId, SessionDigest>([...recs.keys()].map((id) => [id, digest(id, { phase: 'exited' })]));
    const waiting = needsYou(new Map([[at('w' as AppSessionId), [item(at('w'), 'interrupted', '2026-09-28T10:00:00Z')]]]), recs);
    expect(overviewCards({ records: recs, digests: ds, projects: [], rows: waiting, ...where }).sort()).toEqual([at('u'), at('w')]);
  });
});

describe('overview card lines', () => {
  // P5 O9 M6 (Q1): a terminal session MAWS drives through its bridge reads as any session; one with no live bridge, its holder
  it('reads a bridged terminal session as any session, and its holder without a live bridge', () => {
    const held = record('t', { holder: { kind: 'terminal', pid: 7 } });
    expect(cardActivity(held, digest('t', { phase: 'foreign' }), [])).toBe('Running in Terminal');
    const job = (over: { pid: number | null; jobId: string | null }) => record('j', { holder: { kind: 'background_job', ...over } });
    expect(cardActivity(job({ pid: 9, jobId: 'a1b2' }), digest('j', { phase: 'foreign' }), [])).toBe('bg · a1b2');
    expect(cardActivity(job({ pid: 9, jobId: null }), digest('j', { phase: 'foreign' }), []), 'no id: no pid either').toBe('Background job');
    expect(cardActivity(held, digest('t', { phase: 'working', activity: 'Running ls' }), [])).toBe('Running ls');
    expect(cardActivity(held, digest('t', { phase: 'waiting' }), [item('t', 'permission', '2026-10-28T10:00:00Z')])).toBe('Waiting for approval');
  });
});
