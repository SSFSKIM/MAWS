// The work area's rows (C6 M4): the subagent rows, one and grouped, and the replayed bash row's output cap. Runs and lone
// calls are run-row.test.tsx's, quiet-line.test.tsx's and rows.test.tsx's.
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builder, parent, task, tool, uuid } from '../../model/test-events';
import { renderRow, rowOf, spyActions, storeWith } from './test-support';

afterEach(cleanup);

describe('subagent row', () => {
  function started() {
    const b = builder();
    b.turn('u1');
    b.toolUse('a1', 'Agent', { description: 'Survey', prompt: 'look', subagent_type: 'general-purpose' });
    b.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('a1'), description: 'Survey', subagentType: 'general-purpose', isBackground: true, spawnDepth: 1, prompt: null });
    return b;
  }

  // The word cut (T86, T87; the owner's ruling): a spinner and the description its parent gave, nothing else at rest;
  // what the agent is doing and for how long waits on its line, for the pointer and the keyboard
  it('reads a spinner, its glyph and its description while it works; what it is doing, and for how long, waits on its line', async () => {
    const b = started();
    const store = await storeWith(b.events);
    const view = renderRow(rowOf(store.rows(), 'subagent'), { storeKey: store.key });
    const line = screen.getByRole('button', { name: 'Working Survey' });
    expect(view.container.querySelector('.transcript-subagent-sentence')!.textContent).toBe('Survey');
    expect(view.container.textContent).not.toContain('started working');
    expect(view.container.querySelector('[data-glyphs]')?.textContent?.trim()).toHaveLength(1);
    expect(view.container.querySelector('[data-agent-detail]')).toBeNull(); // no line per agent under it
    const child = b.emit('tool.use', { toolUseId: tool('c1'), toolName: 'Read', input: { file_path: '/p/one.txt' }, apiMessageId: 'mc' as never, messageUuid: null }, { parentToolUseId: parent('a1') });
    act(() => store.push([child]));
    view.rerenderRow(rowOf(store.rows(), 'subagent'));
    expect(described(line)).toMatch(/^Survey · Read · \d+s$/);
    act(() => line.focus());
    expect(screen.getByRole('tooltip').textContent).toMatch(/^Survey · Read · \d+s$/);
  });
});

// The texts an element's `aria-describedby` names, joined.
const described = (element: Element) => (element.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');

describe('grouped subagent rows', () => {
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

    it('one child failed while another still works: the row keeps working and what the working child does keeps ticking on its glyph', async () => {
      const b = agents(['Tester', 'Reviewer']);
      b.emit('subagent.progress', { taskId: task('k1'), description: 'Reviewer', usage: { totalTokens: 1, toolUses: 1, durationMs: 1 }, lastToolName: 'Read', summary: null });
      b.emit('subagent.finished', { taskId: task('k0'), status: 'failed', summary: null, outputFile: null, reason: 'boom' });
      const store = await storeWith(b.events);
      renderRow(rowOf(store.rows(), 'subagent'), { storeKey: store.key });
      expect(screen.getByRole('img', { name: 'Working' })).toBeTruthy();
      const reviewer = screen.getByRole('button', { name: 'Open Reviewer' });
      expect(described(reviewer)).toMatch(/^Reviewer · Read · \d+s$/);
      expect(screen.getByRole('button', { name: 'Open Tester' }).hasAttribute('aria-describedby')).toBe(false); // it has ended
      // the touch rule (ticket 830): where nothing points, the working children's details stand under the line
      expect(document.querySelector('.transcript-subagent > [data-touch-fact="block"]')!.textContent).toBe(described(reviewer));
      act(() => reviewer.focus());
      const tip = () => screen.getByRole('tooltip').textContent ?? '';
      expect(tip()).toMatch(/^Reviewer · Read · \d+s$/);
      const seconds = () => Number(/(\d+)s$/.exec(tip())![1]);
      const before = seconds();
      act(() => vi.advanceTimersByTime(3000));
      expect(seconds()).toBe(before + 3);
    });

    // Fix wave (scalpel-1#1): a workflow and an agent of one message share the row; the phase is the workflow's alone
    it('a workflow’s phase waits on the workflow’s glyph alone; the agent beside it shows its own last tool', async () => {
      const b = builder();
      b.turn('u1');
      b.toolUse('w0', 'Workflow', { description: 'Echo twice' }, 'm1', 0);
      b.toolUse('a1', 'Agent', { description: 'Reviewer', prompt: 'p' }, 'm1', 1);
      b.emit('task.started', { taskId: task('wf'), toolUseId: tool('w0'), taskType: 'local_workflow', description: 'Echo twice', isBackground: true, workflowName: 'echo' });
      b.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('a1'), description: 'Reviewer', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
      b.emit('workflow.progress', { taskId: task('wf'), workflowName: 'echo', progress: [{ type: 'workflow_phase', index: 0, title: 'Echo', status: 'running' }] });
      b.emit('subagent.progress', { taskId: task('k1'), description: 'Reviewer', usage: { totalTokens: 1, toolUses: 1, durationMs: 1 }, lastToolName: 'Read', summary: null });
      const store = await storeWith(b.events);
      renderRow(rowOf(store.rows(), 'subagent'), { storeKey: store.key });
      expect(described(screen.getByRole('button', { name: 'Open Echo twice' }))).toMatch(/^Echo twice · Echo · \d+s$/);
      expect(described(screen.getByRole('button', { name: 'Open Reviewer' }))).toMatch(/^Reviewer · Read · \d+s$/);
    });
  });

  it('with five agents the overflow reveals the rest, and the fifth opens through openSubagent', async () => {
    const store = await storeWith(agents(['A', 'B', 'C', 'D', 'E']).events);
    const row = rowOf(store.rows(), 'subagent');
    expect(row.overflow).toBe(1);
    const actions = spyActions();
    renderRow(row, { storeKey: store.key, actions });
    expect(screen.queryByRole('button', { name: 'Open E' })).toBeNull();
    const more = screen.getByRole('button', { name: /\+1/ });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    fireEvent.click(screen.getByRole('button', { name: 'Open E' }));
    expect(actions.openSubagent).toHaveBeenCalledWith(row.agents[4]);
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
