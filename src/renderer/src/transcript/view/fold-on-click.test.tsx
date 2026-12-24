// The owner's ruling (UX wave, obs4): an open tool block folds at a click on its blank space; not at a click that ends a
// selection, one on a control or a link, or one on text; of nested blocks only the innermost open one; and focus lands on
// the head's toggle. Over the real rows; the drag and the run's own blank space are e2e/transcript.spec.ts's.
import { cleanup, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { useTranscriptStore } from '../../stores/transcript';
import { cellId } from '../model/keys';
import { builder, tool } from '../model/test-events';
import { renderRow, rowOf, storeWith } from './rows/test-support';

afterEach(() => {
  cleanup();
  document.getSelection()?.removeAllRanges();
});

// A press and its click where nothing moved: what a click on the blank space is, by the pointer.
function press(element: Element, at = { clientX: 10, clientY: 10 }) {
  fireEvent.mouseDown(element, { button: 0, detail: 1, ...at });
  fireEvent.mouseUp(element, { button: 0, detail: 1, ...at });
  fireEvent.click(element, { button: 0, detail: 1, ...at });
}

// One finished turn whose run holds two shell calls, the run open (expandAll) and the first call open.
async function openRun() {
  const b = builder(); b.turn('u');
  b.toolUse('one', 'Bash', { command: 'ls', description: 'List the files' }); b.result('one', 'a.txt\nb.txt');
  b.toolUse('two', 'Bash', { command: 'pwd', description: 'Print the folder' }); b.result('two', '/p');
  b.end(['u']);
  const store = await storeWith(b.events);
  useTranscriptStore.getState().expandAll(store.key);
  useTranscriptStore.getState().toggleCell(store.key, cellId.tool(tool('one')));
  const view = renderRow(rowOf(store.rows(), 'group'), { storeKey: store.key });
  const rerender = () => view.rerenderRow(rowOf(store.rows(), 'group'));
  const call = () => view.container.querySelector<HTMLElement>('.transcript-cell[data-cell-id]')!;
  const runLine = () => view.container.querySelector<HTMLElement>('.transcript-run-line')!;
  const callLine = () => call().querySelector<HTMLElement>('.transcript-cell-line')!;
  return { rerender, runLine, callLine, detail: () => call().querySelector<HTMLElement>('.transcript-cell-detail')! };
}

// One standalone shell call, a run of one, open (expandAll opens its run's line).
async function openCell() {
  const b = builder(); b.turn('u');
  b.toolUse('ls', 'Bash', { command: 'ls', description: 'List the files' }); b.result('ls', 'a.txt'); b.end(['u']);
  const store = await storeWith(b.events);
  useTranscriptStore.getState().expandAll(store.key);
  const row = () => rowOf(store.rows(), 'cell');
  const head = () => document.querySelector<HTMLElement>('.transcript-cell-line')!;
  const view = renderRow(row(), { storeKey: store.key });
  return { head, rerender: () => view.rerenderRow(row()), detail: () => view.container.querySelector<HTMLElement>('.transcript-cell-detail')! };
}

describe('a call’s row', () => {
  it('stays open at a click that ends a selection of its text', async () => {
    const cell = await openCell();
    const output = cell.detail().querySelector('pre')!;
    const range = document.createRange();
    range.selectNodeContents(output);
    document.getSelection()!.addRange(range);
    press(cell.detail());
    cell.rerender();
    expect(cell.head().getAttribute('aria-expanded')).toBe('true');
  });

  it('stays open at a click on text (the first click of a double click that selects a word), and at a double click', async () => {
    const cell = await openCell();
    const output = cell.detail().querySelector('pre')!;
    const text = output.firstChild as Text;
    // Chromium's caret at the point, on the output's first character, whose box holds the point
    const caret = document.createRange();
    caret.setStart(text, 0);
    const box = { left: 0, right: 20, top: 0, bottom: 20, width: 20, height: 20, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    Object.assign(document, { caretRangeFromPoint: () => caret });
    const rects = vi.spyOn(Range.prototype, 'getClientRects').mockReturnValue([box] as unknown as DOMRectList);
    onTestFinished(() => { delete (document as { caretRangeFromPoint?: unknown }).caretRangeFromPoint; rects.mockRestore(); });
    press(output);
    cell.rerender();
    expect(cell.head().getAttribute('aria-expanded')).toBe('true');
    // past the line's end the caret's characters hold no point: blank, but the second click of a double click is not a fold
    fireEvent.mouseDown(output, { button: 0, detail: 2, clientX: 50, clientY: 10 });
    fireEvent.click(output, { button: 0, detail: 2, clientX: 50, clientY: 10 });
    cell.rerender();
    expect(cell.head().getAttribute('aria-expanded')).toBe('true');
    press(output, { clientX: 50, clientY: 10 });
    cell.rerender();
    expect(cell.head().getAttribute('aria-expanded')).toBe('false');
  });

  it('stays open at a click on a control inside it, and on a link', async () => {
    const cell = await openCell();
    const control = document.createElement('button');
    const link = document.createElement('span');
    link.setAttribute('role', 'button'); // a mention or a path link: link text on a span with the role of a button
    const word = document.createElement('em');
    link.append(word);
    cell.detail().append(control, link);
    onTestFinished(() => { control.remove(); link.remove(); });
    press(control);
    press(word);
    cell.rerender();
    expect(cell.head().getAttribute('aria-expanded')).toBe('true');
  });
});

describe('a run of calls', () => {
  it('a click on an open call’s blank space folds the call alone; the run stays open', async () => {
    const run = await openRun();
    expect(run.callLine().getAttribute('aria-expanded')).toBe('true');
    press(run.detail());
    run.rerender();
    expect(run.callLine().getAttribute('aria-expanded')).toBe('false');
    expect(run.runLine().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(run.callLine());
  });
});
