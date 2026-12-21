import { EditorView } from '@codemirror/view';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { at, TEST_MACHINE } from '../../../../../../test/support/machine';
import { registerFocusTarget, resetComposerStore } from '../../../stores/composer';
import { installFakeMain, ok } from '../../../test-support/code';
import { FileViewer } from './FileViewer';
import { useViewer } from './viewer-store';

afterEach(() => {
  cleanup();
  useViewer.getState().reset();
  resetComposerStore();
});

it('adds the selected source, excluding a trailing line boundary, and reads a later caret at the press', async () => {
  const content = 'start\nsecond\nthird\nlast';
  const session = at('a' as AppSessionId);
  const path = '/r/a.ts';
  installFakeMain((name) => name === 'files.read'
    ? ok({ encoding: 'utf8', content, bytes: content.length, offset: 0, length: content.length, truncated: false, mime: 'text/typescript', hash: null, utf8: null })
    : ok());
  const addReference = vi.fn<(label: string, body: string) => boolean>(() => true);
  registerFocusTarget(session, { addReference, focusEditor: vi.fn(), focusFrame: vi.fn(), insertText: vi.fn() });
  render(<FileViewer tab={{ id: `file:${TEST_MACHINE}:${path}`, kind: 'file', path, appSessionId: session, line: null, machine: TEST_MACHINE, pinned: false }} />);
  await waitFor(() => expect(document.querySelector('.cm-content')?.textContent).toContain('second'));
  const view = EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!;
  act(() => view.dispatch({ selection: { anchor: view.state.doc.line(4).from, head: view.state.doc.line(2).from } }));
  const add = screen.getByRole('button', { name: /Add to chat/ });
  fireEvent.click(add);
  expect(addReference.mock.calls[0][0]).toContain('a.ts:2–3');
  expect(addReference.mock.calls[0][1]).toContain('second\nthird');
  expect(addReference.mock.calls[0][1]).not.toContain('last');
  act(() => view.dispatch({ selection: { anchor: view.state.doc.line(4).from } }));
  fireEvent.click(add);
  expect(addReference.mock.calls[1][0]).toContain('a.ts:4');
});
