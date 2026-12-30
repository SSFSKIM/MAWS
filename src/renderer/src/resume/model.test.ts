// P2-D (the P2 spec, child P2-D, G2, G3, G5; owner decision 5): the resume chooser's list, scope, search and groups.
import { describe, expect, it } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { SessionDigest } from '@shared/ipc/schema';
import { project, record, remoteRow } from '../../../../test/support/builders';
import type { RemoteRow } from '@shared/ipc/schema/org';
import type { ListedSession } from '../stores/sessions';
import { addressOf } from '@shared/machine/address';
import { machineKey, type OrgKey } from '@shared/machine/org-key';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import type { RowKey } from '../stores/org-projects';
import { EMPTY_REGISTRY, registryRecords, type OrgProjects } from '../stores/registry';
import { UNSAID } from '@shared/sessions/summary';
import { chooserRowId, chooserRows, groupOf, isListedChooserRow, NO_TOGGLES, sessionBranch, type ChooserInput, type ChooserRow } from './model';

const P = project('p', 0, { name: 'maws' });
const Q = project('q', 1, { name: 'usage' });
const H = project('h', 2, { name: 'gone', hidden: true });
const at = (minutes: number) => new Date(Date.UTC(2026, 9, 1, 12, minutes)).toISOString();
const recs: SessionRecord[] = [
  record('main-old', { projectId: P.id, branch: 'master', updatedAt: at(1), title: { text: 'Fix the drag handle', source: 'none' } }),
  record('main-new', { projectId: P.id, branch: 'master', updatedAt: at(9), title: { text: 'Sidebar pass', source: 'none' } }),
  record('main-feature', { projectId: P.id, branch: 'feature/resume-chooser', updatedAt: at(5) }),
  record('worktree', { projectId: P.id, worktree: { path: '/work/p/.claude/worktrees/w', branch: 'master' }, branch: 'stale', updatedAt: at(7) }),
  record('archived', { projectId: P.id, branch: 'master', archived: true, updatedAt: at(20) }),
  record('other-project', { projectId: Q.id, branch: 'master', updatedAt: at(8) }),
  record('no-project', { projectId: null, updatedAt: at(3) }),
  record('hidden-project', { projectId: H.id, updatedAt: at(30) }),
];
const input = (over: Partial<ChooserInput> = {}): ChooserInput => ({
  records: new Map(recs.map((r) => [r.appId, r])),
  digests: new Map(),
  projects: new Map([P, Q, H].map((p) => [p.id, p])),
  context: { projectId: P.id as ProjectId, exclude: null },
  toggles: NO_TOGGLES,
  branch: 'master',
  query: '',
  local: TEST_MACHINE,
  ...over,
});
const ids = (rows: ChooserRow[]) => rows.map(chooserRowId);

describe('the chooser’s rows', () => {
  it('are the project’s main-checkout sessions, newest first, never archived, never the session it opened from', () => {
    expect(ids(chooserRows(input()))).toEqual(['main-new', 'main-feature', 'main-old']);
    expect(ids(chooserRows(input({ context: { projectId: P.id as ProjectId, exclude: 'main-new' as AppSessionId } })))).toEqual(['main-feature', 'main-old']);
  });

  it('All worktrees adds the worktree sessions; Current branch keeps the checkout’s branch, a worktree’s by its own', () => {
    expect(ids(chooserRows(input({ toggles: { ...NO_TOGGLES, allWorktrees: true } })))).toEqual(['main-new', 'worktree', 'main-feature', 'main-old']);
    expect(ids(chooserRows(input({ toggles: { ...NO_TOGGLES, currentBranch: true } })))).toEqual(['main-new', 'main-old']);
    expect(ids(chooserRows(input({ toggles: { ...NO_TOGGLES, currentBranch: true, allWorktrees: true } })))).toEqual(['main-new', 'worktree', 'main-old']);
    expect(ids(chooserRows(input({ toggles: { ...NO_TOGGLES, currentBranch: true }, branch: null }))), 'a branch not known keeps nothing').toEqual([]);
    expect(sessionBranch(recs[3])).toBe('master');
  });

  it('All projects widens to every project and Other sessions; Archived adds archived and hidden projects’ sessions', () => {
    expect(ids(chooserRows(input({ toggles: { ...NO_TOGGLES, allProjects: true } })))).toEqual(['main-new', 'other-project', 'main-feature', 'no-project', 'main-old']);
    expect(ids(chooserRows(input({ toggles: { ...NO_TOGGLES, allProjects: true, archived: true } })))).toEqual(['hidden-project', 'archived', 'main-new', 'other-project', 'main-feature', 'no-project', 'main-old']);
  });

  // P5 O7 M8 (*The sidebar row*, parity with a local record past the cap): another machine's listed sessions, each under
  // its machine (`@<name>`), so a remote-spawned session stays reachable after its tab closes. Red first in m8-4.
  describe('another machine’s listed sessions', () => {
    const org = (key: string) => ({ key: key as OrgKey, name: key, source: 'remote' as const, smnsId: null });
    const here = project(addressOf(TEST_MACHINE, 'm1'), 0, { name: 'maws', org: org('repo:maws') });
    const ROW = 'repo:maws' as RowKey;
    const listing = (id: string, minute: number, over: Partial<RemoteRow> = {}): ListedSession => ({ ...remoteRow(OTHER_MACHINE, id, { orgKey: 'repo:maws' as OrgKey, issued: at(minute), title: id, ...over }), appId: addressOf(OTHER_MACHINE, id as AppSessionId) });
    const mine = listing('spawned', 6);
    const elsewhere = listing('other-project', 7, { orgKey: 'repo:usage' as OrgKey });
    const theirs = listing('theirs', 8, { mine: false });
    const opened = listing('opened', 9); // a lane B tab held its record: the record's row is listed in its place, by its listing's issue (P5 O7 M10)
    const listed = new Map([mine, elsewhere, theirs, opened].map((l) => [l.appId, l]));
    const local = record(addressOf(TEST_MACHINE, 'a'), { projectId: here.id, updatedAt: at(5) });
    const openedRecord = record(opened.appId, { projectId: null, updatedAt: at(2) }); // its project is not known here
    const scoped = (over: Partial<ChooserInput> = {}) => input({
      records: new Map([local, openedRecord].map((r) => [r.appId, r])),
      projects: new Map([[here.id, here]]),
      context: { projectId: here.id, row: ROW, exclude: null },
      listed,
      ...over,
    });

    it('lists yours as the sidebar files them under the row, by their listing’s issue among the records; a held record in its listing’s place', () => {
      const rows = chooserRows(scoped());
      expect(rows.map(chooserRowId)).toEqual([opened.appId, mine.appId, local.appId]);
      expect(rows[1]).toEqual({ listed: mine, at: Date.parse(at(6)) });
      expect(isListedChooserRow(rows[0]), 'the record, not its listing').toBe(false);
    });

    it('keeps with Current branch those whose machine told of that branch', () => { // RW10 G3
      const onBranch = scoped({ toggles: { ...NO_TOGGLES, currentBranch: true }, branch: 'feature/months' });
      const told = (branch: string | null) => new Map([[mine.appId, { parts: { ...UNSAID, branch }, digest: null, current: true, at: 0 }]]);
      expect([told('feature/months'), told('main'), told(null), undefined].map((each) => chooserRows({ ...onBranch, ...(each && { told: each }) }).map(chooserRowId))).toEqual([[mine.appId], [], [], []]);
    });

    // m8-4a's task review: another member's session stays behind its row's People toggle in whichever form it is held, and
    // a row nobody draws (an all-hidden project's) never lets it through
    it('keeps another member’s session out while the toggle is off, its listing or a record held at its address', () => {
      const heldTheirs = record(theirs.appId, { projectId: null, updatedAt: at(3) });
      const held = scoped({ records: new Map([local, heldTheirs].map((r) => [r.appId, r])) });
      expect(chooserRows(held).map(chooserRowId)).toEqual([opened.appId, mine.appId, local.appId]);
      expect(chooserRows({ ...held, people: new Set([ROW]) }).map(chooserRowId), 'the toggle on: the record, in its listing’s place').toEqual([opened.appId, theirs.appId, mine.appId, local.appId]);
    });

    it('never shows another member’s listing from an all-hidden project, whatever the toggles', () => {
      const KEY = 'repo:privacy' as OrgKey;
      const hidden = project(addressOf(TEST_MACHINE, 'p'), 0, { hidden: true, org: org('repo:privacy') });
      const secret = listing('secret', 4, { mine: false, orgKey: KEY });
      const every = input({
        records: new Map(),
        projects: new Map([[hidden.id, hidden]]),
        context: { projectId: null, exclude: null },
        toggles: { ...NO_TOGGLES, allProjects: true, archived: true },
        listed: new Map([[secret.appId, secret]]),
        people: new Set([KEY as RowKey]),
      });
      expect(chooserRows(every)).toEqual([]);
      const ownSecret = listing('own-secret', 4, { orgKey: KEY });
      expect(chooserRows({ ...every, listed: new Map([[ownSecret.appId, ownSecret]]) }).map(chooserRowId), 'yours: Archived shows a hidden project’s').toEqual([ownSecret.appId]);
    });
  });

  // ticket 644: a record of another machine at a listed address is in the scope of the row its listing files it under,
  // as the sidebar draws it there, though the registry places its project on that machine
  it('scopes a record of another machine at a listed address by its listing’s row, though the registry knows its project', () => {
    const KEY = 'remote:example.org/app' as OrgKey;
    const ID = '11111111-2222-4333-8444-555555555555';
    const registry: OrgProjects = {
      ...EMPTY_REGISTRY,
      projects: [{ id: ID, name: 'app', hub: true, renamable: true, locations: [{ machine: OTHER_MACHINE, pid: 'app', path: '/srv/app', key: KEY, name: 'app', source: 'remote', acts: true }] }],
      keys: { [ID]: KEY },
    };
    const projects = registryRecords(registry, TEST_MACHINE);
    const held = record(addressOf(OTHER_MACHINE, 'b1'), { projectId: addressOf(OTHER_MACHINE, 'app') as ProjectId, updatedAt: at(4) });
    const scoped = (orgKey: OrgKey | null, row: RowKey) => chooserRows(input({
      records: new Map([[held.appId, held]]),
      projects,
      registry,
      context: { projectId: null, row, exclude: null },
      listed: new Map([[held.appId, { ...remoteRow(OTHER_MACHINE, 'b1', { orgKey, project: orgKey === null ? null : ID }), appId: held.appId }]]),
    })).map(chooserRowId);
    expect(scoped(null, machineKey(OTHER_MACHINE)), 'its listing’s key is none of the table’s: its machine’s row').toEqual([held.appId]);
    expect(scoped(null, KEY), 'not the registry project’s').toEqual([]);
    expect(scoped(KEY, KEY), 'listing and registry agree').toEqual([held.appId]);
  });

  it('orders by the one activity time, a latest turn over the record’s update; ties by title', () => {
    const digests = new Map([['main-old' as AppSessionId, { lastTurnEndedAt: at(40), turnStartedAt: null } as unknown as SessionDigest]]);
    const rows = chooserRows(input({ digests }));
    expect(ids(rows)).toEqual(['main-old', 'main-new', 'main-feature']);
    expect(rows[0].at).toBe(Date.parse(at(40)));
    const tied = [record('b', { projectId: P.id, updatedAt: at(1), title: { text: 'Beta', source: 'user' } }), record('a', { projectId: P.id, updatedAt: at(1), title: { text: 'Alpha', source: 'user' } })];
    expect(ids(chooserRows(input({ records: new Map(tied.map((r) => [r.appId, r])) })))).toEqual(['a', 'b']);
  });
});

describe('the chooser’s groups', () => {
  // Thursday 2026-10-08, 15:00 local
  const now = new Date(2026, 9, 8, 15, 0).getTime();
  const local = (day: number, hour = 10, month = 9, year = 2026) => new Date(year, month, day, hour, 0).getTime();

  // in English under the Korean system locale the suite runs in (P4 Decision Log 4)
  it('Today, Yesterday, the rest of this week, last week, then one group per week', () => {
    expect(groupOf(local(8, 9), now)).toMatchObject({ kind: 'today', label: 'Today' });
    expect(groupOf(local(8, 23), now), 'a time ahead of the clock is today').toMatchObject({ kind: 'today' });
    expect(groupOf(local(7, 23), now)).toMatchObject({ kind: 'yesterday', label: 'Yesterday' });
    expect(groupOf(local(5, 0), now)).toMatchObject({ kind: 'thisWeek', label: 'This week' }); // Monday
    expect(groupOf(local(4, 23), now)).toMatchObject({ kind: 'lastWeek', label: 'Last week' }); // Sunday
    expect(groupOf(local(28, 9, 8), now)).toMatchObject({ kind: 'lastWeek' }); // Monday 2026-09-28
    expect(groupOf(local(27, 9, 8), now)).toMatchObject({ kind: 'week', key: `week:${local(21, 0, 8)}` });
    expect(groupOf(local(27, 9, 8), now).label).toBe('Week of Sep 21');
    expect(groupOf(local(30, 9, 11, 2025), now).label, 'another year names it').toContain('2025');
  });
});
