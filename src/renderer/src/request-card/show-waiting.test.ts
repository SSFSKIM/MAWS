// UX wave U1b M5, fix wave 3 (the architect's ruling on the third review pass): which sessions are in front, the
// contract of a remembered request (`show-waiting.ts`): the sessions whose transcript the person can see now, for each of
// its two carriers, the tab on screen and the floating card. Every id is invented.
import { beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { LAYOUT_DEFAULTS } from '@shared/ipc/schema/layout';
import { at } from '../../../../test/support/machine';
import { useFloatingCard } from '../shell/floating';
import { useLayout } from '../stores/layout';
import { mainShowing } from '../test-support/panel';
import { resetShellStores } from '../test-support/shell-stores';
import { sessionsInFront as inFront } from './show-waiting';
import { showing as spaceShowing } from '../test-support/spaces';

const A = at('app-front-a' as AppSessionId);
const B = at('app-front-b' as AppSessionId);
const panel = (over: Partial<typeof LAYOUT_DEFAULTS.regions.panel>) => ({ ...LAYOUT_DEFAULTS.regions, panel: { ...LAYOUT_DEFAULTS.regions.panel, width: 444, ...over } });
const surface = (...ids: AppSessionId[]) => new Map(ids.map((id) => [id, { tabs: [{ id: 'terminal-1', toolId: 'terminal', pinned: false }], activeTabId: 'terminal-1' }]));

// The two carriers of A's transcript: its tab on screen (the panel docked), and the floating card over the panel's tool.
const CARRIERS = {
  tab: () => {
    useLayout.setState({ ...spaceShowing(mainShowing(A)), regions: panel({}), panelBySession: surface(A) });
    useFloatingCard.setState({ closed: false });
  },
  card: () => {
    useLayout.setState({ ...spaceShowing(mainShowing(A)), regions: panel({ floating: true }), panelBySession: surface(A, B) });
    useFloatingCard.setState({ closed: false });
  },
} as const;

type Carrier = keyof typeof CARRIERS;
const BOTH: Carrier[] = ['tab', 'card'];
// A page, the Overview over a tab and a tab changed are walked through `showWaiting` in finding-waiting.test.tsx.
const HIDDEN: [Carrier, string, () => void][] = [
  ['card', 'the Overview', () => useLayout.getState().setOverviewOpen(true)],
  ['card', 'the card closed', () => useFloatingCard.setState({ closed: true })],
  ['tab', 'the panel maximized over the main area', () => useLayout.setState((s) => ({ regions: { ...s.regions, panel: { ...s.regions.panel, maximized: true, floating: false } } }))],
];

beforeEach(() => resetShellStores());

describe('the sessions in front', () => {
  it.each(BOTH)('hold A carried by its %s', (carrier) => {
    CARRIERS[carrier]();
    expect(inFront()).toContain(A);
  });

  it.each(HIDDEN)('leave A out when its %s is hidden by %s', (carrier, _, hide) => {
    CARRIERS[carrier]();
    hide();
    expect(inFront()).not.toContain(A);
  });
});

// The Overview covers the main area alone (session tabs, 2026-12-22)
it('a session in the right sidebar is in front beside the Overview', () => {
  useLayout.getState().openSession(A);
  useLayout.getState().openSession(B, { here: { place: 'side' } });
  useLayout.getState().setOverviewOpen(true);
  expect(inFront()).toEqual([B]);
});
