// The sheet by the keyboard: what each key does, and what it leaves to a field, an input method and whatever else has the
// focus.
import { cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EMPTY_MEMORY } from './memory';
import { SessionSheet } from './SessionSheet';
import type { SheetRound } from './keys';
import { fixtureHost, type RecordingHost } from './test-support/fixture-host';
import { CLASH, NOTICES, SEASON, sheetOf } from './test-support/questions';

let host: RecordingHost;
let past: number[];
const MODEL = sheetOf([CLASH, SEASON, NOTICES]); // three choices of which one; none, a field alone; four choices of which any
function Sheet({ round }: { round?: SheetRound }) {
  const [memory, setMemory] = useState(EMPTY_MEMORY);
  const [enter, setEnter] = useState<SheetRound['enter']>('first');
  return (
    <>
      <input aria-label="outside" />
      <SessionSheet model={MODEL} memory={memory} onMemory={setMemory} host={host} round={round ?? { enter, onEntered: () => setEnter(null), onPast: (by) => past.push(by), onSent: () => past.push(0) }} />
    </>
  );
}
const at = () => {
  const active = document.activeElement;
  return `${active?.closest('[data-sheet-question]')?.getAttribute('data-sheet-question') ?? 'none'} ${active?.getAttribute('aria-label') ?? active?.tagName.toLowerCase()}`;
};
const press = (key: string, init: KeyboardEventInit = {}) => {
  const event = createEvent.keyDown(document.activeElement!, { key, ...init });
  fireEvent(document.activeElement!, event);
  return event.defaultPrevented;
};
const picked = () => [...document.querySelectorAll('[role="radio"][data-state="checked"], [role="checkbox"][data-state="checked"]')].map((choice) => choice.getAttribute('aria-label'));

beforeEach(() => {
  host = fixtureHost();
  past = [];
});
afterEach(cleanup);

it('is worked through by keys alone, and nothing is picked but by ↩', async () => {
  render(<Sheet />);
  expect(at()).toBe('q4 Keep the earlier sailing');
  press('ArrowDown');
  press('ArrowDown', { repeat: true });
  expect(at()).toBe('q4 Keep both and flag the pair');
  expect(picked()).toEqual([]);
  press('Enter');
  press('ArrowDown');
  expect([at(), picked()]).toEqual(['q4 Keep the earlier sailing', ['Keep both and flag the pair']]);
  press('ArrowRight');
  expect(at()).toBe('q6 article');
  press('ArrowRight');
  for (const key of ['Enter', 'ArrowDown', 'Enter']) press(key);
  expect(picked()).toEqual(['Keep both and flag the pair', 'Tidal restrictions', 'Bank holiday service']);
  press('ArrowRight');
  for (let n = 0; n < 2; n += 1) press('ArrowLeft');
  expect(at(), 'the one picked before').toBe('q4 Keep both and flag the pair');
  press('ArrowLeft');
  expect(past).toEqual([1, -1]);
  press('Enter', { metaKey: true });
  await waitFor(() => expect(host.sent).toHaveLength(1));
  expect(host.sent[0]!.lines.map(({ id, picks }) => [id, picks])).toEqual([['q4', ['Keep both and flag the pair']], ['q5', ['Tidal restrictions', 'Bank holiday service']]]);
  expect(past.at(-1), 'and only then the next session’s').toBe(0);
});

it('leaves a field its keys, but for ⌘↩, and Esc, which goes back to the question', async () => {
  render(<Sheet />);
  const field = screen.getByRole('textbox', { name: 'Your answer to q4' });
  field.focus();
  for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter']) expect(press(key), key).toBe(false);
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: '짧은 답' } });
  press('Enter', { metaKey: true, isComposing: true });
  press('Escape', { isComposing: true });
  expect([document.activeElement, host.sent.length]).toEqual([field, 0]);
  press('Escape');
  expect(at()).toBe('q4 article');
  press('Enter');
  expect(at()).toBe('q4 Keep the earlier sailing');
  field.focus();
  press('Enter', { metaKey: true });
  await waitFor(() => expect(host.sent[0]?.lines).toMatchObject([{ id: 'q4', text: '짧은 답' }]));
});

it('takes no key outside itself, nor a button’s ↩', () => {
  render(<Sheet />);
  const outside = screen.getByRole('textbox', { name: 'outside' });
  outside.focus();
  expect(press('ArrowRight')).toBe(false);
  expect(document.activeElement).toBe(outside);
  screen.getAllByRole('button', { name: 'Dismiss' })[0]!.focus();
  expect(press('Enter')).toBe(false);
});

it('keeps the keyboard when the element that had it goes', async () => {
  const round: SheetRound = { enter: null, onEntered: vi.fn(), onPast: vi.fn(), onSent: vi.fn() };
  const { rerender } = render(<Sheet round={round} />);
  screen.getByRole('radio', { name: 'Keep the longer route' }).focus();
  MODEL.open.shift(); // answered elsewhere
  rerender(<Sheet round={{ ...round }} />);
  await waitFor(() => expect(at()).toBe('q6 article'));
});
