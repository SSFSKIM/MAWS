// What a surface holds of the board between renders (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §13;
// P11, P12, P13; K9, K12, K15): the line a press makes, what each answer of the door leaves of it, the same line again,
// and when a `seen` goes. Over the pin's own list and lines, so a line here is one the door reads.
import { describe, expect, it } from 'vitest';
import { readLine } from '@shared/task-board/lines';
import type { BoardActResult, BoardDeferVerdict, BoardTask, BoardVerdict } from '@shared/task-board/model';
import { lineText } from '@shared/task-board/lines';
import type { AttachedCheck } from '@shared/attached-files/stage';
import { again, answered, attach, checked, detach, fold, pressMark, recorded, DRAFT_FILES_MAX, EMPTY_BOARD_MEMORY, opened, press, pressQueued, queue, queuedState, staged, taskMemory, unqueue, viewing, wakeChoice, type BoardMemory } from './memory';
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

describe('answered (K12, K15)', () => {
  const pressed = () => press(withNote('logged in'), pinTask(), 'done', KEY, null);

  it('closed: the pending act goes, the note and the verdict stay, and the note at the list’s head says what the task had become (K15), once a task', () => {
    for (const state of ['done', 'declined', 'withdrawn'] as const) {
      const memory = answered(pressed().memory, KEY, verdicts(closed(KEY, state)));
      expect(taskMemory(memory, 't1')).toMatchObject({ note: 'logged in', pending: null, verdict: closed(KEY, state) });
      expect(memory.second).toEqual([{ task: 't1', state }]);
    }
    const once = answered(pressed().memory, KEY, verdicts(closed(KEY, 'done')));
    const twice = answered(press(once, pinTask(), 'done', NEXT, null).memory, NEXT, verdicts(closed(NEXT, 'done')));
    expect(twice.second).toEqual([{ task: 't1', state: 'done' }]);
  });

  it('a result that carries no verdict for the key is not an answer: the act is offered again', () => {
    const { memory, line } = pressed();
    expect(taskMemory(answered(memory, KEY, verdicts()), 't1').pending).toEqual({ key: KEY, line, state: 'not-sent' });
  });
});

describe('again (P11)', () => {
  it('offers nothing where nothing waits, or where the act is still being sent', () => {
    expect(again(EMPTY_BOARD_MEMORY, 't1')).toBeNull();
    expect(again(press(withNote('x'), pinTask(), 'comment', KEY, null).memory, 't1')).toBeNull();
  });
});

describe('opened (P13)', () => {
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

  it('lets a waiting remote press go if the same picture was attached twice, and keeps the first copy', () => {
    const at = taskKey('studio-0000000000a1', 't1');
    let memory = EMPTY_BOARD_MEMORY;
    for (const ref of ['first', 'second']) {
      memory = checked(attach(memory, at, ref, ref + '.png'), at, ref, { ok: true, kind: 'image/png' });
    }
    memory = queue(memory, pinTask({ revision: 2 }), 'comment', KEY, null, at);
    for (const ref of ['first', 'second']) memory = staged(memory, at, ref, { ok: true, file: SHOT });
    expect(queuedState(taskMemory(memory, at))).toBe('drop');
    expect(taskMemory(memory, at).files).toMatchObject([{ state: 'staged' }, { state: 'refused', why: 'duplicate' }]);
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

  it('a Move to Open answered `stale`, in the answer’s `undeferStale` (H8’s T7): the pending line goes, the note stays, and the verdict is the card’s to say', () => {
    const { memory } = press(drafted('a note kept'), DEFERRED, 'undefer', KEY, null, null, 't1', true);
    const verdict = { v: 1 as const, key: KEY, act: 'undefer' as const, verdict: 'stale' as const, task: 't1', revision: 2, state: 'open' as const };
    const kept = answered(memory, KEY, { ok: true, verdicts: [], undeferStale: [verdict] });
    expect(taskMemory(kept, 't1')).toMatchObject({ note: 'a note kept', pending: null, verdict });
    expect(taskMemory(kept, 't1').files.map((file) => file.name)).toEqual(['shot.png']);
    expect(kept.second).toEqual([]);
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
});

describe('an answer settles the task it was pressed for (H7: S3)', () => {
  // two parts' hosts may mint one key: the task's key the line was pressed under says which pending act it answers
  const STUDIO = taskKey('studio-0000000000a1', 't1');
  const LOFT = taskKey('loft-00000000000000b2', 't1');
  const both = (): BoardMemory => {
    const state = 'sending' as const;
    const line = press(withNote('paid', STUDIO), pinTask(), 'done', KEY, null, null, STUDIO).line;
    return { ...EMPTY_BOARD_MEMORY, tasks: { [STUDIO]: { ...taskMemory(EMPTY_BOARD_MEMORY, STUDIO), note: 'paid', pending: { key: KEY, line, state } }, [LOFT]: { ...taskMemory(EMPTY_BOARD_MEMORY, LOFT), note: 'mine', pending: { key: KEY, line, state } } } };
  };

  it('answers only the named task’s pending act', () => {
    const settled = answered(both(), KEY, verdicts(applied(KEY)), LOFT);
    expect(taskMemory(settled, LOFT).pending).toBeNull();
    expect(taskMemory(settled, LOFT).note).toBe('');
    expect(taskMemory(settled, STUDIO).pending?.state).toBe('sending');
    expect(taskMemory(settled, STUDIO).note).toBe('paid');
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
  });

  describe('fold: an answered press, once', () => {
    let made = 0;
    const answer = (rest: Record<string, unknown>): PressStanding => ({ key: 'press-1', state: 'answered', at: '2026-12-06T10:00:00.000Z', ...rest }) as PressStanding;
    const storePress = (line: BoardActLine | null, standing: PressStanding): StorePress<BoardActLine> => ({ key: `press-${(made += 1)}`, record: 't1', recorded: '2026-12-06T09:00:00.000Z', lines: line === null ? null : [line], standing });
    const doneLine = sending('done', 'paid it').line;
    const receipt = (rest: Record<string, unknown>) => answer({ receipt: { v: 1, key: KEY, act: 'done', ...rest }, verdicts: {} });
    const STALE = receipt({ verdict: 'stale', task: 't1', revision: 4, state: 'open' });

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
  });
});
