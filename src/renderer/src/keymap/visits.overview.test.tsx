// UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, M3; decision 15; B7): a step and
// the mounted Overview. The Overview gives the keyboard back to the element that held it when it opened, and a pane that
// takes the keyboard becomes the focused pane (as `main/Pane.tsx` does); a step's target must win over that return, and
// the record must not change by a focus move the step itself caused (M3's task review). Since session tabs (2026-12-22)
// the target is a space, shown as it was left: the keyboard goes to the pane it had it in.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { at } from '../../../../test/support/machine';
import { OverviewLayer } from '../overview/OverviewPanel';
import { frontOf, useLayout } from '../stores/layout';
import { currentSet } from '../stores/layout-model';
import { resetShellStores } from '../test-support/shell-stores';
import { runAction } from './actions-runtime';
import { EMPTY_RECORD, type Place, type Under } from './places';
import { connectVisits, useVisits } from './visits';

const S = (id: string) => at(id) as AppSessionId;
const tabOf = (id: string) => `session:${S(id)}`;
const T = (id: string): Under => ({ kind: 'space', key: S(id) });
const over = (place: Under): Place => ({ kind: 'overview', over: place });
const layout = () => useLayout.getState();
const go = (id: string) => layout().goTo(S(id));
/** `guest`'s conversation in the shown space's other pane, the keyboard's pane `focused`. */
const beside = (guest: string, focused: 0 | 1) => {
  layout().openSession(S(guest), { here: { place: 'main', pane: 'other' } });
  layout().focusPane(focused);
};
const record = () => useVisits.getState().record;
const tab = (id: string) => screen.getByRole('tab', { name: tabOf(id) });
// A whole turn: the reader's microtask, React's commit and the Overview's cleanup, and a frame for the step's own focus.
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
      <OverviewLayer />
    </section>
    </>
  );
}

let off: () => void = () => {};
beforeEach(() => {
  resetShellStores();
  // happy-dom lays nothing out: the area the Overview moves in reads 1000 × 700, as the Overview's own suite has it
  for (const [name, value] of [['clientWidth', 1000], ['clientHeight', 700]] as const) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get(this: HTMLElement) { return this.hasAttribute('data-overview-area') ? value : 0; } });
  }
  go('a');
  useVisits.setState({ record: EMPTY_RECORD, opened: [] });
  off = connectVisits();
});
afterEach(() => {
  off();
  cleanup();
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
});

describe('a step and the mounted Overview', () => {
  it('Back onto the Overview over A, then Back again, lands on A: the keyboard on A’s tab, A in front, the record at A', async () => {
    render(<Split />);
    act(() => tab('a').focus());
    await settle();
    act(() => layout().setOverviewOpen(true)); // opened with the keyboard on A
    await settle();
    // B chosen from inside the Overview: an act there closes it and gives B's tab the keyboard
    const panel = screen.getByRole('dialog', { name: 'Overview' });
    act(() => {
      fireEvent.click(panel);
      go('b');
    });
    await settle();
    expect(layout().overviewOpen).toBe(false);
    expect(document.activeElement).toBe(tab('b'));
    expect(record()).toEqual({ entries: [T('a'), over(T('a')), T('b')], at: 2 });

    act(() => runAction('go.back')); // the Overview over A again
    await settle();
    expect(layout().overviewOpen).toBe(true);
    expect(frontOf(layout())).toBe(tabOf('a'));
    expect(record()).toEqual({ entries: [T('a'), over(T('a')), T('b')], at: 1 });

    act(() => runAction('go.back')); // closing it gives the keyboard back: to A, not to B where it was before
    await settle();
    expect(layout().overviewOpen).toBe(false);
    expect(document.activeElement).toBe(tab('a'));
    expect(frontOf(layout())).toBe(tabOf('a'));
    expect(record()).toEqual({ entries: [T('a'), over(T('a')), T('b')], at: 0 });

    act(() => runAction('go.forward')); // the control: the record still walks forward over the same entries
    await settle();
    expect(layout().overviewOpen).toBe(true);
    expect(frontOf(layout())).toBe(tabOf('a'));
    expect(record().at).toBe(1);
  });

  it('a step that closes an Overview still lands in the pane its space had the keyboard in, and records nothing', async () => {
    beside('b', 1);
    render(<Split />);
    act(() => tab('b').focus()); // in A's space, the guest on the right has the keyboard
    await settle();
    expect(record(), 'a pane taking the keyboard is no place').toEqual({ entries: [T('a')], at: 0 });
    act(() => layout().setOverviewOpen(true));
    await settle();
    act(() => go('c')); // C shown under the Overview by an act outside it
    await settle();
    expect(record()).toEqual({ entries: [T('a'), over(T('a')), over(T('c'))], at: 2 });
    act(() => runAction('go.back'));
    await settle();
    act(() => runAction('go.back'));
    await settle();
    expect(layout().overviewOpen).toBe(false);
    expect(layout().shown).toBe(S('a'));
    expect(layout().main.focusedPane).toBe(1);
    expect(document.activeElement).toBe(tab('b'));
    expect(record()).toEqual({ entries: [T('a'), over(T('a')), over(T('c'))], at: 0 });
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

  it('a step superseded before its frame takes no keyboard: Back to B, Back again to the Overview over A, and the Overview keeps it', async () => {
    for (const id of ['b', 'c']) go(id);
    render(<Split />);
    act(() => tab('c').focus());
    await settle();
    useVisits.setState({ record: { entries: [T('a'), over(T('a')), T('b'), T('c')], at: 3 } });
    const release = holdFrames();
    act(() => runAction('go.back')); // to B: its frame for the keyboard is queued
    await turn();
    act(() => runAction('go.back')); // to the Overview over A, before that frame
    await turn();
    const panel = screen.getByRole('dialog', { name: 'Overview' });
    expect(document.activeElement).toBe(panel);
    await release();
    await turn();
    expect(document.activeElement).toBe(panel);
    expect(layout().overviewOpen).toBe(true);
    expect(frontOf(layout())).toBe(tabOf('a'));
    expect(record()).toEqual({ entries: [T('a'), over(T('a')), T('b'), T('c')], at: 1 });
  });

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

  it('a step between two Overview entries keeps the Overview open and its keyboard; a step from a space onto one opens it with the keyboard', async () => {
    await settle();
    useVisits.setState({ record: { entries: [T('a')], at: 0 } });
    render(<Split />);
    act(() => tab('a').focus());
    await settle();
    act(() => layout().setOverviewOpen(true));
    await settle();
    const panel = screen.getByRole('dialog', { name: 'Overview' });
    expect(document.activeElement).toBe(panel);
    act(() => go('c')); // an act outside the Overview shows C under it, and leaves it open
    await settle();
    expect(layout().overviewOpen).toBe(true);
    expect(record()).toEqual({ entries: [T('a'), over(T('a')), over(T('c'))], at: 2 });
    act(() => runAction('go.back')); // to the Overview over A
    await settle();
    expect(layout().overviewOpen).toBe(true);
    expect(frontOf(layout())).toBe(tabOf('a'));
    expect(screen.getByRole('dialog', { name: 'Overview' })).toBe(panel); // the same panel, never closed between
    expect(document.activeElement).toBe(panel);
    expect(record()).toEqual({ entries: [T('a'), over(T('a')), over(T('c'))], at: 1 });
    // the control: back to A, then Forward from it opens the Overview over A, which takes the keyboard
    act(() => runAction('go.back'));
    await settle();
    expect(layout().overviewOpen).toBe(false);
    expect(document.activeElement).toBe(tab('a'));
    act(() => runAction('go.forward'));
    await settle();
    expect(layout().overviewOpen).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Overview' }));
    expect(record().at).toBe(1);
  });

  // The branch panel's fix wave (group G4): where the Overview gives the keyboard back when it closes after a step.
  const escape = () => act(() => void fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }));

  it('Back onto the Overview over A from B: dismissed, it gives the keyboard to A, not to B (sweep#6)', async () => {
    go('b');
    render(<Split />);
    act(() => tab('b').focus());
    await settle();
    useVisits.setState({ record: { entries: [over(T('a')), T('b')], at: 1 } });
    act(() => runAction('go.back'));
    await settle();
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Overview' }));
    escape();
    await settle();
    expect(layout().overviewOpen).toBe(false);
    expect(frontOf(layout())).toBe(tabOf('a'));
    expect(document.activeElement).toBe(tab('a'));
  });

  it('Back and Forward between two Overview entries: dismissed, it gives the keyboard to the pane of the space Forward restored (scalpel-2#3)', async () => {
    beside('g', 1); // A's space, the keyboard's pane its right one
    go('b');
    render(<Split />);
    act(() => tab('b').focus());
    await settle();
    useVisits.setState({ record: { entries: [T('b')], at: 0 } });
    act(() => layout().setOverviewOpen(true)); // over B, its opener B's tab
    await settle();
    act(() => go('a')); // from outside the Overview
    await settle();
    expect(record()).toEqual({ entries: [T('b'), over(T('b')), over(T('a'))], at: 2 });
    act(() => runAction('go.back'));
    await settle();
    act(() => runAction('go.forward'));
    await settle();
    expect(layout().shown).toBe(S('a'));
    escape();
    await settle();
    expect(layout().overviewOpen).toBe(false);
    expect(document.activeElement).toBe(tab('g'));
    expect(frontOf(layout())).toBe(tabOf('g'));
    expect(layout().main.focusedPane).toBe(1);
  });

  it('a step from the Overview over one space to another gives that one’s tab the keyboard as the Overview closes', async () => {
    go('b');
    render(<Split />);
    act(() => tab('b').focus());
    await settle();
    act(() => layout().setOverviewOpen(true)); // over B, its opener B's tab
    await settle();
    useVisits.setState({ record: { entries: [T('a'), over(T('b'))], at: 1 } });
    act(() => runAction('go.back'));
    await settle();
    expect(layout().overviewOpen).toBe(false);
    expect(document.activeElement).toBe(tab('a'));
    expect(frontOf(layout())).toBe(tabOf('a'));
    expect(record()).toEqual({ entries: [T('a'), over(T('b'))], at: 0 });
  });
});
