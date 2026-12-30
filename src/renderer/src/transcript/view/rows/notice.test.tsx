// UX wave U3, first landing (docs/doperpowers/plans/2026-11-12-ux-wave-U3a-arrivals.md, M2; Interfaces D and I): the
// notice line and the consent line, from rows the model made of hand-made events (every word invented).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ArrivalEntry } from '@shared/engine/arrival-schema';
import { consentMessage } from '@shared/engine/arrival';
import type { AppSessionId } from '@shared/graph/ids';
import { at } from '../../../../../../test/support/machine';
import { rowsOf, withAllExpanded } from '../../model/derive';
import { applyEvents, createState } from '../../model/reduce';
import type { Row } from '../../model/rows';
import { builder, uuid } from '../../model/test-events';
import type { TaskOutput, TranscriptActions } from '../context';
import { renderRow, spyActions } from './test-support';

const A = at('A' as AppSessionId);
type Notice = Extract<Row, { kind: 'notice' }>;

const derived = (build: (b: ReturnType<typeof builder>) => void) => {
  const b = builder();
  build(b);
  return rowsOf(withAllExpanded(applyEvents(createState(null, null), b.events)));
};
const notice = (arrival: ArrivalEntry) =>
  derived((b) => {
    b.emit('turn.started', { userMessageUuid: null, origin: 'engine' });
    b.emit('user.message', { messageUuid: uuid('n1'), content: '<task-notification>…</task-notification>', isReplay: true, isSynthetic: true, origin: 'task-notification', bash: null, arrival: [arrival] });
  }).find((row): row is Notice => row.kind === 'notice')!;
const taskEnd = (over: Record<string, unknown> = {}) =>
  notice({ class: 'task', taskId: 'bt1', toolUseId: 'tu-bt1', runId: 'run-1', outcome: 'completed', summary: 'Background command "count files" completed (exit code 0)', durationMs: null, outputFile: null, detail: null, ...over });

afterEach(cleanup);

describe('a notice', () => {
  it('opens what the engine delivered with it under the line, on a click, and hides it again', async () => {
    const { container } = renderRow(taskEnd({ detail: 'counted 42 files' }), { storeKey: A });
    const line = screen.getByRole('button', { name: /^Background command/ });
    expect(container.querySelector('.transcript-notice-detail')).toBeNull();
    fireEvent.click(line);
    expect(screen.getByText('counted 42 files')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open output' })).toBeNull(); // it names no output file
    fireEvent.click(line);
    await waitFor(() => expect(container.querySelector('.transcript-notice-detail')).toBeNull()); // board ticket 850: once its close has run
  });

  it('draws all of it once it is open: the two lines a message is cut to are a message’s alone', () => {
    const style = document.createElement('style');
    style.textContent = readFileSync(join(__dirname, '../transcript.css'), 'utf8');
    document.head.append(style);
    onTestFinished(() => style.remove());
    const { container } = renderRow(taskEnd({ detail: 'one\ntwo\nthree' }), { storeKey: A });
    fireEvent.click(screen.getByRole('button', { name: /^Background command/ }));
    const parts = [...container.querySelectorAll('.transcript-notice-detail > p')];
    expect(parts.map((part) => part.textContent)).toEqual(['Background command "count files" completed (exit code 0)', 'one\ntwo\nthree']);
    for (const part of parts) expect([getComputedStyle(part).overflow === 'hidden', getComputedStyle(part).whiteSpace]).toEqual([false, 'pre-wrap']);
  });

  it('draws no “Open output” where the mount gives no act, and calls the act the mount gave with the path, the task and the line’s words', () => {
    const named = taskEnd({ outputFile: '/tmp/work/bt1.output' });
    renderRow(named, { storeKey: A }); // the row tests' actions give no outputAction
    fireEvent.click(screen.getByRole('button', { name: /^Background command/ }));
    expect(screen.queryByRole('button', { name: 'Open output' })).toBeNull();
    cleanup();
    const none = vi.fn(() => null);
    renderRow(named, { storeKey: A, actions: { ...spyActions(), outputAction: none } });
    expect(none).toHaveBeenCalledWith(A);
    fireEvent.click(screen.getByRole('button', { name: /^Background command/ }));
    expect(screen.queryByRole('button', { name: 'Open output' })).toBeNull();
    cleanup();
    const open = vi.fn<(output: TaskOutput) => void>();
    const actions: TranscriptActions = { ...spyActions(), outputAction: vi.fn(() => open) };
    renderRow(named, { storeKey: A, actions });
    fireEvent.click(screen.getByRole('button', { name: /^Background command/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Open output' }));
    expect(actions.outputAction).toHaveBeenCalledWith(A);
    expect(open).toHaveBeenCalledExactlyOnceWith({ conversation: 'test-session', toolUseId: 'tu-bt1', taskId: 'bt1', path: '/tmp/work/bt1.output', title: 'Background command "count files" completed (exit code 0)' });
  });
});

describe('the consent line', () => {
  it('reads You approved and the subject as inline code: one line, never a bubble, with no Copy and no Edit', () => {
    const subject = 'git push origin notes';
    const row = derived((b) => {
      b.emit('turn.started', { userMessageUuid: uuid('c1'), origin: 'human' });
      b.emit('user.message', { messageUuid: uuid('c1'), content: consentMessage('command', subject), isReplay: false, isSynthetic: false, origin: 'human', bash: null, arrival: [{ class: 'consent', kind: 'command', subject }] });
    }).find((r): r is Extract<Row, { kind: 'user' }> => r.kind === 'user')!;
    const { container } = renderRow(row, { storeKey: A });
    expect(container.querySelector('.transcript-consent')?.textContent).toBe(`You approved ${subject}`);
    expect(container.querySelector('.transcript-consent code')?.textContent).toBe(subject);
    expect(container.querySelector('[data-bubble]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('a grant the engine never ran keeps its line with the dropped row’s mark, Not sent, as a dropped bubble does', () => {
    const subject = 'make build';
    const rows = derived((b) => {
      b.turn('u1', 'count slowly');
      b.emit('user.message', { messageUuid: uuid('s1'), content: `Also say the word EXTRA when done.\n${consentMessage('command', subject)}`, isReplay: false, isSynthetic: false, origin: 'human', bash: null, arrival: [{ class: 'consent', kind: 'command', subject }] });
      b.emit('command.lifecycle', { commandUuid: uuid('s1'), state: 'cancelled' });
    }).filter((r): r is Extract<Row, { kind: 'user' }> => r.kind === 'user' && r.dropped);
    expect(rows).toHaveLength(2);
    const bubble = renderRow(rows[0]!, { storeKey: A }).container;
    expect(bubble.querySelector('.transcript-not-sent')?.textContent).toBe('Not sent');
    cleanup();
    const line = renderRow(rows[1]!, { storeKey: A }).container;
    expect(line.querySelector('.transcript-consent')?.hasAttribute('data-dropped')).toBe(true);
    expect(line.querySelector('.transcript-consent .transcript-not-sent')?.textContent).toBe('Not sent');
  });
});
