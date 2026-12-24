// The offline rule's table (acceptance 11 of docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md): one record, the two
// roads' words on it and the link's items, and what waits. Two things hold over every case: no question open at its Mac
// that the app was ever told of is hidden, and one settled by the later word does not return.
import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '../graph/attention';
import type { AppSessionId, AttentionId, RequestId, SessionId, ToolUseId } from '../graph/ids';
import type { SheetMark } from '../sheet/model';
import { markOrder, waitsOfRecord, type CopyWord, type LinkWord } from './offline';

const S = '5e550000-0000-4000-8000-000000000001';
const NONCE = 'a'.repeat(32);
const mark = (seq: number, bytes = 0, nonce = NONCE): SheetMark => ({ nonce, seq, bytes });
const item = (id: string, summary = `Question ${id}?`): AttentionItem => ({
  id: `sheet:${S}:${id}` as AttentionId,
  appSessionId: S as AppSessionId,
  sessionId: S as SessionId,
  kind: 'async_input',
  request: { requestId: id as RequestId, toolUseId: `call-${id}` as ToolUseId, taskId: null, agentId: null },
  summary,
  createdAt: '2026-12-22T10:00:00.000Z',
  state: 'pending',
  stateChangedAt: '2026-12-22T10:00:00.000Z',
  expiresAt: null,
});
const items = (...ids: string[]) => ids.map((id) => item(id));
const link = (at: SheetMark | null, open: string[], heard: string[] = open): LinkWord => ({ mark: at, open, heard: [...new Set([...heard, ...open])] });
const gone = (at: SheetMark | null, heard: string[]): LinkWord => ({ mark: at, open: [], heard, gone: true });
const copy = (at: SheetMark | null, open: string[], newest = 9, more: Partial<CopyWord> = {}): CopyWord => ({ mark: at, items: items(...open), newest, archived: false, ...more });
/** What waits: `q1` held (it can be answered), `(q2)` the link's alone. */
const shown = (...given: Parameters<typeof waitsOfRecord>) => {
  const { items: waits, held } = waitsOfRecord(...given);
  return waits.map((i) => (held.has(i.id) ? i.request.requestId : `(${i.request.requestId})`)).join(' ');
};

describe('the order of two marks', () => {
  it('is the higher seq, then the more bytes, within one nonce alone', () => {
    expect(markOrder(mark(2), mark(1))).toBeGreaterThan(0);
    expect(markOrder(mark(1, 10), mark(1, 20))).toBeLessThan(0);
    expect(markOrder(mark(2, 0), mark(1, 900))).toBeGreaterThan(0);
    expect(markOrder(mark(1, 5), mark(1, 5))).toBe(0);
    expect(markOrder(mark(1), mark(2, 0, 'b'.repeat(32)))).toBeNull();
    expect(markOrder(null, mark(1))).toBeNull();
    expect(markOrder(mark(1), null)).toBeNull();
  });
});

describe('the offline rule', () => {
  const cases: Array<[string, Parameters<typeof waitsOfRecord>, string]> = [
    // copy later, equal, earlier
    ['the copy later: its word decides, a question it settled leaves and one asked since is there', [items('q1', 'q2'), link(mark(3), ['q1', 'q2']), copy(mark(5), ['q2', 'q3'])], 'q2 q3'],
    ['at one mark: every question can be answered', [items('q1', 'q2'), link(mark(3), ['q1', 'q2']), copy(mark(3), ['q1', 'q2'])], 'q1 q2'],
    ['the copy earlier: a question asked since stays the link’s, one settled since does not return', [items('q2', 'q3'), link(mark(5), ['q2', 'q3'], ['q1']), copy(mark(3), ['q1', 'q2'], 2)], 'q2 (q3)'],
    // never held, absent after an app restart
    ['the copy never held the record: what the link listed stays', [items('q1'), link(mark(3), ['q1']), null], '(q1)'],
    ['after an app restart with no link: the copy alone', [[], null, copy(mark(3), ['q1', 'q2'])], 'q1 q2'],
    ['after an app restart with no link and no copy: nothing is known', [[], null, null], ''],
    // an answer queued, and one taken back, at one seq, seen first by either road
    ['an answer queued at one seq, the copy first', [items('q1'), link(mark(3, 10), ['q1']), copy(mark(3, 90), [])], ''],
    ['an answer queued at one seq, the link first', [[], link(mark(3, 90), [], ['q1']), copy(mark(3, 10), ['q1'])], ''],
    ['one taken back at one seq, the copy first', [[], link(mark(3, 90), [], ['q1']), copy(mark(3, 150), ['q1'])], 'q1'],
    ['one taken back at one seq, the link first', [items('q1'), link(mark(3, 150), ['q1']), copy(mark(3, 90), [], 1)], '(q1)'],
    // the link's summary fresh and its items stale, and the other way round
    ['the summary fresh and the items stale: what the summary settled does not return', [items('q1', 'q2'), link(mark(5), ['q2'], ['q1']), copy(mark(3), ['q1', 'q2'], 2)], 'q2'],
    ['the summary fresh and the items stale, with no copy', [items('q1', 'q2'), link(mark(5), ['q2'], ['q1']), null], '(q2)'],
    ['the items fresh and the summary stale: a question no word has heard of stays', [items('q1', 'q2'), link(mark(3), ['q1']), copy(mark(3), ['q1'], 1)], 'q1 (q2)'],
    ['the items fresh and the summary stale, the copy later but older than the question', [items('q1', 'q2'), link(mark(3), ['q1']), copy(mark(4), ['q1'], 1)], 'q1 (q2)'],
    ['the items fresh and the summary stale, the copy past the question’s answer', [items('q1', 'q2'), link(mark(3), ['q1']), copy(mark(6), ['q1'], 2)], 'q1'],
    // no word in the copy: a stub, an unreadable body, a missing record, a kind off are all null
    ['no word in the copy, the link’s record let go of', [items('q1'), gone(mark(3), ['q1']), null], ''],
    ['the link let go of a record at the copy’s mark: settled', [[], gone(mark(3), ['q1']), copy(mark(3), ['q1'])], ''],
    ['the link let go of a record and the copy is later: asked again', [[], gone(mark(3), ['q1']), copy(mark(6), ['q2'])], 'q2'],
    ['the link let go of a record that had no mark: either lists it', [[], gone(null, ['q1']), copy(mark(3), ['q1'])], 'q1'],
    // no order: a record made anew, or a mark missing
    ['a record made anew: either road’s questions', [items('q1', 'q4'), link(mark(9), ['q1', 'q4']), copy(mark(1, 0, 'b'.repeat(32)), ['q1', 'q2'], 2)], 'q1 q2 (q4)'],
    ['a record with no mark yet: either road’s questions', [items('q1', 'q2'), link(null, ['q1', 'q2']), copy(null, ['q1'], 1)], 'q1 (q2)'],
    ['a link of an older build, with no word: its items and the copy’s', [items('q1', 'q2'), null, copy(mark(4), ['q1', 'q3'], 3)], 'q1 q3 (q2)'],
    // archived
    ['an archived session: the copy makes no item, one the link listed stays', [items('q1'), link(mark(3), ['q1', 'q2']), copy(mark(3), ['q1', 'q2'], 2, { archived: true })], '(q1)'],
    ['an archived session after a restart: out', [[], null, copy(mark(3), ['q1'], 1, { archived: true })], ''],
    ['an archived session whose open ids the link lists: an id makes no item', [[], link(mark(5), ['q1', 'q2']), copy(mark(3), [], 0, { archived: true })], ''],
  ];
  it.each(cases)('%s', (_name, given, expected) => {
    expect(shown(...given)).toBe(expected);
  });

  it('draws the link’s own item where its word is the later and words the question otherwise: the copy holds an older revision', () => {
    const revised = item('q1', 'Question q1, put better?');
    const { items: waits, held } = waitsOfRecord([revised], link(mark(5), ['q1']), copy(mark(3), ['q1']));
    expect(waits).toEqual([revised]);
    expect(held.size).toBe(0);
    // at one mark, or a later copy, the copy's is the wording there is
    expect(waitsOfRecord([revised], link(mark(3), ['q1']), copy(mark(3), ['q1'])).items).toEqual(items('q1'));
    expect(waitsOfRecord([revised], link(mark(3), ['q1']), copy(mark(4), ['q1'])).items).toEqual(items('q1'));
  });

  /** Every history of one question over two marks, each road having stopped listening anywhere in it. */
  it('hides no question open at its Mac that the app was told of, whichever road stopped where', () => {
    // the record's states in order: q1 asked, answered (queued), taken back, q2 asked, q1 applied
    const history: Array<{ at: SheetMark; open: string[]; newest: number }> = [
      { at: mark(1, 0), open: ['q1'], newest: 1 },
      { at: mark(1, 40), open: [], newest: 1 },
      { at: mark(1, 70), open: ['q1'], newest: 1 },
      { at: mark(2, 70), open: ['q1', 'q2'], newest: 2 },
      { at: mark(3, 110), open: ['q2'], newest: 2 },
    ];
    for (let l = 0; l < history.length; l++) {
      for (let c = 0; c < history.length; c++) {
        // the items may lag the summary by one step, or be one ahead of it
        for (const i of [l - 1, l, l + 1].filter((n) => n >= 0 && n < history.length)) {
          const heard = history.slice(0, l + 1).flatMap((h) => h.open);
          const waits = waitsOfRecord(items(...history[i]!.open), link(history[l]!.at, history[l]!.open, heard), copy(history[c]!.at, history[c]!.open, history[c]!.newest));
          const ids = waits.items.map((w) => w.request.requestId as string);
          const words = history[Math.max(l, c)]!;
          for (const id of words.open) if (history[i]!.open.includes(id) || history[c]!.open.includes(id)) expect(ids, `link ${l}, copy ${c}, items ${i}`).toContain(id);
          if (i <= Math.max(l, c)) for (const id of ids) expect(words.open, `link ${l}, copy ${c}, items ${i}`).toContain(id);
        }
      }
    }
  });
});
