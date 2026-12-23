// Each of the sidebar's other pages as a tab (`PageTab.tsx`): where a press in it goes, what the tab stores of how it was
// left, and that the page beside the sidebar is not moved by it.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectId } from '@shared/graph/ids';
import { commands as pullCommands } from '@shared/ipc/names/pulls';
import type { PreloadBridge } from '@shared/ipc/schema';
import { project, record } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at } from '../../../../test/support/machine';
import { registerPanelTool } from '../panel/host';
import { ToolBody } from '../panel/ToolBody';
import * as pullData from '../pulls/fixtures';
import { PULL_TOOL } from '../pulls/open';
import { PullsPage } from '../pulls/PullsPage';
import { pullTool } from '../pulls/PullTool';
import { resetPulls } from '../pulls/store';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { placeOfTab, toolRefs } from '../stores/spaces';
import { A, resetPanelStores } from '../test-support/panel';
import { openPageTab, pageToolId } from './open';
import { pageTools } from './PageTab';
import type { PageKind } from './place';

const layout = () => useLayout.getState();
const held = (toolId: string) => toolRefs(layout(), A).filter((tab) => tab.toolId === toolId);
const stored = (kind: PageKind) => layout().panelParams[held(pageToolId(kind))[0]!.id];
const ORCHARD = at('orchard' as ProjectId);
let queries: QueryClient;
const drawn = (element: React.ReactElement) => render(<QueryClientProvider client={queries}>{element}</QueryClientProvider>);
/** The page as a tab of the session in front, drawn. */
function tab(kind: PageKind) {
  act(() => openPageTab(kind));
  return drawn(<ToolBody tab={held(pageToolId(kind))[0]!} appSessionId={A} visible />);
}
const answering = (answers: Record<string, unknown>) => {
  window.maws = fakeClient(Object.fromEntries(Object.entries(answers).map(([name, value]) => [name, () => value]))).client as unknown as PreloadBridge;
};

beforeEach(() => {
  resetPanelStores();
  resetPulls();
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const tool of pageTools) registerPanelTool(tool);
  registerPanelTool(pullTool);
  answering({});
  act(() => useSessions.setState({ loaded: true, projects: new Map([[ORCHARD, project(ORCHARD, 0, { name: 'orchard', directory: '/Users/me/code/orchard' })]]), records: new Map([[A, record(A, { projectId: ORCHARD, title: { text: 'New layout', source: 'user' } })]]) }));
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('Projects', () => {
  it('goes to a project’s list and back in the tab, and finds the grid searched as it was left', async () => {
    const user = userEvent.setup();
    const first = tab('projects');
    await user.type(screen.getByRole('searchbox'), 'orch');
    await user.click(await screen.findByRole('button', { name: /^orchard,/ }));
    expect(await screen.findByRole('row', { name: /New layout/ })).toBeTruthy();
    expect(stored('projects')).toEqual({ at: { kind: 'projects', project: expect.stringContaining('orchard') } });
    expect(layout().destination, 'the page was not opened').toBeNull();
    await user.click(screen.getByRole('button', { name: 'All projects' }));
    expect(stored('projects')).toEqual({ at: { kind: 'projects' } });
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('orch');
    first.unmount();
    tab('projects');
    expect(screen.getByRole<HTMLInputElement>('searchbox').value, 'from behind another tab too').toBe('orch');
  });
});

describe('Pull requests', () => {
  beforeEach(() => answering({
    ...Object.fromEntries(pullCommands.map((name) => [name, null])),
    'pulls.tells': { tells: [] },
    'pulls.projects': { projects: [] },
    'pulls.list': pullData.read(pullData.list([pullData.row(7, { title: 'Draw the map tiles' })])),
  }));

  it('opens one as another tab of the session, and is left apart from the page', async () => {
    const user = userEvent.setup();
    tab('pulls');
    await user.click(await screen.findByRole('row', { name: /^Draw the map tiles/ }));
    const [pull] = held(PULL_TOOL);
    expect([placeOfTab(layout(), A, pull!.id), layout().panelParams[pull!.id]]).toEqual(['side', { repository: 'harbor/atlas', number: 7 }]);
    expect(screen.queryByRole('complementary'), 'not beside the list').toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Finished' }));
    await waitFor(() => expect(stored('pulls')).toEqual({ at: { kind: 'pulls' }, state: { page: { finished: true } } }));
    cleanup();
    drawn(<PullsPage />);
    expect(screen.getByRole('radio', { name: 'Open' }).getAttribute('aria-checked')).toBe('true');
  });
});
