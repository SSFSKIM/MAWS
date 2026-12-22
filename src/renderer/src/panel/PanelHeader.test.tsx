// P3-G (§D2.2, M3): the panel's header over C8a's host in C5's region: the strip's label for a tool that registers
// nothing (its `setTitle` suffix included), "Session overview" on the summary, and an editor's X32 registration drawn
// as the breadcrumb, the saved state, the open-comment count, its actions (three, then "More actions"), its Export menu,
// beside the region's own controls, all of them folded into "More actions" under a header narrower than the side
// column's default width leaves it (UX wave U8b's branch review fix wave); an inactive tab's
// registration still vetoes its close.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMarkup } from '../markup/session';
import { registerMarkupSurface } from '../markup/surface';
import { registerSlot, resetSlots } from '../app/slots';
import { queryClient } from '../ipc/query';
import { LAYOUT_DEFAULTS } from '@shared/ipc/schema/layout'; // P3-F wave S (F6)
import { FLOAT_COPY } from '../shell/floating'; // P3-F wave S (F6)
import { useLayout } from '../stores/layout'; // P3-F wave S (F6)
import { A, probeTool, resetPanelStores, type ProbeState } from '../test-support/panel';
import { installResizeObserver } from '../test-support/resize';
import { editorHostOf, focusEditorHostAction, registerEditorHost, resetEditorHosts, SAVED_COPY, useEditorHost, useEditorHostScope, type EditorHostAction, type EditorHostRegistration } from './editor-host';
import { panelHost, registerPanelTool, setTitle } from './host';
import { PanelHost } from './PanelHost';
import { PanelRegion } from './PanelRegion';
import type { PanelToolContext } from './tool';
import { COLUMN_CHROME_PX, EditorHeader, NARROW_HEADER_PX } from './PanelHeader';
import { NARROW_AUTOMATIC_WIDTH } from '../app/shell-geometry';
import { keyboardFocus } from '../test-support/keyboard-focus';
import { HOME } from '@shared/layout/spaces';
import { showing } from '../test-support/spaces';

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
const title = () => header().querySelector('[data-header-title]')!;
const buttons = () => within(header()).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
// UX wave U8b (M2, decision 4): what the column's first strip ends with, after its tabs and "+": Mark up over a tab that
// registers nothing, then the region's controls.
const strip = () => document.querySelector<HTMLElement>('section[data-side-group="upper"]')!.firstElementChild as HTMLElement;
const stripEnd = () => within(strip()).getAllByRole('button').filter((b) => b.getAttribute('role') !== 'tab' && !b.closest('[role="tablist"]')).map((b) => b.getAttribute('aria-label') ?? b.textContent).slice(1);
const CONTROLS = ['Float conversation over surface', 'Expand surface', 'Hide side column'];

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
  it('moves saved state, primary action, grouped actions and host controls into an editor toolbar without a second header row', async () => {
    const user = userEvent.setup();
    const target = document.createElement('div');
    target.setAttribute('role', 'toolbar');
    document.body.append(target);
    offs.push(() => target.remove());
    const calls: string[] = [];
    const inlineScope = { surface: 'panel', tabId: 'inline-deck' } as const;
    render(<EditorHeader title="Deck" scope={inlineScope} registration={{ title: 'Deck', saved: 'saved', toolbarHost: { element: target, menuLabel: 'Deck actions' }, actions: [
      { id: 'present', label: 'Present', onSelect: () => calls.push('present') },
      { id: 'theme', label: 'Theme', pressed: false, onSelect: () => calls.push('theme') },
      { id: 'check', label: 'Check against the design system', onSelect: () => calls.push('check') },
    ], exports: [{ id: 'pdf', label: 'PDF', onSelect: () => calls.push('pdf') }] }} controls={<button onClick={() => calls.push('expand')}>Expand pane</button>} />);
    expect(document.querySelector('[data-editor-header]')).toBeNull();
    expect(within(target).getByText('Deck', { exact: true })).toBeTruthy(); // the panel has no main tab naming its record
    expect(within(target).getByText('All changes saved'), 'the deck’s toolbar says the editors’ one saved wording (T607)').toBeTruthy();
    expect(within(target).queryByText('Saved', { exact: true })).toBeNull();
    await user.click(within(target).getByRole('button', { name: 'Present' }));
    await user.click(within(target).getByRole('button', { name: 'Expand pane' }));
    expect(within(target).queryByRole('button', { name: 'Theme' })).toBeNull();
    await user.click(within(target).getByRole('button', { name: 'Deck actions' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Theme' }));
    await user.click(within(target).getByRole('button', { name: 'Deck actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'PDF' }));
    expect(calls).toEqual(['present', 'expand', 'theme', 'pdf']);
    act(() => expect(focusEditorHostAction(inlineScope, 'theme')).toBe(true));
    expect(document.activeElement).toBe(within(target).getByRole('button', { name: 'Deck actions' }));
    act(() => expect(focusEditorHostAction(inlineScope, 'present')).toBe(true));
    expect(document.activeElement).toBe(within(target).getByRole('button', { name: 'Present' }));
  });

  it('does not repeat a main tab’s record title in its hosted controls', () => {
    const target = document.createElement('div');
    document.body.append(target);
    offs.push(() => target.remove());
    render(<EditorHeader title="Presentation" scope={{ surface: 'main', space: HOME, tabId: 'main-deck' }} registration={{ title: 'Q3 review', saved: 'saved', toolbarHost: { element: target, menuLabel: 'Deck actions' } }} />);
    expect(within(target).queryByText('Q3 review', { exact: true })).toBeNull();
    expect(within(target).getByText('All changes saved')).toBeTruthy();
    expect(document.querySelector('[data-editor-header]')).toBeNull();
  });

  it('reserves no header or column for the resting summary (D1 floating cards)', () => {
    mount();
    expect(header()).toBeNull();
    expect(document.querySelector('[data-region="panel"]')?.hasAttribute('inert')).toBe(true);
  });

  // P3-F wave S (F6, candidate 58): the card draws the session in front; with none, Float is greyed and says why
  // (ticket 815: its reason the description, its word the name, and it keeps Tab)
  it('with no session in front, Float is greyed and says its reason; Maximize and Hide stay', () => {
    useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main) });
    offs.push(registerPanelTool(probeTool('files', { multiInstance: false }).tool));
    panelHost.addTool('files', { appSessionId: null, pin: true });
    mount();
    expect(stripEnd()).toEqual(['Float conversation over surface', 'Expand surface', 'Hide side column']);
    const float = within(strip()).getByRole('button', { name: 'Float conversation over surface', description: new RegExp(`^${FLOAT_COPY.noSession}`) }) as HTMLButtonElement;
    expect([float.disabled, float.getAttribute('aria-disabled')]).toEqual([false, 'true']);
    expect((within(strip()).getByRole('button', { name: 'Expand surface' }) as HTMLButtonElement).disabled).toBe(false);
  });

  // UX wave U8b (M2, decision 4): a tool that registers nothing has no row under the strip; its title is the tab's
  it('draws no header row for a plain tool: its tabs are the strip’s, naming the terminal once, the region’s controls at its end', async () => {
    const user = userEvent.setup();
    offs.push(registerPanelTool(probeTool('terminal', { title: 'Terminal' }).tool));
    mount();
    const first = add('terminal');
    act(() => setTitle(first, 'zsh'));
    expect(header()).toBeNull();
    const tab = within(strip()).getByRole('tab', { name: 'Terminal · zsh' });
    expect(document.querySelector('[data-region="panel"]')!.textContent?.match(/Terminal/g)).toHaveLength(1);
    expect(stripEnd()).toEqual(CONTROLS);
    add('terminal');
    expect(within(strip()).getAllByRole('tab')).toHaveLength(2);
    await user.click(tab);
    expect(tab.getAttribute('aria-selected')).toBe('true');
    await user.click(within(tab.parentElement!).getByRole('button', { name: 'Close Terminal' }));
    expect(within(strip()).getAllByRole('tab')).toHaveLength(1);
  });

  it('draws the header row under the strip for a tab that registers, without the region’s controls, which stay at the strip’s end', () => {
    offs.push(registerPanelTool(probeTool('t', { title: 'Plain' }).tool));
    mount();
    const id = add('t');
    act(() => void registerEditorHost({ surface: 'panel', tabId: id }, { title: 'Registered', saved: 'saved' }));
    const group = document.querySelector('section[data-side-group="upper"]')!;
    expect([...group.querySelectorAll('[role="tablist"], [data-editor-header]')].map((node) => node.getAttribute('role') ?? 'header')).toEqual(['tablist', 'header']);
    expect(within(header()).queryAllByRole('button')).toEqual([]);
    expect(stripEnd()).toEqual(CONTROLS);
  });

  it('hands a tool its scope as ctx.editorHost', () => {
    let seen: PanelToolContext['editorHost'] | null = null;
    offs.push(
      registerPanelTool(
        probeTool('t', {
          render: function Body({ ctx }: { state: ProbeState; ctx: PanelToolContext }) {
            seen = ctx.editorHost;
            return null;
          },
        }).tool,
      ),
    );
    mount();
    const id = add('t');
    expect(seen).toEqual({ surface: 'panel', tabId: id });
  });

  it('draws a registration: breadcrumb, saved state, comment count, actions and Export, each invoking its handler; an update and the disposal follow', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    let host: EditorHostRegistration = {
      title: 'Q3 brief',
      breadcrumb: ['Docs', 'Planning'],
      saved: 'saving',
      unresolved: 3,
      actions: [
        { id: 'history', label: 'Version history', icon: () => <svg />, onSelect: () => calls.push('history') },
        { id: 'comments', label: 'Comments', pressed: false, onSelect: () => calls.push('comments') },
      ],
      exports: [
        { id: 'pdf', label: 'PDF', onSelect: () => calls.push('export:pdf') },
        { id: 'docx', label: 'Word document', onSelect: () => calls.push('export:docx'), disabled: true },
      ],
    };
    const { tool } = editorTool('editor', () => host);
    offs.push(registerPanelTool(tool));
    mount();
    const id = add('editor');

    expect(title().textContent).toBe('Q3 brief');
    expect(header().textContent).toContain('Docs/Planning/Q3 brief');
    // P23: a save in flight is a quiet spinner, not words
    expect(header().querySelector('[data-header-saved]')?.getAttribute('data-saved-state')).toBe('saving');
    expect(header().textContent).not.toContain('Saving…');
    // The count stands for the `comments` action, which is not repeated among the actions.
    expect(buttons()).toEqual(['3 open comments', 'Version history', 'Export']);
    await user.click(within(header()).getByRole('button', { name: '3 open comments' }));
    await user.click(within(header()).getByRole('button', { name: 'Version history' }));
    await user.click(within(header()).getByRole('button', { name: 'Export' }));
    const items = within(await screen.findByRole('menu')).getAllByRole('menuitem');
    expect(items.map((i) => [i.textContent, i.getAttribute('aria-disabled')])).toEqual([
      ['PDF', null],
      ['Word document', 'true'],
    ]);
    await user.click(items[0]);
    expect(calls).toEqual(['comments', 'history', 'export:pdf']);

    host = { ...host, saved: 'saved' };
    act(() => panelHost.selectTab(id)); // a focus request re-renders the body, with its new fields
    expect(header().textContent).toContain('All changes saved');

    act(() => panelHost.showSummary()); // the body unmounts; its registration stays with the tab
    expect(header()).toBeNull(); // floating cards no longer occupy a panel header
    expect(editorHostOf({ surface: 'panel', tabId: id })?.saved).toBe('saved');
    act(() => panelHost.selectTab(id));
    expect(header().textContent).toContain('All changes saved'); // and the remounted body's registration replaces it
  });

  it('opens a PowerPoint submenu without exporting, then invokes only the chosen variant', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const { tool } = editorTool('editor', () => ({ title: 'Deck', exports: [{ id: 'pptx', label: 'PowerPoint', onSelect: () => calls.push('parent'), children: [
      { id: 'basic', label: 'Basic fonts (default)', onSelect: () => calls.push('basic') },
      { id: 'named', label: 'Fonts by name', description: 'Matching fonts must be installed.', onSelect: () => calls.push('named') },
    ] }] }));
    offs.push(registerPanelTool(tool));
    mount();
    add('editor');
    await user.click(within(header()).getByRole('button', { name: 'Export' }));
    await user.click(screen.getByRole('menuitem', { name: 'PowerPoint' }));
    expect(calls).toEqual([]);
    (await screen.findByRole('menuitem', { name: 'Basic fonts (default)' })).focus();
    await user.keyboard('{Enter}');
    expect(calls).toEqual(['basic']);
  });

  // UX wave U10b (§B.5 of docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md; L3): an entry that carries a
  // checked state is a checkbox item after a separator, and every row of a menu that has one keeps the check's room
  it('draws an export entry with a checked state as a checkbox item after a separator, every row keeping the check’s room', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const entry = (id: string, checked?: boolean) => ({ id, label: id, onSelect: () => calls.push(id), ...(checked !== undefined && { checked }) });
    const { tool } = editorTool('editor', () => ({ title: 'Memo', exports: [entry('PDF (.pdf)'), entry('Word (.docx)'), entry('Letter', true), entry('A4', false), entry('Compact', false)] }));
    offs.push(registerPanelTool(tool));
    mount();
    add('editor');
    await user.click(within(header()).getByRole('button', { name: 'Export' }));
    const menu = await screen.findByRole('menu');
    expect(calls, 'opening the menu chooses nothing').toEqual([]);
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['PDF (.pdf)', 'Word (.docx)']);
    const checks = within(menu).getAllByRole('menuitemcheckbox');
    expect(checks.map((item) => [item.textContent, item.getAttribute('aria-checked')])).toEqual([
      ['Letter', 'true'],
      ['A4', 'false'],
      ['Compact', 'false'],
    ]);
    expect(checks[0]!.querySelector('[data-menu-check] svg'), 'the checked item draws its check').not.toBeNull();
    expect(checks[1]!.querySelector('[data-menu-check] svg'), 'an unchecked one draws none').toBeNull();
    const rows = [...menu.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]')];
    expect(rows.map((row) => row.firstElementChild?.matches('[data-menu-check]')), 'every row starts with the check’s room').toEqual([true, true, true, true, true]);
    const separator = menu.querySelector('[role="separator"]');
    expect([separator?.previousElementSibling?.textContent, separator?.nextElementSibling?.textContent], 'one separator, between the formats and the checked items').toEqual(['Word (.docx)', 'Letter']);
    expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(1);
    await user.click(checks[1]!);
    expect(calls).toEqual(['A4']);
  });

  it('keeps no check’s room in an Export menu none of whose entries can be checked', async () => {
    const user = userEvent.setup();
    const { tool } = editorTool('editor', () => ({ title: 'Deck', exports: [{ id: 'pdf', label: 'PDF', onSelect: () => {} }] }));
    offs.push(registerPanelTool(tool));
    mount();
    add('editor');
    await user.click(within(header()).getByRole('button', { name: 'Export' }));
    const [item] = within(await screen.findByRole('menu')).getAllByRole('menuitem');
    expect(item!.querySelector('[data-menu-check]')).toBeNull();
    expect((await screen.findByRole('menu')).querySelector('[role="separator"]')).toBeNull();
  });

  it('returns to the tool’s plain title when the registration is disposed', () => {
    offs.push(registerPanelTool(probeTool('t', { title: 'Plain' }).tool));
    mount();
    const id = add('t');
    let handle!: ReturnType<typeof registerEditorHost>;
    act(() => void (handle = registerEditorHost({ surface: 'panel', tabId: id }, { title: 'Registered', saved: 'unsaved' })));
    expect(title().textContent).toBe('Registered');
    expect(within(header()).getByRole('img', { name: 'Unsaved changes' })).toBeTruthy();
    act(() => handle.dispose());
    expect(header()).toBeNull(); // the strip's tab names it
    expect(within(strip()).getByRole('tab', { name: 'Plain' })).toBeTruthy();
  });

  // T607, P23, P24: the editors' one saved wording and unsaved edits as a dot. A save in flight is tested from a held
  // acknowledgement where the editor holds it back (tools/document/DocumentPanel.test.tsx).
  it('draws each saved state: its words at rest, a dot whose words wait for the pointer or focus while unsaved; none for null', async () => {
    offs.push(registerPanelTool(probeTool('t').tool));
    mount();
    const id = add('t');
    const handle = registerEditorHost({ surface: 'panel', tabId: id }, { title: 'Doc' });
    expect(Object.entries(SAVED_COPY)).toEqual([
      ['saved', 'All changes saved'],
      ['saving', 'Saving…'],
      ['unsaved', 'Unsaved changes'],
      ['reconnecting', 'Reconnecting…'],
      ['readonly', 'Read-only'],
    ]);
    const saved = () => header().querySelector<HTMLElement>('[data-header-saved]');
    for (const [state, text] of [['saved', 'All changes saved'], ['reconnecting', 'Reconnecting…'], ['readonly', 'Read-only']] as const) {
      act(() => handle.update({ saved: state }));
      expect(saved()?.textContent).toBe(text);
      expect(saved()?.getAttribute('data-saved-state')).toBe(state);
    }

    act(() => handle.update({ saved: 'unsaved' }));
    const dot = within(header()).getByRole('img', { name: 'Unsaved changes' });
    expect(saved()?.textContent, 'the dot draws no words at rest').toBe('');
    expect(dot.tabIndex, 'the dot takes the keyboard, so its words are reachable').toBe(0);
    keyboardFocus(dot);
    expect((await screen.findByRole('tooltip')).textContent).toBe('Unsaved changes');

    act(() => handle.update({ saved: null }));
    expect(saved()).toBeNull();
  });

  it('labels the count in the singular and plural, inert without a comments action, absent at zero', () => {
    offs.push(registerPanelTool(probeTool('t').tool));
    mount();
    const id = add('t');
    let handle!: ReturnType<typeof registerEditorHost>;
    act(() => void (handle = registerEditorHost({ surface: 'panel', tabId: id }, { title: 'Doc', unresolved: 1 })));
    expect(within(header()).getByText('1 open comment')).toBeTruthy();
    expect(within(header()).queryByRole('button', { name: '1 open comment' })).toBeNull(); // no comments action: inert
    act(() => handle.update({ unresolved: 2 }));
    expect(within(header()).getByText('2 open comments')).toBeTruthy();
    act(() => handle.update({ unresolved: 0 }));
    expect(within(header()).queryByText(/open comment/)).toBeNull();
  });

  it('shows three actions and moves the rest into "More actions"; the region’s controls never collapse', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const action = (n: number, extra: Partial<EditorHostAction> = {}): EditorHostAction => ({ id: `a${n}`, label: `Action ${n}`, onSelect: () => calls.push(`a${n}`), ...extra });
    offs.push(registerPanelTool(probeTool('t').tool));
    mount();
    const id = add('t');
    act(() => void registerEditorHost({ surface: 'panel', tabId: id }, { title: 'Doc', actions: [action(1, { pressed: true }), action(2), action(3)] }));
    expect(buttons()).toEqual(['Action 1', 'Action 2', 'Action 3']);
    expect(within(header()).getByRole('button', { name: 'Action 1' }).getAttribute('aria-pressed')).toBe('true');

    resetEditorHosts();
    act(() => void registerEditorHost({ surface: 'panel', tabId: id }, { title: 'Doc', actions: [1, 2, 3, 4, 5].map((n) => action(n, n === 5 ? { disabled: true } : {})) }));
    expect(buttons()).toEqual(['Action 1', 'Action 2', 'Action 3', 'More actions']);
    await user.click(within(header()).getByRole('button', { name: 'More actions' }));
    const items = within(await screen.findByRole('menu')).getAllByRole('menuitem');
    expect(items.map((i) => [i.textContent, i.getAttribute('aria-disabled')])).toEqual([
      ['Action 4', null],
      ['Action 5', 'true'],
    ]);
    await user.click(items[0]);
    expect(calls).toEqual(['a4']);
  });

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

  // The word cut (M5's G558): an icon action's word is a tooltip the keyboard reaches, not the system's title; an action
  // unavailable with a reason stays in the Tab order, greyed, its reason in the tooltip and the description, and its
  // press does nothing; folded into "More actions", it stays in the menu's keyboard with its reason
  it('shows an icon action’s word on keyboard focus, and keeps an unavailable one focusable with its reason', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const icon = () => <svg />;
    offs.push(registerPanelTool(probeTool('t').tool));
    mount();
    const id = add('t');
    const scope = { surface: 'panel', tabId: id } as const;
    const check: EditorHostAction = { id: 'check', label: 'Check against law', icon, onSelect: () => calls.push('check') };
    const star: EditorHostAction = { id: 'star', label: 'Set as my default', icon, unavailable: 'Already your default', onSelect: () => calls.push('star') };
    const bin: EditorHostAction = { id: 'bin', label: 'Delete design system…', icon, onSelect: () => calls.push('bin') };
    act(() => void registerEditorHost(scope, { title: 'System', actions: [check, star, bin] }));
    expect(within(header()).getAllByRole('button').filter((b) => b.hasAttribute('title')), 'no system tooltip').toEqual([]);
    act(() => within(header()).getByRole('button', { name: 'Check against law' }).focus());
    expect(screen.getByRole('tooltip').textContent).toBe('Check against law');
    await user.tab();
    const starButton = within(header()).getByRole('button', { name: 'Set as my default', description: 'Already your default' });
    expect(document.activeElement, 'Tab reaches the unavailable star').toBe(starButton);
    expect(starButton.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('tooltip').textContent).toContain('Already your default');
    await user.keyboard('{Enter}');
    await user.click(starButton);
    await user.tab();
    expect(document.activeElement).toBe(within(header()).getByRole('button', { name: 'Delete design system…' }));
    expect(screen.getByRole('tooltip').textContent).toBe('Delete design system…');
    await user.keyboard('{Enter}');
    expect(calls, 'the star acts on neither Enter nor a click').toEqual(['bin']);
    act(() => expect(focusEditorHostAction(scope, 'star'), 'an unavailable control keeps its focus').toBe(true));
    expect(document.activeElement).toBe(starButton);

    resetEditorHosts();
    act(() => void registerEditorHost(scope, { title: 'System', actions: [check, bin, { id: 'other', label: 'Another', onSelect: () => {} }, star] }));
    await user.click(within(header()).getByRole('button', { name: 'More actions' }));
    const folded = within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Set as my default', description: 'Already your default' });
    expect(folded.getAttribute('aria-disabled')).toBe('true');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(document.activeElement, 'the menu’s keyboard reaches it').toBe(folded);
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('menu'), 'selecting it keeps the menu open').not.toBeNull();
    expect(calls).toEqual(['bin']);
    await user.keyboard('{Escape}');

    // a word action that becomes unavailable while focused keeps its button and the focus
    resetEditorHosts();
    const word: EditorHostAction = { id: 'word', label: 'Publish', onSelect: () => calls.push('word') };
    let handle!: ReturnType<typeof registerEditorHost>;
    act(() => void (handle = registerEditorHost(scope, { title: 'System', actions: [word] })));
    const publish = within(header()).getByRole('button', { name: 'Publish' });
    act(() => publish.focus());
    act(() => handle.update({ actions: [{ ...word, unavailable: 'Nothing to publish' }] }));
    expect(document.activeElement).toBe(publish);
    expect(within(header()).getByRole('button', { name: 'Publish', description: 'Nothing to publish' }).getAttribute('aria-disabled')).toBe('true');
    await user.keyboard('{Enter}');
    expect(calls).toEqual(['bin']);
  });

  it('marks a pressed action in "More actions" with a visible check, and an unpressed one without', async () => {
    const user = userEvent.setup();
    offs.push(registerPanelTool(probeTool('t').tool));
    mount();
    const id = add('t');
    const action = (n: number, pressed?: boolean): EditorHostAction => ({ id: `a${n}`, label: `Action ${n}`, onSelect: () => {}, pressed });
    act(() => void registerEditorHost({ surface: 'panel', tabId: id }, { title: 'Doc', actions: [action(1), action(2), action(3), action(4, true), action(5, false)] }));
    await user.click(within(header()).getByRole('button', { name: 'More actions' }));
    const [on, off] = within(await screen.findByRole('menu')).getAllByRole('menuitemcheckbox');
    expect([on.getAttribute('aria-checked'), off.getAttribute('aria-checked')]).toEqual(['true', 'false']);
    expect(on.querySelector('[data-menu-check] svg'), 'the checked item draws its check').not.toBeNull();
    expect(off.querySelector('[data-menu-check] svg'), 'the unchecked item draws none').toBeNull();
    expect(off.querySelector('[data-menu-check]'), 'but keeps the check’s room, so the labels align').not.toBeNull();
  });

  it('under a narrow header, folds every editor action and export into "More actions" so the title keeps the room', async () => {
    const user = userEvent.setup();
    const { resize } = installResizeObserver();
    let width = 0;
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-editor-header') ? width : 0;
    });
    const calls: string[] = [];
    const action = (n: number): EditorHostAction => ({ id: `a${n}`, label: `Action ${n}`, icon: () => <svg />, onSelect: () => calls.push(`a${n}`) });
    offs.push(registerPanelTool(probeTool('t').tool));
    mount();
    const id = add('t');
    act(() =>
      void registerEditorHost(
        { surface: 'panel', tabId: id },
        { title: 'Q3 brief', saved: 'saved', actions: [action(1), action(2), action(3)], exports: [{ id: 'pdf', label: 'PDF', onSelect: () => calls.push('export:pdf') }] },
      ),
    );
    width = 280; // the panel's narrowest
    resize(header(), { width: 264, height: 40 });
    expect(buttons()).toEqual(['More actions']);
    expect(title().textContent).toBe('Q3 brief');
    await user.click(within(header()).getByRole('button', { name: 'More actions' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Action 1', 'Action 2', 'Action 3', 'PDF']);
    expect(within(menu).getByText('Export'), 'the exports under their own heading').toBeTruthy();
    await user.click(within(menu).getByRole('menuitem', { name: 'PDF' }));
    expect(calls).toEqual(['export:pdf']);

    width = NARROW_HEADER_PX; // at the threshold and wider, the actions and Export are inline again
    resize(header(), { width: NARROW_HEADER_PX - 16, height: 40 });
    expect(buttons()).toEqual(['Action 1', 'Action 2', 'Action 3', 'Export']);
  });

  // UX wave U8b (the branch review's fix wave): "narrow" is narrower than the side column's default width, so a viewer
  // in a column at that width keeps Comment in its header's row (the deliverables scenes press it there)
  it('keeps Comment in the row of a header in a column at its default width, and folds the actions one pixel under it', () => {
    const { resize } = installResizeObserver();
    let width = 0;
    const spy = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-editor-header') ? width : 0;
    });
    offs.push(() => spy.mockRestore());
    const action = (id: string, label: string): EditorHostAction => ({ id, label, icon: () => <svg />, onSelect: () => {} });
    offs.push(registerPanelTool(probeTool('t').tool));
    mount();
    const id = add('t');
    act(() =>
      void registerEditorHost(
        { surface: 'panel', tabId: id },
        { title: 'Q3 brief', actions: [action('comment', 'Comment'), action('reload', 'Reload'), action('reveal', 'Reveal in Finder'), action('file', 'Open as file')], exports: [{ id: 'pdf', label: 'PDF', onSelect: () => {} }] },
      ),
    );

    width = NARROW_AUTOMATIC_WIDTH - COLUMN_CHROME_PX; // the header of a column at its default width
    resize(header(), { width: width - 16, height: 40 });
    expect(buttons()).toEqual(['Comment', 'Reload', 'Reveal in Finder', 'More actions', 'Export']);

    width -= 1;
    resize(header(), { width: width - 16, height: 40 });
    expect(buttons()).toEqual(['More actions']);
  });

  // P3-G (§D2.2, §D4.4, M4): Mark up shows for a tab whose body registered a mark-up surface, after the actions and
  // before the region's controls, and starts a session over that surface
  it('shows Mark up for a tab with a mark-up surface and starts mark-up over it; a tab without one shows none', async () => {
    const element = document.createElement('div');
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 400, height: 300, x: 0, y: 0, right: 400, bottom: 300, toJSON: () => ({}) } as DOMRect);
    const begin = vi.fn(async () => null);
    offs.push(resetMarkup);
    offs.push(
      registerPanelTool(
        probeTool('page', {
          title: 'Page',
          multiInstance: false,
          render: function PageBody() {
            const scope = useEditorHostScope();
            useEffect(() => (scope ? registerMarkupSurface(scope, { element: () => element, label: () => 'Page', begin, end: () => {} }) : undefined), [scope]);
            return <p>page body</p>;
          },
        }).tool,
      ),
    );
    offs.push(registerPanelTool(probeTool('plain', { title: 'Plain', multiInstance: false }).tool));
    mount();
    add('page');
    expect(header()).toBeNull(); // it registers nothing: its Mark up ends the strip, before the region's controls
    expect(stripEnd()).toEqual(['Mark up', ...CONTROLS]);
    await userEvent.click(within(strip()).getByRole('button', { name: 'Mark up' }));
    expect(begin).toHaveBeenCalledTimes(1);
    const plain = add('plain');
    act(() => useLayout.getState().showSurfaceTab(A, plain));
    expect(stripEnd()).toEqual(CONTROLS);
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
