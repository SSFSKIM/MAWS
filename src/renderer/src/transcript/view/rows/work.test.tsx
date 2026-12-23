// The work area's rows (C6 M4): groups with their summary, icon and bounded scroller, standalone cells (single-cell
// unwrap, denied and stopped cells), subagent and agent-message rows, and replayed
// bash rows.
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadJournal, loadSyntheticJournal } from '../../../../../../test/support/fixtures';
import { useTranscriptStore } from '../../../stores/transcript';
import { journalToEvents } from '../../dev/journal';
import type { Row, TurnId } from '../../model/rows';
import { BASH_RESULT, builder, parent, task, tool, uuid } from '../../model/test-events';
import { NO_ACTIONS } from '../context';
import { runOfOne } from '../../model/groups';
import { renderRow, rowOf, storeWith } from './test-support';

afterEach(cleanup);

const ofKind = <K extends Row['kind']>(rows: Row[], kind: K) => rows.filter((row): row is Extract<Row, { kind: K }> => row.kind === kind);

async function expanded(events: Parameters<typeof storeWith>[0]) {
  const store = await storeWith(events);
  useTranscriptStore.getState().expandAll(store.key);
  return store;
}

describe('group row', () => {
  function twoCommands() {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'pnpm test' });
    b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
    b.toolUse('t2', 'Bash', { command: 'pnpm lint' });
    b.result('t2', 'ok', { structured: BASH_RESULT('ok') });
    b.end(['u1']);
    return b.events;
  }

  // UX wave U2 (O-29, acceptance 1): one line, folded; a click opens it onto the calls' rows, a click on a row opens its
  // input and output, and a click on the line closes it
  it('is one folded line that opens onto both call rows, with their input and output folded, and closes again', async () => {
    const store = await storeWith(twoCommands());
    useTranscriptStore.getState().toggleTurn(store.key, useTranscriptStore.getState().entries[store.key].state.order[0]);
    const view = renderRow(rowOf(store.rows(), 'group'), { storeKey: store.key });
    const line = () => screen.getByRole('button', { name: /^Ran pnpm test\s*, ran pnpm lint$/ });
    expect(line().getAttribute('aria-expanded')).toBe('false');
    expect(view.container.querySelectorAll('[data-cell-id]')).toHaveLength(0);
    fireEvent.click(line());
    view.rerenderRow(rowOf(store.rows(), 'group'));
    expect(line().getAttribute('aria-expanded')).toBe('true');
    expect(line().getAttribute('aria-controls')).toBe(view.container.querySelector('.transcript-group > div[id]')?.id);
    expect(screen.getAllByRole('button', { name: /^Ran pnpm (test|lint)$/, expanded: false }).map((button) => button.textContent)).toEqual(['Ran pnpm test', 'Ran pnpm lint']);
    expect(view.container.querySelector('[data-cell-count]')?.getAttribute('data-cell-count')).toBe('2');
    expect(view.container.textContent).not.toContain('$ pnpm test'); // the input stays folded; the row reads its short form
    fireEvent.click(screen.getByRole('button', { name: 'Ran pnpm test' }));
    view.rerenderRow(rowOf(store.rows(), 'group'));
    expect(view.container.textContent).toContain('$ pnpm test');
    fireEvent.click(line());
    view.rerenderRow(rowOf(store.rows(), 'group'));
    expect(line().getAttribute('aria-expanded')).toBe('false');
  });

  describe('while the turn works', () => {
    beforeEach(() => vi.useFakeTimers({ now: Date.parse('2026-09-28T10:00:05.000Z'), toFake: ['Date', 'setInterval', 'clearInterval'] }));
    afterEach(() => vi.useRealTimers());

    it('reads the running call on its line, by the words its row reads, and opens onto the running row', async () => {
      const b = builder(); b.turn('u1');
      b.toolUse('t1', 'Bash', { command: 'sleep 30', description: 'Wait for the server' });
      const store = await storeWith(b.events);
      const group = rowOf(store.rows(), 'group');
      expect(group.state).toBe('active');
      const view = renderRow(group, { storeKey: store.key });
      const line = screen.getByRole('button', { name: 'Waiting for the server', expanded: false });
      expect(line.dataset.line).toBe('running');
      expect(view.container.textContent).not.toContain('sleep 30');
      fireEvent.click(line);
      view.rerenderRow(rowOf(store.rows(), 'group'));
      expect(view.container.querySelector('[data-cell-id]')?.getAttribute('data-status')).toBe('running');
    });
  });
});

describe('standalone cell row', () => {
  // board ticket 852: one line read as its run, opened here (expandAll opens a run of one as it opens any run) straight
  // onto its call's detail
  it('a completed single-cell group renders as a standalone cell row, drawn as a run of one', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'git status --short' });
    b.result('t1', '', { structured: BASH_RESULT('') });
    b.end(['u1']);
    const store = await expanded(b.events);
    expect(ofKind(store.rows(), 'group')).toHaveLength(0);
    const view = renderRow(rowOf(store.rows(), 'cell'), { storeKey: store.key });
    const line = view.container.querySelector('[data-cell-id="cell:t1"][data-run-of-one] > .transcript-cell-line');
    expect([line?.textContent, line?.getAttribute('aria-expanded')]).toEqual(['Ran git status…', 'true']); // no description: the command's short form
    expect(view.container.querySelector('[data-cell-id="cell:t1"] .transcript-cell-detail .transcript-shell-command')?.textContent).toBe('$ git status --short');
    expect(view.container.querySelector('[data-cell-count], .transcript-run-line')).toBeNull();
  });

  it('pass1/permission-roundtrip: the denied call is a standalone, focusable cell row, never inside a group', async () => {
    const store = await expanded(journalToEvents(loadJournal('pass1', 'permission-roundtrip')));
    const denied = ofKind(store.rows(), 'cell').filter((cell) => cell.status === 'denied');
    expect(denied).toHaveLength(1);
    expect(ofKind(store.rows(), 'group').flatMap((group) => group.cells).filter((cell) => cell.status === 'denied')).toEqual([]);
    const view = renderRow(denied[0], { storeKey: store.key });
    const cell = view.container.querySelector<HTMLElement>(`[data-cell-id="${denied[0].id}"]`)!;
    expect(cell.tabIndex).toBe(-1);
    expect(cell.dataset.status).toBe('denied');
    expect(cell.querySelector('button')?.textContent).toMatch(/^Denied: git branch --show-current · /);
  });

  it('transcript/denials: the interrupted cell reads Stopped and is not a link target of the divider', async () => {
    const store = await expanded(journalToEvents(loadSyntheticJournal('denials')));
    const state = useTranscriptStore.getState().entries[store.key].state;
    const [first, second] = state.order;
    const inTurn = (id: TurnId) => store.rows().filter((row) => row.turnId === id);
    const interrupted = ofKind(inTurn(second), 'cell')[0];
    expect(interrupted).toMatchObject({ status: 'stopped', classification: { denial: { kind: 'user-rejected', interruption: true } } });
    const cellView = renderRow({ ...runOfOne(interrupted), expanded: true }, { storeKey: store.key }); // the call's own line, in its run (board ticket 852)
    expect(cellView.container.querySelector(`[data-cell-id="${interrupted.id}"] > button`)?.textContent).toMatch(/^Stopped: /);
    cellView.unmount();
    const hrefs = [first, second].flatMap((id) => {
      const view = renderRow(rowOf(inTurn(id), 'divider'), { storeKey: store.key });
      const links = [...view.container.querySelectorAll('a[href]')].map((link) => link.getAttribute('href'));
      view.unmount();
      return links;
    });
    expect(hrefs).toEqual(['#cell:toolu_synth_deny_1', '#cell:toolu_synth_deny_2']);
    expect(hrefs).not.toContain(`#${interrupted.id}`);
  });
});

describe('subagent row', () => {
  function started() {
    const b = builder();
    b.turn('u1');
    b.toolUse('a1', 'Agent', { description: 'Survey', prompt: 'look', subagent_type: 'general-purpose' });
    b.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('a1'), description: 'Survey', subagentType: 'general-purpose', isBackground: true, spawnDepth: 1, prompt: null });
    return b;
  }

  // One agent alone is one line: how it stands, the description its parent gave, what it does now and for how long
  it('reads a spinner, its description, what it does now in its call’s words, its time and its steps', async () => {
    const b = started();
    const store = await storeWith(b.events);
    const view = renderRow(rowOf(store.rows(), 'subagent'), { storeKey: store.key });
    expect(screen.getByRole('img', { name: 'Working' }).querySelector('.transcript-subagent-ring')).not.toBeNull();
    expect(line(view.container)).toMatchObject({ name: 'Survey', says: '' });
    expect(view.container.querySelector('.transcript-run-line')).toBeNull(); // no count over a single agent
    const child = b.emit('tool.use', { toolUseId: tool('c1'), toolName: 'Read', input: { file_path: '/p/one.txt' }, apiMessageId: 'mc' as never, messageUuid: null }, { parentToolUseId: parent('a1') });
    act(() => store.push([child]));
    view.rerenderRow(rowOf(store.rows(), 'subagent'));
    expect(line(view.container)).toEqual({ name: 'Survey', says: 'Reading one.txt', fact: expect.stringMatching(/^\d+s · 1 step$/) });
  });

  it('once finished reads the first line of its report and its time, with no spinner', async () => {
    const b = started();
    b.tick(12_000);
    b.emit('subagent.finished', { taskId: task('k1'), status: 'completed', summary: null, outputFile: null, reason: null });
    b.result('a1', [{ type: 'text', text: 'Two parsers share one table.\n\nThe rest is detail.' }], { structured: { status: 'completed', totalDurationMs: 12_000 } });
    const store = await storeWith(b.events);
    const view = renderRow(rowOf(store.rows(), 'subagent'), { storeKey: store.key });
    expect(screen.queryByRole('img', { name: 'Working' })).toBeNull();
    expect(screen.getByRole('img', { name: 'Finished' })).toBeTruthy();
    expect(line(view.container)).toEqual({ name: 'Survey', says: 'Two parsers share one table.', fact: '12s' });
    expect(view.container.textContent).not.toContain('The rest is detail.');
  });

  it('its name opens it where the action is supplied, and is plain words where it is not', async () => {
    const store = await storeWith(started().events);
    const row = rowOf(store.rows(), 'subagent');
    const { actions, unmount } = renderRow(row, { storeKey: store.key });
    fireEvent.click(screen.getByRole('button', { name: 'Survey' }));
    expect(actions.openSubagent).toHaveBeenCalledWith(row.agents[0]);
    unmount();
    const plain = renderRow(row, { storeKey: store.key, actions: { ...NO_ACTIONS } });
    expect(screen.queryByRole('button')).toBeNull();
    expect(line(plain.container)).toMatchObject({ name: 'Survey' });
  });
});

// An agent's line, by its parts
const line = (root: ParentNode, at = 0) => {
  const drawn = root.querySelectorAll('.transcript-list-line')[at]!;
  return { name: drawn.querySelector('.transcript-list-name')!.textContent, says: drawn.querySelector('.transcript-list-says')!.textContent, fact: drawn.querySelector('.transcript-list-fact')?.textContent ?? null };
};

describe('several agents in one row', () => {
  // `n` Agent calls of one assistant message, each started.
  function agents(names: string[]) {
    const b = builder();
    b.turn('u1');
    names.forEach((name, i) => {
      b.toolUse(`a${i}`, 'Agent', { description: name, prompt: 'p' }, 'm1', i);
      b.emit('subagent.started', { taskId: task(`k${i}`), toolUseId: tool(`a${i}`), description: name, subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
    });
    return b;
  }

  describe('while children work', () => {
    beforeEach(() => vi.useFakeTimers({ now: Date.parse('2026-09-28T10:00:05.000Z'), toFake: ['Date', 'setInterval', 'clearInterval'] }));
    afterEach(() => vi.useRealTimers());

    it('one failed while another still works: the row counts both and stands open, and the working one’s time keeps ticking', async () => {
      const b = agents(['Tester', 'Reviewer']);
      b.emit('subagent.progress', { taskId: task('k1'), description: 'Reviewer', usage: { totalTokens: 1, toolUses: 2, durationMs: 1 }, lastToolName: 'Read', summary: null });
      b.emit('subagent.finished', { taskId: task('k0'), status: 'failed', summary: null, outputFile: null, reason: 'boom' });
      const store = await storeWith(b.events);
      const { container } = renderRow(rowOf(store.rows(), 'subagent'), { storeKey: store.key });
      const head = container.querySelector<HTMLElement>('.transcript-run-line')!;
      expect(head.getAttribute('aria-expanded')).toBe('true');
      expect(head.querySelector('.transcript-run-label')?.textContent).toBe('Started 2 agents');
      expect([...head.querySelectorAll<HTMLElement>('.transcript-fact')].map((fact) => [fact.textContent, fact.dataset.tone])).toEqual([['1 still working', undefined], ['1 failed', 'bad']]);
      expect(screen.getAllByRole('img', { name: /Working|Failed/ }).map((mark) => mark.getAttribute('aria-label'))).toEqual(['Failed', 'Working']);
      expect(line(container, 1)).toMatchObject({ name: 'Reviewer', says: 'Reading files' }); // by its last tool, where none of its calls are heard
      const seconds = () => Number(/^(\d+)s · 2 steps$/.exec(line(container, 1).fact!)![1]);
      const before = seconds();
      act(() => vi.advanceTimersByTime(3000));
      expect(seconds()).toBe(before + 3);
    });

    // Fix wave (scalpel-1#1): a workflow and an agent of one message share the row; the phase is the workflow's alone
    it('a workflow’s phase is on the workflow’s line alone; the agent beside it shows its own last tool', async () => {
      const b = builder();
      b.turn('u1');
      b.toolUse('w0', 'Workflow', { description: 'Echo twice' }, 'm1', 0);
      b.toolUse('a1', 'Agent', { description: 'Reviewer', prompt: 'p' }, 'm1', 1);
      b.emit('task.started', { taskId: task('wf'), toolUseId: tool('w0'), taskType: 'local_workflow', description: 'Echo twice', isBackground: true, workflowName: 'echo' });
      b.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('a1'), description: 'Reviewer', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
      b.emit('workflow.progress', { taskId: task('wf'), workflowName: 'echo', progress: [{ type: 'workflow_phase', index: 0, title: 'Echo', status: 'running' }] });
      b.emit('subagent.progress', { taskId: task('k1'), description: 'Reviewer', usage: { totalTokens: 1, toolUses: 1, durationMs: 1 }, lastToolName: 'Read', summary: null });
      const store = await storeWith(b.events);
      const { container } = renderRow(rowOf(store.rows(), 'subagent'), { storeKey: store.key });
      expect([line(container, 0), line(container, 1)]).toMatchObject([{ name: 'Echo twice', says: 'Echo' }, { name: 'Reviewer', says: 'Reading files' }]);
    });
  });

  it('all finished, it is closed and mounts no line; opened, each has its report’s first line, and its name opens it', async () => {
    const b = agents(['Parser', 'Table']);
    for (const [i, report] of [[0, 'The parser drops empty rows.\nMore.'], [1, 'The table is fine.']] as const) {
      b.emit('subagent.finished', { taskId: task(`k${i}`), status: 'completed', summary: null, outputFile: null, reason: null });
      b.result(`a${i}`, [{ type: 'text', text: report }], { structured: { status: 'completed', totalDurationMs: 4_000 } });
    }
    b.text('m2', 0, 'Both are back.');
    const store = await storeWith(b.events);
    const row = rowOf(store.rows(), 'subagent');
    const { container, actions } = renderRow(row, { storeKey: store.key });
    const head = screen.getByRole('button', { name: 'Started 2 agents', expanded: false });
    expect(container.querySelector('.transcript-list')).toBeNull();
    fireEvent.click(head);
    expect([line(container, 0), line(container, 1)]).toEqual([{ name: 'Parser', says: 'The parser drops empty rows.', fact: '4s' }, { name: 'Table', says: 'The table is fine.', fact: '4s' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(actions.openSubagent).toHaveBeenCalledWith(row.agents[1]);
  });
});

describe('the 64 KB DOM cap on every output branch', () => {
  const BIG = `${'a'.repeat(40 * 1024)}MIDDLE${'z'.repeat(40 * 1024)}`;
  const capped = (element: Element) => {
    expect(element.textContent).not.toContain('MIDDLE');
    expect(element.textContent).toMatch(/\d+ KB omitted/);
  };

  it('a bash row caps its stdout and its stderr', async () => {
    for (const [stdout, stderr] of [[BIG, ''], ['ok', BIG]]) {
      const b = builder();
      b.emit('user.message', { messageUuid: uuid('bin'), content: '<bash-input>make</bash-input>', isReplay: true, isSynthetic: false, origin: 'human', bash: { part: 'input', command: 'make' } });
      b.emit('user.message', { messageUuid: uuid('bout'), content: 'x', isReplay: true, isSynthetic: false, origin: 'human', bash: { part: 'output', stdout, stderr, exitCode: 1 } });
      const store = await storeWith(b.events);
      const view = renderRow(rowOf(store.rows(), 'bash'));
      capped(view.container);
      expect(view.container.querySelector('.transcript-replayed-footer')?.textContent).toBe('exit 1'); // a non-zero exit keeps its footer
      view.unmount();
    }
  });
});

describe('agent message and bash rows', () => {
  it('an agent message reads whom it went to and what it says', async () => {
    const store = await expanded(journalToEvents(loadSyntheticJournal('agents-and-messages')));
    const { container } = renderRow(rowOf(store.rows(), 'agent_message'));
    expect(container.querySelector('.transcript-peer-who')?.textContent).toBe('Survey src for TODOs');
    expect(container.querySelector('[data-gutter="out"]')).not.toBeNull();
    expect(container.textContent).toContain('Skip node_modules entirely.');
  });

  // The word cut (T66): exit 0 is the normal state, so the replayed row draws no footer for it
  it('pass1/queue-and-interrupt: one replayed bash row with its command and output, and no footer for exit 0', async () => {
    const store = await storeWith(journalToEvents(loadJournal('pass1', 'queue-and-interrupt')));
    const bash = ofKind(store.rows(), 'bash');
    expect(bash).toHaveLength(1);
    const { container } = renderRow(bash[0]);
    expect(container.textContent).toContain('! printf BASH_MODE_OK');
    expect(container.querySelector('pre')?.textContent).toBe('BASH_MODE_OK');
    expect(container.textContent).not.toContain('exit 0');
    expect(container.querySelector('.transcript-replayed-footer')).toBeNull();
    expect(container.querySelector('[data-bubble]')).toBeNull();
  });
});
