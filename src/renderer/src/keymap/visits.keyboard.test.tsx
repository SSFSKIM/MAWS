// UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, M3; decision 15; B7): where
// the keyboard is after a step. A pane that takes the keyboard becomes the focused pane (as `main/Pane.tsx` does), and the
// record must not change by a focus move the step itself caused (M3's task review). Since session tabs (2026-12-22) the
// target is a space, shown as it was left: the keyboard goes to the pane it had it in.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { at } from '../../../../test/support/machine';
import { useLayout } from '../stores/layout';
import { currentSet } from '../stores/layout-model';
import { resetShellStores } from '../test-support/shell-stores';
import { runAction } from './actions-runtime';
import { EMPTY_RECORD, type Place } from './places';
import { connectVisits, useVisits } from './visits';

const S = (id: string) => at(id) as AppSessionId;
const tabOf = (id: string) => `session:${S(id)}`;
const T = (id: string): Place => ({ kind: 'space', key: S(id) });
const layout = () => useLayout.getState();
const go = (id: string) => layout().goTo(S(id));
/** `guest`'s conversation in the shown space's other pane, the keyboard's pane `focused`. */
const beside = (guest: string, focused: 0 | 1) => {
  layout().openSession(S(guest), { here: { place: 'main', pane: 'other' } });
  layout().focusPane(focused);
};
const record = () => useVisits.getState().record;
const tab = (id: string) => screen.getByRole('tab', { name: tabOf(id) });
// A whole turn: the reader's microtask, React's commit, and a frame for the step's own focus.
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(() => requestAnimationFrame(() => setTimeout(resolve, 0)), 0)));

// The panes as the shell draws them, as far as focus goes: each pane's strip with its selected tab, and the pane taking
// the focused pane when the keyboard comes into it (`Pane`'s focus capture).
function Split() {
  const set = useLayout((s) => currentSet(s.main));
  return (
    <>
    <button type="button">Somewhere else</button>
    <section id="region-main" style={{ position: 'relative' }}>
      {set.panes.map((pane, index) => (
        <section id={`pane-${index}`} data-pane={index} key={index} onFocusCapture={() => layout().focusPane(index as 0 | 1)}>
          <div data-pane-strip>
            <div role="tablist" aria-label={`Tabs ${index}`}>
              {pane.tabs.map((t) => <button type="button" role="tab" aria-label={t.id} aria-selected={t.id === pane.activeTabId} data-tab-id={t.id} key={t.id}>{t.id}</button>)}
            </div>
          </div>
        </section>
      ))}
    </section>
    </>
  );
}

let off: () => void = () => {};
beforeEach(() => {
  resetShellStores();
  go('a');
  useVisits.setState({ record: EMPTY_RECORD, opened: [] });
  off = connectVisits();
});
afterEach(() => {
  off();
  cleanup();
  vi.unstubAllGlobals();
});

describe('the keyboard after a step', () => {
  it('lands in the pane its space had it in, and records nothing', async () => {
    beside('b', 1);
    render(<Split />);
    act(() => tab('b').focus()); // in A's space, the guest on the right has the keyboard
    await settle();
    expect(record(), 'a pane taking the keyboard is no place').toEqual({ entries: [T('a')], at: 0 });
    act(() => go('c'));
    await settle();
    act(() => runAction('go.back'));
    await settle();
    expect(layout().shown).toBe(S('a'));
    expect(layout().main.focusedPane).toBe(1);
    expect(document.activeElement).toBe(tab('b'));
    expect(record()).toEqual({ entries: [T('a'), T('c')], at: 0 });
  });

  // Frames held until the test lets them run (the step's frame for the keyboard among them).
  function holdFrames() {
    const frames = new Map<number, FrameRequestCallback>();
    let next = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++next, callback);
      return next;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    return () => act(() => {
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) callback(0);
    });
  }
  const turn = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

  it('a step’s frame takes no keyboard after the person pressed a key and moved it elsewhere; with no press, it does', async () => {
    go('b');
    render(<Split />);
    act(() => tab('b').focus());
    await settle();
    useVisits.setState({ record: { entries: [T('a'), T('b')], at: 1 } });
    let release = holdFrames();
    act(() => runAction('go.back')); // to A
    await turn();
    const elsewhere = screen.getByRole('button', { name: 'Somewhere else' });
    act(() => {
      fireEvent.keyDown(elsewhere, { key: 'Tab' });
      elsewhere.focus();
    });
    await release();
    await turn();
    expect(document.activeElement).toBe(elsewhere);
    // the control: the same step with no press between it and its frame gives A's tab the keyboard
    act(() => runAction('go.forward'));
    await turn();
    act(() => elsewhere.focus());
    release = holdFrames();
    act(() => runAction('go.back'));
    await turn();
    await release();
    await turn();
    expect(document.activeElement).toBe(tab('a'));
  });
});
