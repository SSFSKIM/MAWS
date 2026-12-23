// The cards with a tab open (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Binding 1), in the real Shell: a
// column beside the tab while the chat keeps its width, else one line over the tab that opens the same cards over it, for
// the pointer and for the keyboard.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { digest, status } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { queryClient } from '../ipc/query';
import { panelHost, registerPanelTool } from '../panel/host';
import { PanelHost } from '../panel/PanelHost';
import { STAND_COPY } from '../panel/summary/stand';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { A, B, mainShowing, probeTool, ref, resetPanelStores } from '../test-support/panel';
import { preloadOf } from '../test-support/preload-of';
import { showing } from '../test-support/spaces';
import { cardColumnNow, useShellView } from './shell-view';
import { Shell } from './Shell';
import { registerSlot, resetSlots } from './slots';

const offs: (() => void)[] = [];
const column = () => screen.queryByRole('complementary', { name: 'Session cards' });
const line = () => document.querySelector<HTMLElement>('[data-cards-line]');
const over = () => document.querySelector<HTMLElement>('[data-cards-over]');
const icon = () => within(document.querySelector<HTMLElement>('[data-toolbar]')!).getByRole('button', { name: 'Session cards' });
const widen = (width: number) => act(() => (window as unknown as { happyDOM: { setWindowSize(size: { width: number }): void } }).happyDOM.setWindowSize({ width }));

function mount(toolId = 'files') {
  for (const id of ['files', 'background']) offs.push(registerPanelTool(probeTool(id).tool));
  registerSlot('panelHost', PanelHost);
  useLayout.setState({ ...showing(mainShowing(A, B), A), panelBySession: new Map([[A, { tabs: [ref(`${toolId}:aaaaaaaa`)], activeTabId: `${toolId}:aaaaaaaa` }]]) });
  return render(<QueryClientProvider client={queryClient}><Shell /></QueryClientProvider>);
}

beforeEach(() => {
  resetPanelStores();
  useShellView.setState({ sidebarOverlay: false, cardsOverlay: false, cardsFolded: false, cardsOver: null });
  widen(1440);
  window.maws = preloadOf(fakeClient({ 'git.unwatch': undefined, 'layout.get': { value: null }, 'layout.set': undefined, 'peers.watch': undefined, 'peers.list': { ok: true, revision: 1, readAt: '2026-12-20T10:00:00.000Z', spawner: null, spawned: [] } }));
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  resetSlots();
  queryClient.clear();
  vi.restoreAllMocks();
});

describe('beside a tab', () => {
  it('a narrow tab leaves the column where it is; the icon folds it into the line and brings it back, and the tab stays', async () => {
    mount('background');
    expect(column()).not.toBeNull();
    expect(line()).toBeNull();
    await userEvent.click(icon());
    expect(column()).toBeNull();
    expect(line()).not.toBeNull();
    expect(screen.getByTestId('body:background:aaaaaaaa')).toBeTruthy();
    await userEvent.click(icon());
    expect(column()).not.toBeNull();
    expect(line()).toBeNull();
  });

  it('the column gives its place to the line when the tab or the window leaves the chat too little', () => {
    mount('background');
    act(() => useLayout.getState().setPanelWidth(700));
    expect([column(), line() !== null]).toEqual([null, true]);
    act(() => useLayout.getState().setPanelWidth(null));
    expect(column()).not.toBeNull();
    widen(1100);
    expect([column(), line() !== null]).toEqual([null, true]);
    expect(cardColumnNow(useLayout.getState(), window.innerWidth).place).toBe('line');
  });
});

describe('the line over a tab', () => {
  it('says how the session stands, and follows it', () => {
    mount();
    expect(column()).toBeNull();
    act(() => useSessions.setState({ engine: new Map([[A, status(A)]]), digests: new Map([[A, digest(A, { phase: 'working', activity: 'Running the tests' })]]) }));
    expect(line()!.dataset.stand).toBe('working');
    expect(within(line()!).getByText('Running the tests')).toBeTruthy();
    act(() => useSessions.setState({ digests: new Map([[A, digest(A, { phase: 'waiting' })]]) }));
    expect(within(line()!).getByText(STAND_COPY.waiting)).toBeTruthy();
  });

  it('opens the same cards over the tab, in a dialog of its own name; Escape gives the keyboard back to the line and goes no further', async () => {
    mount();
    line()!.focus();
    const user = userEvent.setup();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog', { name: 'Session cards' })).toBe(over());
    expect(within(over()!).getAllByRole('region').map((card) => card.getAttribute('aria-label'))).toEqual(['Now', 'Environment']);
    expect(line()!.getAttribute('aria-expanded')).toBe('true');
    expect(icon().getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(over()!.contains(document.activeElement)).toBe(true));
    const heard: boolean[] = [];
    const listen = (event: KeyboardEvent) => void heard.push(event.defaultPrevented);
    window.addEventListener('keydown', listen);
    await user.keyboard('{Escape}');
    window.removeEventListener('keydown', listen);
    expect(over()).toBeNull();
    expect(heard.every((taken) => taken), 'nothing under it takes the same Escape').toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(line()));
    expect(screen.getByTestId('body:files:aaaaaaaa')).toBeTruthy();
  });

  it('the Session cards icon opens and closes them too, once a press', () => {
    mount();
    const press = (element: HTMLElement) => {
      fireEvent.pointerDown(element, { button: 0, pointerType: 'mouse' });
      fireEvent.pointerUp(element, { button: 0, pointerType: 'mouse' });
      fireEvent.click(element);
    };
    press(icon());
    expect(over()).not.toBeNull();
    press(icon());
    expect(over()).toBeNull();
  });

  it('closes when another tab comes to the front, and when the session in view is another', () => {
    mount();
    act(() => useShellView.setState({ cardsOver: A }));
    expect(over()).not.toBeNull();
    act(() => void panelHost.addTool('background', { appSessionId: A }));
    expect(useShellView.getState().cardsOver).toBeNull();
    act(() => void panelHost.addTool('files', { appSessionId: A }));
    act(() => useShellView.setState({ cardsOver: A }));
    act(() => useLayout.setState(showing(mainShowing(B, A), B)));
    expect(useShellView.getState().cardsOver).toBeNull();
  });

  it('is not drawn with the right side closed', () => {
    mount();
    act(() => useLayout.getState().setPanel({ collapsed: true }));
    expect([line(), column()]).toEqual([null, null]);
  });
});
