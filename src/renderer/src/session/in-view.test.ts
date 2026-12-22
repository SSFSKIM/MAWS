// Which conversation a key acts on (session tabs, 2026-12-22, Binding 4): the one that has the keyboard, and none a key
// could stop or answer unseen, or by guess when two are in view.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { showSideChild, useSidePane } from '../side/store';
import { useLayout } from '../stores/layout';
import { resetShellStores } from '../test-support/shell-stores';
import { conversationWithKeyboard, focusedSession } from './in-view';

const [A, B, C] = ['a', 'b', 'c'].map((id) => at(id as AppSessionId)) as [AppSessionId, AppSessionId, AppSessionId];
const layout = () => useLayout.getState();
const FILE = { kind: 'file', path: '/w/a.ts', line: null, appSessionId: null, machine: TEST_MACHINE } as const;

// The shell's regions, with a control in each: a conversation's in its own element.
function shell() {
  const chat = (id: AppSessionId) => `<div data-conversation="${id}"><button data-in="${id}"></button></div>`;
  document.body.innerHTML = `
    <section id="region-sidebar"><button data-in="list"></button></section>
    <section id="region-main">${chat(A)}<button data-in="file"></button><button data-in="overview"></button></section>
    <section id="region-panel">${chat(B)}${chat(C)}<button data-in="tool"></button></section>`;
}
const keyboardIn = (where: string) => document.querySelector<HTMLElement>(`[data-in="${where}"]`)!.focus();
const tool = (id: string, toolId = 'files') => {
  const tabs = [...layout().effectivePanelTabs(A), { id, toolId, pinned: false }];
  layout().setPanelTabs(A, { tabs, activeTabId: id });
  layout().showSurfaceTab(A, id);
};

beforeEach(() => {
  resetShellStores();
  shell();
  layout().openSession(A);
});
afterEach(() => {
  document.body.innerHTML = '';
  useSidePane.setState({ panes: new Map() });
});

describe('with A in the main area and B in the right sidebar', () => {
  beforeEach(() => layout().openSession(B, { here: { place: 'side' } }));

  it('is the one the keyboard is in, whatever was used last', () => {
    keyboardIn(A);
    expect(conversationWithKeyboard()).toBe(A);
    keyboardIn(B);
    layout().focusPlace('main');
    expect(conversationWithKeyboard()).toBe(B);
  });

  it('is none with the keyboard in the session list, the place used last notwithstanding; its message box is still the one ⌘L goes to', () => {
    keyboardIn('list');
    expect(conversationWithKeyboard()).toBeNull();
    expect(focusedSession()).toBe(B);
  });

  it('is the one in the place used last with nothing focused, or with a menu open', () => {
    expect(conversationWithKeyboard()).toBe(B);
    layout().focusPlace('main');
    expect(conversationWithKeyboard()).toBe(A);
    document.body.insertAdjacentHTML('beforeend', '<div role="menu" data-state="open"><button data-in="menu"></button></div>');
    keyboardIn('menu');
    expect(conversationWithKeyboard()).toBe(A);
  });

  it('is the only one in view once the other is not', () => {
    keyboardIn('list');
    layout().setPanel({ collapsed: true });
    expect(conversationWithKeyboard()).toBe(A);
    layout().setPanel({ collapsed: false, maximized: true });
    expect(conversationWithKeyboard()).toBe(B);
  });

  it('is no other for a place that shows no conversation, while two are in view', () => {
    layout().openSession(C, { here: { place: 'main', pane: 'other' } });
    layout().openTab(FILE);
    expect(conversationWithKeyboard(), 'a file in front in the pane used last').toBeNull();
  });

  it('is none while the Overview has the keyboard or a gone row left it on nothing, and the sidebar’s while that has it', () => {
    layout().setOverviewOpen(true);
    expect([conversationWithKeyboard(), layout().focusedPlace]).toEqual([null, 'side']);
    keyboardIn('overview');
    expect(conversationWithKeyboard()).toBeNull();
    keyboardIn(B);
    expect(conversationWithKeyboard()).toBe(B);
  });
});

it('is no conversation the main area holds under a maximized sidebar', () => {
  layout().openTab(FILE, { pane: 'other' });
  tool('files:1');
  expect(conversationWithKeyboard(), 'the control: in view beside the file').toBe(A);
  layout().setPanel({ maximized: true });
  expect([conversationWithKeyboard(), focusedSession()]).toEqual([null, null]);
});

it('of two in the sidebar’s groups is the one in the group used last', () => {
  layout().openSession(B, { here: { place: 'side' } });
  layout().openSession(C, { here: { place: 'side', group: 'lower' } });
  expect(conversationWithKeyboard()).toBe(C);
  layout().focusPlace('side', 'upper');
  expect(conversationWithKeyboard()).toBe(B);
});

it('counts the thread a Side pane draws as a conversation in view', () => {
  tool('side:1', 'side');
  showSideChild(A, C);
  keyboardIn('list');
  expect(conversationWithKeyboard()).toBeNull();
  layout().focusPlace('side');
  keyboardIn('tool');
  expect(conversationWithKeyboard()).toBe(C);
});

it('is none under a page', () => {
  layout().openDestination({ kind: 'library' });
  expect([conversationWithKeyboard(), focusedSession()]).toEqual([null, null]);
});
