// The task board's named text (the Task Board's B7c, MAWS issue 1055, the seam agreed with ux-wave): for a session S, the
// bodies of the tasks S asked and S's own comments on any task, open or closed, each with S's working folder for a
// relative link's base, as the board's own record says who wrote them, matched in the daemon against S's engine sessions
// (its record's engine session and the ones it went on from). Read from the watch's held snapshot and the closed reads
// and detail reads a window made, so neither a check nor a board change runs sminos. Through files' named paths, the owner's case: a path
// under a dot folder of home, linked in an agent's task body, is admitted for the asker's session. The Task Board's B8
// (M5, §46, L37): and the note of each done S made, a told one's from its outcome and its own from the task's `closings`,
// which a reopen leaves, and never a dismissal's, which is the person's.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { BoardClosingEntrySchema, type BoardRead, type BoardSnapshot, type BoardTask } from '@shared/task-board/model';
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

function fixture(open: BoardSnapshot | null) {
  let snapshot = open;
  const listeners = new Set<(snapshot: BoardSnapshot | null) => void>();
  const records = new Map<AppSessionId, SessionRecord>([
    [S, record(S, { engineSessionId: ASKER as SessionId, directory: '/work/asker' })],
    [T, record(T, { engineSessionId: OTHER as SessionId, directory: '/work/other' })],
  ]);
  const texts = createTaskTexts({
    watch: { snapshot: () => snapshot, onRead: (listener) => (listeners.add(listener), () => void listeners.delete(listener)) },
    session: (appSessionId) => records.get(appSessionId) ?? null,
  });
  return {
    texts,
    records,
    read(next: BoardSnapshot | null) {
      snapshot = next;
      for (const listener of [...listeners]) listener(next);
    },
  };
}

const textsOf = async (texts: TaskTexts, appSessionId: AppSessionId) => (await texts.texts(appSessionId, new AbortController().signal))?.map((entry) => [entry.text, entry.base]) ?? null;

let made: TaskTexts[] = [];
beforeEach(() => (made = []));
afterEach(() => made.forEach((texts) => texts.stop()));

describe('the task board’s named text', () => {
  it('the owner’s case: a dot folder’s path linked in an agent’s task body is admitted for the asker’s session, and for no other', async () => {
    const { texts } = fixture(snapshotOf(3, [task('t1', { body: `Judge [the shot](${SHOT}).` })]));
    made.push(texts);
    const named = createNamedPaths({ transcript: async () => null, providers: [texts] });
    expect(await named.names(S, SHOT)).toBe('counted');
    expect(await named.names(T, SHOT)).toBe(false);
  });

  it('holds S’s comments on another session’s task, and no person’s comment, with S’s folder as their base', async () => {
    const theirs = task('t2', { askers: [{ thread: null, session: OTHER, alias: null, agent: null }], body: 'Theirs: [x](/x/theirs.md)', comments: [comment(4, ASKER, 'Mine: [notes](docs/notes.md)'), comment(5, 'human', 'The person: [p](/x/person.md)'), comment(6, OTHER, 'Theirs again: [y](/x/y.md)')] });
    const { texts } = fixture(snapshotOf(6, [theirs]));
    made.push(texts);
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
    expect(await textsOf(texts, S)).toEqual([[`[shot](${SHOT})`, '/work/asker']]);
  });

  it('holds the closed tasks a window read: a withdrawal’s note and a comment, kept as the transcript keeps what was said', async () => {
    const closed = task('t9', { state: 'withdrawn', revision: 3, body: 'Old body [b](/x/b.md)', closed: { how: 'withdrawn', seq: 8, at: '2026-11-27T16:20:00.000Z', text: 'Not needed: [w](/x/w.md)' }, comments: [comment(7, ASKER, 'Before: [c](/x/c.md)')] });
    const { texts, read } = fixture(snapshotOf(8, []));
    made.push(texts);
    expect(await textsOf(texts, S)).toEqual([]); // no window has read the closed tasks
    texts.takeClosed({ ok: true, board: snapshotOf(8, [closed]) });
    expect((await textsOf(texts, S))?.map(([text]) => text)).toEqual(['Old body [b](/x/b.md)', 'Before: [c](/x/c.md)', 'Not needed: [w](/x/w.md)']);
    read(snapshotOf(9, [])); // a write that does not list it: the closed task stands
    texts.takeClosed({ ok: true, board: snapshotOf(9, []) }); // pruned from the closed list: its words were said, and stand
    texts.takeClosed({ ok: false, why: 'failed', detail: 'no sminos' } as BoardRead); // a failed read changes nothing
    expect(await textsOf(texts, S)).toHaveLength(3);
  });

  it('drops a closed copy once a later open read lists the task: a reopened task’s revised body is the one that counts', async () => {
    const was = task('t9', { revision: 3, state: 'done', body: `Was: [old](${SHOT})`, closed: { how: 'done', seq: 8, at: '2026-11-27T16:20:00.000Z', text: '' } });
    const { texts, read } = fixture(snapshotOf(8, []));
    made.push(texts);
    texts.takeClosed({ ok: true, board: snapshotOf(8, [was]) });
    const named = createNamedPaths({ transcript: async () => null, providers: [texts] });
    expect(await named.names(S, SHOT)).toBe('counted');
    read(snapshotOf(10, [task('t9', { revision: 4, body: 'Reopened, revised: nothing linked' })]));
    expect(await named.names(S, SHOT)).toBe(false);
    expect(await textsOf(texts, S)).toEqual([['Reopened, revised: nothing linked', '/work/asker']]);
  });

  it('race: a closed read taken before a reopen, answering after the watch read the task open again, puts nothing back', async () => {
    const { texts, read } = fixture(snapshotOf(4, [task('t1', { revision: 1, body: 'Open' })]));
    made.push(texts);
    const named = createNamedPaths({ transcript: async () => null, providers: [texts] });
    read(snapshotOf(7, [task('t1', { revision: 3, body: 'Reopened, revised: nothing linked' })])); // closed at 5, reopened and revised by 7
    texts.takeClosed({ ok: true, board: snapshotOf(5, [task('t1', { revision: 2, state: 'done', body: `Stale: [old](${SHOT})`, closed: { how: 'done', seq: 5, at: '2026-11-27T16:20:00.000Z', text: '' } })]) }); // read at 5, answered now
    texts.takeTask({ ok: true, seq: 6, task: task('t1', { revision: 2, state: 'done', body: `Stale: [old](${SHOT})`, closed: { how: 'done', seq: 5, at: '2026-11-27T16:20:00.000Z', text: '' } }) });
    expect(await named.names(S, SHOT)).toBe(false);
    read(snapshotOf(8, [])); // closed again before the next closed read: the stale words never return
    expect(await named.names(S, SHOT)).toBe(false);
  });

  it('race: an open read taken before a withdrawal, answering after a closed read held it, drops nothing', async () => {
    const withdrawn = task('t1', { revision: 2, state: 'withdrawn', body: `Withdrawn: [shot](${SHOT})`, closed: { how: 'withdrawn', seq: 8, at: '2026-11-27T16:20:00.000Z', text: '' } });
    const { texts, read } = fixture(snapshotOf(6, [task('t1', { revision: 2, body: `Withdrawn: [shot](${SHOT})` })]));
    made.push(texts);
    const named = createNamedPaths({ transcript: async () => null, providers: [texts] });
    read(snapshotOf(8, [])); // withdrawn at 8: the revision unchanged
    texts.takeClosed({ ok: true, board: snapshotOf(8, [withdrawn]) });
    read(snapshotOf(7, [task('t1', { revision: 2, body: `Withdrawn: [shot](${SHOT})` })])); // an open read taken at 7, answered now
    read(snapshotOf(9, []));
    expect(await named.names(S, SHOT)).toBe('counted');
  });

  it('takes a closed task from a detail read a window made, so a card that closed while open keeps its link; an older read replaces nothing', async () => {
    const open = task('t1', { revision: 2, body: 'Open: nothing linked yet', comments: [] });
    const { texts, read } = fixture(snapshotOf(4, [open]));
    made.push(texts);
    const named = createNamedPaths({ transcript: async () => null, providers: [texts] });
    read(snapshotOf(5, [])); // it closed: the open list no longer holds it
    const closed = task('t1', { revision: 4, state: 'done', body: 'Open: nothing linked yet', comments: [comment(5, ASKER, `Done: [shot](${SHOT})`)], closed: { how: 'done', seq: 5, at: '2026-11-27T16:30:00.000Z', text: '' } });
    texts.takeTask({ ok: true, seq: 5, task: closed });
    expect(await named.names(S, SHOT)).toBe('counted');
    texts.takeTask({ ok: true, seq: 4, task: { ...closed, revision: 3, comments: [] } }); // an older read of it
    expect(await named.names(S, SHOT)).toBe('counted');
    texts.takeTask({ ok: true, seq: 5, task: open }); // a detail read of an open task holds nothing of its own
    texts.takeTask({ ok: true, task: null });
    expect(await textsOf(texts, S)).toHaveLength(2);
  });

  it('follows the board’s change, from the watch’s reads alone', async () => {
    const { texts, read } = fixture(snapshotOf(3, [task('t1', { body: 'Nothing yet.' })]));
    made.push(texts);
    const named = createNamedPaths({ transcript: async () => null, providers: [texts] });
    expect(await named.names(S, SHOT)).toBe(false);
    read(snapshotOf(4, [task('t1', { body: `Now: [shot](${SHOT})` })]));
    expect(await named.names(S, SHOT)).toBe('counted');
  });

  it('holds nothing while the board cannot be read, for a session the daemon does not know, and once stopped', async () => {
    const { texts, read } = fixture(snapshotOf(3, [task('t1', { body: `[shot](${SHOT})` })]));
    made.push(texts);
    texts.takeClosed({ ok: true, board: snapshotOf(3, [task('t9', { state: 'done', body: `[old](${SHOT})` })]) });
    expect(await textsOf(texts, 'app-unknown' as AppSessionId)).toBeNull();
    expect(await textsOf(texts, S)).toHaveLength(2);
    read(null);
    expect(await textsOf(texts, S)).toEqual([]);
    texts.stop();
    read(snapshotOf(4, [task('t1', { body: `[shot](${SHOT})` })]));
    texts.takeClosed({ ok: true, board: snapshotOf(4, [task('t9', { state: 'done', body: `[old](${SHOT})` })]) });
    texts.takeTask({ ok: true, seq: 4, task: task('t8', { state: 'done', body: `[old](${SHOT})` }) });
    expect(await textsOf(texts, S)).toEqual([]);
  });
  // B8's L37: a session's done says what was done, and that note is the session's own text
  const AT = '2026-11-27T16:20:00.000Z';
  const by = (session: string) => ({ thread: null, session, alias: null, project: null });
  const sessionDone = (session: string, text: string, seq = 5) => ({ how: 'done' as const, seq, at: AT, text, by: by(session) });
  const toldDone = (session: string, text: string): BoardTask['outcomes'][number] => ({ key: 't1.1', seq: 5, kind: 'done', at: AT, revision: 1, text, wake: false, shown: null, send: null, endedLine: null, form: 5, by: by(session) });

  it('holds the note of each done S made, a told one’s from its outcome and its own from `closings`, and none of a done another session made', async () => {
    const told = task('t1', { askers: [{ thread: null, session: OTHER, alias: null, agent: null }], state: 'done', acts: 1, closed: sessionDone(ASKER, 'Ran it: [log](/x/log.md)'), outcomes: [toldDone(ASKER, 'Ran it: [log](/x/log.md)')] });
    const own = task('t2', { state: 'done', closed: sessionDone(ASKER, 'Own: [o](/x/o.md)'), closings: [sessionDone(ASKER, 'Own: [o](/x/o.md)')] });
    const theirs = task('t3', { state: 'done', acts: 1, closed: sessionDone(OTHER, 'Theirs: [t](/x/t.md)'), outcomes: [toldDone(OTHER, 'Theirs: [t](/x/t.md)')] });
    const { texts } = fixture(snapshotOf(8, []));
    made.push(texts);
    texts.takeClosed({ ok: true, board: snapshotOf(8, [told, own, theirs]) });
    expect(await textsOf(texts, S)).toEqual([
      ['Ran it: [log](/x/log.md)', '/work/asker'],
      ['Own: [o](/x/o.md)', '/work/asker'],
    ]);
    expect(await textsOf(texts, T)).toEqual([['Theirs: [t](/x/t.md)', '/work/other']]);
    const named = createNamedPaths({ transcript: async () => null, providers: [texts] });
    expect([await named.names(S, '/x/log.md'), await named.names(S, '/x/o.md'), await named.names(S, '/x/t.md')]).toEqual(['counted', 'counted', false]);
  });

  it('still holds S’s own done’s note after a reopen undid it and the watch read the task open: `closings` keeps it', async () => {
    const own = task('t2', { revision: 1, state: 'done', closed: sessionDone(ASKER, `Own: [shot](${SHOT})`), closings: [sessionDone(ASKER, `Own: [shot](${SHOT})`)] });
    const { texts, read } = fixture(snapshotOf(5, []));
    made.push(texts);
    texts.takeClosed({ ok: true, board: snapshotOf(5, [own]) });
    const named = createNamedPaths({ transcript: async () => null, providers: [texts] });
    expect(await named.names(S, SHOT)).toBe('counted');
    read(snapshotOf(7, [task('t2', { revision: 2, closed: null, closings: own.closings!, comments: [comment(6, OTHER, 'Not yet.')] })])); // reopened by another session
    expect(await named.names(S, SHOT)).toBe('counted');
    expect(await textsOf(texts, S)).toEqual([[`Own: [shot](${SHOT})`, '/work/asker']]);
  });

  it('holds no dismissal’s note for any session: an entry with both marks is read as the person’s dismissal, its `by` dropped', async () => {
    const closer = '5eed0000-0000-4000-8000-0000000000a2';
    const dismissal = BoardClosingEntrySchema.parse({ how: 'done', seq: 6, at: AT, text: `Dismissed: [shot](${SHOT})`, dismissed: true, by: by(closer) });
    expect(dismissal).toEqual({ how: 'done', seq: 6, at: AT, text: `Dismissed: [shot](${SHOT})`, dismissed: true });
    const { texts, records } = fixture(snapshotOf(6, [task('t4', { closings: [dismissal] })]));
    made.push(texts);
    records.set(S, record(S, { engineSessionId: closer as SessionId, directory: '/work/asker' }));
    texts.takeClosed({ ok: true, board: snapshotOf(6, [task('t5', { state: 'done', closed: { how: 'done', seq: 6, at: AT, text: `Dismissed: [shot](${SHOT})`, dismissed: true }, closings: [dismissal] })]) });
    expect(await textsOf(texts, S)).toEqual([]);
  });
});
