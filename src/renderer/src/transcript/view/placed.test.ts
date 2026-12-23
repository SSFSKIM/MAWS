// Mod client repair, U4: where a row a mod placed stands among the drawn rows (placed.ts), for each kind of message it can
// name, through MAWS's folds, a rewind and a history not wholly loaded.
import { describe, expect, it } from 'vitest';
import type { PlacedRow } from '@shared/engine/surface';
import { mirrorRows } from '../../owner/view/mirror';
import { rowsOf } from '../model/derive';
import { withModRows } from '../model/placed';
import { applyEvents, createState, withUi, type TranscriptState } from '../model/reduce';
import type { Row } from '../model/rows';
import { BASH_RESULT, builder, uuid } from '../model/test-events';

const placed = (id: string, afterUuid: string | null): PlacedRow => ({ plugin: 'p', id, requestId: `req-${id}`, afterUuid });
const names = (rows: readonly Row[]) => rows.filter((row) => row.kind !== 'time').map((row) => (row.kind === 'mod_row' ? `mod:${row.name}` : row.kind));
const stateOf = (b: ReturnType<typeof builder>) => applyEvents(createState(null, null), b.events);
const draw = (state: TranscriptState, rows: readonly PlacedRow[], whole = true) => {
  const drawn = rowsOf(state);
  return withModRows(drawn, drawn, state, rows, whole);
};

// A prompt, a note, two calls of one run, the answer; then a second turn of text alone
function session() {
  const b = builder();
  b.turn('u1', 'Tidy the notes');
  b.text('c1', 0, 'Looking at the folder first.');
  b.toolUse('t1', 'Bash', { command: 'ls notes' }, 'm1', 0);
  b.toolUse('t2', 'Bash', { command: 'wc notes' }, 'm1', 1);
  b.result('t1', 'a.md', { structured: BASH_RESULT('a.md') });
  b.result('t2', '12', { structured: BASH_RESULT('12') });
  b.text('f1', 0, 'Done.');
  b.end(['u1']);
  b.turn('u2', 'Thanks');
  b.text('f2', 0, 'Any time.');
  b.end(['u2']);
  return b;
}
const open = (state: TranscriptState) => withUi(state, { ...state.ui, expandedTurns: new Set(state.order), version: state.ui.version + 1, global: state.ui.global + 1 });

describe('a row a mod placed', () => {
  it('follows its prompt, its text, and the run that draws its call or the call’s result', () => {
    const state = open(stateOf(session()));
    expect(names(rowsOf(state))).toEqual(['user', 'assistant_text', 'group', 'assistant_text', 'divider', 'user', 'assistant_text']);
    expect(names(draw(state, [placed('a', 'u1'), placed('b', 'm1-u0'), placed('c', 't2-result'), placed('d', 'f1-u0'), placed('e', 'f2-u0')])))
      .toEqual(['user', 'mod:a', 'assistant_text', 'group', 'mod:b', 'mod:c', 'assistant_text', 'mod:d', 'divider', 'user', 'assistant_text', 'mod:e']);
  });

  it('stays in sight after the nearest row before it while a closed turn folds its work', () => {
    const state = stateOf(session());
    expect(names(rowsOf(state))).toEqual(['user', 'assistant_text', 'divider', 'user', 'assistant_text']);
    expect(names(draw(state, [placed('a', 't2-result')]))).toEqual(['user', 'mod:a', 'assistant_text', 'divider', 'user', 'assistant_text']);
  });

  it('stands after the line of the closed stretch that holds its message, and after the message once it is open', () => {
    const state = open(stateOf(session()));
    const all = rowsOf(state);
    const closed = mirrorRows(all, {});
    const key = (closed.find((row) => row.kind === 'record_fold') as Extract<Row, { kind: 'record_fold' }>).stretch;
    expect(names(withModRows(closed, all, state, [placed('a', 't2-result')], true)).slice(0, 3)).toEqual(['user', 'record_fold', 'mod:a']);
    const opened = names(withModRows(mirrorRows(all, { openStretches: new Set([key]) }), all, state, [placed('a', 't2-result')], true));
    expect(opened.slice(opened.indexOf('group'), opened.indexOf('group') + 2)).toEqual(['group', 'mod:a']);
  });

  it('that names a command stands after what the command put out, in its turn or after it, and before the next message', () => {
    const output = (b: ReturnType<typeof builder>, id: string, text: string) =>
      b.emit('user.message', { messageUuid: uuid(id), content: `<local-command-stdout>${text}</local-command-stdout>`, isReplay: false, isSynthetic: false, origin: 'local-command', bash: null });
    const b = builder();
    b.turn('u1', '/c-status');
    output(b, 'o1', 'status set');
    output(b, 'o2', 'and shown');
    b.end(['u1']);
    b.turn('u2', '/c-place');
    b.end(['u2']);
    output(b, 'o3', 'placed');
    b.turn('u3', 'Thanks');
    b.text('f1', 0, 'Any time.');
    output(b, 'o4', 'of a command with no line of its own');
    b.end(['u3']);
    expect(names(draw(stateOf(b), [placed('a', 'u1'), placed('b', 'u2'), placed('c', 'u3'), placed('d', 'f1-u0')])).filter((name) => name !== 'divider'))
      .toEqual(['user', 'local_command', 'local_command', 'mod:a', 'user', 'local_command', 'mod:b', 'user', 'mod:c', 'assistant_text', 'mod:d', 'local_command']);
  });

  it('stands before the line of a turn that still runs', () => {
    const b = builder();
    b.turn('u1', 'Tidy the notes');
    b.toolUse('t1', 'Bash', { command: 'ls notes' });
    const rows = names(draw(stateOf(b), [placed('a', 'msg-t1-u0')]));
    expect(rows.slice(-2)).toEqual(['mod:a', 'divider']);
  });

  it('follows the last notice of a message that carries several arrivals, a task’s end known by its run', () => {
    const b = builder();
    const end = (runId: string) => ({ class: 'task' as const, taskId: runId, toolUseId: null, runId, outcome: 'completed' as const, summary: `${runId} completed`, durationMs: null, outputFile: null, detail: null });
    b.emit('turn.started', { userMessageUuid: uuid('n1'), origin: 'task-notification' });
    b.emit('user.message', { messageUuid: uuid('n1'), content: '…', isReplay: true, isSynthetic: true, origin: 'task-notification', bash: null, arrival: [end('run-1'), end('run-2')] });
    b.text('f1', 0, 'Both are done.');
    b.end(['n1']);
    expect(names(draw(stateOf(b), [placed('a', 'n1')]))).toEqual(['notice', 'notice', 'mod:a', 'assistant_text']);
  });

  it('waits while its message is not loaded; one that names none starts the conversation once it is loaded whole', () => {
    const state = stateOf(session());
    const drawn = rowsOf(state);
    expect(draw(state, [placed('a', 'far-above'), placed('b', null)], false)).toBe(drawn);
    expect(names(draw(state, [placed('a', 'far-above'), placed('b', null)]))[0]).toBe('mod:b');
  });

  it('goes with a message rewound away', () => {
    const b = session();
    b.emit('boundary.rewind', { targetMessageUuid: uuid('u2'), precedingAssistantUuid: null, prefillText: null });
    expect(names(draw(stateOf(b), [placed('a', 'f1-u0'), placed('b', 'f2-u0')])).filter((name) => name.startsWith('mod:'))).toEqual(['mod:a']);
  });

  it('is one object while it is one row, so the list redraws nothing', () => {
    const state = stateOf(session());
    const row = placed('a', 'f1-u0');
    const of = () => draw(state, [row]).find((drawn) => drawn.kind === 'mod_row');
    expect(of()).toBe(of());
  });
});
