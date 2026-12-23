// The region bounds (C5 execution document, M2; residue *Resizers*). Defaults are LAYOUT_DEFAULTS, which are the X7
// width tokens `--sidebar-w` and `--panel-w`; and what every reader of the regions shares.
import { useSyncExternalStore } from 'react';
import { LAYOUT_DEFAULTS, type LayoutRegions } from '@shared/ipc/schema/layout';

export const SIDEBAR_BOUNDS = { min: 200, max: 480, default: LAYOUT_DEFAULTS.regions.sidebar.width };
export const PANEL_BOUNDS = { min: 280, max: 640, default: LAYOUT_DEFAULTS.regions.panel.width };
export const COLLAPSE_THRESHOLD_PX = 40; // a drag this far past the minimum collapses the region
// P3-G (§D1.3): whether the panel stands in the main column's place, maximized or floating (the main region is at 0 px
// and inert then).
export const panelInMain = (regions: LayoutRegions): boolean => (regions.panel.maximized || regions.panel.floating) && !regions.panel.collapsed;

const onResize = (listener: () => void) => {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
};

// The window's width, following resizes.
export const useWindowWidth = (): number => useSyncExternalStore(onResize, () => window.innerWidth);
