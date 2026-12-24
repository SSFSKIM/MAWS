// The title bar: New chat's folder over a listed session in front, and the leading box's room at every zoom.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { newChat, registerSessionCreator } from '../keymap/actions-runtime';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { shellGeometryOf } from './shell-view';
import { useZoom } from '../stores/zoom'; // UX wave U6b-5b
import { addressOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import { project, remoteRow } from '../../../../test/support/builders';
import { useSessions } from '../stores/sessions';
import { fillStores, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { Toolbar } from './Toolbar';

const nine = scenarioFile('nine-sessions');
const NEW = at('app-new' as AppSessionId);
const offs: (() => void)[] = [];

const toolbar = () => screen.getByRole('banner');

beforeEach(() => {
  resetShellStores();
  fillStores(nine);
  useMachines.setState({ loaded: new Set([TEST_MACHINE]) }); // the current project is known once the session's machine has answered
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
});

describe('the title bar left of the tabs', () => {
  // the branch review (finding 4): a lane A listing opened with no record read sits under its listing's row, as lane B's does
  it('New chat starts in the folder here of the row of a lane A session in front, read from its listing', async () => {
    const KEY = 'repo:lane-a-fixture' as OrgKey;
    const LOCAL = at('proj-lane-a' as ProjectId);
    const LISTED = addressOf(OTHER_MACHINE, 'lane-a-1' as AppSessionId);
    useSessions.setState((s) => ({
      projects: new Map(s.projects).set(LOCAL, project(LOCAL, 9, { name: 'lane-a-fixture', org: { key: KEY, name: 'lane-a-fixture', source: 'repository', smnsId: null } })),
      listed: new Map([[LISTED, { ...remoteRow(OTHER_MACHINE, 'eng-lane-a', { lane: 'A', orgKey: KEY, title: 'Remote work' }), appId: LISTED }]]),
    }));
    useMachines.setState({ loaded: new Set([TEST_MACHINE, OTHER_MACHINE]) });
    const asked: (ProjectId | null)[] = [];
    offs.push(registerSessionCreator(async (projectId) => (asked.push(projectId), NEW)));
    render(<Toolbar />);
    act(() => useLayout.getState().openTab({ kind: 'session', appSessionId: LISTED }));
    await act(async () => void (await newChat()));
    expect(asked).toEqual([LOCAL]);
  });
});

// UX wave U6b-5b (placement 5; Decision Log 18): the traffic lights keep 78 points clear at every zoom, which is
// 78 ÷ the factor CSS pixels, so the box that holds that clearance, the two buttons and its padding (150 CSS pixels at
// 100 %) is never narrower than all three, the sidebar's width or not
describe('the title bar’s leading box at the window’s zoom', () => {
  const leading = () => toolbar().firstElementChild as HTMLElement;
  const sidebarWidth = () => shellGeometryOf(useLayout.getState(), window.innerWidth).sidebar;
  afterEach(() => useZoom.setState({ factor: 1 }));

  it('holds the lights’ clearance, the buttons and the padding at 50 %: 228 CSS pixels with the sidebar hidden', () => {
    act(() => useLayout.getState().setSidebar({ collapsed: true }));
    render(<Toolbar />);
    expect(sidebarWidth()).toBe(0);
    expect(leading().style.width).toBe('150px'); // the control: at 100 % the box is as wide as today
    act(() => useZoom.setState({ factor: 0.5 }));
    expect(leading().style.width).toBe('228px'); // 156 of clearance, 2 × 28 of buttons, 4 between, 12 of padding
    act(() => useZoom.setState({ factor: 2 }));
    expect(leading().style.width).toBe('150px'); // a larger factor never narrows it below today's
  });

  it('is the sidebar’s width at 100 %, and at 50 % not narrower than the clearance and the controls, the sidebar at its narrowest', () => {
    act(() => useLayout.getState().setSidebar({ collapsed: false, width: 200 }));
    render(<Toolbar />);
    const sidebar = sidebarWidth();
    expect(sidebar).toBeGreaterThan(0);
    expect(leading().style.width).toBe(`${sidebar}px`); // the control: the sidebar's width, as today
    act(() => useZoom.setState({ factor: 0.5 }));
    expect(leading().style.width).toBe(`${Math.max(sidebar, 228)}px`);
  });
});
