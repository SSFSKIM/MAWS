// The work area's rows (C6 M4): the subagent rows, one and grouped, and the replayed bash row's output cap. Runs and lone
// calls are run-row.test.tsx's, quiet-line.test.tsx's and rows.test.tsx's.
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
