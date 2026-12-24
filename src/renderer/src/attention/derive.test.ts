import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { item, record, remoteRow } from '../../../../test/support/builders';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { TEST_FIXTURE_DIR } from '../../../../test/support/fixtures';
import { loadScenario } from '../../../../test/support/scenario';
import { calmWaiting, needsYou, nextNeedsYou, waitingTone } from './derive';

const scenario = loadScenario(join(TEST_FIXTURE_DIR, 'shell/nine-sessions.json'));
const records = new Map(scenario.sessions.map((r) => [r.appId, r]));
const titleOf = (id: AppSessionId) => records.get(id)?.title.text;
const atLoad = () => new Map(scenario.attention.map((a) => [a.appSessionId, a.items]));

// The question sheet's C3 M4 (the look's L5; the composite's §8.1): a row whose waiting items are all sheet questions is
// calm, its session running or stopped (no sheet question marks a session as stopped on the human); any other item
// waiting keeps today's tone. Counted as any row is.
describe('a session whose waiting items are sheet questions', () => {
  const SHEET = '5eed0000-0000-4000-8000-000000000042';
  const asked = (id: string, question: string, at = '2026-11-24T10:00:00Z') => item(id, 'async_input', at, { id: `sheet:${SHEET}:${question}` as AttentionItem['id'] });
  const rowOf = (items: AttentionItem[], holder: SessionRecord['holder']) => needsYou(new Map([['s' as AppSessionId, items]]), new Map([['s' as AppSessionId, record('s', { holder })]]))[0];
  const STOPPED: SessionRecord['holder'] = { kind: 'none' };
  const RUNNING: SessionRecord['holder'] = { kind: 'terminal', pid: 7 };

  it('keeps today’s tone with any other item waiting, stopped or running; an item that no longer waits does not count against it', () => {
    for (const holder of [STOPPED, RUNNING]) {
      expect(rowOf([asked('s', 'q1'), item('s', 'permission', '2026-11-24T11:00:00Z')], holder)?.calm, holder.kind).toBeUndefined();
      expect(rowOf([asked('s', 'q1'), item('s', 'held_peer_message', '2026-11-24T11:00:00Z')], holder)?.calm, holder.kind).toBeUndefined();
      expect(rowOf([item('s', 'async_input', '2026-11-24T11:00:00Z')], holder)?.calm, `a terminal's own async question, ${holder.kind}`).toBeUndefined();
    }
    expect(rowOf([asked('s', 'q1'), item('s', 'permission', '2026-11-24T11:00:00Z', { state: 'delivered' })], STOPPED)?.calm).toBe(true);
  });
});

// The Task Board's B3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md N7, Q11): a session with an open
// blocking task stands in Needs you in the warning tone, running or stopped, and counts; a sheet question beside the task
// keeps no calm, and a project's count and the toolbar's badge over it read the warning tone
describe('a session that holds an open blocking task', () => {
  const SHEET = '5eed0000-0000-4000-8000-000000000042';
  const task = (id: string, at = '2026-11-24T09:00:00Z') => item(id, 'async_input', at, { id: `board:t1` as AttentionItem['id'] });
  const asked = (id: string, question: string) => item(id, 'async_input', '2026-11-24T10:00:00Z', { id: `sheet:${SHEET}:${question}` as AttentionItem['id'] });
  const rows = (bySession: Record<string, AttentionItem[]>, holder: SessionRecord['holder'] = { kind: 'none' }) =>
    needsYou(new Map(Object.entries(bySession).map(([id, items]) => [id as AppSessionId, items])), new Map(Object.keys(bySession).map((id) => [id as AppSessionId, record(id, { holder })])));

  it('is not calm beside a sheet question, nor is a count or a badge over it', () => {
    expect(calmWaiting([asked('a', 'q1'), task('a')])).toBe(false);
    expect(calmWaiting([task('a')])).toBe(false);
    expect(rows({ a: [asked('a', 'q1'), task('a')] })[0]?.calm).toBeUndefined();
    expect(waitingTone(rows({ a: [asked('a', 'q1')], b: [task('b')] }))).toBe('warning');
    expect(waitingTone(rows({ a: [asked('a', 'q1'), task('a')] }))).toBe('warning');
  });
});

describe('needs-you ordering', () => {
  it('lists one row per waiting session, longest wait first', () => {
    expect(needsYou(atLoad(), records).map((row) => titleOf(row.appSessionId))).toEqual([
      'Fix sidebar drag',
      'Sidebar interaction pass',
      'Quota reset recovery',
    ]);
  });

  const rs = (...list: SessionRecord[]) => new Map(list.map((r) => [r.appId, r]));

  it('puts a session with only a held peer message in tier 2, after every tier-1 row', () => {
    const rows = needsYou(
      new Map<AppSessionId, AttentionItem[]>([
        ['peer' as AppSessionId, [item('peer', 'held_peer_message', '2026-09-28T08:00:00Z')]],
        ['late' as AppSessionId, [item('late', 'question', '2026-09-28T12:00:00Z')]],
      ]),
      rs(record('peer'), record('late')),
    );
    expect(rows.map((r) => [r.appSessionId, r.tier])).toEqual([['late', 1], ['peer', 2]]);
  });

  it('shows the oldest item of the row’s tier and counts every open item', () => {
    const [row] = needsYou(
      new Map([
        ['s' as AppSessionId, [
          item('s', 'held_peer_message', '2026-09-28T07:00:00Z'),
          item('s', 'permission', '2026-09-28T10:00:00Z'),
          item('s', 'question', '2026-09-28T09:00:00Z'),
          item('s', 'plan', '2026-09-28T06:00:00Z', { state: 'confirmed' }),
        ]],
      ]),
      rs(record('s')),
    );
    expect(row).toMatchObject({ tier: 1, count: 3, oldest: { kind: 'question' } });
  });

  it('ignores delivered (UC-1), confirmed and retired items, and excludes archived sessions', () => {
    const rows = needsYou(
      new Map([
        ['d' as AppSessionId, [item('d', 'permission', '2026-09-28T10:00:00Z', { state: 'delivered' })]],
        ['r' as AppSessionId, [item('r', 'permission', '2026-09-28T10:00:00Z', { state: 'retired' })]],
        ['x' as AppSessionId, [item('x', 'permission', '2026-09-28T10:00:00Z')]],
        ['p' as AppSessionId, [item('p', 'permission', '2026-09-28T10:00:00Z')]],
      ]),
      rs(record('d'), record('r'), record('x', { archived: true }), record('p')),
    );
    expect(rows.map((r) => r.appSessionId)).toEqual(['p']);
  });

  it('jumps to the first row that is not the current session, wrapping', () => {
    const rows = needsYou(atLoad(), records);
    expect(nextNeedsYou(rows, null)).toBe(rows[0]);
    expect(nextNeedsYou(rows, rows[0].appSessionId)).toBe(rows[1]);
    expect(nextNeedsYou(rows, rows[1].appSessionId)).toBe(rows[0]); // a middle current row: still the oldest, not the next
    expect(nextNeedsYou(rows, rows[2].appSessionId)).toBe(rows[0]);
    expect(nextNeedsYou(rows, 'not-waiting' as AppSessionId)).toBe(rows[0]);
    expect(nextNeedsYou(rows.slice(0, 1), rows[0].appSessionId)).toBe(rows[0]);
    expect(nextNeedsYou([], null)).toBeNull();
  });
});

// P5 O7 M6 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M6 "Counting without a record"): another machine's
// session with no record is listed; its row stands in, so its item counts and is drawn under it. A greyed machine's items
// are drawn after every live row and marked, for the selectors to keep out of every count.
describe('needs-you across machines', () => {
  const rs = (...list: SessionRecord[]) => new Map(list.map((r) => [r.appId, r]));
  const listedOf = (...ids: string[]) => new Map(ids.map((id) => [id as AppSessionId, { ...remoteRow(OTHER_MACHINE, id, { title: `Remote ${id}` }), appId: id as AppSessionId }]));

  it('a record wins over its listed row: an archived record has no row even while listed', () => {
    const rows = needsYou(new Map([['x' as AppSessionId, [item('x', 'permission', '2026-09-28T10:00:00Z')]]]), rs(record('x', { archived: true })), { listed: listedOf('x') });
    expect(rows).toEqual([]);
  });

  it('marks a greyed session’s row and puts it after every live row, the oldest wait included', () => {
    const rows = needsYou(
      new Map([
        ['grey' as AppSessionId, [item('grey', 'permission', '2026-09-28T06:00:00Z')]],
        ['peer' as AppSessionId, [item('peer', 'held_peer_message', '2026-09-28T07:00:00Z')]],
        ['live' as AppSessionId, [item('live', 'permission', '2026-09-28T10:00:00Z')]],
      ]),
      rs(record('peer'), record('live')),
      { listed: listedOf('grey'), greyed: new Set(['grey' as AppSessionId]) },
    );
    expect(rows.map((r) => [r.appSessionId, r.greyed ?? false])).toEqual([['live', false], ['peer', false], ['grey', true]]);
  });
});
