// What a surface holds of the board between renders (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §13;
// P11, P12, P13; K9, K12, K15): the line a press makes, what each answer of the door leaves of it, the same line again,
// and when a `seen` goes. Over the pin's own list and lines, so a line here is one the door reads.
import { describe, expect, it } from 'vitest';
import { readLine } from '@shared/task-board/lines';
import type { BoardActResult, BoardDeferVerdict, BoardDismissVerdict, BoardReopenVerdict, BoardTask, BoardVerdict } from '@shared/task-board/model';
import { lineText } from '@shared/task-board/lines';
import type { AttachedCheck } from '@shared/attached-files/stage';
import { actTrouble, again, answered, attach, carriesFiles, checked, closePress, detach, fold, pressMark, recorded, settlePress, DRAFT_FILES_MAX, EMPTY_BOARD_MEMORY, hold, opened, press, pressQueued, queue, queuedState, staged, taskMemory, unqueue, verdictFor, viewing, wakeChoice, type BoardMemory } from './memory';
import { taskKey } from '@shared/task-board/presses';
import type { PressStanding, StorePress } from '@shared/store-host/host';
import type { BoardActLine } from '@shared/task-board/model';
import { pinTask } from './test-support/pin';

const KEY = '5eed0000-0000-4000-8000-00000000c001';
const NEXT = '5eed0000-0000-4000-8000-00000000c002';
const THREAD = '7d000000-0000-4000-8000-0000000000b1';
const PROJECT = '1c0de000-0000-5000-8000-0000000000aa';

const withNote = (note: string, task = 't1'): BoardMemory => ({ ...EMPTY_BOARD_MEMORY, tasks: { [task]: { ...taskMemory(EMPTY_BOARD_MEMORY, task), note } } });
const withTask = (memory: BoardMemory, changes: Partial<ReturnType<typeof taskMemory>>, task = 't1'): BoardMemory => ({ ...memory, tasks: { ...memory.tasks, [task]: { ...taskMemory(memory, task), ...changes } } });
const verdicts = (...list: BoardVerdict[]): BoardActResult => ({ ok: true, verdicts: list });
const applied = (key: string): BoardVerdict => ({ v: 1, key, act: 'done', verdict: 'applied', task: 't1', revision: 2, state: 'done', outcome: 't1.1', told: 'next-start' });
const stale = (key: string): BoardVerdict => ({ v: 1, key, act: 'done', verdict: 'stale', task: 't1', revision: 3, state: 'open' });
const closed = (key: string, state: 'done' | 'declined' | 'withdrawn'): BoardVerdict => ({ v: 1, key, act: 'done', verdict: 'closed', task: 't1', revision: 2, state });

// a stopped asker this Mac would wake: a thread to wake, a project to send in, and sminos's own `woken`
const stopped = (changes: Partial<BoardTask> = {}) => pinTask({ ...changes, target: { state: 'stopped', thread: THREAD, project: PROJECT, wake: 'woken', why: '' } });
const mawsGone = (changes: Partial<BoardTask> = {}) => pinTask({ ...changes, target: { state: 'gone', runner: 'maws' } });

describe('wakeChoice (P12)', () => {
  it('draws the box for a stopped asker this Mac would wake: ticked on a blocking task, clear on any other, and the line carries the box', () => {
    expect(wakeChoice(stopped(), undefined, false)).toEqual({ box: true, wake: true });
    expect(wakeChoice(stopped({ class: 'needed' }), undefined, false)).toEqual({ box: false, wake: false });
    expect(wakeChoice(stopped({ class: 'optional' }), undefined, false)).toEqual({ box: false, wake: false });
  });

  it('carries the box as the person left it, whatever the task’s class says', () => {
    const cleared = { ...taskMemory(EMPTY_BOARD_MEMORY, 't1'), wake: false };
    const ticked = { ...taskMemory(EMPTY_BOARD_MEMORY, 't1'), wake: true };
    expect(wakeChoice(stopped(), cleared, false)).toEqual({ box: false, wake: false });
    expect(wakeChoice(stopped({ class: 'needed' }), ticked, false)).toEqual({ box: true, wake: true });
  });

  it('draws no box and carries null where there is nothing to choose: running, held, ended, unknown, threadless, gone in a terminal', () => {
    const none = { box: null, wake: null };
    for (const target of [
      { state: 'running' as const },
      { state: 'stopped' as const, thread: THREAD, project: PROJECT, wake: 'held' as const, why: 'mode' },
      { state: 'ended' as const, thread: THREAD },
      { state: 'unknown' as const },
      { state: 'stopped' as const, thread: null, project: PROJECT, wake: 'woken' as const },
      { state: 'gone' as const, runner: 'terminal' as const },
      { state: 'running' as const, runner: 'maws' as const },
    ]) {
      expect(wakeChoice(pinTask({ target }), undefined, true), JSON.stringify(target)).toEqual(none);
      expect(wakeChoice(pinTask({ class: 'needed', target }), undefined, true), JSON.stringify(target)).toEqual(none);
    }
  });

  it('draws no box for a stopped asker in no project, whom a wake would not reach (the door tells it at its next start)', () => {
    expect(wakeChoice(pinTask({ target: { state: 'stopped', thread: THREAD, project: null, wake: 'woken' } }), undefined, false)).toEqual({ box: null, wake: null });
  });

  it('draws the box for a MAWS-run asker that is gone only where the host says MAWS wakes, and otherwise carries false, never null', () => {
    expect(wakeChoice(mawsGone(), undefined, true)).toEqual({ box: true, wake: true });
    expect(wakeChoice(mawsGone({ class: 'needed' }), undefined, true)).toEqual({ box: false, wake: false });
    expect(wakeChoice(mawsGone(), undefined, false)).toEqual({ box: null, wake: false });
    expect(wakeChoice(mawsGone({ class: 'needed' }), undefined, false)).toEqual({ box: null, wake: false });
    // a box the person ticked before MAWS stopped waking is not drawn, and asks for nothing
    expect(wakeChoice(mawsGone(), { ...taskMemory(EMPTY_BOARD_MEMORY, 't1'), wake: true }, false)).toEqual({ box: null, wake: false });
  });
});

describe('press (P11, P12)', () => {
  it('builds a done and a decline at the revision of the task it was given, with the note and the wake it was given', () => {
    const task = pinTask({ revision: 7 });
    const done = press(withNote('logged in with account B'), task, 'done', KEY, true);
    expect(done.line).toEqual({ v: 1, key: KEY, act: 'done', task: 't1', revision: 7, text: 'logged in with account B', wake: true });
    const decline = press(withNote('not mine'), task, 'decline', KEY, false);
    expect(decline.line).toEqual({ v: 1, key: KEY, act: 'decline', task: 't1', revision: 7, text: 'not mine', wake: false });
    const comment = press(withNote('which account?'), task, 'comment', KEY, null);
    expect(comment.line).toEqual({ v: 1, key: KEY, act: 'comment', task: 't1', text: 'which account?', wake: null });
  });

  it('makes a line the door reads, and keeps it pending under its key', () => {
    const { memory, line } = press(withNote('logged in with account B'), pinTask(), 'done', KEY, null);
    expect(readLine(JSON.stringify(line))).toEqual(line);
    expect(taskMemory(memory, 't1')).toEqual({ note: 'logged in with account B', wake: null, files: [], queued: null, pending: { key: KEY, line, state: 'sending' }, verdict: null, trouble: null, seen: null });
  });

  it('a Done with no note says nothing: its text is empty', () => {
    expect(press(EMPTY_BOARD_MEMORY, pinTask(), 'done', KEY, null).line).toMatchObject({ act: 'done', text: '' });
  });

  it('offers the pending line again as it was pressed, whatever the card has become, rather than a second line', () => {
    const first = press(withNote('logged in'), pinTask(), 'done', KEY, true);
    const changed = { ...first.memory, tasks: { t1: { ...taskMemory(first.memory, 't1'), note: 'something else' } } };
    const second = press(changed, pinTask({ revision: 9 }), 'decline', NEXT, false);
    expect(second.line).toBe(first.line);
    expect(taskMemory(second.memory, 't1').pending?.key).toBe(KEY);
  });

  it('a press after a verdict is a new act under the new key', () => {
    const first = press(withNote('logged in'), pinTask(), 'done', KEY, null);
    const after = answered(first.memory, KEY, verdicts(stale(KEY)));
    const second = press(after, pinTask({ revision: 3 }), 'done', NEXT, null);
    expect(second.line).toMatchObject({ key: NEXT, revision: 3, text: 'logged in' });
    expect(taskMemory(second.memory, 't1').verdict).toBeNull();
  });
});

describe('answered (K12, K15)', () => {
  const pressed = () => press(withNote('logged in'), pinTask(), 'done', KEY, null);

  it('applied: the note and the pending act go, the verdict stays to be read', () => {
    const memory = answered(pressed().memory, KEY, verdicts(applied(KEY)));
    expect(taskMemory(memory, 't1')).toMatchObject({ note: '', pending: null, verdict: applied(KEY) });
    expect(memory.second).toEqual([]);
  });

  it('stale: the pending act goes, the note and the verdict stay (K12)', () => {
    const memory = answered(pressed().memory, KEY, verdicts(stale(KEY)));
    expect(taskMemory(memory, 't1')).toMatchObject({ note: 'logged in', pending: null, verdict: stale(KEY) });
    expect(memory.second).toEqual([]);
  });

  it('closed: the same, and the note at the list’s head says what the task had become (K15), once a task', () => {
    for (const state of ['done', 'declined', 'withdrawn'] as const) {
      const memory = answered(pressed().memory, KEY, verdicts(closed(KEY, state)));
      expect(taskMemory(memory, 't1')).toMatchObject({ note: 'logged in', pending: null, verdict: closed(KEY, state) });
      expect(memory.second).toEqual([{ task: 't1', state }]);
    }
    const once = answered(pressed().memory, KEY, verdicts(closed(KEY, 'done')));
    const twice = answered(press(once, pinTask(), 'done', NEXT, null).memory, NEXT, verdicts(closed(NEXT, 'done')));
    expect(twice.second).toEqual([{ task: 't1', state: 'done' }]);
  });

  it('busy and failed: the act is offered again under the same key, and the note stays', () => {
    for (const why of ['busy', 'failed', 'not-installed', 'not-runnable', 'old-sminos'] as const) {
      const { memory, line } = pressed();
      const after = answered(memory, KEY, { ok: false, why, message: 'no' });
      expect(taskMemory(after, 't1')).toMatchObject({ note: 'logged in', pending: { key: KEY, line, state: 'not-sent' }, verdict: null });
    }
  });

  it('a result that carries no verdict for the key is not an answer: the act is offered again', () => {
    const { memory, line } = pressed();
    expect(taskMemory(answered(memory, KEY, verdicts()), 't1').pending).toEqual({ key: KEY, line, state: 'not-sent' });
  });

  it('refused: the door will never take that line, so it goes, and the note stays for a new press', () => {
    const after = answered(pressed().memory, KEY, { ok: false, why: 'refused', message: 'no' });
    expect(taskMemory(after, 't1')).toMatchObject({ note: 'logged in', pending: null, verdict: null });
  });

  it('an answer for a key nothing is pending under changes nothing', () => {
    const { memory } = pressed();
    expect(answered(memory, NEXT, verdicts(applied(NEXT)))).toBe(memory);
  });
});

describe('again (P11)', () => {
  it('returns the same line with the same key for an act that was not sent, and marks it sending', () => {
    const { memory, line } = press(withNote('logged in'), pinTask(), 'comment', KEY, true);
    const failed = answered(memory, KEY, { ok: false, why: 'failed', message: 'no' });
    const offered = again(failed, 't1')!;
    expect(offered.line).toBe(line);
    expect(JSON.stringify(offered.line)).toBe(JSON.stringify(line));
    expect(taskMemory(offered.memory, 't1').pending).toEqual({ key: KEY, line, state: 'sending' });
  });

  it('offers nothing where nothing waits, or where the act is still being sent', () => {
    expect(again(EMPTY_BOARD_MEMORY, 't1')).toBeNull();
    expect(again(press(withNote('x'), pinTask(), 'comment', KEY, null).memory, 't1')).toBeNull();
  });
});

describe('opened (P13)', () => {
  it('answers one `seen` for an Updated task, naming the snapshot’s seq, and none a second time in a viewing', () => {
    const task = pinTask({ updated: true });
    const first = opened(EMPTY_BOARD_MEMORY, task, 4, KEY);
    expect(first.line).toEqual({ v: 1, key: KEY, act: 'seen', task: 't1', seq: 4 });
    expect(readLine(JSON.stringify(first.line))).toEqual(first.line);
    expect(taskMemory(first.memory, 't1').seen).toBe(4);
    const second = opened(first.memory, task, 4, NEXT);
    expect(second.line).toBeNull();
    expect(second.memory).toBe(first.memory);
  });

  it('answers none for a task that does not read Updated', () => {
    const result = opened(EMPTY_BOARD_MEMORY, pinTask({ updated: false }), 4, KEY);
    expect(result).toEqual({ memory: EMPTY_BOARD_MEMORY, line: null });
  });

  it('answers none a second time in a viewing even when the snapshot’s seq has moved since (another task’s change moves it)', () => {
    const first = opened(EMPTY_BOARD_MEMORY, pinTask({ updated: true }), 4, KEY);
    const later = opened(first.memory, pinTask({ updated: true }), 6, NEXT);
    expect(later.line).toBeNull();
    expect(later.memory).toBe(first.memory);
  });

  it('answers one again in the next viewing, which the person begins by choosing the card, and beginning it writes nothing', () => {
    const first = opened(EMPTY_BOARD_MEMORY, pinTask({ updated: true }), 4, KEY);
    const next = viewing(first.memory, 't1');
    expect(taskMemory(next, 't1').seen).toBeNull();
    expect(opened(next, pinTask({ updated: true }), 6, NEXT).line).toEqual({ v: 1, key: NEXT, act: 'seen', task: 't1', seq: 6 });
    expect(viewing(EMPTY_BOARD_MEMORY, 't1')).toBe(EMPTY_BOARD_MEMORY);
  });
});

describe('a reopen (the Task Board\u2019s B6: \u00a728, W19, K28)', () => {
  const DONE = pinTask({ state: 'done', revision: 2, updated: false, closed: { how: 'done', seq: 4, at: '2026-11-27T16:15:00.000Z', text: 'logged in' } });
  const reopened = (key: string, verdict: Partial<BoardReopenVerdict> = {}): BoardActResult => ({ ok: true, verdicts: [], reopened: [{ v: 1, key, act: 'reopen', verdict: 'applied', task: 't1', revision: 3, state: 'open', ...verdict } as BoardReopenVerdict] });
  const pressed = (note = 'the console still asks for a login') => press(withNote(note), DONE, 'reopen', KEY, null);

  it('builds the line from the closed task\u2019s revision and the note, the reason, with no wake, and keeps it pending', () => {
    const { memory, line } = pressed();
    expect(line).toEqual({ v: 1, key: KEY, act: 'reopen', task: 't1', revision: 2, text: 'the console still asks for a login' });
    expect(JSON.stringify(line)).toBe('{"v":1,"key":"5eed0000-0000-4000-8000-00000000c001","act":"reopen","task":"t1","revision":2,"text":"the console still asks for a login"}');
    expect(readLine(JSON.stringify(line))).toEqual(line);
    expect(taskMemory(memory, 't1').pending).toEqual({ key: KEY, line, state: 'sending' });
    expect(press(EMPTY_BOARD_MEMORY, DONE, 'reopen', KEY, true).line, 'no reason: the text is empty, and no wake whatever is handed').toEqual({ v: 1, key: KEY, act: 'reopen', task: 't1', revision: 2, text: '' });
  });

  it('a press on a task whose line is pending answers that line, a reopen pressed again before its answer among them', () => {
    const first = pressed();
    expect(press(first.memory, DONE, 'reopen', NEXT, null).line).toBe(first.line);
    const done = press(withNote('logged in'), pinTask(), 'done', KEY, null);
    expect(press(done.memory, DONE, 'reopen', NEXT, null).line, 'an unanswered Done answers for itself').toBe(done.line);
  });

  it('applied, found among the reopen\u2019s verdicts: the note and the pending line go', () => {
    const memory = answered(pressed().memory, KEY, reopened(KEY));
    expect(taskMemory(memory, 't1')).toMatchObject({ note: '', pending: null, verdict: { act: 'reopen', verdict: 'applied' } });
    expect(memory.second).toEqual([]);
  });

  it('open: the pending line goes, and the list\u2019s head says the task was already reopened (K15, K28), once a task', () => {
    const memory = answered(pressed().memory, KEY, reopened(KEY, { verdict: 'open' }));
    expect(taskMemory(memory, 't1')).toMatchObject({ note: 'the console still asks for a login', pending: null });
    expect(memory.second).toEqual([{ task: 't1', state: 'open' }]);
    const twice = answered(press(memory, DONE, 'reopen', NEXT, null).memory, NEXT, reopened(NEXT, { verdict: 'open' }));
    expect(twice.second).toEqual([{ task: 't1', state: 'open' }]);
  });

  it('stale, unknown and each refusal: the pending line goes, the reason and the verdict stay', () => {
    for (const verdict of [
      { v: 1, key: KEY, act: 'reopen', verdict: 'stale', task: 't1', revision: 3, state: 'done' },
      { v: 1, key: KEY, act: 'reopen', verdict: 'unknown', task: 't1' },
      { v: 1, key: KEY, act: 'reopen', verdict: 'refused', reason: 'too-many-open' },
      { v: 1, key: KEY, act: 'reopen', verdict: 'refused', reason: 'key-reused' },
    ] as BoardReopenVerdict[]) {
      const memory = answered(pressed().memory, KEY, { ok: true, verdicts: [], reopened: [verdict] });
      expect(taskMemory(memory, 't1'), verdict.verdict).toMatchObject({ note: 'the console still asks for a login', pending: null, verdict });
      expect(memory.second).toEqual([]);
    }
  });

  it('no verdict for its key, busy or failed: not sent under the same key, offered again as the same bytes (P11)', () => {
    for (const result of [{ ok: true, verdicts: [] }, { ok: true, verdicts: [], reopened: [] }, { ok: false, why: 'busy', message: 'no' }, { ok: false, why: 'failed', message: 'no' }] as BoardActResult[]) {
      const { memory, line } = pressed();
      const after = answered(memory, KEY, result);
      expect(taskMemory(after, 't1').pending, JSON.stringify(result)).toEqual({ key: KEY, line, state: 'not-sent' });
      const offered = again(after, 't1')!;
      expect(JSON.stringify(offered.line)).toBe(JSON.stringify(line));
    }
  });

  it('verdictFor finds a key\u2019s verdict in either list, and nothing in a call that was not answered', () => {
    const done = applied(KEY);
    expect(verdictFor({ ok: true, verdicts: [done] }, KEY)).toBe(done);
    const result = reopened(NEXT);
    expect(verdictFor(result, NEXT)).toBe(result.ok ? result.reopened![0] : undefined);
    expect(verdictFor(result, KEY)).toBeUndefined();
    expect(verdictFor({ ok: false, why: 'failed', message: 'no' }, KEY)).toBeUndefined();
  });
});

// The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §37, M7's Proves; Y13, Y32, Y35,
// K38 to K41): a draft's files, the lines they make, and what the door's answers leave of them.
describe('a draft’s files (B7)', () => {
  const SHOT = { id: '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7', kind: 'image/png' as const, bytes: 28 };
  const RUN = { id: 'da6896a5b198942cc7eb1a784157637d7cf944a9fe459791119c092cea6d44a4', kind: 'video/mp4' as const, bytes: 34 };
  const png = { ok: true as const, kind: 'image/png' as const };
  const mp4 = { ok: true as const, kind: 'video/mp4' as const };
  // a file chosen and read: its place taken at the choice, then what its check found
  const chose = (memory: BoardMemory, ref: string, given: string | null, check: AttachedCheck | null, task = 't1') => checked(attach(memory, task, ref, given), task, ref, check);
  // a draft with the note given and the two files chosen and staged, shot.png then run.mp4
  const drafted = (note = '') => {
    let memory = withNote(note);
    memory = chose(memory, 'r1', 'shot.png', png);
    memory = chose(memory, 'r2', 'run.mp4', mp4);
    memory = staged(memory, 't1', 'r2', { ok: true, file: RUN });
    return staged(memory, 't1', 'r1', { ok: true, file: SHOT });
  };
  const missing = (key: string): BoardActResult => ({ ok: true, verdicts: [], fileMissing: [key] });

  it('a chosen file is attaching under the name given, held to Y5 and distinct; a paste is pasted-<n>; a refused one is kept with why', () => {
    let memory = chose(EMPTY_BOARD_MEMORY, 'r1', 'shot.png', png);
    memory = chose(memory, 'r2', 'shots/shot.png', png);
    memory = chose(memory, 'r3', null, png);
    memory = chose(memory, 'r4', 'notes.txt', { ok: false, why: 'kind', kind: null });
    memory = chose(memory, 'r5', null, { ok: false, why: 'too-large', kind: 'image/png' });
    expect(taskMemory(memory, 't1').files).toEqual([
      { ref: 'r1', name: 'shot.png', kind: 'image/png', state: 'attaching' },
      { ref: 'r2', name: 'shot-2.png', kind: 'image/png', state: 'attaching' },
      { ref: 'r3', name: 'pasted-1.png', kind: 'image/png', state: 'attaching' },
      { ref: 'r4', name: 'notes.txt', kind: null, state: 'refused', why: 'kind' },
      { ref: 'r5', name: 'pasted-2.png', kind: 'image/png', state: 'refused', why: 'too-large' },
    ]);
  });

  it('a chosen file holds its place from its choice, checking, whatever order the checks end in; a paste is named for its kind once read; one whose bytes could not be read is refused', () => {
    let memory = attach(EMPTY_BOARD_MEMORY, 't1', 'r1', 'a.png');
    memory = attach(memory, 't1', 'r2', null);
    memory = attach(memory, 't1', 'r3', null);
    memory = attach(memory, 't1', 'r4', 'c.png');
    expect(taskMemory(memory, 't1').files).toEqual([
      { ref: 'r1', name: 'a.png', kind: null, state: 'checking', bare: false },
      { ref: 'r2', name: 'pasted-1', kind: null, state: 'checking', bare: true },
      { ref: 'r3', name: 'pasted-2', kind: null, state: 'checking', bare: true },
      { ref: 'r4', name: 'c.png', kind: null, state: 'checking', bare: false },
    ]);
    memory = checked(memory, 't1', 'r4', png);
    memory = checked(memory, 't1', 'r3', png);
    memory = checked(memory, 't1', 'r2', mp4);
    memory = checked(memory, 't1', 'r1', null);
    expect(taskMemory(memory, 't1').files).toEqual([
      { ref: 'r1', name: 'a.png', kind: null, state: 'refused', why: 'failed' },
      { ref: 'r2', name: 'pasted-1.mp4', kind: 'video/mp4', state: 'attaching' },
      { ref: 'r3', name: 'pasted-2.png', kind: 'image/png', state: 'attaching' },
      { ref: 'r4', name: 'c.png', kind: 'image/png', state: 'attaching' },
    ]);
    expect(checked(memory, 't1', 'r4', png), 'a file checked once is not checked again').toBe(memory);
    const out = detach(attach(EMPTY_BOARD_MEMORY, 't1', 'r1', 'a.png'), 't1', 'r1');
    expect(checked(out, 't1', 'r1', png), 'one taken out meanwhile stays out').toBe(out);
  });

  it('takes no more than an act carries, the files still being checked among them and refused files apart', () => {
    let memory = EMPTY_BOARD_MEMORY;
    for (let n = 1; n <= DRAFT_FILES_MAX + 1; n += 1) memory = attach(memory, 't1', `r${n}`, `${n}.png`);
    expect(taskMemory(memory, 't1').files).toHaveLength(DRAFT_FILES_MAX);
    memory = checked(memory, 't1', 'r1', { ok: false, why: 'kind', kind: null });
    memory = chose(memory, 'r9', '9.png', png);
    expect(taskMemory(memory, 't1').files.map((file) => file.ref)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9']);
    memory = staged(memory, 't1', 'r9', { ok: false, why: 'full', message: 'full' });
    expect(taskMemory(chose(memory, 'r10', '10.png', png), 't1').files.map((file) => file.ref).at(-1)).toBe('r10');
  });

  it('a staging answered stages the file or refuses it; one taken out meanwhile stays out', () => {
    let memory = chose(chose(EMPTY_BOARD_MEMORY, 'r1', 'shot.png', png), 'r2', 'b.png', png);
    memory = staged(memory, 't1', 'r1', { ok: true, file: SHOT });
    memory = staged(memory, 't1', 'r2', { ok: false, why: 'full', message: 'The board’s files are full.' });
    expect(taskMemory(memory, 't1').files).toEqual([
      { ref: 'r1', name: 'shot.png', kind: 'image/png', state: 'staged', file: { ...SHOT, name: 'shot.png' } },
      { ref: 'r2', name: 'b.png', kind: 'image/png', state: 'refused', why: 'full' },
    ]);
    const out = detach(chose(EMPTY_BOARD_MEMORY, 'r1', 'shot.png', png), 't1', 'r1');
    expect(staged(out, 't1', 'r1', { ok: true, file: SHOT })).toBe(out);
  });

  it('press builds each of the three lines with the draft’s staged files in their order, a refused or attaching one left out', () => {
    let memory = drafted('rotated');
    memory = chose(memory, 'r3', 'late.png', png);
    memory = chose(memory, 'r4', 'bad.txt', { ok: false, why: 'kind', kind: null });
    const files = [{ id: SHOT.id, name: 'shot.png' }, { id: RUN.id, name: 'run.mp4' }];
    expect(press(memory, pinTask({ revision: 2 }), 'done', KEY, null).line).toEqual({ v: 1, key: KEY, act: 'done', task: 't1', revision: 2, text: 'rotated', wake: null, files });
    expect(press(memory, pinTask({ revision: 2 }), 'decline', KEY, true).line).toEqual({ v: 1, key: KEY, act: 'decline', task: 't1', revision: 2, text: 'rotated', wake: true, files });
    expect(press(memory, pinTask(), 'comment', KEY, null).line).toEqual({ v: 1, key: KEY, act: 'comment', task: 't1', text: 'rotated', wake: null, files });
    for (const act of ['done', 'decline', 'comment'] as const) expect(readLine(lineText(press(memory, pinTask(), act, KEY, null).line))).not.toBeNull();
  });

  it('a draft with no files presses the line of before byte for byte, and so does one whose files were all refused', () => {
    const refused = chose(withNote('which account?'), 'r1', 'bad.txt', { ok: false, why: 'kind', kind: null });
    for (const memory of [withNote('which account?'), refused]) {
      expect(lineText(press(memory, pinTask(), 'comment', KEY, null).line)).toBe(`{"v":1,"key":"${KEY}","act":"comment","task":"t1","text":"which account?","wake":null}`);
      expect(lineText(press(memory, pinTask({ revision: 2 }), 'done', KEY, null).line)).toBe(`{"v":1,"key":"${KEY}","act":"done","task":"t1","revision":2,"text":"which account?","wake":null}`);
    }
  });

  it('a comment with a file and no words is a line the door reads: its text empty, its files naming the file (Y13)', () => {
    const { line } = press(drafted(), pinTask(), 'comment', KEY, null);
    expect(line).toMatchObject({ act: 'comment', text: '', files: [{ id: SHOT.id, name: 'shot.png' }, { id: RUN.id, name: 'run.mp4' }] });
    expect(readLine(lineText(line))).toEqual(line);
    expect(carriesFiles(line)).toBe(true);
    expect(carriesFiles(press(withNote('x'), pinTask(), 'comment', KEY, null).line)).toBe(false);
  });

  it('applied: the note and the draft’s files go', () => {
    const { memory } = press(drafted('rotated'), pinTask(), 'done', KEY, null);
    expect(taskMemory(answered(memory, KEY, verdicts(applied(KEY))), 't1')).toMatchObject({ note: '', files: [], pending: null });
  });

  it('file-missing: the draft’s files go, the note stays, the pending act goes and the refusal is the verdict (K39)', () => {
    const { memory } = press(drafted('rotated'), pinTask(), 'done', KEY, null);
    expect(taskMemory(answered(memory, KEY, missing(KEY)), 't1')).toMatchObject({
      note: 'rotated',
      files: [],
      pending: null,
      verdict: { v: 1, key: KEY, act: 'done', verdict: 'refused', reason: 'file-missing' },
    });
  });

  it('another verdict keeps the draft’s files with the note, for the person to choose again', () => {
    const { memory } = press(drafted('rotated'), pinTask(), 'done', KEY, null);
    expect(taskMemory(answered(memory, KEY, verdicts(stale(KEY))), 't1').files).toHaveLength(2);
    expect(taskMemory(answered(memory, KEY, { ok: false, why: 'failed', message: 'no' }), 't1').files).toHaveLength(2);
  });

  it('again returns the same line, its files among it, and a held line is offered again as it was (Y35)', () => {
    const { memory, line } = press(drafted('this is what I see'), pinTask(), 'comment', KEY, null);
    const failed = answered(memory, KEY, { ok: false, why: 'failed', message: 'no' });
    expect(lineText(again(failed, 't1')!.line)).toBe(lineText(line));
    const held = hold(failed, KEY);
    expect(taskMemory(held, 't1').pending).toEqual({ key: KEY, line, state: 'held' });
    const offered = again(held, 't1')!;
    expect(offered.line).toBe(line);
    expect(taskMemory(offered.memory, 't1').pending).toEqual({ key: KEY, line, state: 'sending' });
    expect(hold(failed, NEXT)).toBe(failed);
  });

  it('a press while files are checked or attach waits for them: it goes once each is staged, and is let go if one is refused or taken out', () => {
    let memory = chose(attach(withNote('x'), 't1', 'r1', 'a.png'), 'r2', 'b.png', png);
    memory = queue(memory, pinTask({ revision: 2 }), 'comment', KEY, null);
    expect(taskMemory(memory, 't1').queued).toEqual({ act: 'comment', key: KEY, refs: ['r1', 'r2'], revision: 2, text: 'x', wake: null });
    expect(queuedState(taskMemory(memory, 't1')), 'r1 still being checked').toBe('wait');
    memory = checked(memory, 't1', 'r1', png);
    const one = staged(memory, 't1', 'r1', { ok: true, file: SHOT });
    expect(queuedState(taskMemory(one, 't1'))).toBe('wait');
    expect(queuedState(taskMemory(staged(one, 't1', 'r2', { ok: true, file: RUN }), 't1'))).toBe('go');
    expect(queuedState(taskMemory(staged(one, 't1', 'r2', { ok: false, why: 'failed', message: 'no' }), 't1'))).toBe('drop');
    expect(queuedState(taskMemory(detach(one, 't1', 'r2'), 't1'))).toBe('drop');
    expect(queuedState(taskMemory(detach(one, 't1', 'r1'), 't1')), 'a staged file taken out lets it go too').toBe('drop');
    expect(queuedState(taskMemory(checked(attach(withNote('x'), 't1', 'r1', 'a.png'), 't1', 'r1', null), 't1'))).toBeNull();
    expect(queuedState(taskMemory(unqueue(memory, 't1'), 't1'))).toBeNull();
    expect(pressQueued(one, 't1'), 'nothing goes while it waits').toBeNull();
  });

  it('a waiting press goes as it was pressed: the revision, the note and the wake of the press, and exactly the files it waited for', () => {
    let memory = chose(attach(withNote('rotated'), 't1', 'r1', 'shot.png'), 'r2', 'run.mp4', mp4);
    memory = queue(memory, pinTask({ revision: 2 }), 'done', KEY, true);
    memory = withTask(memory, { note: 'changed since', wake: false });
    memory = checked(memory, 't1', 'r1', png);
    memory = staged(memory, 't1', 'r2', { ok: true, file: RUN });
    memory = chose(memory, 'r3', 'late.png', png);
    memory = staged(memory, 't1', 'r3', { ok: true, file: { ...SHOT, id: 'b'.repeat(64) } });
    memory = staged(memory, 't1', 'r1', { ok: true, file: SHOT });
    const { memory: after, line } = pressQueued(memory, 't1')!;
    expect(line).toEqual({ v: 1, key: KEY, act: 'done', task: 't1', revision: 2, text: 'rotated', wake: true, files: [{ id: SHOT.id, name: 'shot.png' }, { id: RUN.id, name: 'run.mp4' }] });
    expect(taskMemory(after, 't1')).toMatchObject({ queued: null, pending: { key: KEY, line, state: 'sending' } });
    expect(readLine(lineText(line))).toEqual(line);
  });
});

// The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, M3's Proves; L19, L20, L23; K50):
// a Defer's line and a Move to Open's, what each answer of the door leaves of them, and the same line again.
describe('a deferral and a Move to Open (B8)', () => {
  const SHOT = { id: '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7', kind: 'image/png' as const, bytes: 28 };
  const OPEN = pinTask({ revision: 2 });
  const DEFERRED = pinTask({ revision: 2, deferred: { seq: 7, at: '2026-11-27T16:20:00.000Z', until: '2099-12-10', text: 'after the release', outcome: 't1.1' } });
  // a draft with a note and a staged file
  const drafted = (note: string) => staged(checked(attach(withNote(note), 't1', 'r1', 'shot.png'), 't1', 'r1', { ok: true, kind: 'image/png' }), 't1', 'r1', { ok: true, file: SHOT });
  const deferred = (key: string, verdict: Partial<BoardDeferVerdict> = {}): BoardActResult => ({ ok: true, verdicts: [], deferred: [{ v: 1, key, act: 'defer', verdict: 'applied', task: 't1', revision: 2, state: 'open', outcome: 't1.1', told: 'now', ...verdict } as BoardDeferVerdict] });
  const undeferred = (key: string, verdict: Partial<BoardDeferVerdict> = {}): BoardActResult => ({ ok: true, verdicts: [], deferred: [{ v: 1, key, act: 'undefer', verdict: 'applied', task: 't1', revision: 2, state: 'open', ...verdict } as BoardDeferVerdict] });

  it('a Defer builds its line from the task’s revision, the note, the day and the wake it was given, and keeps it pending: a line the door reads', () => {
    const { memory, line } = press(withNote('after the release'), OPEN, 'defer', KEY, null, '2099-12-10');
    expect(line).toEqual({ v: 1, key: KEY, act: 'defer', task: 't1', revision: 2, text: 'after the release', until: '2099-12-10', wake: null });
    expect(lineText(line)).toBe('{"v":1,"key":"5eed0000-0000-4000-8000-00000000c001","act":"defer","task":"t1","revision":2,"text":"after the release","until":"2099-12-10","wake":null}');
    expect(readLine(lineText(line))).toEqual(line);
    expect(taskMemory(memory, 't1').pending).toEqual({ key: KEY, line, state: 'sending' });
    expect(press(EMPTY_BOARD_MEMORY, OPEN, 'defer', KEY, false).line, 'no date and no note: `until` null, the text empty').toEqual({ v: 1, key: KEY, act: 'defer', task: 't1', revision: 2, text: '', until: null, wake: false });
    expect(press(EMPTY_BOARD_MEMORY, OPEN, 'defer', KEY, true, '2099-12-07').line).toMatchObject({ until: '2099-12-07', wake: true });
  });

  it('a Defer carries the note and no file, whatever the draft holds (L23)', () => {
    const { line } = press(drafted('after the release'), OPEN, 'defer', KEY, null, '2099-12-10');
    expect(line).toEqual({ v: 1, key: KEY, act: 'defer', task: 't1', revision: 2, text: 'after the release', until: '2099-12-10', wake: null });
    expect(carriesFiles(line)).toBe(false);
  });

  it('a Move to Open names the task alone, whatever the draft and the wake hold', () => {
    const { memory, line } = press(drafted('a note kept'), DEFERRED, 'undefer', KEY, true, '2099-12-10');
    expect(line).toEqual({ v: 1, key: KEY, act: 'undefer', task: 't1' });
    expect(lineText(line)).toBe('{"v":1,"key":"5eed0000-0000-4000-8000-00000000c001","act":"undefer","task":"t1"}');
    expect(taskMemory(memory, 't1').pending).toEqual({ key: KEY, line, state: 'sending' });
  });

  it('told to, a Defer and a Move to Open name the deferral the task shows, null for none (H8’s T7); no other act does', () => {
    const named = (task: BoardTask, act: 'defer' | 'undefer' | 'done') => press(withNote(''), task, act, KEY, null, null, 't1', true).line;
    expect(named(OPEN, 'defer')).toEqual({ v: 1, key: KEY, act: 'defer', task: 't1', revision: 2, text: '', until: null, wake: null, deferral: null });
    expect(named(DEFERRED, 'defer')).toMatchObject({ act: 'defer', deferral: 't1.1' });
    expect(named(DEFERRED, 'undefer')).toEqual({ v: 1, key: KEY, act: 'undefer', task: 't1', deferral: 't1.1' });
    expect(named(DEFERRED, 'done')).not.toHaveProperty('deferral');
    for (const act of ['defer', 'undefer'] as const) expect(readLine(lineText(named(DEFERRED, act)))).toEqual(named(DEFERRED, act));
  });

  it('a Move to Open answered `stale`, in the answer’s `undeferStale` (H8’s T7): the pending line goes, the note stays, and the verdict is the card’s to say', () => {
    const { memory } = press(drafted('a note kept'), DEFERRED, 'undefer', KEY, null, null, 't1', true);
    const verdict = { v: 1 as const, key: KEY, act: 'undefer' as const, verdict: 'stale' as const, task: 't1', revision: 2, state: 'open' as const };
    const kept = answered(memory, KEY, { ok: true, verdicts: [], undeferStale: [verdict] });
    expect(taskMemory(kept, 't1')).toMatchObject({ note: 'a note kept', pending: null, verdict });
    expect(taskMemory(kept, 't1').files.map((file) => file.name)).toEqual(['shot.png']);
    expect(kept.second).toEqual([]);
  });

  it('a press while a deferral is pending answers that line, a Move to Open pressed meanwhile among them', () => {
    const first = press(withNote('x'), OPEN, 'defer', KEY, null, '2099-12-10');
    expect(press(first.memory, DEFERRED, 'undefer', NEXT, null).line).toBe(first.line);
    expect(press(first.memory, OPEN, 'done', NEXT, null).line).toBe(first.line);
  });

  it('a deferral applied: the note and the pending line go, the draft’s files stay on the card (L23), and nothing is said at the list’s head', () => {
    const memory = answered(press(drafted('after the release'), OPEN, 'defer', KEY, null, '2099-12-10').memory, KEY, deferred(KEY));
    const kept = taskMemory(memory, 't1');
    expect(kept).toMatchObject({ note: '', pending: null, verdict: { act: 'defer', verdict: 'applied' } });
    expect(kept.files.map((file) => [file.name, file.state])).toEqual([['shot.png', 'staged']]);
    expect(memory.second).toEqual([]);
  });

  it('a Move to Open applied, or answered `open`: the pending line goes, the note and the files stay, and nothing is said', () => {
    for (const verdict of ['applied', 'open'] as const) {
      const memory = answered(press(drafted('a note kept'), DEFERRED, 'undefer', KEY, null).memory, KEY, undeferred(KEY, { verdict }));
      const kept = taskMemory(memory, 't1');
      expect(kept, verdict).toMatchObject({ note: 'a note kept', pending: null });
      expect(kept.files.map((file) => file.name), verdict).toEqual(['shot.png']);
      expect(memory.second, `${verdict}: no note at the list’s head`).toEqual([]);
    }
  });

  it('stale, until-past, unknown and key-reused: the pending line goes, the note and the verdict stay, and the list’s head says nothing', () => {
    for (const verdict of [
      { v: 1, key: KEY, act: 'defer', verdict: 'stale', task: 't1', revision: 3, state: 'open' },
      { v: 1, key: KEY, act: 'defer', verdict: 'refused', reason: 'until-past' },
      { v: 1, key: KEY, act: 'defer', verdict: 'unknown', task: 't1' },
      { v: 1, key: KEY, act: 'defer', verdict: 'refused', reason: 'key-reused' },
    ] as BoardDeferVerdict[]) {
      const memory = answered(press(withNote('after the release'), OPEN, 'defer', KEY, null, '2020-01-01').memory, KEY, { ok: true, verdicts: [], deferred: [verdict] });
      expect(taskMemory(memory, 't1'), JSON.stringify(verdict)).toMatchObject({ note: 'after the release', pending: null, verdict });
      expect(memory.second).toEqual([]);
    }
  });

  it('closed, for either act: the pending line goes, and the list’s head says what the task had become (K15)', () => {
    const defer = answered(press(withNote('x'), OPEN, 'defer', KEY, null).memory, KEY, { ok: true, verdicts: [], deferred: [{ v: 1, key: KEY, act: 'defer', verdict: 'closed', task: 't1', revision: 2, state: 'done' }] });
    expect(taskMemory(defer, 't1')).toMatchObject({ note: 'x', pending: null });
    expect(defer.second).toEqual([{ task: 't1', state: 'done' }]);
    const undefer = answered(press(EMPTY_BOARD_MEMORY, DEFERRED, 'undefer', KEY, null).memory, KEY, { ok: true, verdicts: [], deferred: [{ v: 1, key: KEY, act: 'undefer', verdict: 'closed', task: 't1', revision: 2, state: 'withdrawn' }] });
    expect(undefer.second).toEqual([{ task: 't1', state: 'withdrawn' }]);
  });

  it('no verdict for its key, busy or failed: not sent under the same key, offered again as the same bytes (P11)', () => {
    for (const act of ['defer', 'undefer'] as const) {
      for (const result of [{ ok: true, verdicts: [] }, { ok: true, verdicts: [], deferred: [] }, { ok: false, why: 'busy', message: 'no' }, { ok: false, why: 'failed', message: 'no' }] as BoardActResult[]) {
        const { memory, line } = press(withNote('after the release'), act === 'defer' ? OPEN : DEFERRED, act, KEY, null, '2099-12-10');
        const after = answered(memory, KEY, result);
        expect(taskMemory(after, 't1').pending, `${act} ${JSON.stringify(result)}`).toEqual({ key: KEY, line, state: 'not-sent' });
        const offered = again(after, 't1')!;
        expect(lineText(offered.line)).toBe(lineText(line));
        expect(offered.line.key).toBe(KEY);
      }
    }
  });

  it('a call refused whole: the line goes, the note stays for a new press', () => {
    const memory = answered(press(withNote('after the release'), OPEN, 'defer', KEY, null, '2099-12-10').memory, KEY, { ok: false, why: 'refused', message: 'no' });
    expect(taskMemory(memory, 't1')).toMatchObject({ note: 'after the release', pending: null });
  });

  it('verdictFor finds a deferral’s verdict in `deferred`', () => {
    const result = deferred(NEXT);
    expect(verdictFor(result, NEXT)).toBe(result.ok ? result.deferred![0] : undefined);
    expect(verdictFor(result, KEY)).toBeUndefined();
  });
});

describe('a dismissal (B8, M6; §47, L39, K57)', () => {
  const OPEN = pinTask({ revision: 2 });
  const DEFERRED = pinTask({ revision: 2, deferred: { seq: 7, at: '2026-11-27T16:20:00.000Z', until: null, text: '', outcome: 't1.1' } });
  const dismissed = (key: string, verdict: Partial<BoardDismissVerdict> = {}): BoardActResult => ({ ok: true, verdicts: [], dismissed: [{ v: 1, key, act: 'dismiss', verdict: 'applied', task: 't1', revision: 2, state: 'done', ...verdict } as BoardDismissVerdict] });

  it('builds its line from the task’s revision and the note, with no wake and no file, whatever the wake and the draft hold, and keeps it pending', () => {
    const { memory, line } = press(withNote('already merged'), OPEN, 'dismiss', KEY, true);
    expect(line).toEqual({ v: 1, key: KEY, act: 'dismiss', task: 't1', revision: 2, text: 'already merged' });
    expect(lineText(line)).toBe('{"v":1,"key":"5eed0000-0000-4000-8000-00000000c001","act":"dismiss","task":"t1","revision":2,"text":"already merged"}');
    expect(readLine(lineText(line))).toEqual(line);
    expect(carriesFiles(line)).toBe(false);
    expect(taskMemory(memory, 't1').pending).toEqual({ key: KEY, line, state: 'sending' });
    expect(press(EMPTY_BOARD_MEMORY, DEFERRED, 'dismiss', KEY, null).line, 'with no note, of a deferred task').toEqual({ v: 1, key: KEY, act: 'dismiss', task: 't1', revision: 2, text: '' });
  });

  it('a press while a dismissal is pending answers that line', () => {
    const first = press(withNote('x'), OPEN, 'dismiss', KEY, null);
    expect(press(first.memory, OPEN, 'done', NEXT, null).line).toBe(first.line);
  });

  it('applied, found in `dismissed`: the note and the pending line go, the verdict stays to be read, and the list’s head says nothing', () => {
    const memory = answered(press(withNote('already merged'), OPEN, 'dismiss', KEY, null).memory, KEY, dismissed(KEY));
    expect(taskMemory(memory, 't1')).toMatchObject({ note: '', pending: null, verdict: { act: 'dismiss', verdict: 'applied' } });
    expect(memory.second).toEqual([]);
  });

  it('stale, unknown and key-reused: the pending line goes, the note and the verdict stay (K57)', () => {
    for (const verdict of [
      { v: 1, key: KEY, act: 'dismiss', verdict: 'stale', task: 't1', revision: 3, state: 'open' },
      { v: 1, key: KEY, act: 'dismiss', verdict: 'unknown', task: 't1' },
      { v: 1, key: KEY, act: 'dismiss', verdict: 'refused', reason: 'key-reused' },
    ] as BoardDismissVerdict[]) {
      const memory = answered(press(withNote('already merged'), OPEN, 'dismiss', KEY, null).memory, KEY, { ok: true, verdicts: [], dismissed: [verdict] });
      expect(taskMemory(memory, 't1'), JSON.stringify(verdict)).toMatchObject({ note: 'already merged', pending: null, verdict });
      expect(memory.second).toEqual([]);
    }
  });

  it('closed: the pending line goes, the note stays, and the list’s head says what the task had become (K15)', () => {
    const memory = answered(press(withNote('x'), OPEN, 'dismiss', KEY, null).memory, KEY, dismissed(KEY, { verdict: 'closed', state: 'declined' }));
    expect(taskMemory(memory, 't1')).toMatchObject({ note: 'x', pending: null });
    expect(memory.second).toEqual([{ task: 't1', state: 'declined' }]);
  });

  it('no verdict for its key, busy or failed: not sent under the same key, offered again as the same bytes (P11)', () => {
    for (const result of [{ ok: true, verdicts: [] }, { ok: true, verdicts: [], dismissed: [] }, { ok: false, why: 'busy', message: 'no' }, { ok: false, why: 'failed', message: 'no' }] as BoardActResult[]) {
      const { memory, line } = press(withNote('already merged'), OPEN, 'dismiss', KEY, null);
      const after = answered(memory, KEY, result);
      expect(taskMemory(after, 't1').pending, JSON.stringify(result)).toEqual({ key: KEY, line, state: 'not-sent' });
      const offered = again(after, 't1')!;
      expect(lineText(offered.line)).toBe(lineText(line));
      expect(offered.line.key).toBe(KEY);
    }
  });

  it('verdictFor finds a dismissal’s verdict in `dismissed`', () => {
    const result = dismissed(NEXT);
    expect(verdictFor(result, NEXT)).toBe(result.ok ? result.dismissed![0] : undefined);
    expect(verdictFor(result, KEY)).toBeUndefined();
  });
});

// The hosted store's H7 (S3, S4): on a board of several machines the memory is keyed by the task's key, `<ref>/<id>`, and
// a line names the task's own id; what the memory keeps of a press is by its key at the hub
describe('a task among several machines’ (H7: S3)', () => {
  const STUDIO = 'studio-0000000000a1';
  const at = taskKey(STUDIO, 't1');

  it('keeps a press under the task’s key and writes the task’s own id on the line', () => {
    const { memory, line } = press(withNote('paid', at), pinTask(), 'done', KEY, null, null, at);
    expect(line.task).toBe('t1');
    expect(readLine(JSON.stringify(line))).toEqual(line);
    expect(Object.keys(memory.tasks)).toEqual([at]);
    expect(taskMemory(memory, at).pending).toEqual({ key: KEY, line, state: 'sending' });
    expect(again({ ...memory, tasks: { [at]: { ...taskMemory(memory, at), pending: { key: KEY, line, state: 'not-sent' } } } }, at)?.line.task).toBe('t1');
  });

  it('presses a queued act from its key with the task’s own id', () => {
    let memory = attach(withNote('see the shot', at), at, 'r1', 'shot.png');
    memory = checked(memory, at, 'r1', { ok: true, kind: 'image/png' } as AttachedCheck);
    memory = queue(memory, pinTask(), 'comment', KEY, null, at);
    memory = staged(memory, at, 'r1', { ok: true, file: { id: '1'.repeat(64), kind: 'image/png', bytes: 445 } });
    const going = pressQueued(memory, at);
    expect(going?.line.task).toBe('t1');
    expect(taskMemory(going!.memory, at).pending?.line).toBe(going!.line);
    expect(going!.memory.tasks.t1).toBeUndefined();
  });

  it('records a `seen` under the key and names the task’s own id', () => {
    const { memory, line } = opened(EMPTY_BOARD_MEMORY, pinTask({ updated: true }), 9, KEY, at);
    expect(line).toEqual({ v: 1, key: KEY, act: 'seen', task: 't1', seq: 9 });
    expect(taskMemory(memory, at).seen).toBe(9);
    expect(memory.tasks.t1).toBeUndefined();
  });

  it('keeps an act’s trouble under the key the line was pressed under', () => {
    const { memory, line } = press(withNote('paid', at), pinTask(), 'done', KEY, null, null, at);
    const troubled = actTrouble(memory, line, { ok: false, why: 'failed', message: 'no answer' }, false, at);
    expect(taskMemory(troubled, at).trouble).toEqual({ key: KEY, message: 'no answer', cannot: false, answered: false });
    expect(troubled.tasks.t1).toBeUndefined();
  });
});

describe('what the memory keeps of a press (H7: S4)', () => {
  it('marks a press’s note closed by its machine and its key, and keeps nothing else of it', () => {
    const studio = pressMark('studio-0000000000a1', 'press-1');
    const loft = pressMark('loft-00000000000000b2', 'press-1');
    expect(studio).not.toBe(loft); // each machine's hub keys its own presses
    const folded: BoardMemory = { ...EMPTY_BOARD_MEMORY, presses: { [studio]: 'folded', [loft]: 'folded' } };
    expect(closePress(folded, studio).presses).toEqual({ [studio]: 'closed', [loft]: 'folded' });
    expect(closePress(EMPTY_BOARD_MEMORY, loft).presses).toEqual({ [loft]: 'closed' });
    expect(closePress(folded, studio).tasks).toBe(folded.tasks);
  });
});

describe('an answer settles the task it was pressed for (H7: S3)', () => {
  // two parts' hosts may mint one key: the task's key the line was pressed under says which pending act it answers
  const STUDIO = taskKey('studio-0000000000a1', 't1');
  const LOFT = taskKey('loft-00000000000000b2', 't1');
  const both = (state: 'sending' | 'not-sent'): BoardMemory => {
    const line = press(withNote('paid', STUDIO), pinTask(), 'done', KEY, null, null, STUDIO).line;
    return { ...EMPTY_BOARD_MEMORY, tasks: { [STUDIO]: { ...taskMemory(EMPTY_BOARD_MEMORY, STUDIO), note: 'paid', pending: { key: KEY, line, state } }, [LOFT]: { ...taskMemory(EMPTY_BOARD_MEMORY, LOFT), note: 'mine', pending: { key: KEY, line, state } } } };
  };

  it('answers only the named task’s pending act', () => {
    const settled = answered(both('sending'), KEY, verdicts(applied(KEY)), LOFT);
    expect(taskMemory(settled, LOFT).pending).toBeNull();
    expect(taskMemory(settled, LOFT).note).toBe('');
    expect(taskMemory(settled, STUDIO).pending?.state).toBe('sending');
    expect(taskMemory(settled, STUDIO).note).toBe('paid');
  });

  it('holds only the named task’s line', () => {
    const held = hold(both('not-sent'), KEY, LOFT);
    expect(taskMemory(held, LOFT).pending?.state).toBe('held');
    expect(taskMemory(held, STUDIO).pending?.state).toBe('not-sent');
  });

  it('answers nothing where the named task holds no act under the key, and the first holder where none is named', () => {
    expect(answered(both('sending'), NEXT, verdicts(applied(NEXT)), LOFT)).toEqual(both('sending'));
    const first = answered(both('sending'), KEY, verdicts(applied(KEY)));
    expect(taskMemory(first, STUDIO).pending).toBeNull(); // a board of one: as before
  });
});

describe('a store’s press (H7’s M3: S5, S11)', () => {
  const AT = taskKey('studio-0000000000a1', 't1');
  const MARK = pressMark('studio-0000000000a1', 'press-1');
  const staged = { ref: 'r1', name: 'shot.png', kind: 'image/png' as const, state: 'staged' as const, file: { id: '1'.repeat(64), name: 'shot.png', kind: 'image/png' as const, bytes: 445 } };
  const sending = (act: 'done' | 'comment' | 'defer' | 'undefer' | 'reopen' | 'dismiss', note = 'paid') => {
    const from = withTask(withNote(note, AT), { files: [staged], wake: true }, AT);
    return press(from, pinTask(), act, KEY, null, act === 'defer' ? '2026-12-20' : null, AT);
  };

  describe('recorded: what a press the hub took, or whose arrival is not known, leaves', () => {
    it('ends the pending act and takes what the line carried out of the field: a done’s note and files', () => {
      const { memory } = sending('done');
      const left = taskMemory(recorded(withTask(memory, { trouble: { key: NEXT, message: 'busy', cannot: false, answered: true } }, AT), KEY, AT), AT);
      expect(left).toMatchObject({ pending: null, note: '', files: [], trouble: null, wake: true });
    });

    it('takes a deferral’s, a reopen’s and a dismissal’s note alone, and nothing for a Move to Open', () => {
      for (const act of ['defer', 'reopen', 'dismiss'] as const) {
        const left = taskMemory(recorded(sending(act).memory, KEY, AT), AT);
        expect(left.pending).toBeNull();
        expect(left.note).toBe('');
        expect(left.files).toEqual([staged]);
      }
      const undefer = taskMemory(recorded(sending('undefer').memory, KEY, AT), AT);
      expect(undefer).toMatchObject({ pending: null, note: 'paid', files: [staged] });
    });

    it('changes nothing where the task holds no pending act under the key', () => {
      const { memory } = sending('done');
      expect(recorded(memory, NEXT, AT)).toBe(memory);
      expect(recorded(memory, KEY, taskKey('loft-00000000000000b2', 't1'))).toBe(memory);
    });
  });

  describe('fold: an answered press, once', () => {
    let made = 0;
    const answer = (rest: Record<string, unknown>): PressStanding => ({ key: 'press-1', state: 'answered', at: '2026-12-06T10:00:00.000Z', ...rest }) as PressStanding;
    const storePress = (line: BoardActLine | null, standing: PressStanding): StorePress<BoardActLine> => ({ key: `press-${(made += 1)}`, record: 't1', recorded: '2026-12-06T09:00:00.000Z', lines: line === null ? null : [line], standing });
    const doneLine = sending('done', 'paid it').line;
    const receipt = (rest: Record<string, unknown>) => answer({ receipt: { v: 1, key: KEY, act: 'done', ...rest }, verdicts: {} });
    const STALE = receipt({ verdict: 'stale', task: 't1', revision: 4, state: 'open' });

    it('puts the sent note back into a field that is empty and no act holds, and marks the press folded', () => {
      const folded = fold(EMPTY_BOARD_MEMORY, MARK, AT, storePress(doneLine, STALE));
      expect(taskMemory(folded, AT).note).toBe('paid it');
      expect(folded.presses).toEqual({ [MARK]: 'folded' });
    });

    it('leaves a field that holds other words, or that an act holds, as it is', () => {
      const typed = fold(withNote('newer', AT), MARK, AT, storePress(doneLine, STALE));
      expect(taskMemory(typed, AT).note).toBe('newer');
      expect(typed.presses).toEqual({ [MARK]: 'folded' });
      const out = sending('done', '').memory; // a Done with no words is being sent, and another press's answer lands meanwhile
      const during = fold(out, MARK, AT, storePress(doneLine, STALE));
      expect(taskMemory(during, AT).note).toBe('');
      expect(taskMemory(during, AT).pending).toEqual(taskMemory(out, AT).pending);
      const queued = withTask(EMPTY_BOARD_MEMORY, { queued: { act: 'comment', key: NEXT, refs: [], revision: 2, text: '', wake: null } }, AT);
      expect(taskMemory(fold(queued, MARK, AT, storePress(doneLine, STALE)), AT).note).toBe('');
    });

    it('folds once: a press marked already changes nothing', () => {
      const once = fold(EMPTY_BOARD_MEMORY, MARK, AT, storePress(doneLine, STALE));
      const emptied = withTask(once, { note: '' }, AT);
      expect(fold(emptied, MARK, AT, storePress(doneLine, STALE))).toBe(emptied);
    });

    it('changes nothing but the mark for an applied answer, an undefer’s `open` among them', () => {
      const typed = withNote('typed since', AT);
      const applied = fold(typed, MARK, AT, storePress(doneLine, receipt({ verdict: 'applied', task: 't1', revision: 4, state: 'done', outcome: 't1.9', told: 'now' })));
      expect(applied).toEqual({ ...typed, presses: { [MARK]: 'folded' } });
      const undefer = sending('undefer').line;
      const open = fold(EMPTY_BOARD_MEMORY, MARK, AT, storePress(undefer, answer({ receipt: { v: 1, key: KEY, act: 'undefer', verdict: 'open', task: 't1', revision: 3, state: 'open' }, verdicts: {} })));
      expect(open).toEqual({ ...EMPTY_BOARD_MEMORY, presses: { [MARK]: 'folded' } });
    });

    it('adds K15’s note for a `closed`, and for a reopen’s `open`', () => {
      expect(fold(EMPTY_BOARD_MEMORY, MARK, AT, storePress(doneLine, receipt({ verdict: 'closed', task: 't1', revision: 4, state: 'declined' }))).second).toEqual([{ task: AT, state: 'declined' }]);
      const reopen = sending('reopen', 'again').line;
      const open = fold(EMPTY_BOARD_MEMORY, MARK, AT, storePress(reopen, answer({ receipt: { v: 1, key: KEY, act: 'reopen', verdict: 'open', task: 't1', revision: 4, state: 'open' }, verdicts: {} })));
      expect(open.second).toEqual([{ task: AT, state: 'open' }]);
      expect(taskMemory(open, AT).note).toBe('again');
    });

    it('closes a cancel at once where its note went back into the field, or it had none, and keeps it folded where not', () => {
      const cancelled = answer({ end: 'cancelled' });
      expect(fold(EMPTY_BOARD_MEMORY, MARK, AT, storePress(doneLine, cancelled)).presses).toEqual({ [MARK]: 'closed' });
      expect(fold(EMPTY_BOARD_MEMORY, MARK, AT, storePress(sending('done', '').line, cancelled)).presses).toEqual({ [MARK]: 'closed' });
      const typed = fold(withNote('newer', AT), MARK, AT, storePress(doneLine, cancelled));
      expect(typed.presses).toEqual({ [MARK]: 'folded' });
      expect(taskMemory(typed, AT).note).toBe('newer');
    });

    it('gives nothing back where the host holds no line, and never folds a `seen`', () => {
      const noLine = fold(EMPTY_BOARD_MEMORY, MARK, AT, storePress(null, STALE));
      expect(noLine).toEqual({ ...EMPTY_BOARD_MEMORY, presses: { [MARK]: 'folded' } });
      const seen = { v: 1 as const, key: KEY, act: 'seen' as const, task: 't1', seq: 4 };
      expect(fold(EMPTY_BOARD_MEMORY, MARK, AT, storePress(seen, answer({ refusal: 'read-only' })))).toBe(EMPTY_BOARD_MEMORY);
      expect(fold(EMPTY_BOARD_MEMORY, MARK, AT, storePress(null, answer({ receipt: { v: 1, key: KEY, act: 'seen', verdict: 'applied', task: 't1', revision: 3, state: 'open' }, verdicts: {} })))).toBe(EMPTY_BOARD_MEMORY);
    });

    it('reads a receipt for another line as one it cannot read: not applied, its note given back', () => {
      const other = receipt({ key: NEXT, verdict: 'applied', task: 't1', revision: 4, state: 'done', outcome: 't1.9', told: 'now' });
      const folded = fold(EMPTY_BOARD_MEMORY, MARK, AT, storePress(doneLine, other));
      expect(taskMemory(folded, AT).note).toBe('paid it');
      expect(folded.presses).toEqual({ [MARK]: 'folded' });
    });

    it('marks an applied press shown once, for good: no later fold or mark takes it back', () => {
      const applied = storePress(doneLine, receipt({ verdict: 'applied', task: 't1', revision: 4, state: 'done', outcome: 't1.9', told: 'now' }));
      const shown = settlePress(EMPTY_BOARD_MEMORY, MARK);
      expect(shown.presses).toEqual({ [MARK]: 'shown' });
      expect(settlePress(shown, MARK)).toBe(shown);
      expect(fold(shown, MARK, AT, applied)).toBe(shown);
      expect(settlePress(fold(EMPTY_BOARD_MEMORY, MARK, AT, applied), MARK).presses).toEqual({ [MARK]: 'shown' });
    });

    it('folds nothing of a press that is not answered', () => {
      for (const standing of [{ state: 'waiting' }, { state: 'handed' }, { state: 'unknown' }] as const) expect(fold(EMPTY_BOARD_MEMORY, MARK, AT, storePress(doneLine, standing))).toBe(EMPTY_BOARD_MEMORY);
    });
  });
});
