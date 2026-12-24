import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useTranscriptStore } from '../../../stores/transcript';
import { editCounts } from '../../model/cells';
import { api, builder, uuid } from '../../model/test-events';
import { renderRow, rowOf, storeWith } from './test-support';
import { accessibleDescription } from '../../../test-support/accessible-text'; // ticket 815: a cell line's paths are its tip

afterEach(cleanup);

it('renders a newline-terminated create as one addition even with an empty engine patch', () => {
  expect(editCounts('Write', { content: 'notes\n' }, { type: 'create', originalFile: null, structuredPatch: [] })).toMatchObject({
    added: 1, removed: 0, change: 'create', hunks: [{ oldLines: 0, newStart: 1, newLines: 1, lines: ['+notes'] }],
  });
});

it('uses each same-basename file’s shortest distinguishing suffix through wrapped group cells', async () => {
  const b = builder(); b.turn('u');
  b.toolUse('read', 'Read', { file_path: '/p/a/x/index.ts' }); b.result('read', 'first');
  b.toolUse('edit', 'Edit', { file_path: '/p/b/x/index.ts', old_string: 'old', new_string: 'new' }); b.result('edit', 'edited');
  b.toolUse('create', 'Write', { file_path: '/p/c/index.ts', content: 'new\n' });
  b.result('create', 'created', { structured: { type: 'create', originalFile: null, structuredPatch: [] } });
  b.toolUse('repeat', 'Read', { file_path: '/p/a/x/index.ts' }); b.result('repeat', 'first again');
  b.end(['u']);
  const store = await storeWith(b.events); useTranscriptStore.getState().expandAll(store.key);
  const view = renderRow(rowOf(store.rows(), 'group'), { storeKey: store.key });
  const buttons = [...view.container.querySelectorAll<HTMLButtonElement>('.transcript-cell-line')];
  expect(buttons.map((button) => button.querySelector('.transcript-cell-label')?.textContent)).toEqual([
    'Read a/x/index.ts', 'Edited b/x/index.ts', 'Created c/index.ts', 'Read a/x/index.ts',
  ]);
  expect(buttons.map((button) => accessibleDescription(button))).toEqual(['/p/a/x/index.ts', '/p/b/x/index.ts', '/p/c/index.ts', '/p/a/x/index.ts']);
});

it('restores only after a dry run and a confirmation naming the engine’s files', async () => {
  const b = builder(); b.turn('u'); b.toolUse('edit', 'Edit', { file_path: '/p/a', old_string: 'a', new_string: 'b' }); b.result('edit', 'done'); b.end(['u']);
  const store = await storeWith(b.events);
  const rewind = { canUndo: vi.fn(async () => ({ ok: true, reason: null, files: ['/p/a', '/p/later-turn'] })), undo: vi.fn(async () => {}) };
  renderRow(rowOf(store.rows(), 'divider'), { storeKey: store.key, rewind });
  fireEvent.click(screen.getByRole('button', { name: 'Turn summary' }));
  fireEvent.click(screen.getByRole('button', { name: 'Restore files to before this turn' }));
  await screen.findByRole('dialog');
  expect(screen.getByRole('dialog').textContent).toContain('/p/later-turn');
  expect(rewind.undo).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Restore files' }));
  await vi.waitFor(() => expect(rewind.undo).toHaveBeenCalledOnce());
});

// UX wave U2 (O-27): inside a run a streaming thought is the run's thought line, whose opened text follows its deltas
it('updates a grouped thinking line from deltas without waiting for a structural row update', async () => {
  const b = builder(); b.turn('u');
  b.toolUse('read', 'Read', { file_path: '/p/memo' }); b.result('read', 'memo');
  const delta = (text: string) => b.emit('assistant.block.delta', { apiMessageId: api('thinking'), blockIndex: 0, blockType: 'thinking', textDelta: null, thinkingDelta: text, inputJsonDelta: null, userMessageUuid: uuid('u') });
  delta('First thought');
  b.toolUse('pending', 'Read', { file_path: '/p/next' }); b.result('pending', 'next');
  const store = await storeWith([...b.events]);
  const group = rowOf(store.rows(), 'group');
  useTranscriptStore.getState().toggleGroup(store.key, group.id);
  const view = renderRow(rowOf(store.rows(), 'group'), { storeKey: store.key });
  fireEvent.click(screen.getByRole('button', { name: /^Thinking · \d+s$/ }));
  const text = () => view.container.querySelector('.transcript-thinking-text')?.textContent;
  expect(text()).toBe('First thought');
  const next = delta('\nNew consideration');
  act(() => store.push([next]));
  expect(text()).toBe('First thought\nNew consideration');
});

it('does not restore when the dry run refuses, or when confirmation is cancelled', async () => {
  const b = builder(); b.turn('u'); b.toolUse('edit', 'Edit', { file_path: '/p/a', old_string: 'a', new_string: 'b' }); b.result('edit', 'done'); b.end(['u']);
  const store = await storeWith(b.events);
  const rewind = { canUndo: vi.fn(async () => ({ ok: false, reason: 'No checkpoint', files: ['/p/a'] })), undo: vi.fn(async () => {}) };
  renderRow(rowOf(store.rows(), 'divider'), { storeKey: store.key, rewind });
  fireEvent.click(screen.getByRole('button', { name: 'Turn summary' }));
  fireEvent.click(screen.getByRole('button', { name: 'Restore files to before this turn' }));
  expect((await screen.findByRole('alert')).textContent).toContain('No checkpoint');
  expect(rewind.undo).not.toHaveBeenCalled();
  rewind.canUndo.mockResolvedValue({ ok: true, reason: '', files: ['/p/a'] });
  fireEvent.click(screen.getByRole('button', { name: 'Restore files to before this turn' }));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(rewind.undo).not.toHaveBeenCalled();
});
