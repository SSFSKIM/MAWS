import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { item, record, remoteRow } from '../../../../test/support/builders';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { TEST_FIXTURE_DIR } from '../../../../test/support/fixtures';
import { loadScenario } from '../../../../test/support/scenario';
import { ATTENTION_HEADINGS } from '@shared/attention/headings';
import { isActionable, waits } from '@shared/attention/kinds';
import { laneAEntryOf } from '@shared/lane-a/attention-entry';
import { calmWaiting, needsYou, nextNeedsYou, waitingItem, waitingTone } from './derive';

const scenario = loadScenario(join(TEST_FIXTURE_DIR, 'shell/nine-sessions.json'));
const records = new Map(scenario.sessions.map((r) => [r.appId, r]));
const titleOf = (id: AppSessionId) => records.get(id)?.title.text;
const atLoad = () => new Map(scenario.attention.map((a) => [a.appSessionId, a.items]));

// U1a (A5): a terminal session's asynchronous question has its row, worded as the calm question, and counts in the badge
describe('a terminal session’s asynchronous question', () => {
  it('is a tier 1 row whose kind line reads Question waiting, and counts where the badge counts', () => {
    const id = 'app-t' as AppSessionId;
    const { item: asked } = laneAEntryOf(id, { request: 'toolu_q', session: 'eng-1', tool: 'mcp__plugin_sminos_ask__ask', async: true, input: { questions: [{ question: 'Ship it?', header: 'Ship', options: [] }] } }, '2026-10-28T10:00:00.000Z');
    const rows = needsYou(new Map([[id, [asked]]]), new Map([[id, record(id, { holder: { kind: 'terminal', pid: 7 } })]]));
    expect(rows).toEqual([{ appSessionId: id, oldest: asked, count: 1, tier: 1 }]);
    expect(ATTENTION_HEADINGS[rows[0]!.oldest.kind]).toEqual({ char: '?', tone: 'info', text: 'Question waiting' });
    expect(waits(asked) && isActionable(asked)).toBe(true); // the dock badge's rule (src/main/attention/notifier.ts)
  });
});

// The question sheet's C3 M4 (the look's L5; the composite's §8.1): a row whose waiting items are all sheet questions is
// calm, its session running or stopped (no sheet question marks a session as stopped on the human); any other item
// waiting keeps today's tone. Counted as any row is.
describe('a session whose waiting items are sheet questions', () => {
  const SHEET = '5eed0000-0000-4000-8000-000000000042';
  const asked = (id: string, question: string, at = '2026-11-24T10:00:00Z') => item(id, 'async_input', at, { id: `sheet:${SHEET}:${question}` as AttentionItem['id'] });
  const rowOf = (items: AttentionItem[], holder: SessionRecord['holder']) => needsYou(new Map([['s' as AppSessionId, items]]), new Map([['s' as AppSessionId, record('s', { holder })]]))[0];
  const STOPPED: SessionRecord['holder'] = { kind: 'none' };
  const RUNNING: SessionRecord['holder'] = { kind: 'terminal', pid: 7 };

  it('is calm stopped and running, and counts every question', () => {
    for (const holder of [STOPPED, RUNNING]) {
      expect(rowOf([asked('s', 'q1'), asked('s', 'q2')], holder), holder.kind).toMatchObject({ calm: true, count: 2, tier: 1 });
    }
  });

  it('keeps today’s tone with any other item waiting, stopped or running; an item that no longer waits does not count against it', () => {
    for (const holder of [STOPPED, RUNNING]) {
      expect(rowOf([asked('s', 'q1'), item('s', 'permission', '2026-11-24T11:00:00Z')], holder)?.calm, holder.kind).toBeUndefined();
      expect(rowOf([asked('s', 'q1'), item('s', 'held_peer_message', '2026-11-24T11:00:00Z')], holder)?.calm, holder.kind).toBeUndefined();
      expect(rowOf([item('s', 'async_input', '2026-11-24T11:00:00Z')], holder)?.calm, `a terminal's own async question, ${holder.kind}`).toBeUndefined();
    }
    expect(rowOf([asked('s', 'q1'), item('s', 'permission', '2026-11-24T11:00:00Z', { state: 'delivered' })], STOPPED)?.calm).toBe(true);
  });
});

// The question sheet's C3 look wave (L5, the composite's writer, 2026-11-27): a mark or count over waiting sessions is
// calm when everything it counts is a sheet question, and in today's tone as soon as one is anything else
describe('the tone of a mark that stands for waiting sessions', () => {
  const SHEET = '5eed0000-0000-4000-8000-000000000042';
  const asked = (id: string, question: string) => item(id, 'async_input', '2026-11-24T10:00:00Z', { id: `sheet:${SHEET}:${question}` as AttentionItem['id'] });
  const rows = (bySession: Record<string, AttentionItem[]>) =>
    needsYou(new Map(Object.entries(bySession).map(([id, items]) => [id as AppSessionId, items])), new Map(Object.keys(bySession).map((id) => [id as AppSessionId, record(id)])));

  it('is calm when every counted session waits on sheet questions alone', () => {
    expect(calmWaiting([asked('a', 'q1'), asked('a', 'q2')])).toBe(true);
    expect(waitingTone(rows({ a: [asked('a', 'q1')], b: [asked('b', 'q2'), asked('b', 'q3')] }))).toBe('calm');
  });

  it('is today’s tone as soon as one counted item is anything else, in the same session or another', () => {
    expect(calmWaiting([asked('a', 'q1'), item('a', 'permission', '2026-11-24T11:00:00Z')])).toBe(false);
    expect(waitingTone(rows({ a: [asked('a', 'q1')], b: [item('b', 'permission', '2026-11-24T11:00:00Z')] }))).toBe('warning');
    expect(waitingTone(rows({ a: [asked('a', 'q1'), item('a', 'question', '2026-11-24T11:00:00Z')] }))).toBe('warning');
  });

  it('is today’s tone with no sheet question, and with nothing counted', () => {
    expect(calmWaiting([item('a', 'permission', '2026-11-24T11:00:00Z')])).toBe(false);
    expect(calmWaiting([])).toBe(false);
    expect(waitingTone(rows({ a: [item('a', 'permission', '2026-11-24T11:00:00Z')] }))).toBe('warning');
    expect(waitingTone([])).toBe('warning');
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

  it('is a tier 1 row in the warning tone, stopped or running, that counts', () => {
    for (const holder of [{ kind: 'none' }, { kind: 'terminal', pid: 7 }] as SessionRecord['holder'][]) {
      expect(rows({ s: [task('s')] }, holder), holder.kind).toEqual([{ appSessionId: 's', oldest: task('s'), count: 1, tier: 1 }]);
    }
  });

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

  it('puts the read-only request that arrives at 3 s last, as the newest', () => {
    const bySession = atLoad();
    const entry = scenario.timeline.find((op) => op.op === 'attention' && op.at === 3000);
    if (entry?.op !== 'attention') throw new Error('the scenario has no 3 s attention entry');
    bySession.set(entry.appSessionId, entry.items);
    const rows = needsYou(bySession, records);
    expect(rows.map((row) => titleOf(row.appSessionId))).toEqual([
      'Fix sidebar drag',
      'Sidebar interaction pass',
      'Quota reset recovery',
      'Charter + research',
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

  it('breaks a tie on wait by title', () => {
    const at = '2026-09-28T10:00:00Z';
    const rows = needsYou(
      new Map([
        ['b' as AppSessionId, [item('b', 'permission', at)]],
        ['a' as AppSessionId, [item('a', 'permission', at)]],
      ]),
      rs(record('b', { title: { text: 'Beta', source: 'user' } }), record('a', { title: { text: 'Alpha', source: 'user' } })),
    );
    expect(rows.map((r) => r.appSessionId)).toEqual(['a', 'b']);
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
  const listedOf = (...ids: string[]) => new Map(ids.map((id) => [id as AppSessionId, { ...remoteRow(OTHER_MACHINE, id, { title: id === 'blank' ? ' ' : `Remote ${id}` }), appId: id as AppSessionId }]));

  it('counts an item of a session with no record when a listed row stands in, and still none with neither', () => {
    const rows = needsYou(
      new Map([
        ['local' as AppSessionId, [item('local', 'permission', '2026-09-28T10:00:00Z')]],
        ['listed' as AppSessionId, [item('listed', 'permission', '2026-09-28T09:00:00Z')]],
        ['nowhere' as AppSessionId, [item('nowhere', 'permission', '2026-09-28T08:00:00Z')]],
      ]),
      rs(record('local')),
      { listed: listedOf('listed') },
    );
    expect(rows.map((r) => r.appSessionId)).toEqual(['listed', 'local']);
    expect(rows.every((r) => r.greyed === undefined)).toBe(true);
  });

  it('a record wins over its listed row: an archived record has no row even while listed', () => {
    const rows = needsYou(new Map([['x' as AppSessionId, [item('x', 'permission', '2026-09-28T10:00:00Z')]]]), rs(record('x', { archived: true })), { listed: listedOf('x') });
    expect(rows).toEqual([]);
  });

  it('breaks a tie on wait by the listed row’s title, “New chat” for an empty one', () => {
    const at = '2026-09-28T10:00:00Z';
    const rows = needsYou(
      new Map([
        ['b' as AppSessionId, [item('b', 'permission', at)]],
        ['blank' as AppSessionId, [item('blank', 'permission', at)]],
        ['a' as AppSessionId, [item('a', 'permission', at)]],
      ]),
      new Map(),
      { listed: listedOf('a', 'b', 'blank') },
    );
    expect(rows.map((r) => r.appSessionId)).toEqual(['blank', 'a', 'b']); // "New chat" < "Remote a" < "Remote b"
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

  it('⌘⇧J never lands on a greyed row', () => {
    const rows = needsYou(
      new Map([
        ['grey' as AppSessionId, [item('grey', 'permission', '2026-09-28T06:00:00Z')]],
        ['live' as AppSessionId, [item('live', 'permission', '2026-09-28T10:00:00Z')]],
      ]),
      rs(record('live')),
      { listed: listedOf('grey'), greyed: new Set(['grey' as AppSessionId]) },
    );
    expect(nextNeedsYou(rows, 'live' as AppSessionId)?.appSessionId).toBe('live');
    expect(nextNeedsYou(rows.filter((r) => r.greyed), null)).toBeNull();
  });
});

// UC-1 (A17): Needs you, its counts and ⇧⌘J read the one predicate, so an answered request gives its session no row.
describe('an answered request in Needs you', () => {
  it('is no row and no count', () => {
    const answered = [item('d', 'permission', '2026-09-28T10:00:00Z', { state: 'delivered' })];
    expect(waitingItem(answered)).toBeNull();
    expect(needsYou(new Map([['d' as AppSessionId, answered]]), new Map([['d' as AppSessionId, record('d')]]))).toEqual([]);
  });
});
