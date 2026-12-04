// The channel's cut as a member reads it (P5 O8 M7b fix wave), against a journal and a spine stood in for: the
// placements a reader saw of each lane B session (only ever narrowing within a read, a removed record placing nobody),
// the scan that keeps only what the member views and stops on a byte bound, and the page published only while all it
// read still stands, its `more` exact.
import { describe, expect, it } from 'vitest';
import { sheetSrc, type HostEntry } from '@shared/ipc/schema/channel';
import type { SessionRanks } from '../../src/endpoint/authorize';
import { CHANNEL_PAGE_BYTES, HEARD_MAX, PlacementBook, prepare, publish, readViewable, SCAN_ENTRIES, viewable, viewableNow, type EntrySession } from '../../src/endpoint/channel-view';
import type { EndpointServices } from '../../src/endpoint/services';
import type { Placement } from '../../src/endpoint/targets';

type Dispatch = EndpointServices['dispatch'];
const PROJECT = 'proj-1';

/** A lane B entry of `app` (journal id `id`), its text `bytes` long. */
const laneB = (id: number, app: string, bytes = 8): HostEntry => ({
  id: String(id),
  project: PROJECT,
  appSessionId: app as never,
  engineSessionId: null,
  lane: 'B',
  kind: 'message',
  text: 'x'.repeat(bytes),
  at: new Date(Date.UTC(2026, 10, 6) + id * 1000).toISOString(),
  src: `${PROJECT}/lane-b/${app}/${id}`,
});
const laneA = (id: number, session: string): HostEntry => ({ ...laneB(id, 'x'), appSessionId: null, engineSessionId: session as never, lane: 'A', src: `${PROJECT}/${session}/${id}` });

/**
 * A journal (newest first, 200 an answer and 1 MiB of them, as the spine's), the spine's records (app → engine), and its
 * `sheet.session` bindings (a sheet session → its keeper and the app session the index joins it to; absent, refused).
 */
function spine(entries: HostEntry[], records: Record<string, string | null> = {}, sheets: Record<string, { keeper?: string; app: string | null }> = {}) {
  const calls: Array<{ name: string; input: unknown }> = [];
  const held: Array<() => void> = [];
  let holding = false;
  let served = 0;
  const newest = [...entries].sort((a, b) => Number(b.id) - Number(a.id));
  const dispatch: Dispatch = async (_owner, name, input) => {
    calls.push({ name, input });
    if (holding && name === 'session.get') await new Promise<void>((go) => held.push(go));
    if (name === 'sheet.session') {
      const binding = sheets[(input as { session: string }).session];
      if (binding === undefined) return { ok: false, error: { code: 'internal', message: 'no binding' } } as never;
      return { ok: true, value: { placement: binding.app === null ? null : { appSessionId: binding.app }, ...(binding.keeper === undefined ? {} : { keeper: binding.keeper }) } } as never;
    }
    if (name === 'session.get') {
      const app = (input as { appSessionId: string }).appSessionId;
      const engine = records[app];
      return { ok: true, value: engine == null ? null : { appSessionId: app, engineSessionId: engine } } as never;
    }
    const { before, limit } = input as { before?: string; limit: number };
    const from = before === undefined ? 0 : newest.findIndex((e) => e.id === before) + 1;
    const page: HostEntry[] = [];
    let bytes = 0;
    for (const entry of newest.slice(from, from + limit)) {
      bytes += Buffer.byteLength(JSON.stringify(entry));
      if (page.length > 0 && bytes > CHANNEL_PAGE_BYTES) break;
      page.push(entry);
    }
    served += Buffer.byteLength(JSON.stringify(page));
    return { ok: true, value: { entries: page, more: from + page.length < newest.length } } as never;
  };
  return {
    dispatch,
    calls,
    served: () => served,
    records,
    reads: (name: string) => calls.filter((c) => c.name === name).length,
    hold: () => void (holding = true),
    release: () => {
      holding = false;
      for (const go of held.splice(0)) go();
    },
  };
}

/** A member's ranks: the engine sessions (lane B) and lane A sessions they view. */
function ranks(views: Set<string>): SessionRanks {
  return {
    holds: (placement) => placement !== null && views.has(placement.target.session),
    ownsMachine: () => false,
    holdsRight: () => false,
    current: () => true,
  };
}
const placed = (app: string, engine: string): Placement => ({ target: { lane: 'B', session: engine, appSessionId: app } });

describe('the placements a reader saw', () => {
  it('holds every placement seen since a read began, narrowing only, a removed record placing nobody', async () => {
    const s = spine([], { 'app-1': 'eng-1' });
    const book = new PlacementBook();
    const after = book.mark();
    expect(book.seen('app-1', after)).toBeUndefined();
    await book.ensure('app-1', after, s.dispatch);
    expect(book.seen('app-1', after)).toEqual([placed('app-1', 'eng-1')]);
    book.heard('app-1', placed('app-1', 'eng-2'));
    book.heard('app-1', null); // its record removed
    expect(book.seen('app-1', after)).toEqual([placed('app-1', 'eng-1'), placed('app-1', 'eng-2'), null]);
    const member = ranks(new Set(['eng-1', 'eng-2']));
    expect(viewable(laneB(1, 'app-1'), member, book, after)).toBe(false);

    // A read begun later is what a later reader goes by: the record as it stands then.
    const later = book.mark();
    expect(book.seen('app-1', later)).toBeUndefined();
    expect(viewable(laneB(1, 'app-1'), member, book, later)).toBe(false);
    await book.ensure('app-1', later, s.dispatch);
    expect(viewable(laneB(1, 'app-1'), member, book, later)).toBe(true);
    expect(s.reads('session.get')).toBe(2);
  });

  it('holds a reader to a placement heard after its mark and before its first read of the session', async () => {
    const s = spine([], { 'app-1': 'eng-1' });
    const book = new PlacementBook();
    const after = book.mark();
    book.heard('app-1', null); // the record placed no engine session for a moment
    book.heard('app-1', placed('app-1', 'eng-1'));
    await book.ensure('app-1', after, s.dispatch);
    expect(book.seen('app-1', after)).toEqual([placed('app-1', 'eng-1'), null, placed('app-1', 'eng-1')]);
    expect(viewable(laneB(1, 'app-1'), ranks(new Set(['eng-1'])), book, after)).toBe(false);
    // heard before the mark: older than what the reader goes by
    const later = book.mark();
    await book.ensure('app-1', later, s.dispatch);
    expect(viewable(laneB(1, 'app-1'), ranks(new Set(['eng-1'])), book, later)).toBe(true);
  });

  it('keeps each placement heard once, at its latest hearing, and past HEARD_MAX of them places the session nowhere', async () => {
    const s = spine([], { 'app-1': 'eng-1' });
    const book = new PlacementBook();
    const after = book.mark();
    await book.ensure('app-1', after, s.dispatch);
    for (let i = 0; i < 10_000; i++) book.heard('app-1', placed('app-1', 'eng-1'));
    expect(book.seen('app-1', after)).toHaveLength(2);
    const later = book.mark();
    book.heard('app-1', placed('app-1', 'eng-1')); // heard again after a later mark: that reader holds it too
    await book.ensure('app-1', later, s.dispatch);
    expect(book.seen('app-1', later)).toEqual([placed('app-1', 'eng-1'), placed('app-1', 'eng-1')]);
    for (let i = 0; i <= HEARD_MAX; i++) book.heard('app-1', placed('app-1', `eng-x${i}`));
    expect(book.seen('app-1', after)!.length).toBeLessThanOrEqual(HEARD_MAX + 2);
    expect(book.seen('app-1', after)).toContain(null);
    expect(viewable(laneB(1, 'app-1'), ranks(new Set(['eng-1', ...Array.from({ length: HEARD_MAX + 1 }, (_, i) => `eng-x${i}`)])), book, after)).toBe(false);
  });

  it('reuses a read begun after the reader’s mark, and while one is out, every later reader waits on one more', async () => {
    const s = spine([], { 'app-1': 'eng-1' });
    const book = new PlacementBook();
    s.hold();
    const first = book.ensure('app-1', book.mark(), s.dispatch);
    const again = [1, 2, 3].map(() => book.ensure('app-1', book.mark(), s.dispatch));
    await Promise.resolve();
    expect(s.reads('session.get')).toBe(1);
    s.release();
    await first;
    s.release();
    await Promise.all(again);
    expect(s.reads('session.get')).toBe(2);
  });

  it('keeps only the reads what is held still needs', async () => {
    const s = spine([], { 'app-1': 'eng-1', 'app-2': 'eng-2' });
    const book = new PlacementBook();
    const old = book.mark();
    await Promise.all([book.ensure('app-1', old, s.dispatch), book.ensure('app-2', old, s.dispatch)]);
    const now = book.mark();
    await book.ensure('app-1', now, s.dispatch);
    book.prune([['app-1', now]]);
    expect(book.size).toBe(1);
    expect(book.seen('app-1', now)).toEqual([placed('app-1', 'eng-1')]);
    expect(book.seen('app-1', old)).toEqual([placed('app-1', 'eng-1')]); // the older read is gone: only the newer one is left
    expect(book.seen('app-2', old)).toBeUndefined();
    book.prune([]);
    expect(book.size).toBe(0);
  });
});

describe('a member’s read of the journal', () => {
  const read = (s: ReturnType<typeof spine>, member: SessionRanks, ask: { before?: string; limit: number }) => {
    const book = new PlacementBook();
    const after = book.mark();
    const views = (entry: EntrySession) => viewable(entry, member, book, after);
    return readViewable(s.dispatch, { project: PROJECT, ...ask }, views, (entries) => prepare(book, entries, after, s.dispatch)).then((r) => ({ ...r, views }));
  };

  it('keeps only the entries the member views, one past the page, and pages on past others’', async () => {
    const entries = [laneB(1, 'app-1'), laneA(2, 'la-2'), ...Array.from({ length: 450 }, (_, i) => laneB(10 + i, 'app-2')), laneB(500, 'app-1')];
    const s = spine(entries, { 'app-1': 'eng-1', 'app-2': 'eng-2' });
    const r = await read(s, ranks(new Set(['eng-1', 'la-2'])), { limit: 2 });
    expect(r.kept.map((e) => e.id)).toEqual(['500', '2', '1']);
    expect(r.skipped).toEqual([{ lane: 'B', appSessionId: 'app-2', engineSessionId: null }]);
    expect(s.reads('channel.history')).toBe(3);
    expect(s.reads('session.get')).toBe(2); // one read a session
  });

  it('reads on to the journal’s end past any bytes of others’ entries, holding none of them, and so finds the one viewable past them', async () => {
    const entries = [laneB(1, 'app-mine'), ...Array.from({ length: 300 }, (_, i) => laneB(i + 2, `app-${i % 7}`, 64 * 1024))]; // ~19 MiB hidden
    const s = spine(entries, { 'app-mine': 'eng-mine', ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`app-${i}`, `eng-${i}`])) });
    const r = await read(s, ranks(new Set(['eng-mine'])), { limit: 200 });
    expect(r.kept.map((e) => e.id)).toEqual(['1']);
    expect(publish(r, 200, r.views, (e) => e)).toEqual({ entries: [entries[0]], more: false });
    expect(s.served()).toBeGreaterThan(16 * 1024 * 1024);
  });

  it('answers no read past the journal’s own bound on what it holds: a journal past it is not one it can page exactly', async () => {
    expect(SCAN_ENTRIES).toBeGreaterThanOrEqual(2_000);
    const s = spine(Array.from({ length: SCAN_ENTRIES + 1 }, (_, i) => laneA(i + 1, 'la-hidden')));
    await expect(read(s, ranks(new Set()), { limit: 200 })).rejects.toThrow(/bound/);
  });

  it('keeps no more than a page’s bytes and the one past it', async () => {
    const entries = Array.from({ length: 40 }, (_, i) => laneB(i + 1, 'app-1', 100 * 1024));
    const s = spine(entries, { 'app-1': 'eng-1' });
    const r = await read(s, ranks(new Set(['eng-1'])), { limit: 200 });
    expect(r.kept.length).toBeLessThan(13);
    const page = publish(r, 200, r.views, (entry) => entry);
    expect(page?.more).toBe(true);
    expect(page!.entries.length).toBe(r.kept.length - 1);
  });
});

describe('a page published', () => {
  const kept = [laneB(3, 'app-1'), laneB(2, 'app-1'), laneB(1, 'app-1')];
  const read = { kept, skipped: [{ lane: 'B', appSessionId: 'app-2', engineSessionId: null }] };
  /** A kept entry's journal id (a passed-by session has none). */
  const idOf = (e: EntrySession) => ('id' in e ? (e as HostEntry).id : null);

  it('says `more` exactly when a viewable entry past it was read, its ids sealed', () => {
    const all = (e: { appSessionId: string | null }) => e.appSessionId !== 'app-2';
    expect(publish(read, 2, all, (e) => ({ ...e, id: `c${e.id}` }))).toEqual({ entries: [{ ...kept[0], id: 'c3' }, { ...kept[1], id: 'c2' }], more: true });
    expect(publish(read, 3, all, (e) => e)).toEqual({ entries: kept, more: false });
    expect(publish({ kept: [], skipped: [] }, 3, all, (e) => e)).toEqual({ entries: [], more: false });
  });

  it('is not published once anything read, the entry past it too, is no longer viewable, or a session it passed by is: it is read again', () => {
    expect(publish(read, 2, (e) => idOf(e) !== '1' && e.appSessionId !== 'app-2', (e) => e)).toBeNull();
    expect(publish(read, 2, (e) => idOf(e) !== '3' && e.appSessionId !== 'app-2', (e) => e)).toBeNull();
    expect(publish(read, 2, () => true, (e) => e)).toBeNull(); // app-2 is viewable now: its entries may belong on the page
  });
});

// The question sheet's C7 (a pair's visibility, the ledger's rule): a sheet entry is ranked by its pair's session S (its
// src's), its binding read from the spine (the record's keeper K, the app session X the index joins K to), on every
// identity where a lane's rule applies (`placed`), each applying one held to that lane's rule as today, whatever the
// lane of the row the journal kept.
describe('a sheet pair’s rank', () => {
  const S = '55555555-5555-4555-8555-555555555555';
  const K = '66666666-6666-4666-8666-666666666666';
  const W = '77777777-7777-4777-8777-777777777777';
  const X = 'app-x';
  const at = new Date(Date.UTC(2026, 10, 6)).toISOString();
  const row = (id: number, lane: 'A' | 'B', kind: 'question' | 'answered', fields: Partial<HostEntry> = {}): HostEntry => ({
    id: String(id), project: PROJECT, appSessionId: lane === 'B' ? (X as never) : null, engineSessionId: S as never, lane, kind, text: kind, at, src: sheetSrc(PROJECT, S, 'q1', kind), ...fields,
  });
  // a lane A row of the question, a lane B row of its outcome, and the other way about: each kept in some order of arrival
  const rows = [row(1, 'A', 'question'), row(2, 'B', 'answered'), row(3, 'B', 'question'), row(4, 'A', 'answered')];
  const key = (placement: { target: { lane: string; session: string } } | null) => (placement === null ? '' : `${placement.target.lane}:${placement.target.session}`);
  /** A member's ranks: the identities a lane's record names (`placed`), and those the member views among them. */
  const member = (records: string[], views: string[], placed = true): SessionRanks => ({
    ...(placed ? { placed: (placement: Parameters<SessionRanks['holds']>[0]) => records.includes(key(placement)) } : {}),
    holds: (placement) => records.includes(key(placement)) && views.includes(key(placement)),
    ownsMachine: () => false,
    holdsRight: () => false,
    current: () => true,
  });
  const ranked = async (s: ReturnType<typeof spine>, ranks: SessionRanks, entries: HostEntry[] = rows) => {
    const book = new PlacementBook();
    const after = book.mark();
    await prepare(book, entries, after, s.dispatch);
    return entries.map((entry) => viewableNow(entry, ranks, book, after));
  };

  it('shows a pair iff a lane applies and every applying lane holds, the same answer for each row whatever its lane', async () => {
    const s = spine([], { [X]: 'eng-x' }, { [S]: { app: X } });
    const sides = ['none', 'holds', 'fails'] as const;
    for (const a of sides) {
      for (const b of sides) {
        const records = [...(a === 'none' ? [] : [`A:${S}`]), ...(b === 'none' ? [] : ['B:eng-x'])];
        const views = [...(a === 'holds' ? [`A:${S}`] : []), ...(b === 'holds' ? ['B:eng-x'] : [])];
        const shown = (a !== 'none' || b !== 'none') && a !== 'fails' && b !== 'fails';
        expect(await ranked(s, member(records, views)), `lane A ${a}, lane B ${b}`).toEqual(rows.map(() => shown));
      }
    }
  });

  it('holds a moved record’s pair to its storage session and its keeper on lane A, and each lane A row to its own writer too', async () => {
    const s = spine([], { [X]: 'eng-x' }, { [S]: { keeper: K, app: X } });
    const both = [`A:${S}`, `A:${K}`];
    expect(await ranked(s, member(both, [`A:${S}`]))).toEqual([false, false, false, false]);
    expect(await ranked(s, member(both, [`A:${K}`]))).toEqual([false, false, false, false]);
    expect(await ranked(s, member(both, both))).toEqual([true, true, true, true]);
    // a row an earlier keeper W wrote is held to W too; the rows of its pair that W did not write are not
    const written = [row(1, 'A', 'question'), row(2, 'A', 'answered', { engineSessionId: W as never })];
    expect(await ranked(s, member([...both, `A:${W}`], both), written)).toEqual([true, false]);
  });

  it('can’t say before the pair’s binding is read since the mark, nor before each lane B session it ranks on is placed', async () => {
    const s = spine([], { [X]: 'eng-x' }, { [S]: { app: X } });
    const ranks = member(['B:eng-x'], ['B:eng-x']);
    const book = new PlacementBook();
    const after = book.mark();
    expect(viewableNow(rows[0], ranks, book, after)).toBeNull();
    expect(viewable(rows[0], ranks, book, after)).toBe(false);
    await book.ensureSheet(S, after, s.dispatch);
    expect(rows.map((entry) => viewableNow(entry, ranks, book, after))).toEqual([null, null, null, null]); // X not placed
    await book.ensure(X, after, s.dispatch);
    expect(rows.map((entry) => viewableNow(entry, ranks, book, after))).toEqual([true, true, true, true]);
    // a binding read before the mark is no binding of this reader's
    const later = book.mark();
    expect(viewableNow(rows[0], ranks, book, later)).toBeNull();
  });

  it('lets go of a binding once a record names its session under another app session, keeping it under its own', async () => {
    const s = spine([], { [X]: 'eng-x' }, { [S]: { app: X } });
    const ranks = member(['B:eng-x'], ['B:eng-x']);
    const book = new PlacementBook();
    const after = book.mark();
    await prepare(book, rows, after, s.dispatch);
    book.rebound(X, S);
    expect(viewableNow(rows[0], ranks, book, after)).toBe(true);
    book.rebound('app-other', S);
    expect(viewableNow(rows[0], ranks, book, after)).toBeNull();
  });

  // The high review's finding 2: an app session that names S as before is no proof its record's keeper did not change
  it('lets go of a binding once its record is announced kept by another session, though its app session names S as before', async () => {
    const s = spine([], { [X]: 'eng-x' }, { [S]: { app: X } });
    const ranks = member(['B:eng-x'], ['B:eng-x']);
    const book = new PlacementBook();
    const after = book.mark();
    await prepare(book, rows, after, s.dispatch);
    book.rebound(X, S);
    book.rekept(S, S); // announced, kept by S as before
    expect(viewableNow(rows[0], ranks, book, after)).toBe(true);
    book.rekept(S, K); // the record moved to K
    expect(viewableNow(rows[0], ranks, book, after)).toBeNull();
  });

  // The high review's finding 3: a record heard while a lookup is out may have moved what the spine answered
  it('installs no binding a record heard while its lookup was out may have moved: its keeper K named under another app session', async () => {
    for (const [app, installed] of [['app-new', false], [X, true]] as const) {
      let answer!: () => void;
      const dispatch = (async (_owner: string, name: string) =>
        name === 'sheet.session' ? new Promise((resolve) => (answer = () => resolve({ ok: true, value: { placement: { appSessionId: X }, keeper: K } }))) : { ok: true, value: null }) as unknown as Dispatch;
      const book = new PlacementBook();
      const after = book.mark();
      const looked = book.ensureSheet(S, after, dispatch);
      book.rebound(app, K); // K named under `app`, heard after the spine read the binding and before its answer is installed
      answer();
      await looked.catch(() => {});
      expect(book.sheet(S, after) !== undefined, app).toBe(installed);
    }
  });

  // The high review's finding 4: a placement history past HEARD_MAX is a failure, not an absent lane
  it('holds a reader whose mark predates a placement history’s overflow to it: lane B applies and fails, whatever its read found', async () => {
    const s = spine([], { [X]: 'eng-a' }, { [S]: { app: X } }); // X's record as read places a lane A engine: no lane B record
    const ranks = member([`A:${S}`, 'B:eng-denied'], [`A:${S}`]);
    const book = new PlacementBook();
    const after = book.mark();
    await prepare(book, rows, after, s.dispatch);
    expect(rows.map((entry) => viewableNow(entry, ranks, book, after))).toEqual([true, true, true, true]);
    book.heard(X, placed(X, 'eng-denied')); // a lane B record the member does not view
    expect(rows.map((entry) => viewableNow(entry, ranks, book, after))).toEqual([false, false, false, false]);
    for (let n = 0; n < HEARD_MAX; n++) book.heard(X, placed(X, `eng-${n}`));
    expect(rows.map((entry) => viewableNow(entry, ranks, book, after))).toEqual([false, false, false, false]);
  });

  // The high review's finding 9: no verdict before every lane B session a row is ranked on is placed
  it('says nothing of a row before every lane B session it ranks on is placed, though a lane A rule already fails', async () => {
    const s = spine([], { [X]: 'eng-x' }, { [S]: { app: X } });
    const ranks = member([`A:${S}`, 'B:eng-x'], ['B:eng-x']);
    const book = new PlacementBook();
    const after = book.mark();
    await book.ensureSheet(S, after, s.dispatch);
    expect(rows.map((entry) => viewableNow(entry, ranks, book, after))).toEqual([null, null, null, null]);
    await book.ensure(X, after, s.dispatch);
    expect(rows.map((entry) => viewableNow(entry, ranks, book, after))).toEqual([false, false, false, false]);
  });

  // The high review's finding 10: lookups coalesce as placement reads do
  it('looks a binding up once while a lookup is out, and once more for every later mark', async () => {
    const answers: Array<() => void> = [];
    let asked = 0;
    const dispatch = (async (_owner: string, name: string) => {
      if (name !== 'sheet.session') return { ok: true, value: null };
      asked++;
      return new Promise((resolve) => answers.push(() => resolve({ ok: true, value: { placement: { appSessionId: X } } })));
    }) as unknown as Dispatch;
    const book = new PlacementBook();
    const first = book.ensureSheet(S, book.mark(), dispatch);
    const later = [book.mark(), book.mark(), book.mark()].map((after) => book.ensureSheet(S, after, dispatch));
    expect(asked).toBe(1);
    answers.shift()!();
    await first;
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(asked).toBe(2);
    answers.shift()!();
    await Promise.all(later);
    expect(asked).toBe(2);
  });

  it('shows nobody a pair whose session is no sheet session’s, asking no binding; nor one no lane applies to; nor by ranks that can’t say where a lane applies', async () => {
    const s = spine([], { [X]: 'eng-x' }, { [S]: { app: X } });
    const odd = [row(1, 'A', 'question', { src: sheetSrc(PROJECT, 'not-a-session', 'q1', 'question'), engineSessionId: 'not-a-session' as never })];
    expect(await ranked(s, member(['A:not-a-session'], ['A:not-a-session']), odd)).toEqual([false]);
    expect(s.reads('sheet.session')).toBe(0);
    expect(await ranked(s, member([], [`A:${S}`, 'B:eng-x']))).toEqual([false, false, false, false]);
    expect(await ranked(s, member([`A:${S}`], [`A:${S}`], false))).toEqual([false, false, false, false]);
  });

  it('ranks every other entry by its own lane, as before', async () => {
    const s = spine([], { 'app-1': 'eng-1' }, {});
    const ranks = member([], ['B:eng-1', 'A:la-2'], false);
    const book = new PlacementBook();
    const after = book.mark();
    await prepare(book, [laneB(1, 'app-1'), laneA(2, 'la-2')], after, s.dispatch);
    expect(viewableNow(laneB(1, 'app-1'), { ...ranks, holds: (p) => p !== null && ['B:eng-1', 'A:la-2'].includes(key(p)) }, book, after)).toBe(true);
    expect(viewableNow(laneA(2, 'la-2'), { ...ranks, holds: (p) => p !== null && ['B:eng-1', 'A:la-2'].includes(key(p)) }, book, after)).toBe(true);
    expect(viewableNow(laneB(3, 'app-unread'), ranks, book, after)).toBeNull();
    expect(s.reads('sheet.session')).toBe(0);
  });

  it('passes a passed-by sheet row by its pair, so a page is read again once that pair is viewable', async () => {
    const entries = [row(1, 'A', 'question'), laneB(2, 'app-1')];
    const s = spine(entries, { [X]: 'eng-x', 'app-1': 'eng-1' }, { [S]: { app: X } });
    const book = new PlacementBook();
    const after = book.mark();
    const views = new Set(['B:eng-1']);
    const ranks: SessionRanks = { placed: (p) => ['B:eng-x', 'B:eng-1'].includes(key(p)), holds: (p) => views.has(key(p)), ownsMachine: () => false, holdsRight: () => false, current: () => true };
    const look = (entry: EntrySession) => viewableNow(entry, ranks, book, after);
    const r = await readViewable(s.dispatch, { project: PROJECT, limit: 200 }, look, (page) => prepare(book, page, after, s.dispatch));
    expect(r.kept.map((e) => e.id)).toEqual(['2']);
    expect(r.skipped).toEqual([{ lane: 'A', appSessionId: null, engineSessionId: S, sheet: S }]);
    expect(publish(r, 200, look, (e) => e)).not.toBeNull();
    views.add('B:eng-x');
    expect(publish(r, 200, look, (e) => e)).toBeNull();
  });
});
