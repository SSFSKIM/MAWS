// Greying as an item's own (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6; acceptance 13 and 14): on
// one session of an offline Mac a question that can be answered through the hub is drawn and counted as any other, beside
// a permission request that stays greyed and uncounted; and an item is one by either road, so a snooze over it stands.
import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, AttentionId } from '@shared/graph/ids';
import { copiedQuestions } from '@shared/attention/copied';
import { sheetItemsOf } from '@shared/attention/sheet-item';
import { addressOf } from '@shared/machine/address';
import { coversOf, placeInputOf, placeOf } from '@shared/triage/place';
import { item, record, remoteRow } from '../../../../test/support/builders';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { questionRead } from '../../../../test/support/question-read';
import { createAttentionStore, isGreyed, selectGreyedNeedsYou, selectNeedsYou, storedKey } from './attention';

const S = '5e550000-0000-4000-8000-000000000001';
const row = addressOf(OTHER_MACHINE, S as AppSessionId);
const permission = item(row, 'permission', '2026-12-22T08:00:00Z');
const question = { ...item(row, 'async_input', '2026-12-22T09:00:00Z'), id: addressOf(OTHER_MACHINE, `sheet:${S}:q1` as AttentionId) };
const sessions = { records: new Map(), recordsVersion: 1, listed: new Map([[row, { ...remoteRow(OTHER_MACHINE, row), appId: row }]]) };

describe('a session with a question that can be answered beside a permission request that cannot', () => {
  const apply = (answerable?: AttentionId[]) => {
    const store = createAttentionStore();
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [permission, question], greyed: true, ...(answerable && { answerable, stored: [{ session: S, row, settled: [], beside: [] }] }) });
    return store;
  };

  it('counts the question alone, whose row it is; the permission request is greyed', () => {
    const state = apply([question.id]).getState();
    expect([permission, question].map((i) => isGreyed(state, i))).toEqual([true, false]);
    expect(selectNeedsYou(state, sessions)).toMatchObject([{ appSessionId: row, count: 1, oldest: question, calm: true }]);
    expect(selectGreyedNeedsYou(state, sessions)).toEqual([]);
    expect(state.stored.get(storedKey(OTHER_MACHINE, S))).toMatchObject({ row });
  });

  it('greys both with the hub out of reach, and nothing once the Mac is back', () => {
    const store = apply([question.id]);
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [permission, question], greyed: true, answerable: [] });
    expect(selectNeedsYou(store.getState(), sessions)).toEqual([]);
    expect(selectGreyedNeedsYou(store.getState(), sessions)).toMatchObject([{ appSessionId: row, count: 2, greyed: true }]);
    expect(store.getState().stored.size).toBe(0);
    store.getState().applyRemote({ machine: OTHER_MACHINE, items: [permission, question], greyed: false });
    expect(selectNeedsYou(store.getState(), sessions)).toMatchObject([{ appSessionId: row, count: 2 }]);
    expect([permission, question].some((i) => isGreyed(store.getState(), i))).toBe(false);
  });
});

describe('a session snoozed over a question', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const place = (items: readonly AttentionItem[], triage: Parameters<typeof placeInputOf>[0]['triage']) => placeOf(placeInputOf({ record: record(S), items, running: false, activeAt: null, triage }), now).place;

  it('is not woken by the change of road: the copy’s item has the link’s id and times', () => {
    const copied = copiedQuestions(questionRead(S, { open: ['q1'] }))!;
    const over = copied.word.items;
    const link = sheetItemsOf(S as AppSessionId, copied.model); // what the Mac's own spine makes of the record
    expect(over).toEqual(link);
    const input = placeInputOf({ record: record(S), items: link, running: false, activeAt: null, triage: null });
    const snoozed = { state: 'snoozed' as const, at: '2026-12-22T11:00:00.000Z', until: null, covers: coversOf(input) };
    expect(place(link, null)).toBe('attention');
    expect(place(link, snoozed)).toBe('snoozed');
    expect(place(over, snoozed)).toBe('snoozed');
    expect(place([], snoozed)).toBe('snoozed'); // while an answer to it is under way
  });
});
