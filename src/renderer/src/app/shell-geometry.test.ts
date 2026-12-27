import { describe, expect, it } from 'vitest';
import { LAYOUT_DEFAULTS } from '@shared/ipc/schema/layout';
import { CARD_COLUMN_WIDTH, cardsPlace, CHAT_BESIDE_CARDS, narrowAutomatic, shellGeometry, type CardsFacts } from './shell-geometry';

const regions = { ...LAYOUT_DEFAULTS.regions, sidebar: { ...LAYOUT_DEFAULTS.regions.sidebar, width: 240 } };
const AUTO = { wide: null, narrow: null }; // UX wave U8b: neither width dragged
describe('the optional surface geometry', () => {
  it('honors a resized narrow surface up to the main floor and restores its remembered width when room returns', () => {
    const resized = { wide: null, narrow: 640 };
    expect(shellGeometry(regions, 1440, true, false, resized).panel).toBe(640);
    expect(shellGeometry(regions, 900, true, false, resized).panel).toBe(540);
    expect(shellGeometry(regions, 1440, true, false, resized).panel).toBe(640);
    expect(shellGeometry(regions, 1440, true, false, AUTO).panel).toBe(360);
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
  it('temporarily yields the sidebar at 900, restoring the same width when the surface closes; one the person collapsed takes none', () => {
    expect(shellGeometry(regions, 900, true, true, AUTO)).toMatchObject({ sidebar: 0, sidebarAside: true, sheet: false });
    expect(shellGeometry(regions, 900, false, false, AUTO)).toMatchObject({ sidebar: 240, sidebarAside: false, panel: 0 });
    expect(shellGeometry({ ...regions, sidebar: { ...regions.sidebar, collapsed: true } }, 1440, false, false, AUTO)).toMatchObject({ sidebar: 0, sidebarAside: false });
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

  it('are nowhere with the right side closed, or with no session they can speak of', () => {
    for (const facts of [base, beside, { ...beside, folded: true }]) {
      expect(cardsPlace({ ...facts, collapsed: true })).toBeNull();
      expect(cardsPlace({ ...facts, speaks: false })).toBeNull();
    }
  });
});
