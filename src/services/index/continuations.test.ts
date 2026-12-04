// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3, M2): the index's store of continuations.
// One record is re-pointed from an old engine session to its successor; nothing a continuation does removes a row.
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import { SessionRecordSchema, type SessionRecord } from '@shared/graph/session';
import type { Holder, TranscriptSummary } from '@shared/wire/store';
import { sessionIdFor, summary, tempDir } from '../../../test/support/index-fixture';
import { Index } from './index';

const X = sessionIdFor(0x940_001);
const Y = sessionIdFor(0x940_002);
const Z = sessionIdFor(0x940_003);
const N = sessionIdFor(0x940_004);
const F = sessionIdFor(0x940_005);
const ROOT = '00000000-0000-4000-8000-0000000000aa' as MessageUuid;
const OTHER_ROOT = '00000000-0000-4000-8000-0000000000bb' as MessageUuid;
const DRAFT = { doc: { type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'draft' }] }] }, attachments: [], updatedAt: '2026-12-01T10:00:00.000Z' };
const CUSTODY: Holder = { kind: 'background_job', pid: null, jobId: Y.slice(0, 8) };
const WORKER: Holder = { kind: 'background_job', pid: 77, jobId: Y.slice(0, 8) };

const at = (sessionId: SessionId, over: Partial<TranscriptSummary> = {}) =>
  summary({ sessionId, directory: '/nowhere/w', rootUuid: ROOT, birthtimeMs: 1_000, ...over });
// X's summary once its `continued-in` row naming `to` is its last word
const moved = (sessionId: SessionId, to: SessionId, over: Partial<TranscriptSummary> = {}) =>
  at(sessionId, { size: 500, continuedIn: to, continuedAt: 480, continuedThenWrote: false, ...over });

describe('the index continues a session on one record', () => {
  let dir: ReturnType<typeof tempDir>;
  let index: Index;
  let changes: [SessionRecord, string][];
  let bindings: { appSessionId: AppSessionId; sessionId: SessionId | null; runsAs: SessionId | null; earlier: SessionId[] }[];
  beforeEach(() => {
    dir = tempDir();
    index = new Index(join(dir.path, 'index.sqlite'));
    changes = [];
    bindings = [];
    index.sessions.onChange((record, cause) => changes.push([record, cause]));
    index.sessions.onBinding((change) => bindings.push(change));
  });
  afterEach(() => {
    index.close();
    dir.dispose();
  });

  const s = () => index.sessions;
  const raw = () => (index as unknown as { db: { get<T>(sql: string, ...params: string[]): T | null } }).db;
  const rowOf = (sessionId: SessionId) => s().upsertFromSummary(at(sessionId));
  const list = () => s().list({ includeArchived: true });

  describe('a row re-pointed to a successor with no transcript yet (phase 1)', () => {
    it('keeps the app id, names Y with its holder in one announcement, and binds the described transcript with runsAs', () => {
      const { record } = rowOf(X);
      s().setPinned(record.appId, true);
      changes = [];
      bindings = [];
      expect(s().continueSession(X, Y, 'registry', { holder: CUSTODY })).toEqual({ outcome: 'continued', appId: record.appId });
      const after = s().get(record.appId)!;
      expect(after).toMatchObject({ appId: record.appId, engineSessionId: Y, holder: CUSTODY, pinned: true, continuedFrom: [X] });
      expect(SessionRecordSchema.parse(after)).toEqual(after);
      expect(changes).toHaveLength(1);
      expect(changes[0][0]).toMatchObject({ engineSessionId: Y, holder: CUSTODY, continuedFrom: [X] });
      expect(changes[0][1]).toBe('facts');
      expect(bindings).toEqual([{ appSessionId: record.appId, sessionId: X, runsAs: Y, earlier: [] }]); // X's folder is the bound one
      expect(s().bindings()).toEqual([expect.objectContaining({ appSessionId: record.appId, sessionId: X, runsAs: Y })]);
      expect(s().describedSessionOf(record.appId)).toBe(X);
      expect(s().getByEngineId(X)?.appId).toBe(record.appId);
      expect(s().getByEngineId(Y)?.appId).toBe(record.appId);
      expect(s().summaryOf(record.appId)?.sessionId).toBe(X); // its transcript facts are X's
    });

    // the panel's scalpel-4#5: a file created empty, or bookkeeping alone, holds none of the history phase 2 rebinds to
    it('a successor\'s summary that holds no conversation row yet is ignored: the row keeps describing X, and its undo stands', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry', { holder: CUSTODY });
      bindings = [];
      const empty = at(Y, { size: 0, directory: null, hasMessages: false, firstRecordAt: null, lastRecordAt: null, firstPrompt: null, rootUuid: null, leafUuid: null });
      expect(s().applySummary(empty)).toEqual({ ignored: true });
      expect(s().describedSessionOf(record.appId)).toBe(X);
      expect(s().summaryOf(record.appId)?.sessionId).toBe(X);
      expect(bindings).toEqual([]); // the host keeps following X
      expect(s().withdrawContinuation(record.appId)).toMatchObject({ appId: record.appId, engineSessionId: X });
    });

    it('and the successor\'s first summary that holds one is phase 2', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry', { holder: CUSTODY });
      expect(s().applySummary(at(Y, { size: 0, hasMessages: false }))).toEqual({ ignored: true });
      expect('record' in s().applySummary(at(Y, { birthtimeMs: 2_000 }))).toBe(true);
      expect(s().describedSessionOf(record.appId)).toBe(Y);
    });

    it('a summary of X still updates the row', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry');
      expect('record' in s().applySummary(moved(X, Y, { size: 900, lastAssistantText: 'cost-state written' }))).toBe(true);
      expect(s().get(record.appId)).toMatchObject({ engineSessionId: Y });
      expect(s().summaryOf(record.appId)).toMatchObject({ sessionId: X, size: 900 });
      expect(list()).toHaveLength(1);
    });

    it('Y\'s first summary lands on the row (phase 2): Y\'s facts, the binding moves to Y, X\'s last summary kept in its entry', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry');
      bindings = [];
      const result = s().upsertFromSummary(at(Y, { size: 2_000 }));
      expect(result).toMatchObject({ record: { appId: record.appId, engineSessionId: Y, continuedFrom: [X] }, created: false });
      expect(s().summaryOf(record.appId)).toMatchObject({ sessionId: Y, size: 2_000 });
      expect(s().describedSessionOf(record.appId)).toBe(Y);
      expect(bindings).toEqual([{ appSessionId: record.appId, sessionId: Y, runsAs: null, earlier: [X] }]); // M3: X's folder read after Y's
      expect(s().continuation(X, Y)).toMatchObject({ state: 'joined', appId: record.appId, summary: { sessionId: X } });
      expect(list()).toHaveLength(1);
    });

    it('after phase 2 a summary of X that has not diverged is ignored, and kept in its entry', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(at(Y));
      changes = [];
      expect(s().applySummary(moved(X, Y, { size: 999 }))).toEqual({ ignored: true });
      expect(changes).toEqual([]);
      expect(s().summaryOf(record.appId)?.sessionId).toBe(Y);
      expect(s().continuation(X, Y)?.summary?.size).toBe(999);
    });

    it('withdrawContinuation names the described session again, deletes the entry and takes the holder given', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry', { holder: CUSTODY });
      bindings = [];
      expect(s().withdrawContinuation(record.appId, { kind: 'none' })).toMatchObject({ appId: record.appId, engineSessionId: X, holder: { kind: 'none' } });
      expect(s().get(record.appId)!.continuedFrom).toBeUndefined();
      expect(s().continuation(X, Y)).toBeNull();
      expect(bindings).toEqual([{ appSessionId: record.appId, sessionId: X, runsAs: null, earlier: [] }]);
      expect(s().withdrawContinuation(record.appId)).toBeNull(); // a row that describes its own engine session
    });
  });

  describe('§3\'s first table', () => {
    it('R(X) none, T(Y) a row: the edge is recorded against T(Y), X never becomes a row, and X\'s chain facts join the row', () => {
      const { record } = s().upsertFromSummary(at(Y, { birthtimeMs: 5_000, firstPrompt: null }));
      changes = [];
      expect(s().continueSession(X, Y, 'transcript', { summary: moved(X, Y, { birthtimeMs: 1_000, firstPrompt: 'how it began' }) })).toEqual({ outcome: 'recorded', appId: record.appId });
      expect(list()).toHaveLength(1);
      expect(s().get(record.appId)).toMatchObject({ engineSessionId: Y, continuedFrom: [X], title: { text: 'how it began' } });
      expect(s().getByEngineId(X)?.appId).toBe(record.appId);
      expect(changes.map(([r, cause]) => [r.appId, cause])).toEqual([[record.appId, 'facts']]);
      // X's summary is now ignored, never a row
      expect(s().applySummary(moved(X, Y))).toEqual({ ignored: true });
      expect(list()).toHaveLength(1);
    });

    it('a row at both ends: nothing is joined, nothing recorded, both rows stay', () => {
      const x = rowOf(X).record;
      const y = rowOf(Y).record;
      expect(s().continueSession(X, Y, 'transcript')).toEqual({ outcome: 'kept-two', appId: null });
      expect(s().continuation(X, Y)).toBeNull();
      expect(list().map((r) => r.appId).sort()).toEqual([x.appId, y.appId].sort());
    });

    it('no row at either end: nothing', () => {
      expect(s().continueSession(X, Y, 'transcript')).toEqual({ outcome: 'none', appId: null });
      expect(s().continuation(X, Y)).toBeNull();
    });

    // The third line written out for the four cases (§3's second table): both rows stay, each with its app id and state.
    it.each([
      ['untouched', 'untouched'],
      ['carries the owner\'s state', 'untouched'],
      ['untouched', 'carries the owner\'s state'],
      ['carries the owner\'s state', 'carries the owner\'s state'],
    ])('X\'s row %s, Y\'s row %s: two rows, nothing removed', (xState, yState) => {
      const x = rowOf(X).record;
      const y = rowOf(Y).record;
      const own = (appId: AppSessionId) => {
        s().setPinned(appId, true);
        s().update(appId, { title: { text: 'mine', source: 'user' } });
        index.drafts.set(appId, DRAFT);
      };
      if (xState !== 'untouched') own(x.appId);
      if (yState !== 'untouched') own(y.appId);
      const before = list();
      changes = [];
      expect(s().continueSession(X, Y, 'registry', { holder: WORKER }).outcome).toBe('kept-two');
      expect(changes.filter(([, cause]) => cause === 'removed')).toEqual([]);
      expect(list()).toEqual(before);
    });
  });

  describe('the guards', () => {
    it('an edge already recorded, joined or apart, is nothing', () => {
      rowOf(X);
      s().continueSession(X, Y, 'registry');
      expect(s().continueSession(X, Y, 'transcript').outcome).toBe('none');
      s().setApart(X, Y, null);
      expect(s().continueSession(X, Y, 'registry').outcome).toBe('none');
    });

    it('X joined to another successor is nothing here (the source checks the divergence first)', () => {
      rowOf(X);
      s().continueSession(X, Y, 'registry');
      expect(s().continueSession(X, Z, 'registry').outcome).toBe('none');
    });

    it('a row MAWS itself holds is never re-pointed, and nothing is recorded', () => {
      const { record } = rowOf(X);
      s().applyEngineStatus(record.appId, { holder: { kind: 'self' } });
      expect(s().continueSession(X, Y, 'registry').outcome).toBe('none');
      expect(s().get(record.appId)!.engineSessionId).toBe(X);
      expect(s().continuation(X, Y)).toBeNull();
    });

    it('X equal to Y is nothing', () => {
      rowOf(X);
      expect(s().continueSession(X, X, 'registry').outcome).toBe('none');
    });
  });

  describe('chains and edges', () => {
    it('a successor already joined to a later row takes the earlier id too (T(Y)), in chain order', () => {
      const z = rowOf(Z).record;
      expect(s().continueSession(Y, Z, 'transcript', { summary: moved(Y, Z) }).outcome).toBe('recorded');
      expect(s().continueSession(X, Y, 'transcript', { summary: moved(X, Y) })).toEqual({ outcome: 'recorded', appId: z.appId });
      expect(s().get(z.appId)!.continuedFrom).toEqual([X, Y]);
      expect(list()).toHaveLength(1);
    });

    it('a second move re-points the same row again; continuedFrom orders an id before its successor', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(at(Y));
      s().continueSession(Y, Z, 'registry');
      expect(s().get(record.appId)).toMatchObject({ engineSessionId: Z, continuedFrom: [X, Y] });
      expect(s().list({ includeArchived: true })[0].continuedFrom).toEqual([X, Y]); // one read per listing gives the same
    });

    it('X → Y, X set apart, then X → Z: Y\'s row has no continuedFrom, X\'s row is re-pointed to Z with [X]; X → Y again is nothing', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(at(Y));
      const own = s().setApart(X, Y, moved(X, Y, { continuedThenWrote: true, size: 800 }))!;
      expect(own.appId).not.toBe(record.appId);
      expect(own).toMatchObject({ engineSessionId: X });
      expect(s().get(record.appId)!.continuedFrom).toBeUndefined();
      expect(s().getByEngineId(X)?.appId).toBe(own.appId);
      expect(s().continueSession(X, Z, 'registry').outcome).toBe('continued');
      expect(s().get(own.appId)).toMatchObject({ engineSessionId: Z, continuedFrom: [X] });
      expect(s().get(record.appId)).toMatchObject({ engineSessionId: Y });
      expect(s().continueSession(X, Y, 'transcript').outcome).toBe('none');
    });

    it('setApart in phase 1 leaves the row naming X, with the edge apart', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry', { holder: CUSTODY });
      expect(s().setApart(X, Y, null)).toMatchObject({ appId: record.appId, engineSessionId: X });
      expect(s().continuation(X, Y)).toMatchObject({ state: 'apart' });
      expect(s().get(record.appId)!.continuedFrom).toBeUndefined();
      expect(list()).toHaveLength(1);
    });

    // The question sheet's C8 (N2): the launch asks whether a session ever went on in another, whatever it wrote since
    it('answers an edge from X joined, and still once it is set apart, where the joined read answers none; none for a session with no edge', () => {
      rowOf(X);
      s().continueSession(X, Y, 'registry', { holder: CUSTODY });
      expect(s().anyContinuationFrom(X)).toMatchObject({ from: X, to: Y, state: 'joined' });
      s().setApart(X, Y, moved(X, Y, { continuedThenWrote: true, size: 800 }));
      expect(s().continuationFrom(X)).toBeNull();
      expect(s().anyContinuationFrom(X)).toMatchObject({ from: X, to: Y, state: 'apart' });
      expect(s().anyContinuationFrom(N)).toBeNull();
    });

    it('setApart of an edge never recorded records it apart and leaves X\'s row as it is', () => {
      const { record } = rowOf(X);
      expect(s().setApart(X, Y, null)?.appId).toBe(record.appId);
      expect(s().continuation(X, Y)).toMatchObject({ state: 'apart' });
      expect(s().get(record.appId)!.engineSessionId).toBe(X);
    });

    it('a split takes only the id that split: X stays with the row naming Z', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(moved(Y, Z));
      s().continueSession(Y, Z, 'registry');
      s().upsertFromSummary(at(Z));
      const yRow = s().setApart(Y, Z, moved(Y, Z, { continuedThenWrote: true }))!;
      expect(s().get(record.appId)).toMatchObject({ engineSessionId: Z, continuedFrom: [X] });
      expect(yRow.continuedFrom).toBeUndefined();
      expect(s().getByEngineId(X)?.appId).toBe(record.appId);
      expect(s().getByEngineId(Y)?.appId).toBe(yRow.appId);
      expect(s().getByEngineId(Z)?.appId).toBe(record.appId);
    });
  });

  describe('what a continued row keeps', () => {
    it('the first prompt and an engine title the successor does not carry survive phase 2', () => {
      const { record } = s().upsertFromSummary(at(X, { firstPrompt: 'how it began', aiTitle: 'A generated title' }));
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(at(Y, { firstPrompt: null, aiTitle: null }));
      expect(s().get(record.appId)!.title).toEqual({ text: 'A generated title', source: 'generated' });
      s().update(record.appId, { title: null });
      expect(raw().get<{ first_prompt: string }>('SELECT first_prompt FROM sessions WHERE app_id = ?', record.appId)!.first_prompt).toBe('how it began');
    });

    it('the family: a fork of X born before the move stays the continued row\'s fork, and the row keeps X\'s birth time', () => {
      const { record } = s().upsertFromSummary(at(X, { birthtimeMs: 1_000 }));
      const fork = (s().upsertFromSummary(at(F, { birthtimeMs: 2_000 }))).record;
      expect(s().get(fork.appId)!.lineage).toMatchObject({ kind: 'fork', parentAppSessionId: record.appId });
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(at(Y, { birthtimeMs: 9_000, rootUuid: null }));
      expect(s().get(record.appId)!.lineage).toBeNull();
      expect(s().get(fork.appId)!.lineage).toMatchObject({ kind: 'fork', parentAppSessionId: record.appId });
      expect(raw().get<{ b: number; r: string }>('SELECT transcript_birthtime_ms AS b, root_uuid AS r FROM sessions WHERE app_id = ?', record.appId)).toEqual({ b: 1_000, r: ROOT });
    });

    it('roots that differ keep the two apart: the row holds Y, X is a row of its own, and the edge is apart', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(at(Y, { rootUuid: OTHER_ROOT }));
      expect(s().get(record.appId)).toMatchObject({ engineSessionId: Y });
      expect(s().get(record.appId)!.continuedFrom).toBeUndefined();
      expect(s().continuation(X, Y)).toMatchObject({ state: 'apart' });
      const x = s().getByEngineId(X)!;
      expect(x.appId).not.toBe(record.appId);
      expect(s().summaryOf(x.appId)?.sessionId).toBe(X);
      // a later summary of X updates X's own row, and joins nothing again
      expect(s().upsertFromSummary(moved(X, Y, { size: 700 }))).toMatchObject({ record: { appId: x.appId } });
    });

    it('roots that differ when X would join T(Y): X is a row of its own and the edge apart', () => {
      const y = rowOf(Y).record;
      expect(s().continueSession(X, Y, 'transcript', { summary: moved(X, Y, { rootUuid: OTHER_ROOT }) }).outcome).toBe('apart');
      expect(s().getByEngineId(X)?.appId).not.toBe(y.appId);
      expect(list()).toHaveLength(2);
    });
  });

  // M3 (§4, `earlier`): the binding carries the chain's older ids, whose folders hold what the successor's does not, and a
  // change of the chain alone is announced as a change of the binding.
  describe('the binding\'s chain', () => {
    const bindingOf = (appId: AppSessionId) => s().bindings().find((binding) => binding.appSessionId === appId);
    const last = (appId: AppSessionId) => bindings.filter((binding) => binding.appSessionId === appId).at(-1);

    it('a second move: the binding names the described transcript, runs as Z, and reads X\'s folder after Y\'s', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(at(Y));
      s().continueSession(Y, Z, 'registry');
      expect(last(record.appId)).toEqual({ appSessionId: record.appId, sessionId: Y, runsAs: Z, earlier: [X] });
      expect(bindingOf(record.appId)).toMatchObject({ sessionId: Y, runsAs: Z, earlier: [X] });
      s().upsertFromSummary(at(Z));
      expect(last(record.appId)).toEqual({ appSessionId: record.appId, sessionId: Z, runsAs: null, earlier: [X, Y] });
    });

    it('an edge recorded against T(Y) changes only the chain: announced as a binding', () => {
      const { record } = rowOf(Y);
      bindings = [];
      s().continueSession(X, Y, 'transcript', { summary: moved(X, Y) });
      expect(bindings).toEqual([{ appSessionId: record.appId, sessionId: Y, runsAs: null, earlier: [X] }]);
      expect(bindingOf(record.appId)).toMatchObject({ sessionId: Y, earlier: [X] });
    });

    it('a split in the middle: the row naming Z keeps X alone, announced', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(moved(Y, Z));
      s().continueSession(Y, Z, 'registry');
      s().upsertFromSummary(at(Z));
      bindings = [];
      const yRow = s().setApart(Y, Z, moved(Y, Z, { continuedThenWrote: true }))!;
      expect(last(record.appId)).toEqual({ appSessionId: record.appId, sessionId: Z, runsAs: null, earlier: [X] });
      expect(bindingOf(yRow.appId)).toMatchObject({ sessionId: Y, earlier: [] });
    });

    it('a /clear: the history row holding Y is bound with X earlier, the row that went on with none', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(at(Y));
      s().bindEngineId(record.appId, N);
      const history = s().getByEngineId(Y)!;
      expect(last(history.appId)).toEqual({ appSessionId: history.appId, sessionId: Y, runsAs: null, earlier: [X] });
      expect(last(record.appId)).toEqual({ appSessionId: record.appId, sessionId: N, runsAs: null, earlier: [] });
    });
  });

  describe('a /clear after a continuation', () => {
    it('moves the entries to the history row that holds Y', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(at(Y));
      s().bindEngineId(record.appId, N);
      const history = s().getByEngineId(Y)!;
      expect(history.appId).not.toBe(record.appId);
      expect(history.continuedFrom).toEqual([X]);
      expect(s().getByEngineId(X)?.appId).toBe(history.appId);
      expect(s().get(record.appId)!.continuedFrom).toBeUndefined();
      expect(s().get(record.appId)!.engineSessionId).toBe(N);
    });

    it('and the conversation\'s facts with them: the history row keeps X\'s birth time, root, first prompt and titles, and a fork born between X and Y stays its fork', () => {
      const { record } = s().upsertFromSummary(at(X, { birthtimeMs: 1_000, firstPrompt: 'how it began', aiTitle: 'A generated title' }));
      const fork = s().upsertFromSummary(at(F, { birthtimeMs: 2_000 })).record;
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(at(Y, { birthtimeMs: 9_000, rootUuid: null, firstPrompt: null, aiTitle: null }));
      s().bindEngineId(record.appId, N);
      const history = s().getByEngineId(Y)!;
      expect(raw().get('SELECT transcript_birthtime_ms AS b, root_uuid AS r, first_prompt AS p FROM sessions WHERE app_id = ?', history.appId)).toEqual({ b: 1_000, r: ROOT, p: 'how it began' });
      expect(history.title).toEqual({ text: 'A generated title', source: 'generated' });
      expect(history.lineage).toBeNull();
      expect(s().get(fork.appId)!.lineage).toMatchObject({ kind: 'fork', parentAppSessionId: history.appId });
    });
  });

  describe('deletion', () => {
    it('leaves a tombstone: the old transcript makes no row and resolves to nothing; it goes with its file', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(at(Y));
      s().remove(record.appId);
      expect(s().continuation(X, Y)).toMatchObject({ state: 'joined', appId: null });
      expect(s().applySummary(moved(X, Y))).toEqual({ ignored: true });
      expect(s().getByEngineId(X)).toBeNull();
      expect(list()).toEqual([]);
      s().markTranscriptRemoved(X);
      expect(s().continuation(X, Y)).toBeNull();
      expect('record' in s().applySummary(moved(X, Y))).toBe(true); // a file back on disk with no tombstone: a row
    });

    it('a tombstoned transcript that diverged becomes a row', () => {
      const { record } = rowOf(X);
      s().continueSession(X, Y, 'registry');
      s().upsertFromSummary(at(Y));
      s().remove(record.appId);
      const own = s().setApart(X, Y, moved(X, Y, { continuedThenWrote: true }))!;
      expect(own).toMatchObject({ engineSessionId: X });
      expect(list()).toHaveLength(1);
    });
  });

  describe('the index\'s reads', () => {
    it('reads back the facts that wait: a stored summary that continues with nothing after it and no entry for its edge', () => {
      s().upsertFromSummary(moved(X, Y));
      s().upsertFromSummary(moved(Z, N, { continuedThenWrote: true }));
      expect(s().pendingFacts()).toEqual([{ from: X, to: Y, seamAt: 480, clearTo: 500, summary: expect.objectContaining({ sessionId: X }) }]);
      s().continueSession(X, Y, 'registry');
      expect(s().pendingFacts()).toEqual([]);
    });

    it('sets the stored mtime of every engine row an older build wrote to -1 once per index, so the next scan reads each transcript again', () => {
      const mtimeOf = (appId: AppSessionId) => index.sessions.bindings().find((b) => b.appSessionId === appId)?.mtimeMs;
      const reopen = () => {
        index.close();
        index = new Index(join(dir.path, 'index.sqlite'));
      };
      const { record } = rowOf(X);
      expect(mtimeOf(record.appId), 'a row this build wrote keeps its stat').toBe(1_000);
      reopen();
      expect(mtimeOf(record.appId), 'and is not marked at the next open').toBe(1_000);
      // the file as a build before this one left it: no mark of the rescan
      (index as unknown as { db: { run(sql: string): void } }).db.run("DELETE FROM index_meta WHERE key = 'continuationRescan'");
      reopen();
      expect(mtimeOf(record.appId)).toBe(-1);
      index.sessions.upsertFromSummary(at(X, { mtimeMs: 5_000 }));
      reopen();
      expect(mtimeOf(record.appId), 'once').toBe(5_000);
    });

    it('the search reads a phase-1 row by its described transcript', () => {
      const { record } = rowOf(X);
      const stored = s().summaryOf(record.appId)!;
      index.sessionSearch.replace(record.appId, X, stored.size, stored.mtimeMs, 'the words of X');
      s().continueSession(X, Y, 'registry');
      expect(index.sessionSearch.indexing()).toBe(false);
      expect(index.sessionSearch.search('words').map((h) => h.appSessionId)).toEqual([record.appId]);
    });
  });
});
