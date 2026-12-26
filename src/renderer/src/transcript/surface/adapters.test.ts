import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { parseTranscriptProps } from '@shared/engine/surface-rows';
import { renderRow } from '../view/rows/test-support';
import { rowsOf, turnRows, withAllExpanded } from '../model/derive';
import { aloneInRun, runOfOne } from '../model/groups';
import { applyEvents, createState, withReaderState } from '../model/reduce';
import type { Row } from '../model/rows';
import { BASH_RESULT, builder, tool, uuid } from '../model/test-events';
import { commandEntry, type ArrivalEntry } from '@shared/engine/arrival-schema';
import { loadUxwaveJournal } from '../../../../../test/support/fixtures';
import { journalToEvents } from '../dev/journal';
import { arrivalInput, assistantInput, commandInput, groupInput, noticeFollows, toolInputs, userInput, withToolProps } from './adapters';

afterEach(cleanup);

const setup = (b: ReturnType<typeof builder>) => {
  const state = withAllExpanded(applyEvents(createState(null, null), b.events));
  const rows = rowsOf(state);
  return { state, rows, turn: [...state.turns.values()][0] };
};
// A call's own line and its opened detail: a run of one opens straight to its call's detail (board ticket 852), so a call
// that draws as one is read where its line is drawn, in its run opened.
const callRow = (cell: Extract<Row, { kind: 'cell' }>): Row => (aloneInRun(cell) ? { ...runOfOne(cell), expanded: true } : cell);
const find = <K extends Row['kind']>(rows: Row[], kind: K) => rows.find((r): r is Extract<Row, { kind: K }> => r.kind === kind)!;

describe('transcript surface adapters', () => {
  it('asks only for a nonempty own prompt, preserving known provenance without guessing a terminal origin', () => {
    const b = builder(); b.turn('u');
    const { rows, turn } = setup(b); const row = find(rows, 'user');
    expect(userInput(row, turn)).toEqual({ instanceId: 'u', props: { text: 'prompt u', origin: { kind: 'sdk' }, isExpanded: true } });
    expect(userInput({ ...row, pending: 'held' }, turn)).toBeNull();
    expect(userInput({ ...row, dropped: true }, turn)).toBeNull();
    expect(userInput({ ...row, text: '' }, turn)).toBeNull();
    const event = turn.events.find((e) => e.kind === 'user.message')!;
    expect(userInput(row, { ...turn, events: [{ ...event, isSynthetic: true }] })).toBeNull();
    expect(userInput(row, { ...turn, events: [{ ...event, origin: 'peer' }] })).toBeNull();
    expect(userInput(row, { ...turn, events: [{ ...event, origin: null }] })?.props.origin).toEqual({ kind: 'unclassified' });
  });

  it('gives text blocks of one message separate stable slots, including commentary and a leading thinking block', () => {
    const b = builder(); b.turn('u'); b.thinking('api', 0, 'thinking');
    b.text('api', 1, 'First', { messageUuid: uuid('message') }); b.text('api', 2, 'Second', { messageUuid: uuid('message') });
    const { rows, turn } = setup(b); const texts = rows.filter((r): r is Extract<Row, { kind: 'assistant_text' }> => r.kind === 'assistant_text');
    expect(assistantInput(texts[0], turn)).toEqual({ instanceId: 'message', props: { text: 'First', isFirstOfReply: true } });
    expect(assistantInput({ ...texts[1], phase: 'commentary' }, turn)).toEqual({ instanceId: 'message:text:2', props: { text: 'Second', isFirstOfReply: false } });
    expect(assistantInput({ ...texts[0], markdown: '' }, turn)).toBeNull();
  });

  it('does not resurrect a retracted call between consecutive reads', () => {
    const b = builder(); b.turn('u');
    for (const id of ['r1', 'removed', 'r3']) { b.toolUse(id, 'Read', { file_path: `/${id}` }); b.result(id, id); }
    b.emit('boundary.retraction', { retractedMessageUuids: [uuid('msg-removed-u0')], reason: 'fallback', fallbackModel: null });
    const { rows, turn } = setup(b);
    const group = find(rows, 'group');
    expect(group.cells.flatMap((cell) => toolInputs(cell, turn).map((call) => call.instanceId))).toEqual(['r1', 'r3']);
  });

  it('withholds the group ask while a member needs approval', () => {
    const b = builder(); b.turn('u'); b.toolUse('bash', 'Bash', { command: 'pwd' });
    const { rows, turn } = setup(b); const row = find(rows, 'group');
    const pending = new Map([['r', { kind: 'permission.requested', toolUseId: tool('bash') }]]) as never;
    expect(groupInput(row, turn, pending)).toBeNull();
  });

  it('retains newest calls within the character budget, retrying without output', () => {
    const b = builder(); b.turn('u');
    b.toolUse('old', 'Bash', { command: 'old', values: Array(5).fill('x'.repeat(60_000)) }); b.result('old', 'old');
    b.toolUse('large', 'Bash', { command: 'large' }); b.result('large', 'large', { structured: Array(5).fill('z'.repeat(60_000)) });
    b.toolUse('new', 'Bash', { command: 'new' }); b.result('new', 'new');
    b.toolUse('running', 'Bash', { command: 'run' });
    const { rows, turn, state } = setup(b); const group = find(rows, 'group');
    const calls = groupInput(group, turn, state.pending)!.props.calls;
    expect(calls.map((c) => c.tool_use_id)).toEqual(['large', 'new', 'running']);
    expect(calls[0]).not.toHaveProperty('output'); expect(calls[1].output).toBe('new'); expect(calls[2]).not.toHaveProperty('output');
  });

  it.each([
    { isRunning: true, isErrored: false, isInterrupted: false, status: 'running', label: 'Running make shown', exitCode: null },
    { isRunning: false, isErrored: true, isInterrupted: false, status: 'error', label: 'Run make shown failed', exitCode: null },
    // UX wave U2 (decision 23, R2; the revision's point 13): the stopped form goes by the status, so by a drawn one too; M3: the
    // row reads the rewritten command's short form, and a failed call's reason after it
    { isRunning: false, isErrored: false, isInterrupted: true, status: 'stopped', label: 'Stopped: make shown', exitCode: null },
  ])('derives the native label and detail from rewritten $status, not the recorded completion', (flags) => {
    const b = builder(); b.turn('u'); b.toolUse('t', 'Bash', { command: 'original' }); b.result('t', 'old'); b.end(['u']);
    const { rows, turn } = setup(b); const row = find(rows, 'cell'); const input = toolInputs(row, turn)[0];
    const props = parseTranscriptProps('ToolUse', { ...input.props, input: { command: 'make shown' }, isRunning: flags.isRunning, isErrored: flags.isErrored, isInterrupted: flags.isInterrupted }, input.props)!;
    expect(props).not.toBeNull();
    const drawn = withToolProps(input, props);
    expect(drawn).toMatchObject({ status: flags.status, detail: { command: 'make shown', stdout: 'old', exitCode: flags.exitCode } });
    const { container } = renderRow(callRow({ ...row, ...drawn, id: row.id, expanded: true }));
    expect(container.querySelector('[data-cell-id]')?.getAttribute('data-status')).toBe(flags.status);
    expect(container.querySelector('.transcript-cell-label')?.textContent).toBe(flags.label);
    expect(drawn.classification).toBe(row.classification);
    expect(row.status).toBe('done');
  });

  it.each([null, { replacement: 'new' }, [{ type: 'text', text: 'new' }]].map((output) => ({ output })))('replaces output $output without leaking historical text or its spill loader', ({ output }) => {
    const b = builder(); b.turn('u'); b.toolUse('t', 'Bash', { command: 'original' });
    b.result('t', 'HISTORICAL SECRET', { structured: BASH_RESULT('HISTORICAL SECRET'), spillPath: '/old-output' }); b.end(['u']);
    const { rows, turn } = setup(b); const row = find(rows, 'cell'); const input = toolInputs(row, turn)[0];
    const props = parseTranscriptProps('ToolUse', { ...input.props, output }, input.props)!;
    expect(props).not.toBeNull();
    const drawn = withToolProps(input, props);
    const { container } = renderRow(callRow({ ...row, ...drawn, id: row.id, expanded: true }));
    expect(container.textContent).not.toContain('HISTORICAL SECRET');
    expect(drawn.detail).toMatchObject({ spill: null });
    const text = container.querySelector('pre')?.textContent ?? '';
    if (output === null) expect(text).toBe('');
    else expect(text).toContain('new');
    expect(input.record.result).toMatchObject({ content: 'HISTORICAL SECRET', spillPath: '/old-output' });
  });

  // An answer crosses the wire as JSON, so what it left unchanged is known by its value, never by reference or key order
  it.each(['passthrough', 'input'] as const)('keeps a loaded spill through a %s answer', (rewrite) => {
    const b = builder(); b.turn('u'); b.toolUse('t', 'Bash', { command: 'original' });
    b.result('t', 'wire preview', { structured: BASH_RESULT('wire preview'), spillPath: '/spilled-output' }); b.end(['u']);
    const state = applyEvents(createState(null, null), b.events); const turn = [...state.turns.values()][0];
    const loaded = withAllExpanded(withReaderState(state, { spills: new Map([['/spilled-output', { state: 'loaded' as const, content: 'complete loaded output', error: null }]]) }));
    const row = find(rowsOf(loaded), 'cell'); const input = toolInputs(row, turn)[0];
    const wireProps = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(input.props).reverse())));
    const drawn = withToolProps(input, rewrite === 'input' ? { ...wireProps, input: { command: 'make shown' } } : wireProps);
    expect(drawn.detail).toMatchObject({ command: rewrite === 'input' ? 'make shown' : 'original', spill: { state: 'loaded' } });
    const { container } = renderRow(callRow({ ...row, ...drawn, id: row.id, expanded: true }));
    expect(container.querySelector('pre')?.textContent).toBe('complete loaded output');
    if (rewrite === 'passthrough') expect(drawn).toBe(row);
  });

  // UX wave U3b (M1, decision 5; Acceptance 3): the command is the run the output's event carries (`/cost` runs as
  // `usage`), else its own turn's command line; `isErrored` is the row's error. No event outside the row's turn is read.
  it('asks with the run the output carries, the error the row says, and nothing outside its own turn', () => {
    const b = builder(); b.turn('u1', '/cost');
    b.emit('user.message', { messageUuid: uuid('o1'), content: '<local-command-stdout>Total cost: $0.01</local-command-stdout>', isReplay: false, isSynthetic: false, origin: 'local-command', bash: null, arrival: commandEntry({ run: { command: 'usage', args: '' }, plain: false }) });
    b.end(['u1']);
    b.turn('u2', '/compact');
    b.emit('user.message', { messageUuid: uuid('o2'), content: '<local-command-stderr>Error: Nothing to compact</local-command-stderr>', isReplay: false, isSynthetic: false, origin: 'local-command', bash: null });
    b.end(['u2']);
    const { rows, state } = setup(b);
    const [cost, compact] = rows.filter((r): r is Extract<Row, { kind: 'local_command' }> => r.kind === 'local_command');
    expect(commandInput(cost!, state)?.props).toEqual({ command: 'usage', args: '', text: 'Total cost: $0.01', isErrored: false });
    expect(commandInput(cost!, undefined)?.props).toMatchObject({ command: 'usage', args: '' }); // from the row alone
    expect(commandInput(compact!, state)?.props).toEqual({ command: 'compact', args: '', text: 'Error: Nothing to compact', isErrored: true });
    // the turns before it are not read: with only the row's own turn in the state, the answer is the same
    const own = { ...state, turns: new Map([...state.turns].filter(([id]) => id === compact!.turnId)), loose: [] };
    expect(commandInput(compact!, own)?.props).toEqual(commandInput(compact!, state)?.props);
  });

  it('asks with its command’s line for an output placed directly after its command’s turn, as the file’s routes place it', () => {
    const b = builder(); b.turn('u1', '/model haiku'); b.end(['u1']);
    b.emit('user.message', { messageUuid: uuid('o1'), content: '<local-command-stdout>Set model</local-command-stdout>', isReplay: false, isSynthetic: false, origin: 'local-command', bash: null });
    const { rows, state } = setup(b);
    const row = find(rows, 'local_command');
    expect(row.turnId).toBeNull();
    expect(commandInput(row, state)?.props).toEqual({ command: 'model', args: 'haiku', text: 'Set model', isErrored: false });
  });
});

// UX wave U3, first landing (docs/doperpowers/plans/2026-11-12-ux-wave-U3a-arrivals.md, M5 and decision 15; Acceptance
// 8): a row of what entered the session asks the engine's UserMessage site where the engine's own transcript draws its
// carrier through it, with the props the engine gives there (cli.pretty.js of 2.1.322: `useUserMessageSite` and its
// callers).
describe('the rows of what entered the session ask the engine’s sites', () => {
  const closed = { revealed: undefined, expanded: false };
  const TASK = '<task-notification>\n<task-id>bt1</task-id>\n<tool-use-id>tu-bt1</tool-use-id>\n<output-file>/tmp/work/bt1.output</output-file>\n<status>failed</status>\n<summary>Background command "count files" failed with exit code 1</summary>\n</task-notification>';
  const taskEntry = (over: Record<string, unknown> = {}): ArrivalEntry => ({ class: 'task', taskId: 'bt1', toolUseId: 'tu-bt1', runId: 'run-1', outcome: 'failed', summary: 'Background command "count files" failed with exit code 1', durationMs: null, outputFile: '/tmp/work/bt1.output', detail: null, ...over } as ArrivalEntry);
  const valid = (input: ReturnType<typeof arrivalInput>) => input !== null && parseTranscriptProps('UserMessage', input.props, input.props) !== null;

  it('over the recorded sessions, each arrival row asks with the props of the engine’s drawing of its carrier, and a line the host made asks none', () => {
    const drawn = (name: string) => {
      const state = withAllExpanded(applyEvents(createState(null, null), journalToEvents(loadUxwaveJournal(name))));
      return { state, rows: rowsOf(state) };
    };
    const ask = (state: ReturnType<typeof drawn>['state'], row: Extract<Row, { kind: 'agent_message' | 'notice' }>) => arrivalInput(row, row.turnId === null ? undefined : state.turns.get(row.turnId), closed);

    const sminos = drawn('u3-sminos-r1-maws');
    const peers = sminos.rows.filter((r): r is Extract<Row, { kind: 'agent_message' }> => r.kind === 'agent_message' && r.peer?.sender != null);
    expect(peers).toHaveLength(2); // the peer's two sends, idle (seq 100) and taken into a running turn (seq 387); the owner's are the person's
    for (const row of peers) {
      const input = ask(sminos.state, row);
      expect(input?.props).toMatchObject({ origin: { kind: 'peer' }, from: { name: 'session:7ef6ac00' } });
      expect(input?.props.text).toMatch(/^\[sminos message from session:7ef6ac00 id=\w+\]\nUXW peer (idle|busy): [^\n]+\n\[To reply, run in Bash: [^\n]+\]$/); // the frame and reply lines the line cuts, which the engine's text keeps
      expect(input?.instanceId).toBe(row.peer!.messageUuid);
      expect(valid(input)).toBe(true);
    }

    const tasks = drawn('u3-tasks-r1');
    const notices = tasks.rows.filter((r): r is Extract<Row, { kind: 'notice' }> => r.kind === 'notice');
    const byText = (text: string) => notices.filter((row) => row.text === text).map((row) => ask(tasks.state, row));
    expect(byText('Background command "uxw ok" completed (exit code 0)')).toEqual([null]); // told while idle: the host made it
    const replayed = byText('Background command "uxw busy fail" failed with exit code 1'); // the replayed frame at seq 578
    expect(replayed).toHaveLength(1);
    expect(replayed[0]?.props).toMatchObject({ text: 'Background command "uxw busy fail" failed with exit code 1', origin: { kind: 'task-notification' }, task: { id: 'bzhlugr58', status: 'failed' } });
    expect(replayed[0]?.props.task?.toolUseId).toMatch(/^toolu_/);
    const reports = tasks.rows.filter((r): r is Extract<Row, { kind: 'agent_message' }> => r.kind === 'agent_message' && r.report !== undefined);
    expect(reports.map((row) => ask(tasks.state, row)?.props.text)).toEqual(['PONG', 'PONG3']); // the hand-backs at seq 337 and 666
    for (const row of reports) expect(ask(tasks.state, row)?.props.from).toEqual({ name: 'general-purpose' }); // the agent's type, which the engine names it by (its origin's `name`)
  });

  // The whole-branch review's finding 5: the drawing owner of a carrier is elected among the notices the fold keeps, so a
  // drawn notice never follows an owner that is not mounted
  it('a closed turn whose carrier’s first notice the fold drops: the notice it keeps owns the carrier’s ask', () => {
    const b = builder();
    b.emit('turn.started', { userMessageUuid: null, origin: 'engine' });
    const event = '<task-notification>\n<task-id>bt0</task-id>\n<summary>Monitor "watch logs" event: a line arrived</summary>\n</task-notification>';
    b.emit('user.message', { messageUuid: uuid('n1'), content: `${event}\n${TASK}`, isReplay: true, isSynthetic: true, origin: 'task-notification', bash: null, arrival: [taskEntry({ taskId: 'bt0', runId: null, outcome: null, summary: 'Monitor "watch logs" event: a line arrived' }), taskEntry({ runId: null })] });
    b.text('m1', 0, 'Noted.');
    b.end([], { origin: 'task-notification', numTurns: 1 });
    const state = applyEvents(createState(null, null), b.events);
    const kept = rowsOf(state).filter((r): r is Extract<Row, { kind: 'notice' }> => r.kind === 'notice');
    expect(kept.map((row) => row.outcome)).toEqual(['failed']); // the monitor's event folded with its turn
    const turn = state.turns.get(kept[0]!.turnId!)!;
    const drawn = turnRows(state, turn.id);
    expect(noticeFollows(kept[0]!, turn, undefined, drawn)).toBeNull();
    expect(arrivalInput(kept[0]!, turn, { ...closed, drawn })).toMatchObject({ instanceId: 'n1', props: { origin: { kind: 'task-notification' } } });
    // opened, both are drawn (the end above the divider, the event under it): the carrier's first asks again and the
    // kept one follows it
    const open = turnRows(withAllExpanded(state), turn.id);
    const both = open!.filter((r): r is Extract<Row, { kind: 'notice' }> => r.kind === 'notice');
    expect(both.map((row) => [row.outcome, noticeFollows(row, turn, undefined, open)])).toEqual([['failed', 'n1'], [null, null]]);
  });
});

// UX wave U3, first landing (the U3a document, Interfaces F, as the controller ruled on M5): the target of the tab's
// last jump asks no mod's site and is drawn by MAWS, whatever asks it; its neighbour asks as before.
describe('a jump’s revealed target asks no site', () => {
  it('the user row, the answer, the call and the command output it names ask nothing, and the rows beside them ask', () => {
    const b = builder();
    b.turn('u1', '/model haiku');
    b.emit('user.message', { messageUuid: uuid('out1'), content: 'Set model to haiku', isReplay: true, isSynthetic: false, origin: 'local-command', bash: null });
    b.end(['u1']);
    b.turn('u2');
    b.text('a', 0, 'First part');
    b.toolUse('t1', 'Bash', { command: 'ls' });
    b.result('t1', 'a', { structured: BASH_RESULT('a') });
    b.toolUse('t2', 'Bash', { command: 'pwd' });
    b.result('t2', 'b', { structured: BASH_RESULT('b') });
    b.text('c', 0, 'Second part');
    b.end(['u2']);
    b.turn('u3', '/model opus');
    b.emit('user.message', { messageUuid: uuid('out3'), content: 'Set model to opus', isReplay: true, isSynthetic: false, origin: 'local-command', bash: null });
    b.end(['u3']);
    const state = withAllExpanded(applyEvents(createState(null, null), b.events));
    const rows = rowsOf(state);
    const turnOf = (row: Row) => state.turns.get(row.turnId!);
    const of = <K extends Row['kind']>(kind: K) => rows.filter((r): r is Extract<Row, { kind: K }> => r.kind === kind);

    const [user, beside] = of('user');
    expect(userInput(user!, turnOf(user!), user!.id)).toBeNull();
    expect(userInput(beside!, turnOf(beside!), user!.id)).not.toBeNull();

    const [first, second] = of('assistant_text');
    expect(assistantInput(first!, turnOf(first!), first!.id)).toBeNull();
    expect(assistantInput(second!, turnOf(second!), first!.id)).not.toBeNull();

    const group = find(rows, 'group');
    const [t1, t2] = group.cells;
    expect(toolInputs(t2!, turnOf(group), t2!.id)).toEqual([]); // a cell jump's target
    expect(toolInputs(t1!, turnOf(group), t2!.id).map((input) => input.instanceId)).toEqual(['t1']);

    const [command, next] = of('local_command');
    expect(commandInput(command!, state, command!.id)).toBeNull();
    expect(commandInput(next!, state, command!.id)).not.toBeNull();
  });
});

