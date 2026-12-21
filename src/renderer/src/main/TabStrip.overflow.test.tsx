import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetShellStores } from '../test-support/shell-stores';
import { useLayout } from '../stores/layout';
import { currentSet } from '../stores/layout-model';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { item, record, remoteRow, T0 } from '../../../../test/support/builders';
import { A, B } from '../test-support/panel';
import { accessibleDescription } from '../test-support/accessible-text';
import { useSessions } from '../stores/sessions';
import { useAttention } from '../stores/attention';
import { TabStrip } from './TabStrip';

beforeEach(() => {
  resetShellStores();
  useLayout.getState().openTab({ kind: 'diagnostics' });
  useLayout.getState().openTab({ kind: 'file', path: '/invented/notes.md', line: null, appSessionId: null, machine: TEST_MACHINE });
  useLayout.getState().activateTab('diagnostics');
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('offers every clipped tab by its full name and activates the selected overflow entry', async () => {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(480);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(180);
  render(<TabStrip pane={0} split={false} idPrefix="overflow" />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'All tabs' }));
  await user.click(screen.getByRole('menuitemradio', { name: 'notes.md' }));
  expect(currentSet(useLayout.getState().main).panes[0].activeTabId).toBe(`file:${TEST_MACHINE}:/invented/notes.md`);
});

it('keeps a waiting session identifiable in All tabs and updates its status without changing the selection', async () => {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(480);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(180);
  useSessions.setState({ records: new Map([[A, record(A, { title: { text: 'Release notes', source: 'user' }, unread: false })]]) });
  useAttention.getState().applyChanged({ appSessionId: A, items: [item(A, 'permission', '2026-12-21T00:00:00Z')] }, TEST_MACHINE);
  useLayout.getState().openSession(A, { how: 'tab' });
  useLayout.getState().activateTab('diagnostics');
  render(<TabStrip pane={0} split={false} idPrefix="waiting" />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'All tabs' }));
  const entry = screen.getByRole('menuitemradio', { name: /^Release notes/ });
  expect(entry.getAttribute('aria-description')).toBe('Needs approval');
  act(() => screen.getByRole('menuitemradio', { checked: true }).focus());
  await user.keyboard('r');
  await waitFor(() => expect(document.activeElement === entry).toBe(true));
  act(() => useAttention.getState().applyChanged({ appSessionId: A, items: [] }, TEST_MACHINE));
  expect(entry.getAttribute('aria-description')).toBe('Idle');
  expect(entry.getAttribute('aria-checked')).toBe('false');
});

function layOutOverflow() {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(480);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(180);
  // happy-dom has no layout. Deliver the marks visible after each scroll to the strip’s observer.
  const observers = new Set<Observer>();
  class Observer {
    readonly targets = new Set<Element>();
    constructor(readonly changed: IntersectionObserverCallback, readonly options: IntersectionObserverInit) { observers.add(this); }
    observe(target: Element) { this.targets.add(target); }
    unobserve(target: Element) { this.targets.delete(target); }
    disconnect() { observers.delete(this); }
  }
  vi.stubGlobal('IntersectionObserver', Observer);
  return (...visible: Element[]) => act(() => {
    const strip = screen.getByRole('tablist');
    for (const observer of observers) {
      if (observer.options?.root !== strip) continue;
      const entries = [...observer.targets].map((target) => ({
        target, isIntersecting: visible.includes(target), intersectionRatio: visible.includes(target) ? 1 : 0,
      } as IntersectionObserverEntry));
      observer.changed(entries, observer as unknown as IntersectionObserver);
    }
  });
}

it('counts offscreen waiting marks, not requests or clipped titles, and follows scrolling and answers', () => {
  const scroll = layOutOverflow();
  useSessions.setState({ records: new Map([[A, record(A)], [B, record(B)]]) });
  useAttention.getState().applyChanged({ appSessionId: A, items: [item(A, 'permission', T0), item(A, 'question', T0)] }, TEST_MACHINE);
  useLayout.getState().openSession(A, { how: 'tab' });
  useLayout.getState().openSession(B, { how: 'tab' });
  useLayout.getState().activateTab('diagnostics');
  render(<TabStrip pane={0} split={false} idPrefix="count" />);
  const button = screen.getByRole('button', { name: 'All tabs' });
  const question = screen.getByRole('img', { name: 'Question' });
  scroll(question);
  expect(button.textContent).toBe('');
  scroll();
  expect(button.textContent).toBe('1');
  expect(accessibleDescription(button)).toContain('1 tab waiting offscreen');
  act(() => useAttention.getState().applyChanged({ appSessionId: B, items: [item(B, 'permission', T0)] }, TEST_MACHINE));
  scroll();
  expect(button.textContent).toBe('2');
  expect(screen.getByRole('button', { name: 'All tabs' })).toBe(button);
  scroll(question);
  expect(button.textContent).toBe('1');
  act(() => useAttention.getState().applyChanged({ appSessionId: B, items: [] }, TEST_MACHINE));
  expect(button.textContent).toBe('');
  expect(accessibleDescription(button)).toBe('');
  expect(currentSet(useLayout.getState().main).panes[0].activeTabId).toBe('diagnostics');
});

it('counts a remote listing’s waiting state before the record arrives, but never greyed attention', async () => {
  const scroll = layOutOverflow();
  const appId = addressOf(OTHER_MACHINE, 'build' as AppSessionId);
  useSessions.setState({ listed: new Map([[appId, { ...remoteRow(OTHER_MACHINE, 'build', { state: 'waiting' }), appId }]]) });
  useLayout.getState().openSession(appId, { how: 'tab' });
  useLayout.getState().activateTab('diagnostics');
  render(<TabStrip pane={0} split={false} idPrefix="listed" />);
  const button = screen.getByRole('button', { name: 'All tabs' });
  scroll();
  expect(button.textContent).toBe('1');
  await userEvent.setup().click(button);
  expect(screen.getByRole('menuitemradio', { name: /^build/ }).getAttribute('aria-description')).toBe('Needs you');
  act(() => useAttention.setState({ greyed: new Set([appId]) }));
  expect(button.textContent).toBe('');
  act(() => useAttention.setState({ greyed: new Set() }));
  scroll();
  expect(button.textContent).toBe('1');
  act(() => useSessions.setState({ records: new Map([[appId, record(appId)]]), listed: new Map() }));
  expect(button.textContent).toBe('');
});

it('does not spend a control on overflow when the strip fits', () => {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(180);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(480);
  act(() => render(<TabStrip pane={0} split={false} idPrefix="fits" />));
  expect(screen.queryByRole('button', { name: 'All tabs' })).toBeNull();
});

// UX wave U7b (the branch review): a page widens the title bar over an open side column, and the browser clamps the
// hidden strip's offset to what the wider strip allows; Back gives the strip the offset it had when the page opened.
it('Back shows the strip at the offset it had when a page opened, after the wider strip under the page clamped it', () => {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(480);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(180);
  act(() => render(<TabStrip pane={0} split={false} idPrefix="offset" />));
  const strip = screen.getByRole('tablist');
  act(() => {
    strip.scrollLeft = 120;
    strip.dispatchEvent(new Event('scroll'));
  });
  act(() => useLayout.getState().openDestination({ kind: 'projects' }));
  act(() => {
    strip.scrollLeft = 0; // the wider strip fits: the browser's clamp
    strip.dispatchEvent(new Event('scroll'));
  });
  act(() => useLayout.getState().closeDestination());
  expect(strip.scrollLeft).toBe(120);
});

