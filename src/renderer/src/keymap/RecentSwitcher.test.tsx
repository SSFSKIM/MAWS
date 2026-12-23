// ⌃Tab and ⌃⇧Tab (session tabs, 2026-12-22): a list of the sessions shown lately while the chord's modifier is held, the
// one before this one marked first; the release goes there.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { record } from '../../../../test/support/builders';
import { at } from '../../../../test/support/machine';
import { registerShellActions } from '../app/shell-actions';
import { frontOf, useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { installFakeMain, ok } from '../test-support/code';
import { resetShellStores } from '../test-support/shell-stores';
import { coverPane, resetCovering } from '../tools/browser/covering';
import { runAction } from './actions-runtime';
import { connectKeys } from './dispatcher';
import { RecentSwitcher } from './RecentSwitcher';

const [A, B, C] = ['a', 'b', 'c'].map((id) => at(id as AppSessionId)) as [AppSessionId, AppSessionId, AppSessionId];
const layout = () => useLayout.getState();
const list = () => screen.queryByRole('listbox', { hidden: true });
const drawn = () => list() !== null && !list()!.classList.contains('invisible');
// a row's name, its status mark left out
const nameOf = (row: HTMLElement) => row.textContent!.replace(/^[^A-Z]+/, '');
const names = () => screen.queryAllByRole('option', { hidden: true }).map(nameOf);
const marked = () => screen.queryAllByRole('option', { hidden: true }).filter((row) => row.getAttribute('aria-selected') === 'true').map(nameOf);

const key = (type: 'keydown' | 'keyup', name: string, over: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent(type, { key: name, code: name, bubbles: true, cancelable: true, ...over });
  act(() => void (document.activeElement ?? document.body).dispatchEvent(event));
  return event;
};
const tab = (shift = false) => key('keydown', 'Tab', { ctrlKey: true, shiftKey: shift });
const release = () => key('keyup', 'Control');

const offs: (() => void)[] = [];
function show(...ids: AppSessionId[]) {
  for (const id of ids) act(() => layout().goTo(id));
}
beforeEach(() => {
  vi.useFakeTimers();
  resetShellStores();
  useSessions.setState({ records: new Map(([[A, 'Alpha'], [B, 'Beta'], [C, 'Gamma']] as const).map(([id, text]) => [id, record(id, { title: { text, source: 'custom' } as never })])) });
  offs.push(registerShellActions(), connectKeys());
  render(<RecentSwitcher />);
});
afterEach(() => {
  release(); // a list a test left open ends with it
  cleanup();
  offs.splice(0).forEach((off) => off());
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('⌃Tab', () => {
  it('pressed and let go at once goes to the session shown before, drawing no list; again, back', () => {
    show(A, B);
    expect(tab().defaultPrevented).toBe(true);
    expect(drawn()).toBe(false);
    expect(layout().shown, 'nothing is gone to while it is held').toBe(B);
    release();
    expect(layout().shown).toBe(A);
    expect(list()).toBeNull();
    tab();
    release();
    expect(layout().shown).toBe(B);
  });

  it('held, lists the sessions shown, the last first, and marks the one before this one; each press goes on, round the end, and ⇧ the other way', async () => {
    show(A, B, C);
    tab();
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(drawn()).toBe(true);
    expect(names()).toEqual(['Gamma', 'Beta', 'Alpha']);
    expect(marked()).toEqual(['Beta']);
    expect(screen.getByRole('status').textContent, 'said, the keyboard staying where it was').toBe('Beta');
    tab();
    expect(marked()).toEqual(['Alpha']);
    tab();
    expect(marked()).toEqual(['Gamma']);
    tab(true);
    expect(marked()).toEqual(['Alpha']);
    expect(layout().shown).toBe(C);
    release();
    expect(layout().shown).toBe(A);
    expect(list()).toBeNull();
  });

  it('with ⇧ from the start marks the session shown longest ago', () => {
    show(A, B, C);
    tab(true);
    expect(marked()).toEqual(['Alpha']);
  });

  it('shows the space gone to as it was left, not its chat brought forward', () => {
    show(A);
    act(() => layout().openTab({ kind: 'diagnostics' }));
    show(B);
    tab();
    release();
    expect(layout().shown).toBe(A);
    expect(frontOf(layout())).toBe('diagnostics');
  });

  it('keeps the marked row in view, from its first draw on', () => {
    const revealed: string[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      revealed.push(nameOf(this as HTMLElement));
    });
    show(A, B, C);
    const holder = document.activeElement;
    tab(true);
    tab(true);
    expect(revealed).toEqual(['Alpha', 'Beta']);
    expect(list()!.classList.contains('overflow-y-auto')).toBe(true);
    expect(document.activeElement).toBe(holder);
  });

  it('is cancelled by Escape, which nothing else hears, by a press elsewhere and by the window losing the keyboard', () => {
    show(A, B);
    const heard = vi.fn();
    document.body.addEventListener('keydown', heard);
    tab();
    heard.mockClear();
    const escape = key('keydown', 'Escape', { ctrlKey: true });
    document.body.removeEventListener('keydown', heard);
    expect(escape.defaultPrevented).toBe(true);
    expect(heard).not.toHaveBeenCalled();
    release();
    expect(layout().shown).toBe(B);
    for (const leave of [() => window.dispatchEvent(new Event('pointerdown')), () => window.dispatchEvent(new Event('blur'))]) {
      tab();
      expect(list()).not.toBeNull();
      act(() => void leave());
      expect(list()).toBeNull();
      release();
      expect(layout().shown).toBe(B);
    }
  });

  it('does nothing with one session shown', () => {
    show(A);
    tab();
    expect(list()).toBeNull();
    release();
    expect(layout().shown).toBe(A);
  });

  it('with no session shown goes to the last one shown', () => {
    show(A, B);
    act(() => layout().goTo(null));
    tab();
    expect(marked()).toEqual(['Beta']);
    release();
    expect(layout().shown).toBe(B);
  });

  it('leaves out a session that is gone', () => {
    show(A, B, C);
    act(() => layout().dropSession(B));
    tab();
    expect(names()).toEqual(['Gamma', 'Alpha']);
  });

  it('run with nothing held, from the menu or the palette, goes to the session before at once', () => {
    show(A, B);
    act(() => runAction('tab.next'));
    expect(layout().shown).toBe(A);
    expect(list()).toBeNull();
  });
});

// A web page is a native view over the whole window: nothing drawn here is seen over it until main has hidden it.
describe('over a live browser page', () => {
  let main: ReturnType<typeof installFakeMain>;
  let answer: () => void;
  let page: ReturnType<typeof coverPane>;
  const covers = () => main.callsOf('browser.view.cover').map((input) => input.covered);
  beforeEach(() => {
    resetCovering();
    main = installFakeMain((name) => (name === 'browser.view.cover' ? new Promise((resolve) => (answer = () => resolve(ok()))) : ok()));
    page = coverPane(() => ({ x: 0, y: 0, width: 300, height: 200 }));
  });
  afterEach(() => {
    page.release();
    resetCovering();
  });

  it('asks for the window’s cover once the list is to be drawn, draws it when main has it, and gives it back at the release', async () => {
    show(A, B);
    tab();
    expect(covers(), 'a quick press covers nothing').toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect([covers(), drawn()]).toEqual([[true], false]);
    await act(async () => answer());
    expect(drawn()).toBe(true);
    release();
    expect(covers()).toEqual([true, false]);
    expect(layout().shown).toBe(A);
  });

  it('gives it back when cancelled before main answered, drawing nothing', async () => {
    show(A, B);
    tab();
    await act(() => vi.advanceTimersByTimeAsync(200));
    key('keydown', 'Escape', { ctrlKey: true });
    await act(async () => answer());
    expect([covers(), list()]).toEqual([[true, false], null]);
  });
});
