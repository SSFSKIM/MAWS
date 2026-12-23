// "+" at the end of either row of tabs (session tabs, 2026-12-22; `docs/doperpowers/specs/2026-12-22-session-tabs-design.md`,
// Binding 4 and 5): a tool of the session, or another session's conversation, opened at the end of the row the menu is in.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { record } from '../../../../test/support/builders';
import { LAYOUT_DEFAULTS } from '@shared/ipc/schema/layout';
import { COPY } from '../panel/copy';
import { panelHost, registerPanelTool } from '../panel/host';
import type { PanelTool } from '../panel/tool';
import { SPACE_COPY } from '../shell/copy';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { A, B, C, probeTool, resetPanelStores, TestHost, type ProbeState } from '../test-support/panel';
import { showing } from '../test-support/spaces';
import { tabFocusSettled } from '../test-support/tab-focus';
import { MainArea } from './MainArea';

const offs: (() => void)[] = [];
const register = (...tools: PanelTool<ProbeState, unknown>[]) => tools.forEach((tool) => offs.push(registerPanelTool(tool)));
beforeEach(() => {
  resetPanelStores();
  useSessions.setState({
    records: new Map([
      [A, record(A, { title: { text: 'Plan the trip', source: 'user' } })],
      [B, record(B, { title: { text: 'Book the hall', source: 'user' } })],
      [C, record(C, { title: { text: 'Old notes', source: 'user' }, archived: true })],
    ]),
  });
});
afterEach(async () => {
  cleanup();
  await tabFocusSettled();
  offs.splice(0).forEach((off) => off());
});

const user = userEvent.setup();
async function openAdd(within_: HTMLElement): Promise<HTMLElement> {
  await user.click(within(within_).getByRole('button', { name: COPY.add }));
  return screen.findByRole('menu');
}
const row = (name: string) => screen.getByRole('tablist', { name }).parentElement!;
// the tools, then what is under "Another session"
const offered = (menu: HTMLElement) => {
  const items = within(menu).getAllByRole('menuitem');
  const others = within(menu).getByRole('group', { name: SPACE_COPY.otherSession });
  return {
    tools: items.filter((item) => !others.contains(item)).map((item) => item.textContent),
    sessions: items.filter((item) => others.contains(item)).map((item) => item.textContent?.replace(/^○/, '')), // after its status mark
  };
};
const tabIds = (name: string) => within(screen.getByRole('tablist', { name })).getAllByRole('tab').map((tab) => tab.closest<HTMLElement>('[data-tab-id]')!.dataset.tabId);
const toolIn = (toolId: string) => useLayout.getState().effectivePanelTabs(A).find((tab) => tab.toolId === toolId)?.id;

describe('"+" at the end of a row', () => {
  it('opens a tool at the end of the main row, in front there, and offers a tool the space has once no more', async () => {
    register(probeTool('review', { title: 'Review', multiInstance: false }).tool, probeTool('terminal', { title: 'Terminal' }).tool, probeTool('log', { title: 'Log', menu: false }).tool);
    render(<MainArea />);
    let menu = await openAdd(row('Main space tabs'));
    expect(offered(menu).tools).toEqual(['Review', 'Terminal']); // never one the menu hides
    await user.click(within(menu).getByRole('menuitem', { name: 'Review' }));
    const { main } = useLayout.getState();
    expect(main.panes[0].tabs.map((tab) => tab.kind)).toEqual(['session', 'tool']);
    expect(main.panes[0].activeTabId).toBe(main.panes[0].tabs[1]!.id);
    expect(useLayout.getState().effectivePanelTabs(A)).toEqual([]);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    menu = await openAdd(row('Main space tabs'));
    expect(offered(menu).tools).toEqual(['Terminal']);
  });

  it('opens it at the end of the right sidebar’s row from there, though the main area holds one of its kind', async () => {
    register(probeTool('terminal', { title: 'Terminal' }).tool, probeTool('files', { title: 'Files' }).tool);
    let inMain = '';
    act(() => {
      inMain = panelHost.addTool('terminal', { appSessionId: A, at: { place: 'main' } });
      panelHost.addTool('files', { appSessionId: A });
    });
    render(<TestHost />);
    await user.click(within(await openAdd(row('Right sidebar tabs'))).getByRole('menuitem', { name: 'Terminal' }));
    expect(tabIds('Right sidebar tabs')).toEqual([toolIn('files'), toolIn('terminal')]);
    expect(toolIn('terminal')).not.toBe(inMain);
    expect(screen.getAllByRole('tab', { selected: true }).map((tab) => tab.closest<HTMLElement>('[data-tab-id]')!.dataset.tabId)).toEqual([toolIn('terminal')]);
  });

  it('opens another session’s conversation as a tab of this space in either row, once, and leaves out the shown and the archived', async () => {
    register(probeTool('files', { title: 'Files' }).tool);
    act(() => void panelHost.addTool('files', { appSessionId: A }));
    render(<><MainArea /><TestHost /></>);
    let menu = await openAdd(row('Main space tabs'));
    expect(offered(menu).sessions).toEqual(['Book the hall']);
    await user.click(within(menu).getByRole('menuitem', { name: /Book the hall$/ }));
    expect(useLayout.getState().shown).toBe(A);
    expect(tabIds('Main space tabs')).toEqual([`session:${A}`, `session:${B}`]);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    menu = await openAdd(row('Right sidebar tabs'));
    await user.click(within(menu).getByRole('menuitem', { name: /Book the hall$/ }));
    expect(tabIds('Main space tabs')).toEqual([`session:${A}`]); // it moved: a session is in a space at most once
    expect(tabIds('Right sidebar tabs')).toEqual([toolIn('files'), `session:${B}`]);
  });

  it('with no session shown says that tools wait for one, and still opens a conversation', async () => {
    register(probeTool('terminal', { title: 'Terminal' }).tool);
    useLayout.setState(showing(LAYOUT_DEFAULTS.main));
    render(<MainArea />);
    const menu = await openAdd(row('Main space tabs'));
    expect(offered(menu)).toEqual({ tools: [COPY.addNoSession], sessions: ['Plan the trip', 'Book the hall'] });
    expect(within(menu).getByRole('menuitem', { name: COPY.addNoSession }).getAttribute('aria-disabled')).toBe('true');
    await user.click(within(menu).getByRole('menuitem', { name: /Book the hall$/ }));
    expect(useLayout.getState().shown).toBeNull();
    expect(tabIds('Main space tabs')).toEqual([`session:${B}`]);
  });

  it('says so when there is no other session', async () => {
    useSessions.setState({ records: new Map([[A, record(A)]]) });
    render(<MainArea />);
    const menu = await openAdd(row('Main space tabs'));
    expect(offered(menu)).toEqual({ tools: [COPY.noTools], sessions: [SPACE_COPY.noOtherSession] });
  });
});
