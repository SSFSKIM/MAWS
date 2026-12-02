// The editable set's several carets (board 973): ⌥⌘↑ (CodeMirror's addCursorAbove) adds a caret rather than moving the
// one there is, a typed character lands at every caret, the edit listener hears the whole document, and one undo takes
// back both insertions and puts both carets back.
import { addCursorAbove, undo } from '@codemirror/commands';
import { EditorState, type Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, expect, it } from 'vitest';
import { editingExtensions } from './editing';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((view) => view.destroy()));

function editor(doc: string, caret: number, onEdit: (doc: Text) => void): EditorView {
  const state = EditorState.create({ doc, selection: { anchor: caret }, extensions: editingExtensions(true, null, onEdit) });
  const view = new EditorView({ state, parent: document.body });
  views.push(view);
  return view;
}

const heads = (view: EditorView) => view.state.selection.ranges.map((range) => range.head);

it('adds a caret above, types at both, and undoes both at once', () => {
  const edits: string[] = [];
  // the caret at the second line's start, whose column needs no layout (the test's DOM has none)
  const view = editor('ab\ncd\n', 3, (doc) => edits.push(doc.toString()));

  expect(addCursorAbove(view), 'the command ran').toBe(true);
  expect(heads(view), 'a caret above, the first kept').toEqual([0, 3]);

  view.dispatch(view.state.replaceSelection('X'), { userEvent: 'input.type' });
  expect(view.state.doc.toString()).toBe('Xab\nXcd\n');
  expect(heads(view), 'each caret after its character').toEqual([1, 5]);
  expect(edits, 'the listener heard the whole document').toEqual(['Xab\nXcd\n']);

  expect(undo(view), 'undo ran').toBe(true);
  expect(view.state.doc.toString()).toBe('ab\ncd\n');
  expect(heads(view), 'both carets back').toEqual([0, 3]);
});
