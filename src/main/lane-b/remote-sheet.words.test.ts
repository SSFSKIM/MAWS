// The link's word on each record's questions, as the hosted store's H8 reads it from the `sheet` feed (docs/doperpowers/
// plans/2026-12-22-hosted-store-h8-app.md, section 6): what outlives a summary, and what is no word.
import { describe, expect, it } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import type { SheetSummary } from '@shared/sheet/model';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import { markOf } from '../../../test/support/question-read';
import { createRemoteSheets } from './remote-sheet';

const S1 = '5eed0000-0000-4000-8000-0000000000a1';
const S2 = '5eed0000-0000-4000-8000-0000000000b2';
const EPOCH = 'sheet:boot-1';
const summary = (session: string, extra: Partial<SheetSummary> = {}): SheetSummary => ({
  session, appSessionId: null, title: null, live: null, seq: 1, open: 1, queued: 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: false, ...extra,
});

function lab() {
  let link = new FakeLink();
  link.peers = ['rl2.feeds', 'rl2.sheet'];
  let roster: (machines: readonly MachineRef[]) => void = () => {};
  const sheets = createRemoteSheets({
    remote: () => link,
    onRemote: (listener) => ((roster = listener), () => {}),
    emit: () => {},
    bounded: () => Promise.reject(new Error('no act')),
    timing: { sendPendingMs: 60_000 },
    log: () => {},
  });
  let told = 0;
  sheets.onWords(() => void (told += 1));
  roster([MINI]);
  const feed = () => link.open().find((sub) => sub.request.feed === 'sheet')!;
  return {
    get link() {
      return link;
    },
    told: () => told,
    words: () => Object.fromEntries(sheets.words(MINI)),
    snapshot: (...summaries: unknown[]) => feed().sink.snapshot({ epoch: EPOCH, seq: 0 }, { sessions: summaries }),
    change: (session: string, of: SheetSummary | null) => feed().sink.event({ epoch: EPOCH, seq: 1 }, { session, summary: of }),
    ended: (reason: string) => feed().sink.ended(reason as never),
    remake() {
      link = new FakeLink();
      link.peers = ['rl2.feeds', 'rl2.sheet'];
      roster([MINI]);
    },
    leave: () => roster([]),
  };
}

describe('the link’s word on a record', () => {
  it('is its summary’s mark and open ids, with every question it ever listed', () => {
    const l = lab();
    l.snapshot(summary(S1, { mark: markOf(3), openIds: ['q1', 'q2'] }), summary(S2, { openIds: ['q1'] }));
    expect(l.words()).toEqual({ [S1]: { mark: markOf(3), open: ['q1', 'q2'], heard: ['q1', 'q2'] }, [S2]: { mark: null, open: ['q1'], heard: ['q1'] } });
    l.change(S1, summary(S1, { mark: markOf(4), openIds: ['q3'] }));
    expect(l.words()[S1]).toEqual({ mark: markOf(4), open: ['q3'], heard: ['q1', 'q2', 'q3'] });
    expect(l.told()).toBe(2);
  });

  it('stands where a later summary says nothing of the questions: an older build’s, an unreadable record’s, one that does not read', () => {
    const l = lab();
    l.snapshot(summary(S1, { mark: markOf(3), openIds: ['q1'] }));
    const said = { [S1]: { mark: markOf(3), open: ['q1'], heard: ['q1'] } };
    l.change(S1, summary(S1));
    expect(l.words()).toEqual(said);
    l.change(S1, summary(S1, { unreadable: true }));
    expect(l.words()).toEqual(said);
    l.snapshot({ session: S1, open: 'many' }); // left out of the snapshot, which is no word that it is gone
    expect(l.words()).toEqual(said);
  });

  it('forgets what it listed where the record was made anew, whose first question has the old one’s id', () => {
    const l = lab();
    l.snapshot(summary(S1, { mark: markOf(3), openIds: ['q1'] }));
    const anew = markOf(1, 0, 'b'.repeat(32));
    l.change(S1, summary(S1, { mark: anew, openIds: [] }));
    expect(l.words()[S1]).toEqual({ mark: anew, open: [], heard: [] });
  });

  it('becomes nothing open, at its last mark, once the feed no longer lists the session', () => {
    const l = lab();
    l.snapshot(summary(S1, { mark: markOf(3), openIds: ['q1'] }), summary(S2, { mark: markOf(5), openIds: ['q2'] }));
    l.change(S1, null);
    l.snapshot();
    expect(l.words()).toEqual({ [S1]: { mark: markOf(3), open: [], heard: ['q1'], gone: true }, [S2]: { mark: markOf(5), open: [], heard: ['q2'], gone: true } });
    l.change(S1, summary(S1, { mark: markOf(6), openIds: ['q4'] }));
    expect(l.words()[S1]).toEqual({ mark: markOf(6), open: ['q4'], heard: ['q1', 'q4'] });
  });

  it('outlives the link, and goes with a channel that serves no sheet or a machine that leaves', () => {
    const l = lab();
    l.snapshot(summary(S1, { mark: markOf(3), openIds: ['q1'] }));
    l.link.set('down', null);
    expect(Object.keys(l.words())).toEqual([S1]);
    l.remake();
    expect(Object.keys(l.words())).toEqual([S1]);
    l.ended('not-offered');
    expect(l.words()).toEqual({});
    l.remake();
    l.snapshot(summary(S1, { openIds: ['q1'] }));
    l.leave();
    expect(l.words()).toEqual({});
  });
});
