import { describe, expect, it } from 'vitest';
import { LAYOUT_DEFAULTS } from '@shared/ipc/schema/layout';
import { CARD_COLUMN_WIDTH, cardsPlace, CHAT_BESIDE_CARDS, narrowAutomatic, shellGeometry, type CardsFacts } from './shell-geometry';
import { shellGeometryOf } from './shell-view';
import { useLayout } from '../stores/layout';
import { A, mainShowing, ref, resetPanelStores } from '../test-support/panel';
import { showing } from '../test-support/spaces';

const regions = { ...LAYOUT_DEFAULTS.regions, sidebar: { ...LAYOUT_DEFAULTS.regions.sidebar, width: 240 } };
const AUTO = { wide: null, narrow: null }; // UX wave U8b: neither width dragged
describe('the optional surface geometry', () => {
  it('leaves the whole main area to content when no surface is shown', () => {
    const g = shellGeometry(regions, 1280, false, false, AUTO);
    expect(g.sidebar).toBe(240);
    expect(g.panel).toBe(0);
    expect(g.mainHidden).toBe(false);
  });
  it('gives reading surfaces more width than narrow tools without starving the session', () => {
    const wide = shellGeometry(regions, 1280, true, true, AUTO);
    const narrow = shellGeometry(regions, 1280, true, false, AUTO);
    expect(wide.panel).toBeGreaterThan(narrow.panel);
    expect(1280 - wide.sidebar - wide.panel).toBeGreaterThanOrEqual(360);
  });
  it('keeps the automatic narrow width stable until the main floor requires it to yield, without writing saved regions', () => {
    const before = structuredClone(regions);
    expect(shellGeometry(regions, 1280, true, false, AUTO)).toMatchObject({ sidebar: 240, panel: 360 });
    expect(shellGeometry(regions, 900, true, false, AUTO)).toMatchObject({ sidebar: 0, panel: 360 });
    expect(shellGeometry(regions, 700, true, false, AUTO)).toMatchObject({ sidebar: 0, panel: 340 });
    expect(regions).toEqual(before);
  });
  it('opens an artifact surface at the narrow automatic width while reading tools alone earn wide defaults', () => {
    resetPanelStores();
    useLayout.setState({ ...showing(mainShowing(A)), panelBySession: new Map([[A, { tabs: [ref('artifacts:aaaaaaaa')], activeTabId: 'artifacts:aaaaaaaa' }]]) });
    const state = useLayout.getState();
    expect(shellGeometryOf(state, 1440).panel).toBe(360);
    for (const tool of ['review', 'files', 'browser', 'terminal']) { // UX wave U8b, Addendum 6: a terminal opens wide
      const id = `${tool}:aaaaaaaa`;
      expect(shellGeometryOf({ ...state, panelBySession: new Map([[A, { tabs: [ref(id)], activeTabId: id }]]) }, 1440).panel).toBe(720);
    }
  });
  // UX wave U7b (M5, decision 2): Projects, Customize and the library are pages, which decide no size: the geometry under
  // a page is the geometry of the tabs behind it.
  it('a page decides no size: the geometry is the one of the tabs behind it', () => {
    for (const page of [{ kind: 'projects' }, { kind: 'customize', view: 'mine', show: 'plugins' }, { kind: 'library' }] as const) {
      resetPanelStores();
      useLayout.setState({ ...showing(mainShowing(A)) });
      const state = useLayout.getState();
      for (const tool of ['background', 'browser']) {
        const id = `${tool}:aaaaaaaa`;
        const withSurface = { ...state, panelBySession: new Map([[A, { tabs: [ref(id)], activeTabId: id }]]) };
        for (const width of [1280, 900]) expect(shellGeometryOf({ ...withSurface, destination: page }, width)).toEqual(shellGeometryOf(withSurface, width));
      }
    }
  });
  it('honors a resized narrow surface up to the main floor and restores its remembered width when room returns', () => {
    const resized = { wide: null, narrow: 640 };
    expect(shellGeometry(regions, 1440, true, false, resized).panel).toBe(640);
    expect(shellGeometry(regions, 900, true, false, resized).panel).toBe(540);
    expect(shellGeometry(regions, 1440, true, false, resized).panel).toBe(640);
    expect(shellGeometry(regions, 1440, true, false, AUTO).panel).toBe(360);
  });
  // UX wave U8b (A5, X-165): two remembered widths, each automatic until dragged; regions.panel.width is build F's.
  it('opens a narrow tool at 360 and Review at 60 % of the room with nothing stored, whatever regions.panel.width says', () => {
    for (const width of [380, 512]) {
      const f = { ...regions, panel: { ...regions.panel, width } };
      expect(shellGeometry(f, 1440, true, false, AUTO).panel).toBe(360);
      expect(shellGeometry(f, 1440, true, true, AUTO).panel).toBe(720);
    }
  });
  it('a stored narrow width leaves the wide one automatic, and the reverse', () => {
    expect(shellGeometry(regions, 1440, true, true, { wide: null, narrow: 300 }).panel).toBe(720);
    expect(shellGeometry(regions, 1440, true, false, { wide: null, narrow: 300 }).panel).toBe(300);
    expect(shellGeometry(regions, 1440, true, false, { wide: 500, narrow: null }).panel).toBe(360);
    expect(shellGeometry(regions, 1440, true, true, { wide: 500, narrow: null }).panel).toBe(500);
    // a pull request in view asks for more, until the person sets the width
    const pull = narrowAutomatic([{ id: 'pull-request:a', toolId: 'pull-request', pinned: false }]);
    expect([shellGeometry(regions, 1440, true, false, AUTO, pull).panel, shellGeometry(regions, 1440, true, false, { wide: null, narrow: 300 }, pull).panel]).toEqual([520, 300]);
    expect(shellGeometry(regions, 1440, true, false, { wide: null, narrow: 380 }).panel).toBe(380); // 380 is no longer automatic
  });
  it('temporarily yields the sidebar at 900, restoring the same width when the surface closes', () => {
    expect(shellGeometry(regions, 900, true, true, AUTO)).toMatchObject({ sidebar: 0, sidebarAside: true, sheet: false });
    expect(shellGeometry(regions, 900, false, false, AUTO)).toMatchObject({ sidebar: 240, sidebarAside: false });
    expect(regions.sidebar.collapsed).toBe(false);
  });
  it('turns the surface into a sheet below 700 rather than squeezing the main column', () => {
    expect(shellGeometry(regions, 600, true, true, AUTO)).toMatchObject({ sidebar: 0, sheet: true, columns: '0px minmax(0, 1fr) 0px' });
    expect(shellGeometry(regions, 700, true, false, AUTO).sheet).toBe(false);
    expect(shellGeometry(regions, 1100, true, false, AUTO).sidebarAside).toBe(false);
  });
  it('does not let stale maximize state reserve an empty column', () => {
    expect(shellGeometry({ ...regions, panel: { ...regions.panel, maximized: true } }, 1280, false, false, AUTO).mainHidden).toBe(false);
  });
});

// UX wave U8b (UC-9; its execution document, Interfaces §C.2): the card column's one predicate, a pure function of its facts.
describe('where a session’s cards are', () => {
  const base: CardsFacts = { speaks: true, tabsInView: 0, collapsed: false, room: 960, panel: 0, panes: 1, mainOnScreen: true, opened: false, folded: false };
  const beside: CardsFacts = { ...base, tabsInView: 1, room: 1200, panel: 1200 - CARD_COLUMN_WIDTH - CHAT_BESIDE_CARDS };

  it('a column of their own with no tab in view and room for it, else over the chat once the person opens them', () => {
    expect(cardsPlace(base)).toBe('column');
    expect(cardsPlace({ ...base, room: 959 })).toBeNull();
    expect(cardsPlace({ ...base, room: 400, opened: true })).toBe('over');
  });

  it('a tab never takes them away: a column beside it while the chat keeps 540 px, else a line over it', () => {
    expect(cardsPlace(beside)).toBe('column');
    expect(cardsPlace({ ...beside, panel: beside.panel + 1 })).toBe('line');
    expect(cardsPlace({ ...beside, panes: 2 }), 'a split: each pane is a chat').toBe('line');
    expect(cardsPlace({ ...beside, panes: 2, room: beside.room + CHAT_BESIDE_CARDS })).toBe('column');
    expect(cardsPlace({ ...beside, folded: true })).toBe('line');
    expect(cardsPlace({ ...beside, mainOnScreen: false })).toBe('line');
    expect(cardsPlace({ ...base, tabsInView: 2, room: 400, panel: 400, opened: true })).toBe('line');
  });

  it('a wide tab at 1440 px leaves the line', () => {
    const g = shellGeometry(regions, 1440, true, true, AUTO);
    expect(cardsPlace({ ...base, tabsInView: 1, room: 1440 - g.sidebar, panel: g.panel })).toBe('line');
  });

  it('are nowhere with the right side closed, or with no session they can speak of', () => {
    for (const facts of [base, beside, { ...beside, folded: true }]) {
      expect(cardsPlace({ ...facts, collapsed: true })).toBeNull();
      expect(cardsPlace({ ...facts, speaks: false })).toBeNull();
    }
  });
});
