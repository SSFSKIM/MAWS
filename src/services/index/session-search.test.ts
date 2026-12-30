import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import type { SessionId } from '@shared/graph/ids';
import { Index } from './index';
import { summary, tempDir } from '../../../test/support/index-fixture';
let dir: ReturnType<typeof tempDir>;
let index: Index;
beforeEach(() => { dir = tempDir(); index = new Index(join(dir.path, 'index.sqlite')); });
afterEach(() => { index.close(); dir.dispose(); });
describe('conversation search', () => {
  // P5 O7 M6: a remote member's search names the sessions it views, so 50 title hits of other sessions can't spend the
  // limit before a viewed session's transcript match.
  it('searches only the named sessions, before the limit, in titles and transcripts alike', () => {
    const shared = index.sessions.upsertFromSummary(summary({ customTitle: 'Shared notes' })).record;
    index.sessionSearch.replace(shared.appId, shared.engineSessionId!, 100, 1000, 'a needle inside the shared conversation');
    const titled = index.sessions.upsertFromSummary(summary({ customTitle: 'needle in a viewed title' })).record;
    const others = Array.from({ length: 50 }, (_, n) => index.sessions.upsertFromSummary(summary({ customTitle: `needle private ${n}` })).record);
    expect(index.sessionSearch.search('needle').map((hit) => hit.appSessionId)).not.toContain(shared.appId);
    const named = index.sessionSearch.search('needle', undefined, [shared.appId, titled.appId]);
    expect(named.map((hit) => hit.appSessionId)).toEqual([titled.appId, shared.appId]);
    expect(named[1].snippet).toContain('needle inside the shared conversation');
    expect(index.sessionSearch.search('needle', undefined, [])).toEqual([]);
    // A short query takes the substring path: the same restriction.
    expect(index.sessionSearch.search('ne', undefined, [shared.appId]).map((hit) => hit.appSessionId)).toEqual([shared.appId]);
    expect(others).toHaveLength(50);
  });

  // RW10 X8: what may be searched is said by whose words it is, so what else a session's record holds takes no place
  it('searches of each session only the words it is allowed to, before the limit, and says whose a title is only where that is known', () => {
    const [E1, E2] = ['5eed0000-0000-4000-8000-0000000000e1', '5eed0000-0000-4000-8000-0000000000e2'] as SessionId[];
    const { appId } = index.sessions.upsertFromSummary(summary({ sessionId: E1, customTitle: 'needle in its first name' })).record;
    index.sessionSearch.replace(appId, E1, 100, 1000, 'the first conversation says needle');
    const within = (session: SessionId | null, query = 'needle') => index.sessionSearch.search(query, undefined, undefined, [{ app: appId, session }]);
    expect(within(E1)).toEqual([{ appSessionId: appId, snippet: null, sessionId: E1 }]);
    expect(within(E1, 'conversation says')[0]!.sessionId).toBe(E1);
    index.sessions.continueSession(E1, E2, 'registry');
    expect([within(E2), within(E2, 'conversation says')]).toEqual([[], []]);
    // the next one's text could not be read: the text held is still the first's, and is let go rather than called the next one's
    index.sessions.upsertFromSummary(summary({ sessionId: E2, customTitle: null, aiTitle: null, firstPrompt: null }));
    index.sessionSearch.fail(appId, E2, 100, 1000);
    expect([within(E2, 'conversation says'), index.sessionSearch.search('conversation says')]).toEqual([[], []]);
    // it gave no name, so the first's stands, which is nobody's in particular
    expect([within(E2), within(null)]).toEqual([[], [{ appSessionId: appId, snippet: null, sessionId: null }]]);
    index.sessions.upsertFromSummary(summary({ sessionId: E2, customTitle: 'needle again', size: 200 }));
    expect(within(E2)).toEqual([{ appSessionId: appId, snippet: null, sessionId: E2 }]);
  });

  it('uses the list and ended reader’s first-prompt cut when the conversation has no title', () => {
    const s = summary({ firstPrompt: 'Read the logbook and highlight any anomalies found before last week', customTitle: null, aiTitle: null });
    const record = index.sessions.upsertFromSummary(s).record;
    index.sessionSearch.replace(record.appId, s.sessionId, s.size, s.mtimeMs, 'text with needle', true, null, [[0, 'original']]);
    const [hit] = index.sessionSearch.search('needle', undefined, undefined, [{ app: record.appId, session: s.sessionId }], true);
    expect(index.sessionSearch.describe(hit!, 'needle').title).toBe(record.title.text);
  });

  it('never gives a title the message id of its predecessor or a superseded text', () => {
    const first = summary({ customTitle: 'It was here' });
    const next = summary({ customTitle: 'Lighthouse', size: 230 });
    const { appId } = index.sessions.upsertFromSummary(first).record;
    index.sessionSearch.replace(appId, first.sessionId, first.size, first.mtimeMs, 'old', true, null, [[0, 'private']]);
    index.sessions.continueSession(first.sessionId, next.sessionId, 'registry');
    index.sessions.upsertFromSummary(next);
    const name = () => {
      const hit = index.sessionSearch.search('Lighthouse', undefined, undefined, [{ app: appId, session: next.sessionId }], true)[0]!;
      return index.sessionSearch.describe(hit, 'Lighthouse');
    };
    expect(name().place).toBeUndefined();
    index.sessionSearch.replace(appId, next.sessionId, next.size - 1, next.mtimeMs, 'stale', true, null, [[0, 'stale']]);
    expect(name().place).toBeUndefined();
    index.sessionSearch.replace(appId, next.sessionId, next.size, next.mtimeMs, 'new', true, null, [[0, 'current']]);
    expect(name().place).toEqual({ conversation: next.sessionId, message: 'current' });
  });

  it('goes on not knowing whose a title is once the two sessions are apart, and lets one it doesn’t say take no text with it', () => {
    const [E1, E2] = ['5eed0000-0000-4000-8000-0000000000e3', '5eed0000-0000-4000-8000-0000000000e4'] as SessionId[];
    const { appId } = index.sessions.upsertFromSummary(summary({ sessionId: E1, customTitle: 'needle in its first name' })).record;
    expect(index.sessions.onlySession(appId)).toBe(E1);
    index.sessions.continueSession(E1, E2, 'registry');
    index.sessions.upsertFromSummary(summary({ sessionId: E2, customTitle: null, aiTitle: null, firstPrompt: null }));
    const within = (session: SessionId | null) => index.sessionSearch.search('needle', undefined, undefined, [{ app: appId, session }]);
    index['db'].run("UPDATE session_continuations SET state = 'apart', app_id = NULL"); // the first one runs again by itself
    expect(index.sessions.onlySession(appId)).toBeNull();
    expect(within(E2)).toEqual([]);
    index.sessionSearch.replace(appId, E2, 100, 1000, 'the second one says needle too');
    expect(within(E2)).toEqual([{ appSessionId: appId, snippet: expect.stringContaining('needle too') as string, sessionId: E2 }]);
    expect(index.sessionSearch.search('needle')).toEqual([{ appSessionId: appId, snippet: null, sessionId: null }]);
  });

  it('keeps the words of a session that has had no other while a read of it fails, for both ways to ask', () => {
    const only = '5eed0000-0000-4000-8000-0000000000e5' as SessionId;
    const { appId } = index.sessions.upsertFromSummary(summary({ sessionId: only, customTitle: 'Plans' })).record;
    index.sessionSearch.replace(appId, only, 100, 1000, 'a needle');
    index.sessionSearch.fail(appId, only, 200, 2000);
    const hit = [{ appSessionId: appId, snippet: 'a needle', sessionId: only }];
    expect([index.sessionSearch.search('needle'), index.sessionSearch.search('needle', undefined, undefined, [{ app: appId, session: only }])]).toEqual([hit, hit]);
  });

  it('searches only the displayed override text, not its JSON keys or source', () => {
    const record = index.sessions.upsertFromSummary(summary({ customTitle: 'Old title' })).record;
    index.sessions.update(record.appId, { title: { text: 'Release notes', source: 'user' } });
    expect(index.sessionSearch.search('Release').map((hit) => hit.appSessionId)).toEqual([record.appId]);
    for (const query of ['text', 'source', 'user', 'Old title']) expect(index.sessionSearch.search(query)).toEqual([]);
    index.sessionSearch.replace(record.appId, record.engineSessionId!, 100, 1000, 'The source is in the repository');
    expect(index.sessionSearch.search('source')[0].snippet).toContain('source is in the repository');
  });

  it('searches across chunk boundaries, deduplicates sessions, and distinguishes terminal failure from indexing', () => {
    const transcript = summary();
    const record = index.sessions.upsertFromSummary(transcript).record;
    index.sessionSearch.replace(record.appId, transcript.sessionId, transcript.size, transcript.mtimeMs, 'A needle cross-', false);
    index.sessionSearch.append(record.appId, transcript.sessionId, 'boundary needle in the last page', true);
    expect(index.sessionSearch.search('needle')).toHaveLength(1);
    expect(index.sessionSearch.search('cross-boundary')[0].snippet).toContain('cross-boundary');
    expect(index.sessionSearch.indexing()).toBe(false);
    expect(index.sessionSearch.incomplete()).toBe(false);
    index.sessionSearch.fail(record.appId, transcript.sessionId, transcript.size, transcript.mtimeMs);
    expect(index.sessionSearch.current(record.appId, transcript.sessionId, transcript.size, transcript.mtimeMs)).toBe(false);
    expect(index.sessionSearch.indexing()).toBe(false);
    expect(index.sessionSearch.incomplete()).toBe(true);
    index.sessionSearch.retryFailures();
    expect(index.sessionSearch.indexing()).toBe(true);
    expect(index.sessionSearch.incomplete()).toBe(false);
  });

  it('extends a ready text only from its stored checkpoint, and never resumes a pass cut short', () => {
    const transcript = summary();
    const record = index.sessions.upsertFromSummary(transcript).record;
    const { appId } = record;
    const checkpoint = (offset: number) => ({ offset, ino: '1', head: 'h', started: true });
    expect(index.sessionSearch.resume(appId, transcript.sessionId)).toBeNull();
    index.sessionSearch.replace(appId, transcript.sessionId, 100, 1000, 'First needle-a', true, checkpoint(100));
    expect(index.sessionSearch.resume(appId, transcript.sessionId)).toEqual(checkpoint(100));
    // A checkpoint other than the stored one is refused and changes nothing.
    expect(index.sessionSearch.extend(appId, transcript.sessionId, 150, 1500, 90, '\nnever', true, checkpoint(150))).toBe(false);
    expect(index.sessionSearch.search('never')).toEqual([]);
    expect(index.sessionSearch.current(appId, transcript.sessionId, 100, 1000)).toBe(true);
    // A two-page extension: the checkpoint is gone while it is part-appended, back with the last page.
    expect(index.sessionSearch.extend(appId, transcript.sessionId, 150, 1500, 100, '\nsecond needle-', false)).toBe(true);
    expect(index.sessionSearch.resume(appId, transcript.sessionId)).toBeNull();
    expect(index.sessionSearch.current(appId, transcript.sessionId, 150, 1500)).toBe(false);
    index.sessionSearch.append(appId, transcript.sessionId, 'b done', true, checkpoint(150));
    expect(index.sessionSearch.resume(appId, transcript.sessionId)).toEqual(checkpoint(150));
    expect(index.sessionSearch.current(appId, transcript.sessionId, 150, 1500)).toBe(true);
    expect(index.sessionSearch.search('needle-a')).toHaveLength(1);
    expect(index.sessionSearch.search('needle-b')).toHaveLength(1); // across the page edge
    // A full pass, or a failed one, leaves no checkpoint to resume.
    index.sessionSearch.replace(appId, transcript.sessionId, 200, 2000, 'Again', false, checkpoint(200));
    expect(index.sessionSearch.resume(appId, transcript.sessionId)).toBeNull();
    index.sessionSearch.append(appId, transcript.sessionId, '', true, null);
    expect(index.sessionSearch.resume(appId, transcript.sessionId)).toBeNull();
  });

  it('ranks titles before text, updates snippets, searches literals and forgets deleted sessions', () => {
    const first = index.sessions.upsertFromSummary(summary({ customTitle: 'Deployment notes' })).record;
    const second = index.sessions.upsertFromSummary(summary({ customTitle: 'needle in title' })).record;
    index.sessionSearch.replace(first.appId, first.engineSessionId!, 100, 1000, 'We found the needle in the build. 회의에서 논의한 내용');
    index.sessionSearch.replace(second.appId, second.engineSessionId!, 100, 1000, 'Something else');
    expect(index.sessionSearch.search('needle').map((r) => r.appSessionId)).toEqual([second.appId, first.appId]);
    expect(index.sessionSearch.search('needle')[1].snippet).toContain('needle in the build');
    expect(index.sessionSearch.search('회의')[0].appSessionId).toBe(first.appId);
    expect(index.sessionSearch.search('" OR "')).toEqual([]);
    index.sessionSearch.replace(first.appId, first.engineSessionId!, 200, 2000, 'Different words');
    expect(index.sessionSearch.search('needle')).toHaveLength(1);
    index.sessions.update(second.appId, { archived: true });
    expect(index.sessionSearch.search('needle')).toEqual([]);
  });
});

it('lands on the very occurrence it quotes through a page edge, an extension, and a title match, across a restart', () => {
  const s = summary({ customTitle: 'Needle' });
  const { appId } = index.sessions.upsertFromSummary(s).record;
  index.sessionSearch.replace(appId, s.sessionId, 100, 1000, 'a'.repeat(1040) + '\nNeed', true, { offset: 100, ino: '1', head: 'h', started: true }, [[0, 'before'], [1040, 'right', 2]]);
  index.sessionSearch.extend(appId, s.sessionId, 200, 2000, 100, 'Le here\nnot this one', true, null, [[0, 'right', 2], [7, 'after']]);
  index.close();
  index = new Index(join(dir.path, 'index.sqlite'));
  const search = (q: string) => index.sessionSearch.search(q, undefined, undefined, undefined, true);
  expect(search('needle')).toMatchObject([{ appSessionId: appId, snippet: expect.stringContaining('NeedLe here'), place: { conversation: s.sessionId, message: 'right', block: 2, words: 'NeedLe' } }]);
  expect(search('is')).toMatchObject([{ place: { message: 'after', words: 'is' } }]);
  expect(search('aaa')).toMatchObject([{ place: { message: 'before' } }]);
  expect(index.sessionSearch.search('needle')).toEqual([{ appSessionId: appId, sessionId: s.sessionId, snippet: null }]);
});

it('does not report pending or failed indexing outside the reader’s view', () => {
  const s = summary();
  const { appId } = index.sessions.upsertFromSummary(s).record;
  expect(index.sessionSearch.indexing([])).toBe(false);
  expect(index.sessionSearch.indexing([{ app: appId, session: s.sessionId }])).toBe(true);
  index.sessionSearch.fail(appId, s.sessionId, s.size, s.mtimeMs);
  expect(index.sessionSearch.incomplete([{ app: appId, session: null }])).toBe(false);
  expect(index.sessionSearch.incomplete([{ app: appId, session: s.sessionId }])).toBe(true);
});

it('finds punctuation literally and marks only that occurrence', () => {
  const s = summary();
  const { appId } = index.sessions.upsertFromSummary(s).record;
  index.sessionSearch.replace(appId, s.sessionId, 100, 1000, 'axb\na.b', true, null, [[0, 'wrong'], [3, 'right']]);
  expect(index.sessionSearch.search('a.b', undefined, undefined, undefined, true)).toMatchObject([{ place: { message: 'right', words: 'a.b' } }]);
});

it('keeps an FTS hit even when the literal occurrence cannot be located', () => {
  const s = summary();
  const { appId } = index.sessions.upsertFromSummary(s).record;
  // SQLite reads this noncharacter as U+FFFD when tokenizing, but not when returning the body.
  index.sessionSearch.replace(appId, s.sessionId, 100, 1000, 'ab\ufffe', true, null, [[0, 'not-a-literal']]);
  expect(index.sessionSearch.search('ab\ufffd')).toHaveLength(1);
  expect(index.sessionSearch.search('ab\ufffd', undefined, undefined, undefined, true)).toEqual([
    { appSessionId: appId, sessionId: s.sessionId, snippet: null },
  ]);
});
