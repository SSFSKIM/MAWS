// The side column's second group (UX wave U8b, M3; docs/doperpowers/plans/2026-11-12-ux-wave-U8b-column-and-tabs.md,
// M3 and Interfaces §B): the bar that shares the height, where a tab that is opened goes while there are two groups, the
// two groups across a relaunch and build F's reading, and the group in use. What the moves store is side-groups.test.ts's.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PanelTabRef } from '@shared/ipc/schema/layout';
import { fakeClient } from '../../../../test/support/fake-client';
import { buildFSchemaOf, F_surfaceTabIds } from '../../../../test/support/layout-build-f';
import { registerShellActions } from '../app/shell-actions';
import { runAction } from '../keymap/actions-runtime';
import { storedLayout, useLayout } from '../stores/layout';
import { frontIn } from '../stores/spaces';
import { installResizeObserver } from '../test-support/resize';
import { A, probeTool, resetPanelStores, TestHost, type ProbeState } from '../test-support/panel';
import { panelHost, registerPanelTool } from './host';
import { sideGroups, surfaceTabs } from './surface-model';
import { SurfaceRow } from './SurfaceRow';
import type { PanelTool } from './tool';

const offs: (() => void)[] = [];
const register = (...tools: PanelTool<ProbeState, unknown>[]) => tools.forEach((t) => offs.push(registerPanelTool(t)));
const renderHost = () => render(<><SurfaceRow /><TestHost /></>);
const group = (name: 'upper' | 'lower') => document.querySelector<HTMLElement>(`section[data-side-group="${name}"]`);
const stripOf = (name: 'upper' | 'lower') => within(group(name)!).getAllByRole('tab').map((tab) => [tab.textContent, tab.getAttribute('aria-selected') === 'true']);
const tabIn = (name: 'upper' | 'lower', title: string) => within(group(name)!).getByRole('tab', { name: title });
const inView = () => surfaceTabs(useLayout.getState(), A).map((tab) => tab.id);
const icon = (name: string) => within(screen.getByRole('toolbar', { name: 'Session surfaces' })).getByRole('button', { name });

beforeEach(() => {
  (window as unknown as { happyDOM: { setWindowSize(size: { width: number }): void } }).happyDOM.setWindowSize({ width: 1440 });
  resetPanelStores();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  offs.splice(0).forEach((off) => off());
});

// Review (single-instance), Files and Terminal, opened in that order: three tabs, Terminal in view.
function threeTabs(): { review: string; files: string; terminal: string } {
  register(
    probeTool('review', { title: 'Review', multiInstance: false }).tool,
    probeTool('files', { title: 'Files' }).tool,
    probeTool('terminal', { title: 'Terminal' }).tool,
    probeTool('session-info', { title: 'Session info', multiInstance: false }).tool,
  );
  renderHost();
  const ids = { review: '', files: '', terminal: '' };
  act(() => void (ids.review = panelHost.addTool('review', { appSessionId: A })));
  act(() => void (ids.files = panelHost.addTool('files', { appSessionId: A })));
  act(() => void (ids.terminal = panelHost.addTool('terminal', { appSessionId: A })));
  return ids;
}

async function moveFromMenu(name: 'upper' | 'lower', title: string, item: 'Move below') {
  fireEvent.contextMenu(tabIn(name, title));
  await userEvent.setup().click(await screen.findByRole('menuitem', { name: item }));
}

describe('where a tab that is opened goes with two groups (decision 3)', () => {
  it('an opener with no origin of its own goes to the group that holds the keyboard, and above when the keyboard is outside the column', async () => {
    const user = userEvent.setup();
    threeTabs();
    await moveFromMenu('upper', 'Files', 'Move below');
    act(() => icon('Review').focus());
    act(() => void panelHost.addTool('session-info', { appSessionId: A }));
    expect(stripOf('upper')).toEqual([['Review', false], ['Terminal', false], ['Session info', true]]);
    await act(() => panelHost.closeTab(useLayout.getState().effectivePanelTabs(A).find((tab) => tab.toolId === 'session-info')!.id));
    act(() => tabIn('lower', 'Files').focus());
    act(() => void panelHost.addTool('session-info', { appSessionId: A }));
    expect(stripOf('lower')).toEqual([['Files', false], ['Session info', true]]);
    // a menu opened from the lower strip (its portal holds the keyboard) counts as the lower group: a plugin pane's item
    // opens through an opener that names no group
    register(probeTool('notes', { title: 'Notes' }).tool); // a tool neither group holds
    await user.click(within(group('lower')!).getByRole('button', { name: 'Add a tool' }));
    act(() => screen.getAllByRole('menuitem')[0].focus());
    act(() => void panelHost.addTool('notes', { appSessionId: A }));
    expect(stripOf('lower')).toEqual([['Files', false], ['Session info', false], ['Notes', true]]);
  });

  it('an open chosen in the lower strip’s “+” menu goes below though the upper group holds its tool, its opener naming no group', async () => {
    // a plugin pane's item: `openPaneTab` adds every pane under the one pane tool and passes no group
    const user = userEvent.setup();
    register(probeTool('files', { title: 'Files' }).tool, probeTool('pane', { title: 'Pane' }).tool, probeTool('terminal', { title: 'Terminal' }).tool);
    renderHost();
    act(() => void panelHost.addTool('pane', { appSessionId: A }));
    act(() => void panelHost.addTool('files', { appSessionId: A }));
    act(() => void panelHost.addTool('terminal', { appSessionId: A }));
    await moveFromMenu('upper', 'Terminal', 'Move below');
    await user.click(within(group('lower')!).getByRole('button', { name: 'Add a tool' }));
    act(() => screen.getAllByRole('menuitem')[0].focus());
    act(() => void panelHost.addTool('pane', { appSessionId: A }));
    expect(stripOf('upper')).toEqual([['Pane', false], ['Files', true]]);
    expect(stripOf('lower')).toEqual([['Terminal', false], ['Pane', true]]);
    await user.keyboard('{Escape}');
  });
});

describe('the bar between the groups (decision 2)', () => {
  // A column 806 px tall: 800 px for the groups beside the 6 px bar, so 8 px is 1 % of the share.
  async function splitColumn(height = 806) {
    const observer = installResizeObserver();
    threeTabs();
    await moveFromMenu('upper', 'Files', 'Move below');
    observer.resize(document.querySelector('[data-surface-stack]')!, { width: 360, height });
    return screen.getByRole('separator', { name: 'Resize groups' });
  }
  const share = () => sideGroups(useLayout.getState(), A).lower?.share;

  it('its keys move the share, 8 px a step and 32 with Shift, and it stops at the bounds', async () => {
    const user = userEvent.setup();
    const bar = await splitColumn();
    act(() => bar.focus());
    await user.keyboard('{ArrowUp}');
    expect(share()).toBeCloseTo(0.51);
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    expect(share()).toBeCloseTo(0.47);
    expect(bar.getAttribute('aria-valuenow')).toBe('47');
    await user.keyboard('{End}{ArrowUp}');
    expect(share()).toBe(0.8);
    await user.keyboard('{Home}{ArrowDown}');
    expect(share()).toBe(0.2);
    await user.keyboard('{Enter}');
    expect(share()).toBe(0.5);
  });

  it('keeps each group 120 px, and in a column too short for both the lower group gives way down to its strip', async () => {
    const observer = installResizeObserver();
    threeTabs();
    await moveFromMenu('upper', 'Files', 'Move below');
    const stack = document.querySelector('[data-surface-stack]')!;
    act(() => useLayout.getState().setGroupShare(A, 0.2));
    observer.resize(stack, { width: 360, height: 406 }); // 400 px: a fifth is 80, under the floor
    expect(group('lower')!.style.height).toBe('120px');
    act(() => useLayout.getState().setGroupShare(A, 0.8));
    expect(group('lower')!.style.height).toBe('280px'); // the upper keeps 120
    observer.resize(stack, { width: 360, height: 206 });
    expect(group('lower')!.style.height).toBe('80px');
    observer.resize(stack, { width: 360, height: 106 });
    expect(group('lower')!.style.height).toBe('36px'); // its strip
  });

  it('a reset gives the share back 0.5 in a column too short for the bar to move', async () => {
    const user = userEvent.setup();
    const bar = await splitColumn(206); // 200 px: both bounds and the drawn lower group are 80 px
    act(() => useLayout.getState().setGroupShare(A, 0.8));
    act(() => bar.focus());
    await user.keyboard('{Enter}');
    expect(share()).toBe(0.5);
    act(() => useLayout.getState().setGroupShare(A, 0.8));
    await user.dblClick(bar);
    expect(share()).toBe(0.5);
  });
});

describe('the two groups are kept', () => {
  it('a relaunch restores them, and build F reads the written values as its two stacked surfaces', async () => {
    const ids = threeTabs();
    await moveFromMenu('upper', 'Files', 'Move below');
    act(() => useLayout.getState().setGroupShare(A, 0.35));
    const before = sideGroups(useLayout.getState(), A);
    const values = Object.fromEntries(storedLayout(useLayout.getState()));
    for (const [key, value] of Object.entries(values)) expect(buildFSchemaOf(key)?.safeParse(value).success ?? true, key).toBe(true);
    const own = values[`panel.${A}`] as { tabs: PanelTabRef[]; activeTabId: string | null };
    const stacks = (values['panelTools.surfaces'] as { stacks: Record<string, string[]> }).stacks;
    expect(F_surfaceTabIds([...(values['panel.pinned'] as PanelTabRef[]), ...own.tabs], stacks[A], own.activeTabId)).toEqual([ids.terminal, ids.files]);
    // a relaunch: the store hydrates from what it wrote, over a column that holds nothing
    act(() => useLayout.setState({ panelBySession: new Map(), panelSurfaces: { version: 2, stacks: {}, pinnedTools: [], contexts: {} }, panelGroups: { version: 1, lower: {} } }));
    expect(sideGroups(useLayout.getState(), A)).not.toEqual(before);
    const fake = fakeClient({ 'layout.list': { keys: Object.keys(values) }, 'layout.get': ({ key }: { key: string }) => ({ value: values[key] ?? null }), 'layout.commit': undefined });
    await act(() => useLayout.getState().hydrate(fake.client, () => true));
    expect(sideGroups(useLayout.getState(), A)).toEqual(before);
  });
});

// The group used last is the one the keyboard or a press was last in (its row, its header or its tool), and the one the keys
// for "the tab in front" act on.
describe('the group in use', () => {
  const run = (id: 'tab.close' | 'tab.stripNext') => act(async () => runAction(id));
  const heldBy = () => document.activeElement?.closest('[data-side-group]')?.getAttribute('data-side-group');
  const frame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  beforeEach(() => offs.push(registerShellActions(fakeClient({}).client)));
  // Two tabs above and two below, each a tool with a field, in the region the shell gives them.
  function twoAndTwo() {
    const field = (id: string) => probeTool(id, { title: id, render: ({ state }: { state: ProbeState }) => <input aria-label={state.id} /> }).tool;
    register(field('review'), field('files'));
    render(<section id="region-panel"><TestHost /></section>);
    const add = (toolId: string, name: 'upper' | 'lower') => {
      let id = '';
      act(() => void (id = panelHost.addTool(toolId, { appSessionId: A })));
      act(() => useLayout.getState().moveSurfaceTab(A, id, name));
      return id;
    };
    return { upper: [add('review', 'upper'), add('review', 'upper')], lower: [add('files', 'lower'), add('files', 'lower')] };
  }

  it('⌘W and the strip’s step go to the group whose tool, or whose row, has the keyboard', async () => {
    const { upper, lower } = twoAndTwo();
    act(() => screen.getByLabelText(lower[1]!).focus());
    await run('tab.stripNext');
    expect(inView()).toEqual([upper[1], lower[0]]);
    await frame();
    expect(heldBy()).toBe('lower');
    await run('tab.close');
    expect(sideGroups(useLayout.getState(), A).lower?.tabs.map((tab) => tab.id)).toEqual([lower[1]]);
    await run('tab.stripNext'); // one tab there: nothing to step to, and the other group stays as it is
    expect(inView()).toEqual([upper[1], lower[1]]);
    act(() => within(group('upper')!).getAllByRole('tab')[1]!.focus()); // the row alone
    await run('tab.stripNext');
    expect(inView()).toEqual([upper[0], lower[1]]);
    await frame();
    expect(heldBy()).toBe('upper');
  });

  it('a tab brought forward below makes the lower group the one in use; a closed column has none, and ⌘W leaves its tabs', async () => {
    const { upper, lower } = twoAndTwo();
    act(() => useLayout.getState().activateTab(lower[0]!));
    expect(useLayout.getState().focusedGroup).toBe('lower');
    expect(frontIn(useLayout.getState(), 'side')?.id).toBe(lower[0]);
    act(() => useLayout.getState().setPanel({ collapsed: true }));
    expect(frontIn(useLayout.getState(), 'side')).toBeNull();
    await run('tab.close');
    expect(useLayout.getState().effectivePanelTabs(A).map((tab) => tab.id).sort()).toEqual([...upper, ...lower].sort());
  });
});
