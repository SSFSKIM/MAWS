import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionDigest } from '@shared/ipc/schema';
import { digest, item, project, record, remoteRow } from '../../../../test/support/builders';
import type { ListedSession } from '../stores/sessions';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { needsYou } from '../attention/derive';
import { cardActivity, overviewCards, overviewGroups, priorityRank, sortSessions } from './derive';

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

describe('sidebar sort', () => {
  const recs = new Map([
    ['idle-old' as AppSessionId, record('idle-old', { updatedAt: '2026-09-28T01:00:00Z' })],
    ['idle-new' as AppSessionId, record('idle-new', { updatedAt: '2026-09-28T09:30:00Z' })],
    ['working' as AppSessionId, record('working')],
    ['unread' as AppSessionId, record('unread', { unread: true })],
    ['needs' as AppSessionId, record('needs')],
  ]);
  const ds = new Map<AppSessionId, SessionDigest>([
    ['idle-old' as AppSessionId, digest('idle-old', { phase: 'idle', lastTurnEndedAt: '2026-09-28T02:00:00Z' })],
    ['idle-new' as AppSessionId, digest('idle-new', { phase: 'idle' })],
    ['working' as AppSessionId, digest('working', { phase: 'working', turnStartedAt: '2026-09-28T03:00:00Z' })],
    ['unread' as AppSessionId, digest('unread', { phase: 'idle', lastTurnEndedAt: '2026-09-28T01:00:00Z' })],
    ['needs' as AppSessionId, digest('needs', { phase: 'waiting' })],
  ]);
  const waiting = needsYou(new Map([['needs' as AppSessionId, [item('needs', 'permission', '2026-09-28T10:00:00Z')]]]), recs);

  // the clock these fixtures are judged at: their day, so their unread turn is fresh (P5 O7 M10's follow-up)
  const NOW = Date.parse('2026-09-28T12:00:00Z');
  it('priority: Needs-you rows, then unread, then working, then the rest by recency', () => {
    expect(sortSessions([...recs.values()], 'priority', { digests: ds, rows: waiting, now: NOW }).map((r) => r.appId)).toEqual([
      'needs', 'unread', 'working', 'idle-new', 'idle-old',
    ]);
  });

  it('recency: the latest turn start or turn end, the record update only for a session with neither; ties by title', () => {
    // A record's updatedAt is when the index last wrote it (discovery included), so it stands in for activity only when
    // the digest has no turn time: needs at T0 and idle-new at 09:30 (updatedAt), working 03:00, idle-old 02:00, unread
    // 01:00 (their turns).
    expect(sortSessions([...recs.values()], 'recency', { digests: ds, rows: waiting, now: NOW }).map((r) => r.appId)).toEqual([
      'needs', 'idle-new', 'working', 'idle-old', 'unread',
    ]);
  });

  // P5 O7 M10's follow-up, the owner's ruling "Fresh unread first (Recommended)": an unread session ranks ahead only for
  // 24 h after the turn that made it unread; older unread rows keep their dot but rank by last activity with the rest;
  // Needs-you and working still rank first.
  const hoursBefore = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
  // a session: its last turn end `ended` hours before NOW, unread or read, idle or working (a turn started `working` h ago)
  type Seat = [id: string, ended: number, over?: { unread?: boolean; working?: number }];
  const order = (seats: Seat[], rows: typeof waiting = []) =>
    sortSessions(
      seats.map(([id, , o]) => record(id, { unread: o?.unread ?? false })),
      'priority',
      {
        digests: new Map(seats.map(([id, ended, o]) => [id as AppSessionId, digest(id, {
          phase: o?.working === undefined ? 'idle' : 'working',
          lastTurnEndedAt: hoursBefore(ended),
          ...(o?.working === undefined ? {} : { turnStartedAt: hoursBefore(o.working) }),
        })])),
        rows,
        now: NOW,
      },
    ).map((r) => r.appId);

  it('fresh unread first: a stale unread session (its turn over 24 h ago) ranks below a fresh read one, by activity', () => {
    expect(order([['stale-unread', 25, { unread: true }], ['read', 1]])).toEqual(['read', 'stale-unread']);
    // with the rest by its activity: newer than an older read one, older than a fresher one
    expect(order([['old-read', 200], ['stale-unread', 48, { unread: true }], ['read', 2]])).toEqual(['read', 'stale-unread', 'old-read']);
  });

  it('fresh unread first: Needs-you and working are unchanged, a stale unread working session ranking as working', () => {
    const needs = needsYou(new Map([['n' as AppSessionId, [item('n', 'permission', hoursBefore(100))]]]), new Map([['n' as AppSessionId, record('n', { unread: true })]]));
    expect(order([['read', 1], ['n', 100, { unread: true }], ['stale-working', 30, { unread: true, working: 0.1 }], ['unread', 3, { unread: true }], ['stale-idle', 40, { unread: true }]], needs))
      .toEqual(['n', 'unread', 'stale-working', 'read', 'stale-idle']);
  });

  // P5 O7 M10 (a busy remote session's state): another machine's lane B record has no digest; its listing's `busy`
  // ranks it among the working, by its last activity (what this window saw of it), and a Needs-you row and fresh unread
  // still come first
  it('a remote lane B record with no digest ranks among the working while its listing says busy', () => {
    const remote = (id: string, state: string): ListedSession => ({ ...remoteRow(OTHER_MACHINE, id, { state }), appId: id as AppSessionId });
    const listings = new Map([['b-busy', remote('b-busy', 'busy')], ['b-idle', remote('b-idle', 'idle')], ['b-a', { ...remote('b-a', 'busy'), lane: 'A' as const }]].map(([id, l]) => [id as AppSessionId, l as ListedSession]));
    const seen = new Map([['b-busy' as AppSessionId, Date.parse(hoursBefore(0.5))], ['b-idle' as AppSessionId, Date.parse(hoursBefore(0.1))]]);
    const sessions = [...recs.values(), record('b-busy'), record('b-idle'), record('b-a', { updatedAt: hoursBefore(0.2) })];
    expect(sortSessions(sessions, 'priority', { digests: ds, rows: waiting, seen, listings, now: NOW }).map((r) => r.appId)).toEqual([
      'needs', 'unread', 'b-busy', 'working', 'b-idle', 'b-a', 'idle-new', 'idle-old',
    ]);
    expect(priorityRank(record('b-busy'), undefined, undefined, NOW, seen.get('b-busy' as AppSessionId), listings.get('b-busy' as AppSessionId))).toEqual([2, -Date.parse(hoursBefore(0.5))]);
    expect(priorityRank(record('b-busy'), digest('b-busy', { phase: 'idle' }), undefined, NOW, undefined, listings.get('b-busy' as AppSessionId))[0]).toBe(3); // a digest says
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
