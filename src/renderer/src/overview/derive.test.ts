import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionDigest } from '@shared/ipc/schema';
import { digest, item, project, record, remoteRow } from '../../../../test/support/builders';
import type { ListedSession } from '../stores/sessions';
import { TEST_FIXTURE_DIR } from '../../../../test/support/fixtures';
import { loadScenario } from '../../../../test/support/scenario';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { needsYou } from '../attention/derive';
import { pageScenario } from '../test-support/shell-stores';
import { cardActivity, cardFacts, orderProjects, overviewCards, overviewGroups, priorityRank, sortSessions } from './derive';

const scenario = pageScenario(loadScenario(join(TEST_FIXTURE_DIR, 'shell/nine-sessions.json'))); // P5 O6 M2: the page's ids
const records = new Map(scenario.sessions.map((r) => [r.appId, r]));
const digests = new Map(scenario.digests.map((d) => [d.appSessionId, { ...d, revision: 1 } as SessionDigest]));
const bySession = new Map(scenario.attention.map((a) => [a.appSessionId, a.items]));
const rows = needsYou(bySession, records);
const titles = (ids: AppSessionId[]) => ids.map((id) => records.get(id)?.title.text);
const machineName = (machine: MachineRef) => (machine === TEST_MACHINE ? 'This Mac' : 'Studio');
const where = { local: TEST_MACHINE, machineName };
const input = { records, digests, projects: scenario.projects, rows, ...where };

describe('overview grouping', () => {
  it('gives a card to live, unread and waiting sessions, and none to exited read ones', () => {
    const cards = titles(overviewCards(input));
    expect(cards).toEqual(expect.arrayContaining(['Settings idle probe', 'Terminal workflow notes', 'Charter + research', 'Usage reset countdown']));
    expect(cards).not.toContain('Trace stream reconnects');
    expect(cards).not.toContain('SDK wire inventory');
    expect(cards).not.toContain('Workstation north star');
  });

  it('puts Needs you first, then the projects in sidebar order without those sessions, then other sessions', () => {
    const groups = overviewGroups(input);
    expect(groups.map((g) => [g.title, titles(g.sessions)])).toEqual([
      ['Needs you', ['Fix sidebar drag', 'Sidebar interaction pass', 'Quota reset recovery']],
      ['MAWS', ['Charter + research']],
      ['codex_somersault', ['Somersault terminal run']],
      ['claude-usage-menubar', expect.arrayContaining(['Usage reset countdown', 'Settings idle probe'])],
      ['This Mac', ['Terminal workflow notes']],
    ]);
  });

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

  it('orders projects by their order, then name', () => {
    expect(orderProjects([project('b', 1), project('c', 0, { name: 'zeta' }), project('a', 0, { name: 'alpha' })]).map((p) => p.id)).toEqual([
      'a', 'c', 'b',
    ] as ProjectId[]);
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

  it('fresh unread first: a fresh unread session still ranks above a fresher read one; the window ends at exactly 24 h', () => {
    expect(order([['read', 0.5], ['unread', 23, { unread: true }]])).toEqual(['unread', 'read']);
    const unread = record('u', { unread: true });
    const at = (h: number) => priorityRank(unread, digest('u', { phase: 'idle', lastTurnEndedAt: hoursBefore(h) }), undefined, NOW);
    expect(at(24 - 1 / 3600)[0]).toBe(1);
    expect(at(24)[0]).toBe(3);
    // an unread digest with no turn end has no time it became unread: never fresh
    expect(priorityRank(unread, digest('u', { phase: 'idle' }), undefined, NOW)[0]).toBe(3);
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
  const pendingOf = (id: AppSessionId) => bySession.get(id) ?? [];
  const byTitle = (title: string) => [...records.values()].find((r) => r.title.text === title)!;
  const activity = (title: string) => {
    const r = byTitle(title);
    return cardActivity(r, digests.get(r.appId) ?? null, pendingOf(r.appId));
  };

  it('reads the activity while working, the wait in words while waiting, and the state otherwise, none when idle', () => {
    expect(activity('Charter + research')).toBe('Running bun test');
    expect(activity('Fix sidebar drag')).toBe('Waiting for approval');
    expect(activity('Sidebar interaction pass')).toBe('Question');
    expect(activity('Quota reset recovery')).toBe('Plan review');
    expect(activity('Settings idle probe'), 'the word cut (W107): no line for an idle session').toBeNull();
    expect(activity('Trace stream reconnects')).toBe('Done');
    expect(activity('Somersault terminal run'), 'the word cut (W75): who runs it, no pid').toBe('Running in Terminal');
  });

  it('a working session with no activity yet reads Working; a failed one Failed', () => {
    expect(cardActivity(record('w'), digest('w', { phase: 'working' }), [])).toBe('Working');
    expect(cardActivity(record('f'), digest('f', { phase: 'failed' }), [])).toBe('Failed');
    expect(cardActivity(record('n'), null, [])).toBeNull();
    const left = digest('b', { phase: 'idle', background: { waiting: 1 }, childAgents: { active: 1, done: 0 } });
    expect(cardActivity(record('b'), left, [])).toBe('Working in the background');
    expect(cardFacts(left)).toContain('2 agents'); // the one that waits among them
  });

  // P5 O7 M10: another machine's lane B record, with no digest, says its listing's word as its glyph does
  it('a remote lane B record with no digest reads its listing’s state, its open items first', () => {
    const lane = (state: string): ListedSession => ({ ...remoteRow(OTHER_MACHINE, 'b', { state }), appId: 'b' as AppSessionId });
    expect(['busy', 'waiting', 'failed', 'stopped', 'idle'].map((state) => cardActivity(record('b'), null, [], lane(state)))).toEqual(['Working', 'Needs you', 'Failed', 'Stopped', null]); // "Stopped": the owner's decision of 2026-11-19, as the glyph reads
    expect(cardActivity(record('b'), null, [item('b', 'permission', '2026-10-28T10:00:00Z')], lane('busy'))).toBe('Waiting for approval');
    expect(cardActivity(record('b'), null, [item('b', 'question', '2026-10-28T10:00:00Z')], lane('busy'))).toBe('Question');
  });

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

  // The Task Board's B3 M3's review (N9): the task's glyph gives the word where the activity stands; a task is no request,
  // so beside one it is the request's words
  it('reads Task for you where the task’s mark is the glyph, a terminal’s with no digest too; beside a request, the request’s words', () => {
    const task = (id: string, at: string) => item(id, 'async_input', at, { id: 'board:t1' as never, request: { requestId: 't1' as never, toolUseId: null, taskId: null, agentId: null } });
    const held = record('t', { holder: { kind: 'terminal', pid: 7 } });
    expect(cardActivity(held, null, [task('t', '2026-10-28T10:00:00Z')])).toBe('Task for you');
    expect(cardActivity(held, digest('t', { phase: 'foreign' }), [task('t', '2026-10-28T10:00:00Z')])).toBe('Task for you');
    expect(cardActivity(record('w'), digest('w', { phase: 'working', activity: 'Running ls' }), [task('w', '2026-10-28T10:00:00Z')])).toBe('Task for you');
    const older = task('p', '2026-10-28T09:00:00Z');
    expect(cardActivity(record('p'), digest('p', { phase: 'waiting' }), [older, item('p', 'permission', '2026-10-28T10:00:00Z')])).toBe('Waiting for approval');
  });

  it('the card’s facts are context, cost since seen and active child agents, each only when known', () => {
    const r = byTitle('Charter + research');
    expect(cardFacts(digests.get(r.appId)!)).toEqual(['ctx 41%', '$0.00 since seen', '2 agents']);
    expect(cardFacts(digest('x', { childAgents: { active: 1, done: 3 } }))).toEqual(['1 agent']);
    expect(cardFacts(digest('x', { cost: { totalUsd: 1.5, sinceSeenUsd: 0.237 } }))).toEqual(['$0.24 since seen']);
    expect(cardFacts(null)).toEqual([]);
  });
});

// P5 O7 M6 (M6c fix wave 1): another machine's session with no record is in Needs you through its listed row, so the
// board's Needs-you group carries it as the toolbar counts it; still no other group (a card there needs a record).
describe('the board across machines', () => {
  it('a listed session waiting with no record joins the Needs-you group, and no other', () => {
    const studio = addressOf(OTHER_MACHINE, 'b1' as AppSessionId);
    const listed = new Map([[studio, { ...remoteRow(OTHER_MACHINE, 'b1', { title: 'Studio build' }), appId: studio }]]);
    const recs = new Map([[at('w' as AppSessionId), record(at('w'))]]);
    const waiting = needsYou(new Map([[studio, [item(studio, 'permission', '2026-09-28T09:00:00Z')]], [at('w' as AppSessionId), [item(at('w'), 'permission', '2026-09-28T10:00:00Z')]]]), recs, { listed });
    expect(overviewGroups({ records: recs, digests: new Map(), projects: [], rows: waiting, listed, ...where }).map((g) => [g.id, g.sessions])).toEqual([['needs-you', [studio, at('w')]]]);
    expect(overviewGroups({ records: recs, digests: new Map(), projects: [], rows: waiting, ...where })[0].sessions).toEqual([at('w')]); // no listed rows given: records only, as before
  });

  // A record of another machine's lane B session (held while a tab here holds it) has no digest; while its listing says
  // it is mid-turn it is live, so it is carded (and so under Working) read or not. Archived or resting, read, it is not.
  it('cards a read remote record with no digest while its listing says it is busy', () => {
    const studio = (id: string) => addressOf(OTHER_MACHINE, id as AppSessionId);
    const lane = (id: string, over: Partial<ListedSession> = {}): [AppSessionId, ListedSession] => [studio(id), { ...remoteRow(OTHER_MACHINE, id, { state: 'busy' }), appId: studio(id), ...over }];
    const recs = new Map(['busy', 'running', 'archived', 'idle'].map((id) => [studio(id), record(studio(id), { archived: id === 'archived' })]));
    const listed = new Map([lane('busy'), lane('running', { state: 'idle', live: 'running' }), lane('archived'), lane('idle', { state: 'idle' })]);
    expect(overviewGroups({ records: recs, digests: new Map(), projects: [], rows: [], listed, ...where }).map((g) => [g.id, g.sessions])).toEqual([
      [`machine:${OTHER_MACHINE}`, expect.arrayContaining([studio('busy'), studio('running')])],
    ]);
    expect(overviewCards({ records: recs, digests: new Map(), projects: [], rows: [], listed, ...where })).toHaveLength(2);
  });
});
