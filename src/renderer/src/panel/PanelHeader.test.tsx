// P3-G (§D2.2, M3): the panel's header over C8a's host in C5's region: a pinned action's place, the keyboard given back
// to an action's control, and an inactive tab's registration that still vetoes its close. The registration drawn with its
// handlers, and its fold under a narrow header, are e2e/panel.spec.ts's.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerSlot, resetSlots } from '../app/slots';
import { queryClient } from '../ipc/query';
import { useLayout } from '../stores/layout';
import { A, probeTool, resetPanelStores } from '../test-support/panel';
import { installResizeObserver } from '../test-support/resize';
import { editorHostOf, focusEditorHostAction, registerEditorHost, resetEditorHosts, useEditorHost, useEditorHostScope, type EditorHostAction, type EditorHostRegistration } from './editor-host';
import { panelHost, registerPanelTool } from './host';
import { PanelHost } from './PanelHost';
import { PanelRegion } from './PanelRegion';

const offs: (() => void)[] = [];
beforeEach(() => {
  resetPanelStores();
  resetEditorHosts();
  registerSlot('panelHost', PanelHost);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetSlots();
  offs.splice(0).forEach((off) => off());
});

const mount = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <PanelRegion />
    </QueryClientProvider>,
  );
const header = () => document.querySelector<HTMLElement>('[data-editor-header]')!;
const buttons = () => within(header()).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);

// A tool whose body registers `host` through X32 from its context, as P3-L, B and C will.
function editorTool(id: string, host: () => EditorHostRegistration) {
  return probeTool(id, {
    title: 'Editor',
    render: function EditorBody() {
      useEditorHost(useEditorHostScope(), host());
      return <p>editor body</p>;
    },
  });
}

const add = (toolId: string) => {
  let id = '';
  act(() => void (id = panelHost.addTool(toolId, { appSessionId: A })));
  return id;
};

describe('the panel header', () => {
  // P4-B5 (X32 additive): a pinned action (the header's Send to) is drawn beside the first three, never folded into "More
  // actions" but under the narrow header, where every action is
  it('draws a pinned action beside the first three, wherever the editor listed it, and folds it only under the narrow header', async () => {
    const user = userEvent.setup();
    const { resize } = installResizeObserver();
    let width = 0;
    const spy = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-editor-header') ? width : 0;
    });
    offs.push(() => spy.mockRestore());
    const action = (n: number, extra: Partial<EditorHostAction> = {}): EditorHostAction => ({ id: `a${n}`, label: `Action ${n}`, onSelect: () => {}, ...extra });
    offs.push(registerPanelTool(probeTool('t').tool));
    mount();
    const id = add('t');
    act(() => void registerEditorHost({ surface: 'panel', tabId: id }, { title: 'Doc', actions: [action(1), action(2), action(3), action(4), action(5, { pinned: true, label: 'Send to…' })] }));
    expect(buttons()).toEqual(['Action 1', 'Action 2', 'Action 3', 'Send to…', 'More actions']);
    await user.click(within(header()).getByRole('button', { name: 'More actions' }));
    expect(within(await screen.findByRole('menu')).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Action 4']);
    await user.keyboard('{Escape}');

    width = 280;
    resize(header(), { width: 264, height: 40 });
    expect(buttons()).toEqual(['More actions']);
  });

  // P3-L (M6b fix wave 1, X32 additive): an editor gives focus back to an action's control in the header over its scope
  // (a dismissed comment card to Comment); an action folded into "More actions" gives it to that menu's button.
  it('focuses an action’s control in the header over the scope, "More actions" for a folded one, and answers false otherwise', () => {
    offs.push(registerPanelTool(probeTool('t').tool));
    mount();
    const id = add('t');
    const scope = { surface: 'panel', tabId: id } as const;
    const action = (n: number, extra: Partial<EditorHostAction> = {}): EditorHostAction => ({ id: `a${n}`, label: `Action ${n}`, onSelect: () => {}, ...extra });
    act(() => void registerEditorHost(scope, { title: 'Doc', actions: [1, 2, 3, 4].map((n) => action(n, n === 2 ? { disabled: true } : {})) }));
    expect(focusEditorHostAction(scope, 'a1')).toBe(true);
    expect(document.activeElement).toBe(within(header()).getByRole('button', { name: 'Action 1' }));
    expect(focusEditorHostAction(scope, 'a4')).toBe(true);
    expect(document.activeElement).toBe(within(header()).getByRole('button', { name: 'More actions' }));
    expect(focusEditorHostAction(scope, 'a2'), 'a disabled control takes no focus').toBe(false);
    expect(focusEditorHostAction(scope, 'nope')).toBe(false);
    expect(focusEditorHostAction({ surface: 'panel', tabId: 'another' }, 'a1'), 'no header over that scope').toBe(false);
  });

  it('closing an inactive editor tab asks its guard: switched away, the registration still vetoes', async () => {
    let allow = false;
    const { tool, probe } = editorTool('editor', () => ({ title: 'Q3 brief', closeGuard: async () => allow }));
    offs.push(registerPanelTool(tool));
    offs.push(registerPanelTool(probeTool('other').tool));
    mount();
    const editor = add('editor');
    const other = add('other');
    act(() => useLayout.getState().showSurfaceTab(A, other)); // a tab out of view keeps its editor instance
    expect(screen.queryByText('editor body')).toBeNull();
    let closed: boolean | undefined;
    await act(async () => void (closed = await panelHost.closeTab(editor)));
    expect(closed, 'the inactive tab’s guard vetoes').toBe(false);
    expect(probe.beforeClose, 'the veto stops before the tool is asked').toEqual([]);
    expect(useLayout.getState().effectivePanelTabs(A).some((tab) => tab.id === editor), 'the hidden editor ref stays').toBe(true);
    allow = true;
    await act(async () => void (closed = await panelHost.closeTab(editor)));
    expect(closed).toBe(true);
    expect(editorHostOf({ surface: 'panel', tabId: editor }), 'the disposed instance takes its registration').toBeNull();
  });
});
