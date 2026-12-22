import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, MessageUuid, SessionId, TaskId, ToolUseId } from '@shared/graph/ids';
import { parseTranscriptRecord } from '@shared/wire/transcript';
import { createBackfillContext, recordToEvents } from '../../../../engine-host/fs/backfill'; // P5 O9: a delivery read from disk
import { afterEach, describe, expect, it } from 'vitest';
import { heldRow, restingRows, rowsOf, staysInView, turnDerivations, turnRows, turnSummary, withAllExpanded, withPlacedRows, withQueueTail } from './derive';
import { disclosureKeyOf } from './groups';
import { dividerCopy, HANDOVER_REINIT_COPY } from './copy';
import { journalToEvents } from '../dev/journal'; // UX wave U2: a recording read up to a seq
import { loadUxwaveJournal } from '../../../../../test/support/fixtures';
import { cellId, rowId, turnId } from './keys';
import { applyEvents, createState, withAgents, withUi, type AgentLookup } from './reduce';
import type { Row, SubagentRef } from './rows';
import { api, BASH_RESULT, builder, request, task, tool, uuid, type Builder } from './test-events';
import type { CarriedArrival } from '@shared/engine/arrival-schema';
import { configureTime } from './time';

const reduce = (events: SessionEvent[]) => applyEvents(createState(null, null), events);
const rows = (events: SessionEvent[]) => rowsOf(withAllExpanded(reduce(events)));
const kinds = (list: Row[]) => list.map((row) => row.kind);
const find = <K extends Row['kind']>(list: Row[], kind: K, n = 0) => list.filter((row): row is Extract<Row, { kind: K }> => row.kind === kind)[n];
const group = (list: Row[], n = 0) => find(list, 'group', n);

afterEach(() => configureTime(null));

// Board ticket 789 (the owner, 2026-11-20): the turn's line ends its turn, as the engine's terminal draws its spinner
// and duration: while the turn runs it is the turn's last row (after the held messages too), and once the turn ends its
// closing line stays at the end of that turn, folded or open.
describe('the turn’s line ends its turn', () => {
  const work = (b: Builder) => {
    b.turn('u1', 'tidy the notes');
    b.toolUse('t1', 'Bash', { command: 'ls notes' });
    b.result('t1', 'a.md', { structured: BASH_RESULT('a.md') });
    b.toolUse('t2', 'Bash', { command: 'wc -l notes/a.md' });
    b.result('t2', '3', { structured: BASH_RESULT('3') });
  };

  it('while the turn runs, the line is its last row, after the messages held for the next turn', () => {
    const b = builder(); work(b); b.text('m1', 0, 'Still counting.');
    const list = rowsOf(reduce(b.events));
    expect(kinds(list)).toEqual(['time', 'user', 'group', 'assistant_text', 'divider']);
    expect(list.at(-1)).toMatchObject({ kind: 'divider', state: 'working' });
    const held = heldRow({ queueId: 'q-1', content: 'then sort them', createdAt: '2026-09-28T10:00:09.000Z' });
    expect(withQueueTail(list, new Set(), [held]).map((row) => row.id).slice(-2)).toEqual(['held:q-1', list.at(-1)!.id]);
  });

  it('once the turn ends, its closing line ends that turn, folded and open, and the next turn follows it', () => {
    const b = builder(); work(b); b.text('m1', 0, 'Two notes, three lines.'); b.end(['u1']);
    b.turn('u2', 'and the rest'); b.text('m2', 0, 'Nothing else.'); b.end(['u2']);
    const first = turnId.ofMessage(uuid('u1'));
    const ofFirst = (list: Row[]) => kinds(list.filter((row) => row.turnId === first && row.kind !== 'time'));
    expect(ofFirst(rowsOf(reduce(b.events)))).toEqual(['user', 'assistant_text', 'divider']);
    expect(ofFirst(rows(b.events))).toEqual(['user', 'group', 'assistant_text', 'divider']);
    const list = rowsOf(reduce(b.events));
    expect(list.findIndex((row) => row.id === rowId.divider(first))).toBeLessThan(list.findIndex((row) => row.kind === 'user' && row.turnId !== first));
  });

  it('keeps a mount’s placed rows before their turn’s line', () => {
    const b = builder(); work(b); b.end(['u1']);
    const list = rows(b.events);
    const first = turnId.ofMessage(uuid('u1'));
    const kept = { id: 'k1', turnId: first, at: '2026-09-28T10:00:01.000Z', kind: 'assistant_text', messageUuid: null, blockIndex: 0, markdown: 'cut short', live: false, phase: 'answer', model: null } as Row;
    expect(kinds(withPlacedRows(list, [kept]).filter((row) => row.kind !== 'time'))).toEqual(['user', 'group', 'assistant_text', 'divider']);
  });

  // the review's finding: a turn whose only drawn row is its line (a promptless turn stopped before any reply)
  it('keeps a mount’s placed rows before the line of a turn that draws nothing else', () => {
    const turn = turnId.ofMessage(uuid('u9'));
    const line = { id: rowId.divider(turn), turnId: turn, at: '2026-09-28T10:00:01.000Z', kind: 'divider', state: 'stopped' } as unknown as Row;
    const kept = { id: 'k1', turnId: turn, at: '2026-09-28T10:00:02.000Z', kind: 'assistant_text', messageUuid: null, blockIndex: 0, markdown: 'cut short', live: false, phase: 'answer', model: null } as Row;
    expect(withPlacedRows([line], [kept]).map((row) => row.id)).toEqual(['k1', line.id]);
  });

  // the review's finding: a prompt waiting for the engine has a row after the running turn; the line still ends the list
  it('while the turn runs, its line stands below a prompt waiting for the engine, and below the held messages', () => {
    const b = builder(); work(b);
    b.emit('user.message', { messageUuid: uuid('s1'), content: 'and the drafts', isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    const list = rowsOf(reduce(b.events));
    expect(list.find((row) => row.kind === 'user' && row.messageUuid === 's1')).toMatchObject({ pending: 'next' });
    const shown = withQueueTail(list, new Set(), []);
    expect(shown.at(-1)).toMatchObject({ kind: 'divider', state: 'working' });
    expect(kinds(shown).slice(-2)).toEqual(['user', 'divider']);
    const held = heldRow({ queueId: 'q-1', content: 'then sort them', createdAt: '2026-09-28T10:00:09.000Z' });
    expect(withQueueTail(list, new Set(), [held]).map((row) => row.id).slice(-3)).toEqual([shown.at(-2)!.id, 'held:q-1', shown.at(-1)!.id]);
    expect(withQueueTail(shown, new Set(), [])).toBe(shown); // nothing to move: the list itself
  });

  // the review's finding: a separator measures the gap from the turn's end, not from its line's own time (the prompt's)
  it('a long turn adds no separator before a prompt that follows its end closely', () => {
    const b = builder('2026-09-28T09:00:00.000Z');
    b.turn('u1', 'tidy the notes');
    b.toolUse('t1', 'Bash', { command: 'ls notes' });
    b.result('t1', 'a.md', { structured: BASH_RESULT('a.md') });
    b.tick(80 * 60_000);
    b.text('m1', 0, 'Two notes.');
    b.end(['u1']);
    b.tick(60_000);
    b.turn('u2', 'and the drafts');
    b.text('m2', 0, 'None.');
    b.end(['u2']);
    expect(kinds(rowsOf(reduce(b.events))).filter((kind) => kind === 'time')).toHaveLength(1);
  });

  // the review's finding: the gap runs from the turn's recorded end, whichever of its rows the disclosure draws; a late
  // call that folds away must not decide it
  it.each([false, true])('a prompt a minute after a long turn with a late call and no answer gets no separator (open=%s)', (open) => {
    const b = builder('2026-09-28T09:00:00.000Z');
    b.turn('u1', 'tidy the notes');
    b.tick(80 * 60_000);
    b.toolUse('t1', 'Bash', { command: 'ls notes' });
    b.result('t1', 'a.md', { structured: BASH_RESULT('a.md') });
    b.end(['u1']);
    b.tick(60_000);
    b.turn('u2', 'and the drafts');
    b.text('m2', 0, 'None.');
    b.end(['u2']);
    const list = open ? rows(b.events) : rowsOf(reduce(b.events));
    expect(list.some((row) => row.kind === 'cell' || row.kind === 'group')).toBe(open);
    expect(kinds(list).filter((kind) => kind === 'time')).toHaveLength(1);
  });
});

describe('group state machine', () => {
  it('starts a group at the first groupable cell and folds consecutive groupable cells into it', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'pnpm test' });
    b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
    b.toolUse('t2', 'Bash', { command: 'pnpm lint' });
    b.result('t2', 'ok', { structured: BASH_RESULT('ok') });
    b.toolUse('t3', 'Grep', { pattern: 'TODO', path: 'src' });
    b.result('t3', 'src/a.ts:1: TODO');
    b.text('m9', 0, 'Done');
    b.end(['u1']);
    const list = rows(b.events);
    expect(kinds(list)).toEqual(['time', 'user', 'group', 'assistant_text', 'divider']);
    const g = group(list);
    expect(g.id).toBe(rowId.group('cell:t1' as never));
    expect(g.cells.map((cell) => cell.id)).toEqual(['cell:t1', 'cell:t2', 'cell:t3']);
    expect(g.summary).toBe('Ran 2 commands, searched code'); // UX wave U2 (O-29): Desktop's caption, its kinds in the order they first occurred
    expect(g.state).toBe('completed');
    expect(g.cells[0].classification.startsGroup).toBe(true);
    expect(g.cells[1].classification.startsGroup).toBe(false);
    expect(find(list, 'divider')).toMatchObject({ toolCalls: 3, state: 'completed', caption: 'Ran 2 commands, searched code' });
  });

  it('flushes the group on a standalone row and starts a new one after it', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'a' });
    b.result('t1', 'ok');
    b.toolUse('t2', 'Bash', { command: 'b' });
    b.result('t2', 'ok');
    b.toolUse('t3', 'Bash', { command: 'c' });
    b.result('t3', 'denied', { isError: true, denial: 'permission-rule' });
    b.toolUse('t4', 'Bash', { command: 'd' });
    b.result('t4', 'ok');
    b.toolUse('t5', 'Bash', { command: 'e' });
    b.result('t5', 'ok');
    b.end(['u1']);
    const list = rows(b.events);
    expect(kinds(list)).toEqual(['time', 'user', 'group', 'cell', 'group', 'divider']);
    expect(group(list, 0).cells.map((c) => c.id)).toEqual(['cell:t1', 'cell:t2']);
    expect(find(list, 'cell')).toMatchObject({ id: 'cell:t3', status: 'denied' });
    expect(group(list, 1).cells.map((c) => c.id)).toEqual(['cell:t4', 'cell:t5']);
    expect(group(list, 1).cells[0].classification.startsGroup).toBe(true);
  });

  it('starts a new group after a commentary text row, a subagent row and a boundary', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'a' });
    b.result('t1', 'ok');
    b.toolUse('t2', 'Bash', { command: 'b' });
    b.result('t2', 'ok');
    b.text('m1', 0, 'Now the agent.');
    b.toolUse('t3', 'Bash', { command: 'c' });
    b.result('t3', 'ok');
    b.toolUse('t4', 'Bash', { command: 'd' });
    b.result('t4', 'ok');
    b.toolUse('a1', 'Agent', { description: 'Survey', prompt: 'p' });
    b.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('a1'), description: 'Survey', subagentType: null, isBackground: false, spawnDepth: 1, prompt: null });
    b.emit('subagent.finished', { taskId: task('k1'), status: 'completed', summary: null, outputFile: null, reason: null });
    b.toolUse('t5', 'Bash', { command: 'e' });
    b.result('t5', 'ok');
    b.toolUse('t6', 'Bash', { command: 'f' });
    b.result('t6', 'ok');
    b.emit('boundary.reset', { newConversationId: 'c', trigger: null });
    b.toolUse('t7', 'Bash', { command: 'g' });
    b.result('t7', 'ok');
    b.toolUse('t8', 'Bash', { command: 'h' });
    b.result('t8', 'ok');
    b.text('m2', 0, 'Answer');
    b.end(['u1']);
    const list = rows(b.events);
    expect(kinds(list)).toEqual(['time', 'user', 'group', 'assistant_text', 'group', 'subagent', 'group', 'boundary', 'group', 'assistant_text', 'divider']);
    expect(find(list, 'assistant_text', 0)).toMatchObject({ phase: 'commentary', markdown: 'Now the agent.' });
    expect(find(list, 'assistant_text', 1)).toMatchObject({ phase: 'answer', markdown: 'Answer' });
    expect(list.filter((row) => row.kind === 'group').map((row) => (row as Extract<Row, { kind: 'group' }>).cells.length)).toEqual([2, 2, 2, 2]);
  });

  // UX wave U2 (decisions 4 and 19): a thought after a run's last call is that run's, and the run's id is its first call's
  it('thinking blocks become cells inside the open group, the one after its last call included; a thinking-only group is a thinking row', () => {
    const b = builder();
    b.turn('u1');
    b.thinking('m1', 0, 'Plan first');
    b.toolUse('t1', 'Bash', { command: 'a' }, 'm1', 1);
    b.result('t1', 'ok');
    b.thinking('m2', 0, 'Then');
    b.toolUse('t2', 'Bash', { command: 'b' }, 'm2', 1);
    b.result('t2', 'ok');
    b.thinking('m3', 0, 'Finally');
    b.text('m3', 1, 'Done');
    b.end(['u1']);
    const list = rows(b.events);
    expect(kinds(list)).toEqual(['time', 'user', 'group', 'assistant_text', 'divider']);
    const g = group(list);
    expect(g.cells.map((c) => c.id)).toEqual(['cell:think:m1:0', 'cell:t1', 'cell:think:m2:0', 'cell:t2', 'cell:think:m3:0']);
    expect(g.id).toBe('group:cell:t1');
    expect(g.cells[0].detail.kind).toBe('thinking');
    expect(g.cells.at(-1)?.detail).toMatchObject({ kind: 'thinking', text: 'Finally' });
    const alone = builder();
    alone.turn('u1');
    alone.thinking('m1', 0, 'Only thinking');
    alone.text('m1', 1, 'Done');
    alone.end(['u1']);
    expect(find(rows(alone.events), 'thinking')).toMatchObject({ id: rowId.think('m1' as never, 0), text: 'Only thinking', live: false });
  });

  it('a completed group with exactly one non-hidden cell unwraps to a standalone cell, with its thinking as a row before it', () => {
    const b = builder();
    b.turn('u1');
    b.thinking('m1', 0, 'Hmm');
    b.toolUse('t1', 'Bash', { command: 'git log' }, 'm1', 1);
    b.result('t1', '2299dcc seed', { structured: BASH_RESULT('2299dcc seed') });
    b.text('m2', 0, 'DONE');
    b.end(['u1']);
    const list = rows(b.events);
    expect(kinds(list)).toEqual(['time', 'user', 'thinking', 'cell', 'assistant_text', 'divider']);
    expect(find(list, 'cell')).toMatchObject({ id: 'cell:t1', label: 'Ran `git log` in 0s', category: 'commands' });
    expect(find(list, 'cell').detail).toMatchObject({ kind: 'shell', command: 'git log', stdout: '2299dcc seed', exitCode: 0 });
  });

  // UX wave U2 (O-29, decision 10): a bookkeeping call is an ordinary step of its run, a part of its caption, and a call
  // of its own: one alone unwraps as any run of one does
  it('a bookkeeping call is a step of its run and a part of its caption; alone it is the call’s row', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'TodoWrite', { todos: [] });
    b.result('t1', 'Todos updated');
    b.toolUse('t2', 'Bash', { command: 'a' });
    b.result('t2', 'ok');
    b.end(['u1']);
    const list = rows(b.events);
    expect(kinds(list)).toEqual(['time', 'user', 'group', 'divider']);
    const g = group(list);
    expect(g.cells.map((c) => c.id)).toEqual(['cell:t1', 'cell:t2']);
    expect(g.summary).toBe('Updated todos, ran a command');
    const alone = builder();
    alone.turn('u1');
    alone.toolUse('t1', 'EnterPlanMode', {});
    alone.result('t1', 'ok');
    alone.end(['u1']);
    expect(kinds(rows(alone.events))).toEqual(['time', 'user', 'cell', 'divider']);
  });

  it('an active group never unwraps and carries its caption so far', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'pnpm test' });
    b.emit('tool.progress', { toolUseId: tool('t1'), toolName: 'Bash', elapsedSeconds: 3, taskId: null, heartbeat: true });
    const list = rows(b.events);
    expect(kinds(list)).toEqual(['time', 'user', 'group', 'divider']);
    expect(group(list)).toMatchObject({ state: 'active', summary: 'Ran a command' });
    expect(group(list)).not.toHaveProperty('activeLabel');
    expect(group(list).cells[0].status).toBe('running');
    expect(find(list, 'divider')).toMatchObject({ state: 'working' });
  });

  it('consecutive reads keep their own cells and paths', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Read', { file_path: '/p/a.ts' });
    b.result('t1', '1\tx');
    b.toolUse('t2', 'Read', { file_path: '/p/b.ts', offset: 10, limit: 20 });
    b.result('t2', '10\ty');
    b.toolUse('t3', 'Grep', { pattern: 'x' });
    b.result('t3', '');
    b.toolUse('t4', 'Read', { file_path: '/p/c.ts' });
    b.result('t4', '1\tz');
    b.end(['u1']);
    const g = group(rows(b.events));
    expect(g.cells.map((c) => c.id)).toEqual(['cell:t1', 'cell:t2', 'cell:t3', 'cell:t4']);
    expect(g.cells[0]).toMatchObject({ label: 'Read a.ts', paths: ['/p/a.ts'] });
    expect(g.cells[1].detail).toMatchObject({ kind: 'read', files: [{ path: '/p/b.ts', range: [10, 29] }] });
    expect(g.summary).toBe('Read 3 files, searched code');
  });

  it('a read cell expands without opening its neighboring read', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Read', { file_path: '/p/a.ts' });
    b.result('t1', '1\tx');
    b.toolUse('t2', 'Read', { file_path: '/p/b.ts' });
    b.result('t2', '1\ty');
    b.end(['u1']);
    const state = reduce(b.events);
    const ui = { ...state.ui, expandedTurns: new Set(state.order), expandedCells: new Set([cellId.tool(tool('t1'))]), version: state.ui.version + 1 };
    const cells = group(rowsOf({ ...state, ui })).cells;
    expect(cells[0]).toMatchObject({ id: 'cell:t1', expanded: true });
    expect(cells[1]).toMatchObject({ id: 'cell:t2', expanded: false });
  });

  it('an image result is a standalone image cell', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Read', { file_path: '/p/shot.png' });
    b.result('t1', [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }], { structured: { isImage: true } });
    b.end(['u1']);
    const list = rows(b.events);
    expect(kinds(list)).toEqual(['time', 'user', 'cell', 'divider']);
    expect(find(list, 'cell').detail).toMatchObject({ kind: 'image', images: [{ dataUrl: 'data:image/png;base64,AAAA', mediaType: 'image/png' }] });
  });

  it('a grouped subagent row is terminal only when every child is: one failed while another works reads working, then finished with errors', () => {
    const b = builder();
    b.turn('u1');
    for (const [use, taskName, name, index] of [['a1', 'k1', 'A', 0], ['a2', 'k2', 'B', 1]] as const) {
      b.toolUse(use, 'Agent', { description: name, prompt: 'p' }, 'm1', index);
      b.emit('subagent.started', { taskId: task(taskName), toolUseId: tool(use), description: name, subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
    }
    b.emit('subagent.progress', { taskId: task('k2'), description: 'B', usage: { totalTokens: 1, toolUses: 1, durationMs: 1 }, lastToolName: 'Read', summary: null });
    b.emit('subagent.finished', { taskId: task('k1'), status: 'failed', summary: null, outputFile: null, reason: 'boom' });
    const mixed = find(rows(b.events), 'subagent');
    expect(mixed).toMatchObject({ status: 'working', sentence: 'A and B' }); // the word cut (T86)
    b.emit('subagent.finished', { taskId: task('k2'), status: 'completed', summary: null, outputFile: null, reason: null });
    expect(find(rows(b.events), 'subagent')).toMatchObject({ status: 'finished_with_errors', sentence: 'A and B · with errors' });
  });

  // UX wave U3b, M5 (decision 19, acceptance 13): an agents row whose agents all ended with the session's process says
  // so, in U8's words; one an agent of which was stopped, or had finished, before the exit keeps today's sentence. The
  // row is stopped either way, so it folds with its turn (staysInView), and keeps its class and its other words.
  describe('an agent that ended with its session', () => {
    const EXIT = { code: null, signal: null, reason: 'unknown', lostAttentionCount: 0, budget: null } as const;
    const agents = (names: readonly string[], before: (b: Builder) => void = () => {}) => {
      const b = builder();
      b.turn('u1');
      names.forEach((name, index) => {
        b.toolUse(`a${index}`, 'Agent', { description: name, prompt: 'p', run_in_background: true }, 'm1', index);
        b.emit('subagent.started', { taskId: task(`k${index}`), toolUseId: tool(`a${index}`), description: name, subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
      });
      b.end(['u1']);
      before(b);
      b.emit('process.exited', EXIT);
      return find(rows(b.events), 'subagent');
    };

    it('reads `<names> ended with the session` where every agent it names ended so, and folds with its turn', () => {
      expect(agents(['Survey'])).toMatchObject({ status: 'stopped', exited: true, sentence: 'Survey ended with the session' });
      const two = agents(['Survey', 'Draft']);
      expect(two).toMatchObject({ status: 'stopped', exited: true, sentence: 'Survey and Draft ended with the session' });
      expect(staysInView(two)).toBe(false);
    });

    it('still reads `· stopped` for an agent stopped before the exit, and so does a row one of whose agents was', () => {
      const stopped = agents(['Survey'], (b) => b.emit('subagent.finished', { taskId: task('k0'), status: 'stopped', summary: null, outputFile: null, reason: null }));
      expect(stopped).toMatchObject({ status: 'stopped', sentence: 'Survey · stopped' }); // the word cut (T86): a stop keeps its word
      expect(stopped).not.toHaveProperty('exited');
      const mixed = agents(['Survey', 'Draft'], (b) => b.emit('subagent.finished', { taskId: task('k0'), status: 'stopped', summary: null, outputFile: null, reason: null }));
      expect(mixed).toMatchObject({ status: 'stopped', sentence: 'Survey and Draft · stopped' });
      expect(mixed).not.toHaveProperty('exited');
    });

    it('leaves a finished agent’s row as it was, and a row with no exit', () => {
      const finished = agents(['Survey'], (b) => b.emit('subagent.finished', { taskId: task('k0'), status: 'completed', summary: null, outputFile: null, reason: null }));
      expect(finished).toMatchObject({ status: 'finished', sentence: 'Survey' });
      expect(finished).not.toHaveProperty('exited');
      const b = builder();
      b.turn('u1');
      b.toolUse('a0', 'Agent', { description: 'Survey', prompt: 'p', run_in_background: true }, 'm1', 0);
      b.emit('subagent.started', { taskId: task('k0'), toolUseId: tool('a0'), description: 'Survey', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
      b.end(['u1']);
      const running = find(rows(b.events), 'subagent');
      expect(running).toMatchObject({ status: 'started', sentence: 'Survey' });
      expect(running).not.toHaveProperty('exited');
    });
  });

  it('two Agent calls of one message merge only when consecutive: a tool call between them makes two subagent rows', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('a1', 'Agent', { description: 'A', prompt: 'p' }, 'm1', 0);
    b.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('a1'), description: 'A', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
    b.toolUse('t1', 'Bash', { command: 'x' }, 'm1', 1);
    b.result('t1', 'ok');
    b.toolUse('a2', 'Agent', { description: 'B', prompt: 'p' }, 'm1', 2);
    b.emit('subagent.started', { taskId: task('k2'), toolUseId: tool('a2'), description: 'B', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
    b.toolUse('a3', 'Agent', { description: 'C', prompt: 'p' }, 'm1', 3);
    b.emit('subagent.started', { taskId: task('k3'), toolUseId: tool('a3'), description: 'C', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
    b.end(['u1']);
    const list = rows(b.events);
    expect(kinds(list)).toEqual(['time', 'user', 'subagent', 'cell', 'subagent', 'divider']);
    expect(list.filter((row) => row.kind === 'subagent').map((row) => (row as Extract<Row, { kind: 'subagent' }>).agents.map((a) => a.name))).toEqual([['A'], ['B', 'C']]);
  });

  it('a work area collapses to nothing when the turn is collapsed; the answer stays', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'a' });
    b.result('t1', 'ok');
    b.text('m2', 0, 'Done');
    b.end(['u1']);
    const state = reduce(b.events);
    const list = rowsOf(state);
    expect(kinds(list)).toEqual(['time', 'user', 'assistant_text', 'divider']);
    expect(find(list, 'divider').expanded).toBe(false);
  });

  // W4 (owner's ruling): what the human answered stays in view when the turn folds, at its place among the work; the
  // text before the question is still commentary, the text after it the answer.
  it('an answered question stays in view when its turn folds, and still marks where the answer starts', () => {
    const b = builder();
    b.turn('u1');
    b.text('m1', 0, 'Two things first.');
    b.toolUse('t1', 'Bash', { command: 'a' });
    b.result('t1', 'ok');
    b.toolUse('q1', 'AskUserQuestion', { questions: [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] }] });
    b.result('q1', 'answered', { structured: { answers: { 'Which colour?': 'Red' } } });
    b.text('m2', 0, 'Red it is.');
    b.end(['u1']);
    const list = rowsOf(reduce(b.events));
    expect(kinds(list)).toEqual(['time', 'user', 'question', 'assistant_text', 'divider']);
    expect(find(list, 'assistant_text')).toMatchObject({ id: 'text:m2:0', phase: 'answer' }); // 'Red it is.'
    expect(kinds(rows(b.events))).toEqual(['time', 'user', 'assistant_text', 'cell', 'question', 'assistant_text', 'divider']);
  });
});

// DC9 (the desk, 2026-10-17): doperpowers' ask tool is a question as the built-in is. Its input is the built-in's plus
// `async`; its result carries no structured answers, only the engine's summary text, which the row reads back.
// The sminos plugin (doperpowers' sminos plugin design, §11): the ask moves to a plugin of its own and is renamed
// `mcp__sminos__AskUserQuestion`; a machine not yet rolled keeps the old name, so each reads alike, for good.
describe.each(['mcp__doperpowers__AskUserQuestion', 'mcp__sminos__AskUserQuestion'])('the ask mod’s tool (%s)', (ASK) => {
  const QUESTIONS = [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] }];
  const ASYNC_RESULT = 'Your questions are waiting for the human; this call does not wait for them. Their answer will reach you in a later message that quotes each question. Go on with work that does not depend on it.';
  function asked(input: Record<string, unknown>, content: string, options: { isError?: boolean } = {}) {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'a' });
    b.result('t1', 'ok');
    b.toolUse('q1', ASK, input);
    b.result('q1', content, { structured: content, ...options }); // a plugin tool's toolUseResult is its text
    b.end(['u1']);
    return b.events;
  }

  it('a blocking ask is a question row with the summary’s answers, in view when its turn folds', () => {
    const events = asked({ questions: QUESTIONS }, 'Your questions have been answered: "Which colour?"="Red". You can now continue with these answers in mind.');
    const list = rowsOf(reduce(events));
    expect(kinds(list)).toEqual(['time', 'user', 'question', 'divider']);
    expect(find(list, 'question')).toMatchObject({ id: rowId.question(tool('q1')), toolUseId: 'q1', answers: { 'Which colour?': 'Red' }, error: null });
    expect(find(list, 'question').questions).toEqual([{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red', description: null, preview: null }, { label: 'Blue', description: null, preview: null }] }]);
    expect(kinds(rows(events))).toEqual(['time', 'user', 'cell', 'question', 'divider']);
  });

  it('an async ask is a question row awaiting its answer: no answers, no refusal', () => {
    const list = rowsOf(reduce(asked({ questions: QUESTIONS, async: true }, ASYNC_RESULT)));
    expect(find(list, 'question')).toMatchObject({ answers: null, error: null });
  });

  it('a declined ask reads as skipped, not as a refusal', () => {
    const decline = "<tool_use_error>The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.</tool_use_error>";
    const list = rowsOf(reduce(asked({ questions: QUESTIONS }, decline, { isError: true })));
    expect(find(list, 'question')).toMatchObject({ answers: {}, error: null });
  });

  it('an ask refused before it reached the human shows the refusal', () => {
    const invalid = '<tool_use_error>InputValidationError: AskUserQuestion failed due to the following issue:\nThe parameter `questions` is missing</tool_use_error>';
    const list = rowsOf(reduce(asked({}, invalid, { isError: true })));
    expect(find(list, 'question')).toMatchObject({ questions: [], answers: null, error: 'InputValidationError: AskUserQuestion failed due to the following issue:\nThe parameter `questions` is missing' });
  });
});

describe('completed divider changed-file counts', () => {
  it('aggregates files cells, counting + and - lines of the structured patch', () => {
    const b = builder();
    b.turn('u1');
    const hunk = { oldStart: 1, oldLines: 3, newStart: 1, newLines: 4, lines: [' a', '-b', '+b2', '+c', ' d'] };
    b.toolUse('t1', 'Edit', { file_path: '/p/a.ts', old_string: 'b', new_string: 'b2\nc' });
    b.result('t1', 'ok', { structured: { filePath: '/p/a.ts', structuredPatch: [hunk], userModified: false } });
    b.toolUse('t2', 'Write', { file_path: '/p/new.ts', content: 'one\ntwo' });
    b.result('t2', 'ok', { structured: { type: 'create', filePath: '/p/new.ts', content: 'one\ntwo', structuredPatch: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: ['+one', '+two'] }], originalFile: null, userModified: false } });
    b.toolUse('t3', 'Edit', { file_path: '/p/b.ts', old_string: 'x\ny', new_string: 'z' });
    b.result('t3', 'ok'); // no structured: fall back to line counts of the input strings
    b.text('m9', 0, 'Done');
    b.end(['u1']);
    const list = rows(b.events);
    expect(kinds(list)).toEqual(['time', 'user', 'group', 'assistant_text', 'divider']);
    const divider = find(list, 'divider');
    expect(divider).toMatchObject({ id: rowId.divider(turnId.ofMessage(uuid('u1'))), state: 'completed' });
    expect(divider.files).toEqual([
      { path: '/p/a.ts', change: 'update', added: 2, removed: 1, cellId: 'cell:t1' },
      { path: '/p/new.ts', change: 'create', added: 2, removed: 0, cellId: 'cell:t2' },
      { path: '/p/b.ts', change: 'update', added: 1, removed: 2, cellId: 'cell:t3' },
    ]);
    const g = group(list);
    expect(g.summary).toBe('Edited 2 files, created a file');
    expect(g.counts).toEqual({ added: 5, removed: 3 }); // UX wave U2: the run's finished edits
    expect(divider).toMatchObject({ caption: 'Edited 2 files, created a file', counts: { added: 5, removed: 3 } });
    expect(g.cells[0]).toMatchObject({ label: 'Edited /p/a.ts +2 −1' });
    expect(g.cells[0].detail).toMatchObject({ kind: 'edit', hunks: [hunk], added: 2, removed: 1 });
    expect(g.cells[1]).toMatchObject({ label: 'Created /p/new.ts +2 −0' });
  });
});

describe('completed dividers name each changed file once', () => {
  it('two edits of one file are one entry with their counts summed; a create stays a create', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Write', { file_path: '/p/new.ts', content: 'one\ntwo' });
    b.result('t1', 'ok', { structured: { type: 'create', filePath: '/p/new.ts', structuredPatch: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: ['+one', '+two'] }], originalFile: null } });
    b.toolUse('t2', 'Edit', { file_path: '/p/a.ts', old_string: 'x', new_string: 'y' });
    b.result('t2', 'ok');
    b.toolUse('t3', 'Edit', { file_path: '/p/new.ts', old_string: 'two', new_string: 'two\nthree' });
    b.result('t3', 'ok');
    b.end(['u1']);
    const divider = find(rows(b.events), 'divider');
    expect(divider.files).toEqual([
      { path: '/p/new.ts', change: 'create', added: 4, removed: 1, cellId: 'cell:t1' },
      { path: '/p/a.ts', change: 'update', added: 1, removed: 1, cellId: 'cell:t2' },
    ]);
  });
});

describe('divider changed files aggregate successful edits only', () => {
  it('a failed edit cell contributes no changed-file entry', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Edit', { file_path: '/p/a.ts', old_string: 'x', new_string: 'y' });
    b.result('t1', 'String to replace not found in file.', { isError: true });
    b.end(['u1']);
    expect(kinds(rows(b.events))).toEqual(['time', 'user', 'cell', 'divider']);
    b.toolUse('t2', 'Edit', { file_path: '/p/b.ts', old_string: 'x', new_string: 'y' });
    b.result('t2', 'ok');
    const list = rows(b.events);
    expect(list.filter((row) => row.kind === 'divider').map((divider) => divider.files?.map((file) => file.path))).toEqual([[], ['/p/b.ts']]);
  });
});

describe('time separators', () => {
  it('separate human turns after an hour and engine turns after ten minutes, labelled', () => {
    configureTime({ now: '2026-09-28T15:00:00.000Z', timeZone: 'UTC' });
    const b = builder('2026-09-28T10:00:00.000Z');
    b.turn('u1');
    b.text('m1', 0, 'One');
    b.end(['u1']);
    b.tick(30 * 60_000);
    b.turn('u2');
    b.text('m2', 0, 'Two');
    b.end(['u2']);
    b.tick(61 * 60_000);
    b.turn('u3');
    b.text('m3', 0, 'Three');
    b.end(['u3']);
    b.tick(11 * 60_000);
    b.emit('turn.started', { userMessageUuid: null, origin: 'engine' });
    b.text('m4', 0, 'Four');
    b.end([], { origin: 'task-notification' });
    const list = rows(b.events);
    // UX wave U2 (O-15): the engine's turn that only answers has no line, as no turn with nothing done has
    expect(kinds(list)).toEqual(['time', 'user', 'assistant_text', 'user', 'assistant_text', 'time', 'user', 'assistant_text', 'time', 'assistant_text']);
    expect(find(list, 'time', 0)).toMatchObject({ id: rowId.time(turnId.ofMessage(uuid('u1'))), label: 'Today 10:00 AM' });
    expect(find(list, 'time', 1).label).toBe('Today 11:31 AM');
  });
});

describe('API diagnostics outside the work fold', () => {
  it.each([false, true])('keeps a fatal envelope visible but folds transient retries (streamed %s)', (streamed) => {
    const b = builder();
    b.turn('u1');
    b.emit('api.retry', { attempt: 1, maxRetries: 3, retryDelayMs: 500, errorStatus: 529, error: 'overloaded' });
    if (streamed) b.emit('assistant.block.delta', { apiMessageId: api('failure'), blockIndex: 0, blockType: 'text', textDelta: 'Authentication', thinkingDelta: null, inputJsonDelta: null, userMessageUuid: null });
    b.text('failure', 0, 'Authentication unavailable.', { isApiErrorMessage: true, error: 'authentication_failed', model: '<synthetic>' });
    b.end(['u1'], { result: 'error_during_execution', isError: true });

    const state = reduce(b.events);
    const folded = rowsOf(state);
    expect(folded.filter((row) => row.kind === 'error')).toEqual([
      expect.objectContaining({ turnId: state.order[0], scope: 'api', severity: 'error', text: 'Authentication unavailable.' }),
    ]);
    // the owner's ruling (2026-10-30): the API error row says what happened; the divider reads the turn's work, not Failed
    expect(find(folded, 'divider')).toMatchObject({ state: 'completed', expanded: false });
    expect(folded.some((row) => row.kind === 'assistant_text')).toBe(false);
    expect(rowsOf(withAllExpanded(state)).filter((row) => row.kind === 'error').map((row) => row.severity)).toEqual(['transient', 'error']);
  });

  it('a turn that failed on anything else, or recovered from an API error before failing, still reads Failed', () => {
    for (const recovered of [false, true]) {
      const b = builder();
      b.turn('u1');
      b.toolUse('t1', 'Bash', { command: 'a' });
      b.result('t1', 'ok');
      if (recovered) b.text('failure', 0, 'API Error: 529 Overloaded.', { isApiErrorMessage: true, error: 'server_error', model: '<synthetic>' });
      if (recovered) b.text('after', 0, 'Retrying the work.');
      b.end(['u1'], { result: 'error_max_turns', isError: true });
      expect(find(rowsOf(reduce(b.events)), 'divider')).toMatchObject({ state: 'failed' });
    }
  });
});

describe('turn summary', () => {
  it('counts by category, denials, safeguard verdicts and the child agents', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'a' });
    b.result('t1', 'ok', { safeguard: 'not_flagged' });
    b.toolUse('t2', 'Edit', { file_path: '/x', old_string: 'a', new_string: 'b' });
    b.result('t2', 'ok', { safeguard: 'flagged' });
    b.toolUse('t3', 'Bash', { command: 'c' });
    b.result('t3', 'no', { isError: true, denial: 'permission-rule' });
    b.toolUse('a1', 'Agent', { description: 'Survey', prompt: 'p' });
    b.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('a1'), description: 'Survey', subagentType: null, isBackground: false, spawnDepth: 1, prompt: null });
    b.end(['u1'], { costUsd: 0.25, durationMs: 134_000 });
    const state = reduce(b.events);
    const summary = turnSummary(state.turns.get(state.order[0])!);
    expect(summary).toMatchObject({
      durationMs: 134_000, toolCalls: 3, byCategory: { mcp: 0, skills: 0, files: 1, exploration: 0, commands: 2, web: 0, other: 0 },
      autoDenied: 0, safeguard: { reviewed: 2, flagged: 1, notEvaluated: 1 }, costUsd: 0.25, model: 'claude-test', childAgents: 1, terminalReason: 'completed',
    });
    expect(summary.denials).toEqual([{ kind: 'permission-rule', cellId: 'cell:t3', disposition: 'denied', interruption: false }]);
  });
});

// A child's own slice carries no turn.ended; the parent's finish event naming the child, delivered into the slice by
// the child source, closes the child's open turn so its divider settles (Child source provenance, M5 fix round 1).
describe('child turn closure', () => {
  const AGENT = 'ad286defbc77bc090';
  function child(status: 'completed' | 'failed' | 'stopped', end: 'subagent.finished' | 'task.notification') {
    const b = builder();
    b.toolUse('c1', 'Read', { file_path: '/p/one.txt' }, 'c1', 0);
    b.result('c1', 'ONE');
    b.text('c2', 0, 'ONE');
    b.tick(2000);
    if (end === 'subagent.finished') b.emit('subagent.finished', { taskId: task(AGENT), status, summary: 'ONE', outputFile: null, reason: null });
    else b.emit('task.notification', { taskId: task(AGENT), toolUseId: tool('t1'), status, summary: 'ONE', outputFile: null, reason: null });
    return b.events;
  }
  const childRows = (events: SessionEvent[]) => rowsOf(withAllExpanded(applyEvents(createState(null, AGENT as never), events)));

  it('is working until the parent reports the child finished, then reads the finish', () => {
    const events = child('completed', 'subagent.finished');
    expect(find(childRows(events.slice(0, -1)), 'divider').state).toBe('working');
    const list = childRows(events);
    expect(find(list, 'divider')).toMatchObject({ state: 'completed', origin: 'human', endedAt: events.at(-1)!.at });
    expect(kinds(list)).not.toContain('subagent'); // the finish event is no row of the child's own
  });

  it.each([
    ['completed', 'task.notification', 'completed'],
    ['failed', 'subagent.finished', 'failed'],
    ['stopped', 'task.notification', 'stopped'],
  ] as const)('%s via %s settles the divider as %s', (status, end, state) => {
    expect(find(childRows(child(status, end)), 'divider').state).toBe(state);
  });

  it('the parent’s process.exited closes the child’s open turn as stopped, and is no row of the child’s', () => {
    const events = child('completed', 'subagent.finished').slice(0, -1);
    const exit = builder('2026-09-28T10:00:09.000Z').emit('process.exited', { code: null, signal: 'SIGKILL', reason: 'crash', lostAttentionCount: 0, budget: null /* C12 */ }, { id: 'exit' });
    const list = childRows([...events, exit]);
    expect(find(list, 'divider')).toMatchObject({ state: 'stopped', endedAt: exit.at });
    expect(kinds(list)).not.toContain('error');
  });

  it('another agent’s finish closes nothing', () => {
    const events = child('completed', 'subagent.finished').map((event) => (event.kind === 'subagent.finished' ? { ...event, taskId: task('another') } : event));
    expect(find(childRows(events), 'divider').state).toBe('working');
  });
});

// W1 (A2): what the session view shows around the derived rows: the held messages at the tail, dimmed with their
// caption, and no bubble for a steer held back into MAWS's queue (the engine reports it cancelled).
describe('the queue tail', () => {
  it('appends held messages as dimmed tail bubbles and hides a withdrawn steer’s dropped bubble, nothing else', () => {
    const b = builder();
    b.turn('u1', 'count slowly');
    b.emit('user.message', { messageUuid: uuid('s1'), content: 'look at b too', isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    b.emit('command.lifecycle', { commandUuid: uuid('s1'), state: 'cancelled' });
    const rows = rowsOf(applyEvents(createState(null, null), b.events));
    const dropped = rows.find((row) => row.kind === 'user' && row.messageUuid === 's1');
    expect(dropped).toMatchObject({ dropped: true });
    const held = heldRow({ queueId: 'q-1', content: 'look at b too', createdAt: '2026-09-28T10:00:09.000Z' });
    expect(held).toMatchObject({ id: 'held:q-1', kind: 'user', turnId: null, pending: 'held', editable: false, text: 'look at b too', messageUuid: null });
    const shown = withQueueTail(rows, new Set(['s1']), [held]);
    expect(shown.filter((row) => row.kind === 'user').map((row) => row.id)).toEqual(['user:u1', 'held:q-1']);
    // a prompt that ran is never hidden; the running turn's line goes below the dropped bubble (board ticket 789)
    const lineLast = [...rows.filter((row) => row.kind !== 'divider'), ...rows.filter((row) => row.kind === 'divider')];
    expect(kinds(lineLast).at(-1)).toBe('divider');
    expect(withQueueTail(rows, new Set(['u1']), [])).toEqual(lineLast);
    expect(withQueueTail(rows, new Set(), [])).toEqual(lineLast);
    expect(withQueueTail(lineLast, new Set(), [])).toBe(lineLast);
  });

  // UX wave U4a (decision 12): a mount with a stack (`'stacked'`) draws a message there while it is unread, so the
  // transcript also leaves out the rows marked unread; a dropped one, a prompt that ran and the tail stay as above.
  it('with a stack, also leaves out the rows of messages still unread, and nothing else', () => {
    const b = builder();
    b.turn('u1', 'count slowly');
    b.emit('user.message', { messageUuid: uuid('s1'), content: 'look at b too', isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    b.emit('user.message', { messageUuid: uuid('s2'), content: 'and at c', isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    b.emit('command.lifecycle', { commandUuid: uuid('s2'), state: 'cancelled' });
    const rows = rowsOf(applyEvents(createState(null, null), b.events));
    expect(rows.find((row) => row.kind === 'user' && row.messageUuid === 's1')).toMatchObject({ unread: true, pending: 'next' });
    const s2 = rows.find((row) => row.kind === 'user' && row.messageUuid === 's2');
    expect([s2?.kind === 'user' && s2.dropped, s2?.kind === 'user' && s2.unread]).toEqual([true, undefined]);
    const held = heldRow({ queueId: 'q-1', content: 'then run the tests', createdAt: '2026-09-28T10:00:09.000Z' });
    const prompts = (shown: Row[]) => shown.filter((row) => row.kind === 'user').map((row) => (row.kind === 'user' && row.messageUuid) || row.id);
    expect(prompts(withQueueTail(rows, new Set(), [held]))).toEqual(['u1', 's1', 's2', 'held:q-1']); // no stack: as today
    expect(prompts(withQueueTail(rows, new Set(), [held], 'stacked'))).toEqual(['u1', 's2', 'held:q-1']);
    expect(prompts(withQueueTail(rows, new Set(['s2']), [], 'stacked'))).toEqual(['u1']);
    const ran = rowsOf(applyEvents(createState(null, null), b.events.slice(0, 2)));
    expect(withQueueTail(ran, new Set(), [], 'stacked')).toBe(ran); // nothing unread: the rows as they are
  });

  // P5 O9 (the M8 sitting): rows a mount keeps outside the store (a terminal session's reply cut by an interrupt) sit
  // after the last row of their turn, in their order, so a later turn's rows never come before them; a row whose turn
  // is not drawn goes last.
  it('places kept rows after the last row of their turn', () => {
    const b = builder();
    b.turn('u1', 'count slowly');
    b.text('m1', 0, 'Counting.');
    b.end(['u1']);
    b.turn('u2', 'and again');
    b.end(['u2']);
    const list = rows(b.events);
    const first = turnId.ofMessage(uuid('u1'));
    const kept = (id: string, turn: string | null) => ({ id, turnId: turn, at: '2026-09-28T10:00:01.000Z', kind: 'assistant_text', messageUuid: null, blockIndex: 0, markdown: id, live: false, phase: 'answer', model: null }) as Row;
    const placed = withPlacedRows(list, [kept('k1', first), kept('k2', first), kept('k3', 'turn:gone'), kept('k4', null)]);
    const lastOfFirst = list.findLastIndex((row) => row.turnId === first);
    expect(lastOfFirst).toBeLessThan(list.length - 1); // the later turn's rows come after it
    expect(placed.map((row) => row.id)).toEqual([...list.slice(0, lastOfFirst + 1).map((row) => row.id), 'k1', 'k2', ...list.slice(lastOfFirst + 1).map((row) => row.id), 'k3', 'k4']);
    expect(withPlacedRows(list, [])).toBe(list);
  });
});

// P5 O9 (the M8 sitting): words a terminal session's sminos bridge delivered while a turn ran, read from disk as the
// session's records hold them (a meta row of the plugin's origin, then the bridge's transcript line), draw as lane B
// draws a mid-turn send: the owner's bubble in the running turn, at its place, and no "sminos: delivered" notice.
describe('a sminos delivery into a running turn, from disk', () => {
  it('draws the owner’s words as a steer in the turn they were delivered into', () => {
    const ctx = createBackfillContext({ sessionId: 'S' as SessionId, agent: null });
    const t = (n: number) => `2026-10-29T03:11:5${n}.000Z`;
    const records = [
      { type: 'user', uuid: 'p1', parentUuid: null, cwd: '/d', timestamp: t(0), origin: { kind: 'plugin', name: 'sminos', asUser: true }, message: { role: 'user', content: 'list the files here again' } },
      { type: 'assistant', uuid: 'a1', parentUuid: 'p1', timestamp: t(1), message: { id: 'msg_1', model: 'x', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }] } },
      { type: 'user', uuid: 'd1', parentUuid: 'a1', isMeta: true, timestamp: t(2), origin: { kind: 'plugin', name: 'sminos' }, message: { role: 'user', content: [{ type: 'text', text: 'and count them' }] } },
      { type: 'system', subtype: 'informational', uuid: 'n1', parentUuid: 'd1', isMeta: false, timestamp: t(3), content: 'sminos: delivered: and count them', level: 'notice' },
      { type: 'user', uuid: 'r1', parentUuid: 'n1', timestamp: t(4), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a\nb' }] } },
    ].flatMap((record) => recordToEvents(parseTranscriptRecord(record), ctx));
    const drawn = rows(records);
    const users = drawn.filter((row): row is Extract<Row, { kind: 'user' }> => row.kind === 'user');
    expect(users.map((row) => [row.text, row.steer, row.turnId])).toEqual([
      ['list the files here again', false, turnId.ofMessage(uuid('p1'))],
      ['and count them', true, turnId.ofMessage(uuid('p1'))],
    ]);
    expect(drawn.some((row) => JSON.stringify(row).includes('sminos: delivered'))).toBe(false);
  });
});

// P5 O9 (the fix wave, B): words the bridge delivers while no turn runs (after a stop the engine refuses a plugin's
// prompt, so they go in as a row and an inbox wake follows; or the row lands as its turn ends, and the bridge's wake
// prompt follows) belong to the turn that answers them, the wake's, as desk-web draws them (`appended-turn.ts`): its
// prompt, never a steer of the turn already over, never a prompt left waiting for a turn that ran.
describe('a sminos delivery while no turn runs, from disk', () => {
  type User = Extract<Row, { kind: 'user' }>;
  type DiskRecord = { [field: string]: unknown; uuid: string };
  // The records in the shapes the engine keeps them (the sitting's transcript; `lane-a/test-support/chain-rows.ts`).
  class Disk {
    readonly records: DiskRecord[] = [];
    private add(fields: { [field: string]: unknown }): DiskRecord {
      const n = this.records.length;
      const record = { uuid: `r${n}`, timestamp: `2026-10-29T03:12:${String(n).padStart(2, '0')}.000Z`, cwd: '/d', ...fields };
      this.records.push(record);
      return record;
    }
    prompt(text: string): DiskRecord {
      return this.add({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: text } });
    }
    assistant(content: unknown[]): DiskRecord {
      return this.add({ type: 'assistant', message: { id: `msg_${this.records.length}`, model: 'x', content } });
    }
    answer(text: string): DiskRecord {
      return this.assistant([{ type: 'text', text }]);
    }
    end(): void {
      this.add({ type: 'system', subtype: 'stop_hook_summary', hookCount: 0, hookInfos: [], hookErrors: [], preventedContinuation: false, stopReason: '', hasOutput: false, level: 'suggestion' });
      this.add({ type: 'system', subtype: 'turn_duration', durationMs: 1600, isMeta: false });
    }
    marker(): DiskRecord {
      return this.add({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } });
    }
    /** A row the bridge appended, kept meta under the plugin's origin, and the line the bridge writes for it. */
    appended(text: string): DiskRecord {
      return this.add({ type: 'user', isMeta: true, origin: { kind: 'plugin', name: 'sminos' }, message: { role: 'user', content: [{ type: 'text', text }] } });
    }
    line(content: string): DiskRecord {
      return this.add({ type: 'system', subtype: 'informational', content, isMeta: false, level: 'notice' });
    }
    /** The bridge's wake through the inbox, kept as a peer's message; or as the user. */
    inboxWake(body: string): DiskRecord {
      const content = `Another Claude session sent a message:\n<cross-session-message from-name="sminos bridge">\n${body}\n</cross-session-message>\n\nThis came from another Claude session.`;
      return this.add({ type: 'user', isMeta: true, origin: { kind: 'peer', from: 'unknown', name: 'sminos bridge', body }, message: { role: 'user', content } });
    }
    userWake(body: string): DiskRecord {
      return this.add({ type: 'user', origin: { kind: 'plugin', name: 'sminos', asUser: true }, message: { role: 'user', content: body } });
    }
  }
  const read = (records: DiskRecord[]) => {
    const ctx = createBackfillContext({ sessionId: 'S' as SessionId, agent: null });
    const events = records.flatMap((record) => recordToEvents(parseTranscriptRecord(record), ctx));
    const state = reduce(events);
    return { state, drawn: rowsOf(withAllExpanded(state)) };
  };
  const users = (drawn: Row[]) => drawn.filter((row): row is User => row.kind === 'user');
  const turnOf = (drawn: Row[], text: string) => drawn.find((row) => row.kind === 'assistant_text' && row.markdown === text)?.turnId;
  const settled = ({ state, drawn }: ReturnType<typeof read>) => {
    expect([...state.turns.values()].map((turn) => turn.state)).not.toContain('open');
    expect(drawn.some((row) => row.kind === 'divider' && row.state === 'working')).toBe(false);
    expect(drawn.some((row) => JSON.stringify(row).includes('sminos: delivered'))).toBe(false);
  };
  const WAKE_STOPPED = '[sminos bridge]\nA message for you was added to the conversation after your turn was stopped. It is the user message before this message: read it and act on it now.';
  const WAKE_ANSWER = '[sminos bridge]\nA message for you was added to the conversation while you were finishing your answer, too late for that answer to take it in. It is the user message just before your last answer: read it and act on it now.';

  it.each([
    ['the bridge’s interrupt', (c: Disk) => {
      c.appended('[Request interrupted by user]');
      c.appended('The interrupt came from outside the terminal.');
      c.line('sminos: interrupt: [Request interrupted by user] The interrupt came from outside the terminal.');
    }],
    ['an Esc', (c: Disk) => void c.marker()],
  ])('after %s, the words open the inbox wake’s turn, and every turn ends', (_, stop) => {
    const c = new Disk();
    const prompt = c.prompt('count slowly to 300, one line each');
    c.assistant([{ type: 'thinking', thinking: 'Counting.', signature: 'sig' }]);
    stop(c);
    const row = c.appended('and count them');
    c.line('sminos: delivered: and count them');
    c.inboxWake(WAKE_STOPPED);
    c.answer('1, 2, 3.');
    c.end();
    const out = read(c.records);
    expect(users(out.drawn).map((user) => [user.text, user.steer, user.pending, user.turnId])).toEqual([
      ['count slowly to 300, one line each', false, undefined, turnId.ofMessage(prompt.uuid as MessageUuid)],
      ['and count them', false, undefined, turnOf(out.drawn, '1, 2, 3.')],
    ]);
    expect(users(out.drawn)[1].messageUuid).toBe(row.uuid);
    expect([...out.state.turns.values()].map((turn) => [turn.accepted, turn.closedBy])).toEqual([[true, 'stopped'], [true, null]]);
    settled(out);
  });

  it('landing as its turn ended, the words open the turn the wake prompt starts, and every turn ends', () => {
    const c = new Disk();
    c.prompt('List the files.');
    c.answer('Two files.');
    c.end();
    const row = c.appended('and count them');
    c.line('sminos: delivered: and count them');
    c.userWake(WAKE_ANSWER);
    c.answer('Two, counted.');
    c.end();
    const out = read(c.records);
    expect(users(out.drawn).map((user) => [user.text, user.steer, user.pending, user.turnId])).toEqual([
      ['List the files.', false, undefined, turnOf(out.drawn, 'Two files.')],
      ['and count them', false, undefined, turnOf(out.drawn, 'Two, counted.')],
    ]);
    expect(users(out.drawn)[1].messageUuid).toBe(row.uuid);
    expect([...out.state.turns.values()].map((turn) => [turn.accepted, turn.closedBy])).toEqual([[true, null], [true, null]]);
    settled(out);
  });

  it('a prompt typed before any wake takes the waiting words into its turn, as sent during it', () => {
    const c = new Disk();
    c.prompt('List the files.');
    c.answer('Two files.');
    c.end();
    c.appended('and count them');
    c.line('sminos: delivered: and count them');
    c.prompt('Now the tests.');
    c.answer('Tests pass.');
    c.end();
    const out = read(c.records);
    const words = users(out.drawn).find((user) => user.text === 'and count them')!;
    expect(words).toMatchObject({ steer: true, turnId: turnOf(out.drawn, 'Tests pass.') });
    expect(words.pending).toBeUndefined();
    settled(out);
  });
});

// DC9 (the desk): a host that knows the session runs no turn, though no row ended the one it was running, draws that
// turn as MAWS's own app does once its disk follower ends a transcript nobody is writing; the state stays as it was.
describe('a turn at rest', () => {
  it('draws the running turn as an exit nobody saw closes it, at its last event, the state untouched', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'pnpm test' });
    b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
    b.text('m1', 0, 'Now the slow one.');
    b.toolUse('t2', 'Bash', { command: 'sleep 600' }, 'm2', 0);
    const turn = turnId.ofMessage(uuid('u1'));
    const open = reduce(b.events);
    const held = rowsOf(open);
    expect(find(held, 'divider')).toMatchObject({ state: 'working', endedAt: null });
    expect(group(held)).toMatchObject({ state: 'active' });

    const resting = restingRows(open, held);
    const lastAt = b.events.at(-1)!.at;
    expect(find(resting, 'divider')).toMatchObject({ state: 'completed', endedAt: lastAt, expanded: true });
    expect(resting.find((row) => row.kind === 'cell' && row.toolUseId === 't2')).toMatchObject({ status: 'stopped' });
    // What MAWS draws once the disk follower's exit (reason unknown, no seq, at the last record) closed the turn, its
    // work area open as the reader had it.
    b.emit('process.exited', { code: null, signal: null, reason: 'unknown', lostAttentionCount: 0, budget: null }, { atMs: Date.parse(lastAt) });
    const exited = reduce(b.events.map((event) => (event.kind === 'process.exited' ? { ...event, seq: null } : event)));
    expect(resting).toEqual(rowsOf({ ...exited, memo: new Map(), ui: { ...exited.ui, expandedTurns: new Set([turn]) } }));
    // The state still runs the turn, and draws it so.
    expect(open.turns.get(turn)).toMatchObject({ state: 'open', endedAt: null });
    expect(rowsOf(open)).toBe(held);
  });

  it('reads stopped on interrupt evidence, keeps a work area the reader folded, and leaves rows with no running turn as they are', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'rm -rf build' });
    b.result('t1', 'User rejected tool use', { isError: true, denial: 'user-rejected' });
    const open = reduce(b.events);
    const folded = { ...open, memo: new Map(), ui: { ...open.ui, collapsedTurns: new Set([turnId.ofMessage(uuid('u1'))]) } };
    expect(find(restingRows(folded, rowsOf(folded)), 'divider')).toMatchObject({ state: 'stopped', expanded: false });

    b.end(['u1']);
    const ended = reduce(b.events);
    const rows = rowsOf(ended);
    expect(restingRows(ended, rows)).toBe(rows);
  });
});

// R1 (charter D-9 as amended 2026-10-01): what a plugin says through the engine.
describe('plugins: log lines, load issues and pinned status lines', () => {
  const errors = (list: Row[]) => list.filter((row): row is Extract<Row, { kind: 'error' }> => row.kind === 'error');

  it('a log line is a dim notice under the plugin’s name at its arrival position, in view when its turn folds, and no work of the turn', () => {
    const b = builder();
    b.emit('plugin.log', { plugin: 'mods-probe', text: 'before any turn' });
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'ls' });
    b.result('t1', 'a', { structured: BASH_RESULT('a') });
    b.emit('plugin.log', { plugin: 'mods-probe', text: 'during the work' });
    b.text('m1', 0, 'Done');
    b.end(['u1']);
    b.emit('plugin.log', { plugin: 'mods-probe', text: 'after the turn' });
    const expanded = rows(b.events);
    expect(kinds(expanded)).toEqual(['time', 'error', 'user', 'cell', 'error', 'assistant_text', 'divider', 'error']);
    expect(errors(expanded).map(({ text, severity, scope, turnId: turn }) => ({ text, severity, scope, turn }))).toEqual([
      { text: 'mods-probe: before any turn', severity: 'notice', scope: 'plugin', turn: null },
      { text: 'mods-probe: during the work', severity: 'notice', scope: 'plugin', turn: turnId.ofMessage(uuid('u1')) },
      { text: 'mods-probe: after the turn', severity: 'notice', scope: 'plugin', turn: null },
    ]);
    expect(find(expanded, 'assistant_text')).toMatchObject({ phase: 'answer' }); // the log line after the work is not work
    const folded = rowsOf(reduce(b.events)); // the completed turn folds its work area; the plugin's line stays
    expect(kinds(folded)).toEqual(['time', 'error', 'user', 'error', 'assistant_text', 'divider', 'error']);
  });

  it('a turn whose only rows are a plugin’s gets no work divider', () => {
    const b = builder();
    b.turn('u1');
    b.emit('plugin.log', { plugin: 'p', text: 'prompt seen' });
    b.text('m1', 0, 'Hi');
    b.end(['u1']);
    expect(kinds(rows(b.events))).toEqual(['time', 'user', 'error', 'assistant_text']);
  });

  it('a load issue every init repeats is one notice per session, named by the plugin: an error, or a dim notice for a warning', () => {
    const b = builder();
    const issues = () => {
      b.emit('plugin.load_issue', { plugin: 'broken@market', level: 'error', message: 'hooks module failed to compile' });
      b.emit('plugin.load_issue', { plugin: 'shadowed@market', level: 'warning', message: 'commands/ shadowed by the manifest' });
    };
    b.turn('u1');
    issues();
    b.text('m1', 0, 'One');
    b.end(['u1']);
    b.turn('u2');
    issues();
    b.emit('plugin.load_issue', { plugin: 'broken@market', level: 'error', message: 'a different failure' });
    b.text('m2', 0, 'Two');
    b.end(['u2']);
    expect(errors(rows(b.events)).map(({ text, severity, turnId: turn }) => [text, severity, turn])).toEqual([
      ['Plugin broken@market failed to load · hooks module failed to compile', 'error', turnId.ofMessage(uuid('u1'))],
      ['Plugin shadowed@market warned while loading · commands/ shadowed by the manifest', 'notice', turnId.ofMessage(uuid('u1'))],
      ['Plugin broken@market failed to load · a different failure', 'error', turnId.ofMessage(uuid('u2'))],
    ]);
  });

  it('a status line is state, never a row: the most recent last, \'\' clears it, the process exiting clears them all, and the rows keep their identity', () => {
    const b = builder();
    b.turn('u1');
    b.text('m1', 0, 'Hi');
    b.end(['u1']);
    let state = reduce(b.events);
    const before = rowsOf(state);
    const more = builder('2026-09-28T10:01:00.000Z');
    const status = (plugin: string, text: string) => more.emit('plugin.status', { plugin, text }, { id: `s-${more.events.length}` });
    status('alpha', 'one');
    status('beta', 'two');
    status('alpha', 'three');
    state = applyEvents(state, more.events);
    expect(rowsOf(state)).toBe(before);
    expect([...state.pluginStatus].map(([plugin, line]) => [plugin, line.text])).toEqual([['beta', 'two'], ['alpha', 'three']]);
    state = applyEvents(state, [{ ...more.events[0]!, id: 's-clear' as never, text: '' } as SessionEvent]);
    expect([...state.pluginStatus.keys()]).toEqual(['beta']);
    state = applyEvents(state, [{ ...more.events[0]!, id: 'exit' as never, kind: 'process.exited', code: 0, signal: null, reason: 'stop', lostAttentionCount: 0, budget: null } as unknown as SessionEvent]);
    expect(state.pluginStatus.size).toBe(0);
  });
});

// E7 start (E7 execution document, Design §4; Decision Log 17, 28 and 29): the messages between sessions and agents, and
// the listing. The fixture-level proof, live and from disk, is fixtures.test.ts's `cross-session rows (E7)`.
describe('cross-session rows (E7)', () => {
  const B = 'uds:/tmp/cc-socks/1.sock';
  const ENVELOPE = `Another Claude session sent a message:\n<cross-session-message from="${B}" from-name="repo-b" from-mode="prompting">\nhello from B\n</cross-session-message>\n\nThis came from another Claude session.`;
  const peerTurn = (b: ReturnType<typeof builder>, text: string, payload: Partial<Extract<SessionEvent, { kind: 'peer.message' }>> = {}, synthetic = true) => {
    b.emit('turn.started', { userMessageUuid: null, origin: 'peer' });
    b.emit('user.message', { messageUuid: uuid('p1'), content: ENVELOPE, isReplay: true, isSynthetic: synthetic, origin: 'peer', bash: null });
    b.emit('peer.message', { messageUuid: uuid('p1'), from: B, fromSession: null, fromName: 'repo-b', fromMode: 'prompting', fromPlugin: null, hopChain: [], text, midTurn: false, lineage: 'peer', replyable: true, ...payload });
  };
  const messages = (list: Row[]) => list.filter((row): row is Extract<Row, { kind: 'agent_message' }> => row.kind === 'agent_message');
  const agentTurn = (b: ReturnType<typeof builder>) => {
    b.turn('u1');
    b.toolUse('ag1', 'Agent', { description: 'Survey src', name: 'scout', subagent_type: 'general-purpose', prompt: 'go' });
    b.result('ag1', 'Async agent launched', { structured: { status: 'async_launched', agentId: 'a1' } });
    b.emit('subagent.started', { taskId: task('a1'), toolUseId: tool('ag1'), description: 'Survey src', subagentType: 'general-purpose', isBackground: true, spawnDepth: 1, prompt: 'go' });
    b.end(['u1']);
  };

  it('draws a message from another session as a between row with its sender, preview and reply address, and no bubble', () => {
    const b = builder();
    peerTurn(b, 'hello from B');
    b.text('m1', 0, 'Got it');
    b.end([], { origin: 'peer' });
    const list = rows(b.events);
    expect(list.filter((row) => row.kind === 'user')).toEqual([]);
    const [row] = messages(list);
    expect(row).toMatchObject({
      direction: 'between', from: null, to: null, text: '@repo-b: hello from B',
      peer: { sender: { name: 'repo-b', address: B, session: null }, recipient: null, body: 'hello from B', preview: 'hello from B', replyTo: B, toolUseId: null, messageUuid: 'p1', result: null, resultText: null, summary: null },
    });
    expect(find(list, 'assistant_text')).toMatchObject({ phase: 'answer', markdown: 'Got it' });
  });

  // UX wave U3 (O-12): the message line folds with its turn (E7's rule that kept it in view is reversed)
  it('folds the inbound row with its turn, cuts the preview to the first line, and names an unnamed sender from its address', () => {
    const long = `${'x'.repeat(130)}\nsecond line`;
    const b = builder();
    peerTurn(b, long, { fromName: null, replyable: false });
    b.toolUse('t1', 'Bash', { command: 'ls' });
    b.result('t1', 'a', { structured: BASH_RESULT('a') });
    b.end([], { origin: 'peer' });
    const folded = rowsOf(reduce(b.events));
    expect(folded.map((row) => row.kind)).toEqual(['time', 'divider']);
    const [row] = messages(rows(b.events));
    expect(row!.peer).toMatchObject({ sender: { name: null, address: B }, body: long, preview: `${'x'.repeat(119)}…`, replyTo: null });
    expect(row!.text).toBe(`@1: ${'x'.repeat(119)}…`);
  });

  it('draws a non-synthetic envelope as its row and no bubble; a peer text the parser refuses keeps its bubble', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'ls' });
    b.emit('user.message', { messageUuid: uuid('p1'), content: ENVELOPE, isReplay: true, isSynthetic: false, origin: 'peer', bash: null });
    b.emit('peer.message', { messageUuid: uuid('p1'), from: B, fromSession: null, fromName: 'repo-b', fromMode: null, fromPlugin: null, hopChain: [], text: 'hello from B', midTurn: true, lineage: 'peer', replyable: true });
    b.emit('user.message', { messageUuid: uuid('p2'), content: 'a peer text in no envelope', isReplay: true, isSynthetic: false, origin: 'peer', bash: null });
    b.end(['u1']);
    const list = rows(b.events);
    expect(list.filter((row) => row.kind === 'user').map((row) => row.kind === 'user' && row.text)).toEqual(['prompt u1', 'a peer text in no envelope']);
    expect(messages(list).map((row) => row.text)).toEqual(['@repo-b: hello from B']);
  });

  // P5 O15 M2b (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, §J): the owners sminos's frame names for the
  // sender, read from the user.message that carried the envelope and paired with its peer.message by messageUuid.
  it('puts the owners a labelled sminos frame names on the row of the peer.message with the same messageUuid, and null on any other', () => {
    const framed = (frame: string) => `Another Claude session sent a message:\n<cross-session-message from="${B}" from-name="peer">\n${frame}\nhello from B\n</cross-session-message>\n\nThis came from another Claude session.`;
    const sent = { from: B, fromSession: null, fromName: 'peer', fromMode: null, fromPlugin: null, hopChain: [], text: 'hello from B', midTurn: false, lineage: 'peer' as const, replyable: true };
    const b = builder();
    b.emit('turn.started', { userMessageUuid: null, origin: 'peer' });
    b.emit('user.message', { messageUuid: uuid('p1'), content: framed('[sminos chat hp 6d0000ff:1 from peer, owned by one@example.com, mem-2 → @you]'), isReplay: true, isSynthetic: true, origin: 'peer', bash: null });
    b.emit('peer.message', { ...sent, messageUuid: uuid('p1') });
    b.emit('user.message', { messageUuid: uuid('p2'), content: framed('[sminos chat hp 6d0000ff:2 from peer (owners unverified) → @you]'), isReplay: true, isSynthetic: true, origin: 'peer', bash: null });
    b.emit('peer.message', { ...sent, messageUuid: uuid('p2') });
    b.emit('user.message', { messageUuid: uuid('p3'), content: ENVELOPE, isReplay: true, isSynthetic: true, origin: 'peer', bash: null });
    b.emit('peer.message', { ...sent, messageUuid: uuid('p3') });
    b.emit('peer.message', { ...sent, messageUuid: uuid('p4') }); // no user.message carried it here
    b.emit('peer.message', { ...sent, messageUuid: null });
    b.end([], { origin: 'peer' });
    expect(messages(rows(b.events)).map((row) => [row.peer?.messageUuid, row.peer?.sender?.owners])).toEqual([
      ['p1', ['one@example.com', 'mem-2']],
      ['p2', null], // a frame with another label
      ['p3', null], // no sminos frame
      ['p4', null],
      [null, null],
    ]);
  });

  it('draws a SendMessage to another session between, naming a sender this transcript heard from, pending until its result, failed on `success: false` or an error', () => {
    const b = builder();
    peerTurn(b, 'hello from B');
    b.end([], { origin: 'peer' });
    b.turn('u2');
    b.toolUse('s1', 'SendMessage', { to: B, message: 'reply\nmore', summary: 'Answer B' });
    b.result('s1', '{"success":true}', { structured: { success: true, message: 'delivered' } });
    b.toolUse('s2', 'SendMessage', { to: 'nobody', message: 'hi' });
    b.result('s2', '{"success":false}', { structured: { success: false, message: "No agent named 'nobody' is reachable." } });
    b.toolUse('s3', 'SendMessage', { to: 'peer-c', message: 'x' });
    b.result('s3', '<tool_use_error>InputValidationError: bad</tool_use_error>', { isError: true });
    b.toolUse('s4', 'SendMessage', { to: 'peer-d', message: 'waiting' });
    b.toolUse('s5', 'SendMessage', { to: 'uds:/tmp/cc-socks/2.sock', message: 'unnamed' }); // labelled as the view labels it
    b.end(['u2']);
    const outbound = messages(rows(b.events)).slice(1);
    expect(outbound.map((row) => [row.direction, row.text, row.peer?.recipient, row.peer?.result, row.peer?.resultText, row.peer?.summary, row.peer?.toolUseId])).toEqual([
      ['between', '@repo-b: reply', { name: 'repo-b', address: B }, 'sent', null, 'Answer B', 's1'],
      ['between', '@nobody: hi', { name: null, address: 'nobody' }, 'failed', "No agent named 'nobody' is reachable.", null, 's2'],
      ['between', '@peer-c: x', { name: null, address: 'peer-c' }, 'failed', 'InputValidationError: bad', null, 's3'],
      ['between', '@peer-d: waiting', { name: null, address: 'peer-d' }, 'unanswered', null, null, 's4'], // its turn ended with no result (scale-review C scalpel-1#1)
      ['between', '@2: unnamed', { name: null, address: 'uds:/tmp/cc-socks/2.sock' }, 'unanswered', null, null, 's5'],
    ]);
    expect(outbound[0]!.peer).toMatchObject({ sender: null, body: 'reply\nmore', preview: 'reply', replyTo: null });
    const folded = messages(rowsOf(reduce(b.events)));
    expect(folded.map((row) => row.text)).toEqual([]); // UX wave U3 (O-12): every message line is work and folds
  });

  // P3-F L260: the row names a known agent by its ref's name, whatever the call addressed it by
  it('keeps a SendMessage to a subagent this transcript knows to_child with the agent as `to` (task id, agent id or real name), named by its ref; main and parent are from_child, each one going out to the party it names', () => {
    const b = builder();
    agentTurn(b);
    b.turn('u2');
    b.toolUse('s1', 'SendMessage', { to: 'a1', message: 'by id' });
    b.toolUse('s2', 'SendMessage', { to: 'scout', message: 'by name' });
    b.toolUse('s3', 'SendMessage', { to: 'main', message: 'up' });
    b.toolUse('s4', 'SendMessage', { to: 'parent', message: 'up too' });
    b.end(['u2']);
    const list = messages(rows(b.events));
    // Task 2 fix round 1 (T73): routed up as from_child, a child's send to its parent still goes out to the party it names
    expect(list.map((row) => [row.direction, row.flow, row.text, row.to?.taskId ?? null, row.peer])).toEqual([
      ['to_child', 'out', 'Survey src: by id', 'a1', undefined],
      ['to_child', 'out', 'Survey src: by name', 'a1', undefined],
      ['from_child', 'out', 'main: up', null, undefined],
      ['from_child', 'out', 'parent: up too', null, undefined],
    ]);
    expect(list[0]!.to).toEqual({ taskId: 'a1', agentId: 'a1', toolUseId: 'ag1', name: 'Survey src', glyph: list[0]!.to!.glyph, kind: 'agent', subagentType: 'general-purpose' });
  });

  it('reads a hand-back as Report from the agent and its report’s first line, folding with its turn (U3, O-12); a plain message from an agent names it and stays work', () => {
    const report = '[Subagent hand-back] The text below is the final report of a subagent. The report follows:\n  line one\n  \n  line two';
    const b = builder();
    agentTurn(b);
    b.emit('turn.started', { userMessageUuid: null, origin: 'peer' });
    b.emit('subagent.message', { direction: 'from_child', fromAgentId: 'a1' as never, toAgentId: null, text: report });
    b.emit('subagent.message', { direction: 'from_child', fromAgentId: 'a1' as never, toAgentId: null, text: 'a plain note' });
    b.emit('subagent.message', { direction: 'from_child', fromAgentId: 'a9' as never, toAgentId: null, text: 'from a stranger' });
    b.emit('subagent.message', { direction: 'from_child', fromAgentId: 'a1' as never, toAgentId: null, text: 'first line\nsecond line' });
    b.end([], { origin: 'peer' });
    const list = messages(rows(b.events));
    expect(list.map((row) => [row.direction, row.flow, row.text, row.from?.taskId ?? null, row.report, row.body])).toEqual([
      ['from_child', 'in', 'Report from Survey src: line one', 'a1', 'line one\n\nline two', undefined],
      ['from_child', 'in', 'Survey src: a plain note', 'a1', undefined, 'a plain note'], // U3 (the ruling of 2026-11-13): the whole message the line opens to
      ['from_child', 'in', 'a9: from a stranger', null, undefined, 'from a stranger'],
      ['from_child', 'in', 'Survey src: first line', 'a1', undefined, 'first line\nsecond line'], // the preview, the body behind it
    ]);
    expect(messages(rowsOf(reduce(b.events))).map((row) => row.text)).toEqual([]);
  });

  // L197 (DC9 M5): an agent whose Agent call is not among the loaded turns (an older page; a nested agent, spawned in its
  // parent's transcript) is named from the host's agent lookup (MAWS: the session's task graph; the desk: its tree)
  // before a message to it falls to between sessions. A lookup arriving after the rows derived re-derives the turns that
  // read it, and those alone.
  describe('an agent the loaded turns do not know', () => {
    const SURVEY: SubagentRef = { taskId: 'a912e224' as TaskId, agentId: 'a912e224' as AgentId, toolUseId: 'ag9' as ToolUseId, name: 'Survey src', glyph: 3, kind: 'agent', subagentType: 'Explore' };
    const LOOKUP: AgentLookup = new Map([['a912e224', SURVEY], ['surveyor', SURVEY]]);
    const unknownAgent = () => {
      const b = builder();
      b.turn('u1');
      b.text('m1', 0, 'Nothing to send yet.');
      b.end(['u1']);
      b.turn('u2');
      b.toolUse('s1', 'SendMessage', { to: 'a912e224', message: 'by id' });
      b.result('s1', '{"success":true}', { structured: { success: true } });
      b.toolUse('s2', 'SendMessage', { to: 'surveyor', message: 'by name' });
      b.emit('subagent.message', { direction: 'from_child', fromAgentId: 'a912e224' as never, toAgentId: null, text: 'a note back' });
      b.end(['u2']);
      return b;
    };

    it('reads a SendMessage to it between without a lookup, and to_child named by the lookup with one, by id or name; so does its message back', () => {
      const bare = messages(rows(unknownAgent().events));
      expect(bare.map((row) => [row.direction, row.text])).toEqual([
        ['between', '@a912e224: by id'],
        ['between', '@surveyor: by name'],
        ['from_child', 'a912e224: a note back'],
      ]);
      const named = messages(rowsOf(withAllExpanded(withAgents(reduce(unknownAgent().events), LOOKUP))));
      expect(named.map((row) => [row.direction, row.text, row.to ?? row.from])).toEqual([
        ['to_child', 'Survey src: by id', SURVEY],
        ['to_child', 'Survey src: by name', SURVEY],
        ['from_child', 'Survey src: a note back', SURVEY],
      ]);
    });

    it('names an agent a loaded turn launched by its own ref, whatever the lookup says', () => {
      const b = builder();
      agentTurn(b);
      b.turn('u2');
      b.toolUse('s1', 'SendMessage', { to: 'a1', message: 'by id' });
      b.end(['u2']);
      const other: SubagentRef = { ...SURVEY, taskId: 'a1' as TaskId, agentId: 'a1' as AgentId, name: 'Someone else' };
      const list = messages(rowsOf(withAllExpanded(withAgents(reduce(b.events), new Map([['a1', other]])))));
      expect(list.map((row) => [row.text, row.to?.toolUseId])).toEqual([['Survey src: by id', 'ag1']]);
    });

    it('a lookup arriving after the rows derived re-derives the turn that read it, and no other', () => {
      const b = unknownAgent();
      const before = reduce(b.events);
      const [first, second] = [turnId.ofMessage(uuid('u1')), turnId.ofMessage(uuid('u2'))];
      expect(messages(rowsOf(before))).toEqual([]); // folded: outbound rows are work
      const firstRows = turnRows(before, first);
      const secondRows = turnRows(before, second);
      const derived = turnDerivations.count;
      const after = withAgents(before, LOOKUP);
      expect(turnRows(after, first)).toBe(firstRows); // read no lookup: kept
      const secondAfter = turnRows(after, second);
      expect(secondAfter).not.toBe(secondRows);
      expect(turnDerivations.count - derived).toBe(1);
      expect(withAgents(after, LOOKUP)).toBe(after); // the same lookup changes nothing
      expect(turnRows(after, second)).toBe(secondAfter);
      expect(turnDerivations.count - derived).toBe(1);
      expect(messages(rowsOf(withAllExpanded(after))).map((row) => row.text)).toEqual(['Survey src: by id', 'Survey src: by name', 'Survey src: a note back']);
    });
  });

  // scale-review C scalpel-1#1, as the delivery and artifact rows (Decision Log 29): the turn's closed state is the only
  // sign a call went unanswered (the session ended between the call and its result), so neither row waits for good
  it('settles a ListAgents and an outbound SendMessage whose turn closed with no result: never answered, not pending', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('l1', 'ListAgents', {});
    b.toolUse('s1', 'SendMessage', { to: 'peer-d', message: 'waiting' });
    const open = rows(b.events);
    expect(find(open, 'agent_list')).toMatchObject({ pending: true });
    expect(find(open, 'agent_list')).not.toHaveProperty('neverAnswered');
    expect(messages(open)[0]!.peer).toMatchObject({ result: 'pending' });
    b.emit('process.exited', { code: null, signal: 'SIGKILL', reason: 'crash', lostAttentionCount: 0, budget: null });
    const closed = rows(b.events);
    expect(find(closed, 'agent_list')).toMatchObject({ pending: false, neverAnswered: true, self: null, sections: [], raw: '' });
    expect(messages(closed)[0]!.peer).toMatchObject({ result: 'unanswered', resultText: null });
  });

  it('draws ListAgents as a listing row: pending, then the self line, sections and notes; an unknown text is notes', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('l1', 'ListAgents', {});
    expect(find(rows(b.events), 'agent_list')).toMatchObject({ id: 'agents:l1', toolUseId: 'l1', self: null, sections: [], notes: [], raw: '', pending: true });
    const text = 'This session is repo-a [804260] — the name other sessions use to message it.\n\nSubagents (1):\n  scout [15083b]  ·  general-purpose  ·  running\n\nPeer sessions (2):\n  repo-b [61303a]  ·  interactive  ·  idle\n  (… 1 more not shown)';
    b.result('l1', text);
    b.toolUse('l2', 'ListAgents', {});
    b.result('l2', 'Messaging is off in this session.');
    b.text('m9', 0, 'Done');
    b.end(['u1']);
    const list = rows(b.events);
    expect(list.filter((row) => row.kind === 'agent_list').map((row) => row.kind === 'agent_list' && { self: row.self, sections: row.sections, notes: row.notes, raw: row.raw, pending: row.pending })).toEqual([
      {
        self: 'repo-a [804260]', raw: text, pending: false, notes: ['(… 1 more not shown)'],
        sections: [
          { title: 'Subagents', count: 1, rows: [{ name: 'scout', ref: '15083b', extras: ['general-purpose', 'running'] }] },
          { title: 'Peer sessions', count: 2, rows: [{ name: 'repo-b', ref: '61303a', extras: ['interactive', 'idle'] }] },
        ],
      },
      { self: null, sections: [], notes: ['Messaging is off in this session.'], raw: 'Messaging is off in this session.', pending: false },
    ]);
    expect(list.flatMap((row) => (row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : [])).map((cell) => cell.toolName)).not.toContain('ListAgents');
    expect(find(list, 'assistant_text')).toMatchObject({ phase: 'answer' }); // the listing is work, before the answer
    expect(rowsOf(reduce(b.events)).some((row) => row.kind === 'agent_list')).toBe(false); // folded with the work
  });
});
// E7 end

// P5 O16 M3b (D58a): an adopted engine whose re-initialize after the handover failed is ended and resumed at once; the
// transcript tells it as one notice row keyed on the exit's cause, in place of the adoption's open reconnect, with no
// red session end; the resume's own rows follow as any resume's
describe('the end of an adopted engine whose re-initialize failed', () => {
  const CAUSE = { kind: 'handover-reinit-failed', detail: 're-initialize after the handover failed: the process exited before it answered' } as const;
  it('is one notice row in place of the adoption’s reconnect, never a red end', () => {
    const b = builder();
    b.turn('u1');
    b.text('m1', 0, 'Done');
    b.end(['u1']);
    b.emit('session.reconnect', { phase: 'attempting', attempt: 1, maxAttempts: 1, trigger: 'host_restart', reason: null });
    b.emit('process.exited', { code: null, signal: 'SIGTERM', reason: 'crash', lostAttentionCount: 0, budget: null, cause: CAUSE });
    const loose = rows(b.events).filter((row) => row.turnId === null && row.kind === 'error');
    expect(loose.map((row) => row.kind === 'error' && { severity: row.severity, text: row.text, scope: row.scope })).toEqual([
      { severity: 'notice', text: HANDOVER_REINIT_COPY, scope: 'exit' },
    ]);
  });

  it('without an open reconnect is the same one row; a crash without the cause stays the red end', () => {
    const b = builder();
    b.emit('process.exited', { code: null, signal: 'SIGTERM', reason: 'crash', lostAttentionCount: 0, budget: null, cause: CAUSE });
    b.emit('process.exited', { code: null, signal: 'SIGKILL', reason: 'crash', lostAttentionCount: 0, budget: null });
    expect(rows(b.events).filter((row) => row.kind === 'error').map((row) => row.kind === 'error' && row.severity)).toEqual(['notice', 'error']);
  });
});

// UX wave U2, M2 (the U2a execution document; decisions 9, 10, 18, 20 and 23, Interfaces §B and §D): what joins a run,
// the caption a run and a turn read, the turn's line, the stopped form and a waiting request's slot. Invented content.
describe('what joins a run (O-29)', () => {
  it('a bookkeeping call between two reads is a member of the run and a part of its caption', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Read', { file_path: '/w/a.ts' });
    b.result('t1', 'one');
    b.toolUse('t2', 'TodoWrite', { todos: [{ content: 'Check b', status: 'pending' }] });
    b.result('t2', 'Todos updated');
    b.toolUse('t3', 'Read', { file_path: '/w/b.ts' });
    b.result('t3', 'two');
    b.end(['u1']);
    const list = rows(b.events);
    expect(kinds(list)).toEqual(['time', 'user', 'group', 'divider']);
    expect(group(list).cells.map((cell) => cell.toolUseId)).toEqual(['t1', 't2', 't3']);
    expect(group(list).summary).toBe('Read 2 files, updated todos');
  });
});

describe('the turn’s line (O-15; decision 9)', () => {
  const PATCH = (added: number, removed: number) => ({ structuredPatch: [{ oldStart: 1, oldLines: removed, newStart: 1, newLines: added, lines: [...Array<string>(removed).fill('-x'), ...Array<string>(added).fill('+y')] }], userModified: false });
  const line = (list: Row[]) => {
    const d = find(list, 'divider');
    return dividerCopy({ ...d, durationMs: d.summary.durationMs ?? 0 });
  };

  it('a running turn carries no caption and its finished edits’ counts: an edit in flight adds nothing, a call in the background holds nothing back', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Edit', { file_path: '/w/a.ts', old_string: 'x', new_string: 'y' });
    b.result('t1', 'ok', { structured: { filePath: '/w/a.ts', ...PATCH(3, 1) } });
    b.toolUse('t2', 'Bash', { command: 'pnpm dev', run_in_background: true });
    b.emit('task.started', { taskId: task('bg1'), toolUseId: tool('t2'), taskType: 'local_bash', description: 'pnpm dev', isBackground: true, workflowName: null });
    b.result('t2', 'Command running in background with ID: bg1');
    b.toolUse('t3', 'Edit', { file_path: '/w/b.ts', old_string: 'p', new_string: 'q' });
    const list = rowsOf(reduce(b.events));
    const divider = find(list, 'divider');
    expect(divider).toMatchObject({ state: 'working', caption: '', parts: [], counts: { added: 3, removed: 1 } });
    expect(group(list).cells.map((cell) => [cell.toolUseId, cell.status, cell.background])).toEqual([['t1', 'done', false], ['t2', 'running', true], ['t3', 'running', false]]);
    b.result('t3', 'ok', { structured: { filePath: '/w/b.ts', ...PATCH(2, 2) } });
    b.end(['u1'], { durationMs: 72_000 });
    const after = rowsOf(reduce(b.events));
    expect(find(after, 'divider')).toMatchObject({ state: 'completed', caption: 'Edited 2 files, ran a command', parts: ['edited 2 files', 'ran a command'], counts: { added: 5, removed: 3 } });
    expect(line(after)).toBe('1m 12s · Edited 2 files, ran a command +5 −3');
  });

  it('a stopped turn keeps its verb and gains the caption; denied and auto-denied counts follow it', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'rm -rf build' });
    b.result('t1', 'Not allowed', { isError: true, denial: 'permission-rule' });
    b.toolUse('t2', 'Bash', { command: 'curl demo.invalid' });
    b.result('t2', 'blocked', { isError: true, denial: 'automode-blocked' });
    b.toolUse('t3', 'Grep', { pattern: 'TODO' });
    b.end(['u1'], { isError: true, result: 'error_during_execution', terminalReason: 'aborted_tools', durationMs: 9_000 });
    const list = rows(b.events);
    // the refused calls stand alone and are no part; the call the Stop left unfinished is the turn's one step
    expect(find(list, 'divider')).toMatchObject({ state: 'stopped', caption: 'Searched code (1 stopped)', denied: 1, autoDenied: 1 });
    expect(line(list)).toBe('You stopped after 9s · Searched code (1 stopped) · 1 denied · 1 auto-denied');
  });

  it('an engine’s turn with one answer and no work has no line; with one call it reads `Continued · …` and the call', () => {
    const b = builder();
    b.emit('turn.started', { userMessageUuid: null, origin: 'engine' });
    b.text('m1', 0, 'All quiet.');
    b.end([], { origin: 'task-notification' });
    expect(kinds(rows(b.events))).toEqual(['time', 'assistant_text']);
    b.emit('turn.started', { userMessageUuid: null, origin: 'engine' });
    b.toolUse('t1', 'Bash', { command: 'ls' });
    b.result('t1', 'a');
    b.text('m2', 0, 'Listed.');
    b.end([], { origin: 'task-notification' });
    const list = rows(b.events);
    expect(list.filter((row) => row.kind === 'divider')).toHaveLength(1);
    expect(line(list)).toBe('Continued · 1s · Ran a command');
  });

  it('a toggle of one run derives one turn, and the turn’s line is data: no reader derives the turn again to word it', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'a' });
    b.result('t1', 'ok');
    b.toolUse('t2', 'Bash', { command: 'b' });
    b.result('t2', 'ok');
    b.end(['u1']);
    b.turn('u2');
    b.text('m2', 0, 'Two');
    b.end(['u2']);
    const state = reduce(b.events);
    const one = turnId.ofMessage(uuid('u1'));
    const opened = withUi(state, { ...state.ui, expandedTurns: new Set([one]), stamps: new Map([[one, 1]]), version: state.ui.version + 1 });
    const before = rowsOf(opened);
    const id = group(before).id;
    const derived = turnDerivations.count;
    const toggled = withUi(opened, { ...opened.ui, expandedGroups: new Set([disclosureKeyOf(group(before))!]), stamps: new Map([[one, 2]]), version: opened.ui.version + 1 }); // the run's key (board ticket 852)
    const after = rowsOf(toggled);
    expect(turnDerivations.count - derived).toBe(1);
    expect(group(after)).toMatchObject({ id, expanded: true });
    expect(find(after, 'divider')).toMatchObject({ caption: 'Ran 2 commands', parts: ['ran 2 commands'] });
    expect(rowsOf(toggled)).toBe(after);
    expect(turnDerivations.count - derived).toBe(1);
  });
});

// Decision 23, R2, Interfaces §D: one form for a stopped call's row, family by family, from a turn a Stop cut with the
// call unfinished (no result, the turn closed aborted)
describe('the stopped form', () => {
  const stopped = (name: string, input: Record<string, unknown>) => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', name, input);
    b.end(['u1'], { isError: true, result: 'error_during_execution', terminalReason: 'aborted_tools' });
    const cell = find(rows(b.events), 'cell');
    expect(cell.status).toBe('stopped');
    return cell.label;
  };

  it.each([
    ['a shell call with a description', 'Bash', { command: 'pnpm test', description: 'Run the tests' }, 'Stopped: Run the tests'],
    ['a shell call with none', 'Bash', { command: 'pnpm test' }, 'Stopped: `pnpm test`'],
    ['an edit', 'Edit', { file_path: 'src/app.ts', old_string: 'a', new_string: 'b' }, 'Stopped: `src/app.ts`'],
    ['a read', 'Read', { file_path: 'src/app.ts' }, 'Stopped: `Read`'],
    ['a search', 'Grep', { pattern: 'TODO' }, 'Stopped: `Grep`'],
    ['a web call', 'WebFetch', { url: 'https://docs.example.org/guide' }, 'Stopped: `WebFetch`'],
    ['a skill', 'Skill', { skill: 'release-notes' }, 'Stopped: `Skill`'],
    ['a bookkeeping call', 'TodoWrite', { todos: [] }, 'Stopped: `TodoWrite`'],
    ['an MCP call', 'mcp__github__create_issue', { title: 'Flaky test' }, 'Stopped: `github · create_issue`'],
    ['a shell call the short form’s rule refuses', 'Bash', { command: './deploy.sh production' }, 'Stopped a command'],
    ['an artifact call (M3: its artifact, by the handle no result named)', 'mcp__maws__artifact_read', { artifact: 'q3-memo' }, 'Stopped: ‹q3-memo›'],
  ])('%s', (_family, name, input, label) => {
    expect(stopped(name, input)).toBe(label);
  });
});

// Decision 18: a waiting request's slot is no boundary of a run; it follows the run's row, whenever that row is made
// UX wave U1b (§B, rule 3): a request makes no row, so a run reads the same before, during and after its requests (U2a's
// carry of a slot past a run, `groups.ts`, now carries nothing)
describe('a waiting request, as sequences through the reducer', () => {
  const asked = (b: Builder, r: string, t: string) => b.emit('permission.requested', { requestId: request(r), toolUseId: tool(t), toolName: 'Bash', displayName: null, input: {}, description: null, decisionReasonType: null, suggestions: [], blockedPath: null });
  const answered = (b: Builder, r: string, t: string, resolvedBy: 'user' | 'abort' = 'user') => b.emit('permission.resolved', { requestId: request(r), toolUseId: tool(t), behavior: resolvedBy === 'user' ? 'allow' : 'deny', message: null, updatedInput: null, updatedPermissions: [], resolvedBy });
  const read = (list: Row[]) => list.filter((row) => row.kind !== 'time' && row.kind !== 'user' && row.kind !== 'divider').map((row) => (row.kind === 'group' ? `group ${row.id} ${row.cells.map((cell) => cell.toolUseId).join(',')}` : row.kind === 'request_slot' ? `slot ${row.requestId}` : row.kind === 'cell' ? `cell ${row.toolUseId}` : row.kind));
  const live = (b: Builder) => read(rowsOf(withAllExpanded(reduce(b.events))));
  const RUN = (ids: string) => `group ${rowId.group(`cell:${ids.split(',')[0]}` as never)} ${ids}`;

  it('a run of one, then its request, its answer and its result: one group row with one id throughout', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'make' });
    expect(live(b)).toEqual([RUN('t1')]);
    asked(b, 'r1', 't1');
    expect(live(b)).toEqual([RUN('t1')]);
    answered(b, 'r1', 't1');
    expect(live(b)).toEqual([RUN('t1')]);
    b.result('t1', 'ok');
    expect(live(b)).toEqual([RUN('t1')]);
  });

  it('a request between two calls of one message: one group row holding both, with the first call’s id, before, during and after', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'make' }, 'msg-1', 0);
    asked(b, 'r1', 't1');
    b.toolUse('t2', 'Bash', { command: 'make check' }, 'msg-1', 1);
    expect(live(b)).toEqual([RUN('t1,t2')]);
    answered(b, 'r1', 't1');
    expect(live(b)).toEqual([RUN('t1,t2')]);
    const without = builder();
    without.turn('u1');
    without.toolUse('t1', 'Bash', { command: 'make' }, 'msg-1', 0);
    without.toolUse('t2', 'Bash', { command: 'make check' }, 'msg-1', 1);
    expect(live(without)).toEqual([RUN('t1,t2')]);
  });

  it('a request whose pending entry leaves with no answer: the same rows as before it came', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'make' });
    const before = rowsOf(withAllExpanded(reduce(b.events)));
    asked(b, 'r1', 't1');
    answered(b, 'r1', 't1', 'abort');
    expect(rowsOf(withAllExpanded(reduce(b.events)))).toEqual(before);
  });

  // Board ticket 1120: the engine's own question (an engine confirm, tool-use id `confirm_<uuid>`) names no call, so asked
  // and answered between turns it makes no row; its card is drawn only from a pending attention item
  it('an engine confirm asked and answered between turns: the same rows as before it came', () => {
    const b = builder();
    b.turn('u1');
    b.text('m1', 0, 'Installed.');
    b.end(['u1']);
    const before = rowsOf(withAllExpanded(reduce(b.events)));
    const confirm = tool('confirm_5f0e2c1a-7d3b-4e6f-9a21-3c8b0d4e7f12');
    const question = 'Turn on the plugin e8-probe@e8-scratch?\n\nIt was installed while this session was open. This reloads your plugins, as /reload-plugins does.';
    b.emit('question.requested', { requestId: request('join-1'), toolUseId: confirm, questions: [{ question, header: 'Plugins', options: [{ label: 'Not now', description: '', preview: null }, { label: 'Turn it on', description: '', preview: null }], multiSelect: false }] });
    b.emit('question.answered', { requestId: request('join-1'), toolUseId: confirm, answers: { [question]: 'Turn it on' } });
    expect(rowsOf(withAllExpanded(reduce(b.events)))).toEqual(before);
  });

  it('a question with no run open has its own row in place', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'make' });
    b.result('t1', 'ok');
    b.text('m1', 0, 'One question first.');
    b.toolUse('q1', 'AskUserQuestion', { questions: [] });
    b.emit('question.requested', { requestId: request('r1'), toolUseId: tool('q1'), questions: [{ question: 'Which?', header: 'Pick', options: [{ label: 'A', description: null, preview: null }, { label: 'B', description: null, preview: null }], multiSelect: false }] });
    expect(live(b)).toEqual(['cell t1', 'assistant_text', 'question']);
  });

  it('two requests waiting at once on two calls of one run: one group row, the same when either is answered first', () => {
    const waiting = () => {
      const b = builder();
      b.turn('u1');
      b.toolUse('t1', 'Bash', { command: 'make' }, 'msg-1', 0);
      b.toolUse('t2', 'Bash', { command: 'make check' }, 'msg-1', 1);
      asked(b, 'r2', 't2');
      asked(b, 'r1', 't1');
      return b;
    };
    expect(live(waiting())).toEqual([RUN('t1,t2')]);
    const first = waiting();
    answered(first, 'r1', 't1');
    expect(live(first)).toEqual([RUN('t1,t2')]);
    const second = waiting();
    answered(second, 'r2', 't2');
    expect(live(second)).toEqual([RUN('t1,t2')]);
  });

  it('a real row arriving while a request waits: the run’s row is made there and the real row comes after', () => {
    const subagent = builder();
    subagent.turn('u1');
    subagent.toolUse('t1', 'Bash', { command: 'make' }, 'msg-1', 0);
    subagent.toolUse('t2', 'Bash', { command: 'make check' }, 'msg-1', 1);
    asked(subagent, 'r1', 't2');
    subagent.toolUse('a1', 'Agent', { description: 'Survey', prompt: 'p' }, 'msg-1', 2);
    subagent.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('a1'), description: 'Survey', subagentType: null, isBackground: false, spawnDepth: 1, prompt: null });
    expect(live(subagent)).toEqual([RUN('t1,t2'), 'subagent']);
    const steer = builder();
    steer.turn('u1');
    steer.toolUse('t1', 'Bash', { command: 'make' }, 'msg-1', 0);
    steer.toolUse('t2', 'Bash', { command: 'make check' }, 'msg-1', 1);
    asked(steer, 'r1', 't2');
    steer.emit('user.message', { messageUuid: uuid('u2'), content: 'also run the linter', isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    steer.emit('turn.started', { userMessageUuid: uuid('u2'), origin: 'human' });
    const list = rowsOf(withAllExpanded(reduce(steer.events)));
    expect(list.filter((row) => row.kind !== 'time' && row.kind !== 'divider').map((row) => (row.kind === 'user' ? `user ${row.steer}` : row.kind))).toEqual(['user false', 'group', 'user true']);
  });

  it('the rows with a request waiting are the rows without it', () => {
    const turn = (slot: boolean) => {
      const b = builder();
      b.turn('u1');
      b.toolUse('t1', 'Bash', { command: 'make' }, 'msg-1', 0);
      if (slot) asked(b, 'r1', 't1');
      else b.tick(100); // the builder's clock moves 100 ms per event
      b.toolUse('t2', 'Read', { file_path: '/w/a.ts' }, 'msg-1', 1);
      b.result('t2', 'one');
      b.text('m2', 0, 'Waiting on make.');
      return rowsOf(withAllExpanded(reduce(b.events)));
    };
    expect(turn(true).filter((row) => row.kind !== 'request_slot')).toEqual(turn(false));
  });
});

// Decision 20: a call the engine moved to the background has its result and still runs. Since the composer landing
// (U4a, decision 33; at the chain merge) a moved call runs past its turn's close until its task's end, and the field
// follows the status, as decision 20 says it does.
describe('`background` over a recorded MCP call moved to the background (uxwave/u4p2-k-mcp-1)', () => {
  const journal = loadUxwaveJournal('u4p2-k-mcp-1');
  const callsUpTo = (seq: number) => rowsOf(withAllExpanded(reduce(journalToEvents(journal.filter((row) => row.seq <= seq))))).flatMap((row) => (row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : [])).filter((cell) => cell.toolUseId !== null);
  const moved = (seq: number) => callsUpTo(seq).find((cell) => cell.toolName === 'mcp__slow__slow_wait')!;

  it('up to seq 55 the moved call runs in the background and ToolSearch is done; past the turn’s end (132) it still does, and at its task’s end (136) it runs no more', () => {
    expect(callsUpTo(55).map((cell) => [cell.toolName, cell.status, cell.background])).toEqual([['ToolSearch', 'done', false], ['mcp__slow__slow_wait', 'running', true]]);
    expect([moved(132).status, moved(132).background]).toEqual(['running', true]);
    expect(moved(136).status).not.toBe('running');
    expect(moved(136).background).toBe(false);
  });
});

// UX wave U2, M2 (C2, C5; O-15): a turn an answer's notice opened reads as the person's (the word cut, T1: its duration
// alone) where it did work, and has no line
// where it only answers. UX wave U1b (decision 9 and the architect's ruling of 2026-11-15 on M1's D-7): with other work
// the notice folds with it, its question's row saying the answer; as the turn's only work it stays in view
describe('the line of a turn an answer opened', () => {
  const ANSWER: CarriedArrival = { class: 'answer', tool: 'sminos', call: 'tu-q7', summary: 'Your questions have been answered: "Which colour?"="Teal". You can now continue with these answers in mind.', answers: null, dismissed: false };
  const opened = (work: boolean) => {
    const b = builder();
    b.emit('turn.started', { userMessageUuid: null, origin: 'engine' });
    b.emit('user.message', { messageUuid: uuid('a1'), content: 'The human responded to your async AskUserQuestion (call tu-q7): Teal', isReplay: true, isSynthetic: true, origin: 'task-notification', bash: null, arrival: [ANSWER] });
    if (work) {
      b.toolUse('t1', 'Bash', { command: 'make theme' });
      b.result('t1', 'ok');
    }
    b.text('m1', 0, 'Teal it is.');
    b.end([], { origin: 'task-notification' });
    return rowsOf(reduce(b.events)).filter((row) => row.kind !== 'time'); // at rest: folded
  };

  it('that only answers has no line, and its notice and answer stay', () => {
    expect(kinds(opened(false))).toEqual(['notice', 'assistant_text']);
  });

  it('with one call reads its duration alone, as the person’s turn, and folds its notice with the call', () => {
    const list = opened(true);
    expect(kinds(list)).toEqual(['assistant_text', 'divider']);
    const line = find(list, 'divider');
    expect(line.opener).toMatchObject({ class: 'answer' });
    expect(dividerCopy({ ...line, durationMs: line.summary.durationMs ?? 0 })).toBe('1s · Ran a command');
  });
});

// UX wave U2b (decision 8): while the to-human view is in force (`noTurnFold`) no turn folds: a closed turn derives
// open, its line folds nothing, and setting or clearing the flag derives every turn once.
describe('no turn fold while the view is in force', () => {
  it('a closed turn derives open under the flag, folded again without it, each change one derivation per turn', () => {
    const b = builder();
    for (const u of ['u1', 'u2']) {
      b.turn(u);
      b.toolUse(`t-${u}`, 'Bash', { command: 'ls' });
      b.result(`t-${u}`, 'ok', { structured: BASH_RESULT('ok') });
      b.text(`a-${u}`, 0, 'Done.');
      b.end([u]);
    }
    const state = reduce(b.events);
    expect(rowsOf(state).filter((row) => row.kind === 'divider').map((row) => row.kind === 'divider' && row.expanded)).toEqual([false, false]);
    const flip = (from: typeof state, flag: boolean) => withUi(from, { ...from.ui, noTurnFold: flag, version: from.ui.version + 1, global: from.ui.global + 1 });
    let derived = turnDerivations.count;
    const open = flip(state, true);
    const rowsOpen = rowsOf(open);
    expect(turnDerivations.count - derived).toBe(2);
    expect(rowsOpen.filter((row) => row.kind === 'divider').map((row) => row.kind === 'divider' && row.expanded)).toEqual([true, true]);
    expect(rowsOpen.filter((row) => row.kind === 'cell')).toHaveLength(2);
    derived = turnDerivations.count;
    expect(rowsOf(open)).toBe(rowsOpen); // nothing changed: nothing derives
    expect(turnDerivations.count - derived).toBe(0);
    const closed = flip(open, false);
    expect(rowsOf(closed).filter((row) => row.kind === 'cell')).toHaveLength(0);
    expect(turnDerivations.count - derived).toBe(2);
  });
});
