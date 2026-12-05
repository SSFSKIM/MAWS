// The task board's named text (the Task Board's B7c, MAWS issue 1055, the seam agreed with ux-wave): for a session S, the
// bodies of the tasks S asked and S's own comments on any task, open or closed, each with S's working folder for a
// relative link's base, as the board's own record says who wrote them, matched in the daemon against S's engine sessions
// (its record's engine session and the ones it went on from). Read from the watch's held snapshot and one closed read a
// board change, so a check runs no sminos. Through files' named paths, the owner's case: a path under a dot folder of
// home, linked in an agent's task body, is admitted for the asker's session.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { BoardRead, BoardSnapshot, BoardTask } from '@shared/task-board/model';
import { record } from '../../../test/support/builders';
import { createNamedPaths } from '../files/named';
import { createTaskTexts, type TaskTexts } from './texts';

const ASKER = 'eng-asker';
const OTHER = 'eng-other';
const S = 'app-asker' as AppSessionId;
const T = 'app-other' as AppSessionId;
const SHOT = '/home/someone/.local/share/proj/shot.png';

const BASE: BoardTask = {
  id: 't1', revision: 1, state: 'open', class: 'needed', title: 'A task', body: '', due: null, tags: [], project: null, askers: [{ thread: null, session: ASKER, alias: null, agent: null }],
  born: 1, createdAt: '2026-11-27T16:00:00.000Z', agentSeq: 1, seenSeq: 0, comments: [], closed: null, acts: 0, outcomes: [],
  target: { session: ASKER, thread: null, project: null, state: 'running', runner: 'terminal', wake: null, why: '', via: 'self' }, updated: false,
};
const task = (id: string, changes: Partial<BoardTask>): BoardTask => ({ ...BASE, id, ...changes });
const comment = (seq: number, by: 'human' | string, text: string): BoardTask['comments'][number] => ({ n: seq, seq, by: by === 'human' ? 'human' : { session: by, alias: null, agent: null }, at: '2026-11-27T16:10:00.000Z', text, outcome: null });
const snapshotOf = (seq: number, tasks: BoardTask[]): BoardSnapshot => ({ v: 1, seq, tasks });

function fixture(open: BoardSnapshot | null, closed: BoardRead = { ok: true, board: snapshotOf(open?.seq ?? 0, []) }) {
  let snapshot = open;
  const listeners = new Set<(snapshot: BoardSnapshot | null) => void>();
  const closedReads: number[] = [];
  let closedAnswer = closed;
  const records = new Map<AppSessionId, SessionRecord>([
    [S, record(S, { engineSessionId: ASKER as SessionId, directory: '/work/asker' })],
    [T, record(T, { engineSessionId: OTHER as SessionId, directory: '/work/other' })],
  ]);
  const texts = createTaskTexts({
    watch: { snapshot: () => snapshot, onRead: (listener) => (listeners.add(listener), () => void listeners.delete(listener)) },
    closed: async () => (closedReads.push(snapshot?.seq ?? -1), closedAnswer),
    session: (appSessionId) => records.get(appSessionId) ?? null,
  });
  return {
    texts,
    records,
    closedReads,
    read(next: BoardSnapshot | null, nextClosed?: BoardRead) {
      if (nextClosed !== undefined) closedAnswer = nextClosed;
      snapshot = next;
      for (const listener of [...listeners]) listener(next);
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const textsOf = async (texts: TaskTexts, appSessionId: AppSessionId) => (await texts.texts(appSessionId, new AbortController().signal))?.map((entry) => [entry.text, entry.base]) ?? null;

let made: TaskTexts[] = [];
beforeEach(() => (made = []));
afterEach(() => made.forEach((texts) => texts.stop()));

describe('the task board’s named text', () => {
  it('the owner’s case: a dot folder’s path linked in an agent’s task body is admitted for the asker’s session, and for no other', async () => {
    const { texts } = fixture(snapshotOf(3, [task('t1', { body: `Judge [the shot](${SHOT}).` })]));
    made.push(texts);
    await settle();
    const named = createNamedPaths({ transcript: async () => null, providers: [texts] });
    expect(await named.names(S, SHOT)).toBe('counted');
    expect(await named.names(T, SHOT)).toBe(false);
  });

  it('holds S’s comments on another session’s task, and no person’s comment, with S’s folder as their base', async () => {
    const theirs = task('t2', { askers: [{ thread: null, session: OTHER, alias: null, agent: null }], body: 'Theirs: [x](/x/theirs.md)', comments: [comment(4, ASKER, 'Mine: [notes](docs/notes.md)'), comment(5, 'human', 'The person: [p](/x/person.md)'), comment(6, OTHER, 'Theirs again: [y](/x/y.md)')] });
    const { texts } = fixture(snapshotOf(6, [theirs]));
    made.push(texts);
    await settle();
    expect(await textsOf(texts, S)).toEqual([['Mine: [notes](docs/notes.md)', '/work/asker']]);
    expect(await textsOf(texts, T)).toEqual([
      ['Theirs: [x](/x/theirs.md)', '/work/other'],
      ['Theirs again: [y](/x/y.md)', '/work/other'],
    ]);
    const named = createNamedPaths({ transcript: async () => null, providers: [texts] });
    expect(await named.names(S, '/work/asker/docs/notes.md')).toBe('counted');
    expect(await named.names(S, '/x/person.md')).toBe(false);
    expect(await named.names(T, '/x/person.md')).toBe(false);
    expect(await named.names(S, '/x/theirs.md')).toBe(false);
  });

  it('matches S by the sessions its conversation went on from', async () => {
    const { texts, records } = fixture(snapshotOf(3, [task('t1', { body: `[shot](${SHOT})` })]));
    made.push(texts);
    records.set(S, record(S, { engineSessionId: 'eng-later' as SessionId, continuedFrom: [ASKER as SessionId], directory: '/work/asker' }));
    await settle();
    expect(await textsOf(texts, S)).toEqual([[`[shot](${SHOT})`, '/work/asker']]);
  });

  it('holds the closed tasks’ texts too: a withdrawal’s note and a comment, read once a board change', async () => {
    const closed = task('t9', { state: 'withdrawn', body: 'Old body [b](/x/b.md)', closed: { how: 'withdrawn', seq: 8, at: '2026-11-27T16:20:00.000Z', text: 'Not needed: [w](/x/w.md)' }, comments: [comment(7, ASKER, 'Before: [c](/x/c.md)')] });
    const { texts, closedReads, read } = fixture(snapshotOf(8, []), { ok: true, board: snapshotOf(8, [closed]) });
    made.push(texts);
    await settle();
    expect((await textsOf(texts, S))?.map(([text]) => text)).toEqual(['Old body [b](/x/b.md)', 'Before: [c](/x/c.md)', 'Not needed: [w](/x/w.md)']);
    expect(closedReads).toEqual([8]);
    read(snapshotOf(8, [])); // the interval's read: nothing written
    await settle();
    expect(closedReads).toEqual([8]);
    read(snapshotOf(9, []), { ok: true, board: snapshotOf(9, []) }); // a write: read once more
    await settle();
    expect(closedReads).toEqual([8, 9]);
    expect(await textsOf(texts, S)).toEqual([]);
  });

  it('runs no read at a check, and follows the board’s change', async () => {
    const { texts, closedReads, read } = fixture(snapshotOf(3, [task('t1', { body: 'Nothing yet.' })]));
    made.push(texts);
    await settle();
    const named = createNamedPaths({ transcript: async () => null, providers: [texts] });
    for (let i = 0; i < 5; i += 1) expect(await named.names(S, SHOT)).toBe(false);
    expect(closedReads).toEqual([3]);
    read(snapshotOf(4, [task('t1', { body: `Now: [shot](${SHOT})` })]));
    await settle();
    expect(await named.names(S, SHOT)).toBe('counted');
    expect(closedReads).toEqual([3, 4]);
  });

  it('holds nothing while the board cannot be read, for a session the daemon does not know, and once stopped', async () => {
    const { texts, read } = fixture(snapshotOf(3, [task('t1', { body: `[shot](${SHOT})` })]), { ok: false, why: 'failed', detail: 'no sminos' } as BoardRead);
    made.push(texts);
    await settle();
    expect(await textsOf(texts, 'app-unknown' as AppSessionId)).toBeNull();
    expect(await textsOf(texts, S)).toEqual([[`[shot](${SHOT})`, '/work/asker']]); // the open tasks stand without the closed read
    read(null);
    expect(await textsOf(texts, S)).toEqual([]);
    texts.stop();
    read(snapshotOf(4, [task('t1', { body: `[shot](${SHOT})` })]));
    expect(await textsOf(texts, S)).toEqual([]);
  });
});
