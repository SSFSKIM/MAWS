// The store's push as the service worker draws it (the Fleet View composite's V3; docs/doperpowers/plans/2026-12-04-
// fleet-view-fv1-fleet-web.md, M5; acceptance 9): the question a question's notice opens at. What each kind of notice
// draws is test/push.test.ts's, as the hub sends it; a push it cannot read, handlers.test.ts's.
import type { StorePush } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { describeStorePush } from './notice';

/** A machine's ref, as the hub names one. */
const REF = 'b0Rj6m2xQ4uVv1n8T3kZfA';

const notice = (kind: string, more: Partial<Extract<StorePush, { store: 'notice' }>> = {}): StorePush => ({
  v: 1,
  store: 'notice',
  machine: REF,
  name: 'studio',
  kind,
  record: 't-1',
  notice: 'notice-0001',
  line: 'Review the migration',
  session: null,
  ...more,
});

describe('describeStorePush', () => {
  it('opens a question’s sheet at the question its notice names, and with no `q` for a notice that is no question id (H4, M1)', () => {
    const url = (id: string) => describeStorePush(notice('question', { record: 'sess-1', session: 'keeper-1', notice: id })).options.data.url;
    expect(url('q1')).toBe(`/machines/${REF}/s/sess-1?q=q1`);
    expect(url('q999999999')).toBe(`/machines/${REF}/s/sess-1?q=q999999999`);
    // A key, `q1234567890` among them by its length, is no question id: the sheet opens with no question named.
    for (const id of ['q1234567890', 'notice-0001', 'q0000001']) expect(url(id), id).toBe(`/machines/${REF}/s/sess-1`);
    expect(describeStorePush(notice('question', { record: 'sess-1', session: 'keeper-1', notice: 'q1' })).options.tag).toBe(`question/${REF}/sess-1`);
  });
});
