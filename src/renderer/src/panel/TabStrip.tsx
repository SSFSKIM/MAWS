// A group's row of tabs in the right sidebar (C8a execution document, M1; UX wave U8b; session tabs, 2026-12-22): the
// space's side tabs in their order (the ones shown in every session first), of any kind, and "+". One row that never
// wraps; each tab is `mark · title · suffix`, at most 192 px, with its pin and close glyphs revealed on hover, focus and
// selection (Codex §3). One strip per group, with the region's controls at the first one's end (`trailing`); while its tabs
// do not fit, the tabs not in view stand as their icons alone, the rightmost first, then the tab in view is cut down to
// 72 px, and only then does the row scroll (`fitTabs`, the owner's "Shrink to icons" of 2026-11-12). A tab drags along its
// row, into the other group and into the main area, and its menu (`main/TabMenu.tsx`, the one both rows have) offers the
// same; it opens on a right click and on Shift+F10.
// UX wave U6b-1 (Decisions 6 and 16): a tab of Files that holds a file is titled by the file's name, in italics while it is
// the session's preview tab (`data-preview`), which a double-click on it keeps; it has no pin glyph, and the dot of unsaved
// edits (`data-dirty`). The selected tab is kept in view.
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { PanelTabRef } from '@shared/ipc/schema/layout';
import { toMain } from '@shared/layout/spaces';
import { CloseIcon, PinIcon } from '../app/IconButton';
import { requestCloseTab } from '../keymap/actions-runtime';
import { AddTabMenu } from '../main/AddTabMenu';
import { DirtyMark, TabMark, tabName, useTabLabel } from '../main/tab-label';
import { openMenuOnShiftF10, TabMenu } from '../main/TabMenu';
import { DropOverlay } from '../shell/DropOverlay'; // UX wave U6b-1 (M4)
import { SPACE_COPY } from '../shell/copy';
import { beginDrag, dragAccepted, draggedAcross, dropOn, endDragFrom } from '../shell/transfer';
import { useLayout } from '../stores/layout';
import { paramsHoldFile } from '../stores/layout-model';
import { isOwnChat, shownKey } from '../stores/spaces';
import { keep } from '../tools/code/files/tabs'; // UX wave U6b-1
import { personsOpenBeside } from '../tools/code/open-file'; // UX wave U6e (decision 19): a person's click on a file's tab, or its move, is the person's open
import { Tip } from '../ui/tip';
import { COPY } from './copy';
import { panelHost, togglePinned, usePanelHost } from './host';
import { groupOf, sideGroups, type SideGroupName } from './surface-model';

interface TabStripProps {
  appSessionId: AppSessionId | null;
  group: SideGroupName; // the group the strip heads
  tabs: PanelTabRef[]; // the group's tabs, in strip order
  activeTabId: string | null; // the group's tab in view
  bodyId: string;
  trailing?: ReactNode; // after "+": the region's controls on the column's first strip
}

export function TabStrip({ appSessionId, group, tabs, activeTabId, bodyId, trailing }: TabStripProps) {
  const list = useRef<HTMLDivElement>(null);
  const fit = useTabFit(list, tabs, activeTabId, group);
  const split = useLayout((s) => sideGroups(s, appSessionId).lower !== null);
  // Where a tab's menu offers to move it (M3, decision 1): below from the upper group once there is something to split or
  // a group to join, above from the lower group.
  const moveTo: SideGroupName | null = group === 'lower' ? 'upper' : split || tabs.length > 1 ? 'lower' : null;
  // The tab comes into view in the other group's strip, where it mounts again; the keyboard goes to its button there, that
  // strip's Tab stop (the branch review's finding 4: the strip decides where the keyboard lands after its own act). Answers
  // the group the tab ended up in: not the one asked for when the move was refused, or when it emptied the upper group,
  // which joins both groups into the upper one (`groupsAfterMove`); then the hand-off is dropped and the tab keeps the
  // keyboard in this strip.
  const move = (tabId: string, to: SideGroupName): SideGroupName | null => {
    handKeyboardTo(tabId, to);
    const landed = moveBetweenGroups(appSessionId, tabId, to);
    if (landed !== to) takesKeyboard(tabId, to);
    return landed;
  };
  // Arrow keys move focus along the tabs (the WAI-ARIA tabs pattern, manual activation).
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at === -1) return;
    event.preventDefault();
    buttons[(at + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length].focus();
  };

  const drop = useRowDrop(list, group);
  const select = (tab: PanelTabRef) => {
    if (tab.tab === undefined) panelHost.selectTab(tab.id);
    else useLayout.getState().activateTab(tab.id);
    personsOpenBeside(tab.id);
  };
  return (
    <div data-side-strip {...drop.handlers} className={`relative flex min-w-0 shrink-0 items-center gap-1 border-b border-border px-1.5 ${group === 'lower' ? 'h-9' : 'h-(--toolbar-h)'}`}>
      <div ref={list} role="tablist" aria-label={group === 'lower' ? 'Right sidebar tabs, below' : 'Right sidebar tabs'} onKeyDown={onKeyDown} className="relative flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
        {tabs.map((tab) => {
          const selected = tab.id === activeTabId;
          const shape: TabShape = fit.icons.has(tab.id) ? 'icon' : selected && fit.shownMax !== null ? 'cut' : 'whole';
          return <Tab key={tab.id} tab={tab} group={group} selected={selected} shape={shape} maxWidth={shape === 'cut' ? fit.shownMax : null} canPin={appSessionId !== null} bodyId={bodyId} onSelect={() => select(tab)} moveTo={moveTo} onMove={(to) => move(tab.id, to)} />;
        })}
        {drop.marker !== null && <span aria-hidden data-drop-marker className="pointer-events-none absolute inset-y-1 w-0.5 -translate-x-1/2 bg-accent" style={{ left: drop.marker }} />}
      </div>
      {drop.marker !== null && drop.across && (
        <span className="pointer-events-none absolute top-1/2 left-2 z-20 -translate-y-1/2 rounded-sm border border-border-strong bg-bg-overlay px-1.5 py-0.5 text-ui-sm whitespace-nowrap text-fg shadow-float" style={{ left: drop.marker + 12 }}>
          {SPACE_COPY.rightSidebar}
        </span>
      )}
      <AddTabMenu place="side" group={group} />
      {trailing}
    </div>
  );
}

// ---- a tab dropped on the row ----------------------------------------------------------------------------------------------

// A side tab into the other group, by the drag or the menu, answering the group it ended in (`moveSurfaceTab` refuses a
// group's only tab when it would make the second group; a tab no list holds any more moves nothing). A tab whose move was
// made is kept (Decision 6; the fifth finding: the menu's move as the drag's), wherever it lands: the upper group's only
// tab moved below joins both groups into the upper one.
function moveBetweenGroups(appSessionId: AppSessionId | null, tabId: string, to: SideGroupName): SideGroupName | null {
  const before = useLayout.getState();
  before.moveSurfaceTab(appSessionId, tabId, to);
  if (useLayout.getState() !== before) {
    keep(tabId); // a refused move sets nothing
    personsOpenBeside(tabId); // U6e (decision 19): the person's move, so the agent's mark goes, from a kept tab too
  }
  return groupOf(sideGroups(useLayout.getState(), appSessionId), tabId);
}

// Where a drop at `clientX` lands in a row: before the first tab whose midpoint lies right of it. `left`: the insertion
// line's place, in the row's own coordinates.
function dropPoint(row: HTMLElement, clientX: number): { index: number; left: number } {
  const tabs = [...row.querySelectorAll<HTMLElement>(':scope > [data-tab-id]')];
  const index = tabs.findIndex((tab) => {
    const box = tab.getBoundingClientRect();
    return clientX < box.left + box.width / 2;
  });
  if (index !== -1) return { index, left: tabs[index].offsetLeft };
  const last = tabs.at(-1);
  return { index: tabs.length, left: last ? last.offsetLeft + last.offsetWidth : 0 };
}

// The line shows while a drag the row takes is over it; it goes with that drag, by whichever path the drag ends (a drop
// elsewhere, its source removed), and a later drag does not find it on.
function useRowDrop(list: RefObject<HTMLDivElement | null>, group: SideGroupName) {
  const [marker, setMarker] = useState<number | null>(null);
  const dragging = useLayout((state) => state.dragging);
  if (marker !== null && dragging === null) setMarker(null);
  const accept = (event: DragEvent) => {
    if (list.current === null || !dragAccepted('side')) return false;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setMarker(dropPoint(list.current, event.clientX).left);
    return true;
  };
  const handlers = {
    onDragEnter: (event: DragEvent) => void accept(event),
    onDragOver: (event: DragEvent) => void accept(event),
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setMarker(null);
    },
    onDrop: (event: DragEvent) => {
      setMarker(null);
      if (list.current === null || !dragAccepted('side')) return;
      event.preventDefault();
      dropOn(event, { place: 'side', group, index: dropPoint(list.current, event.clientX).index });
    },
  };
  return { marker: dragging === null ? null : marker, across: dragging?.source !== 'side', handlers };
}

// The lower part of a column with one group, a target while one of its tabs drags and the group has another to keep;
// the drop makes the second group with that tab (U8's "a drag of the tab onto the lower part of the column").
export function LowerGroupDrop({ appSessionId }: { appSessionId: AppSessionId | null }) {
  const tabId = useLayout((s) => {
    const groups = sideGroups(s, appSessionId);
    if (groups.lower !== null || groups.upper.tabs.length < 2) return null;
    return draggedAcross(appSessionId, 'lower', s);
  });
  if (tabId === null) return null;
  return (
    <div data-side-lower-drop className="absolute inset-x-0 bottom-0 z-20 h-1/2">
      <DropOverlay accepts label={COPY.moveBelow} onDrop={() => void moveBetweenGroups(appSessionId, tabId, 'lower')} />
    </div>
  );
}

// ---- the selected tab kept in view (UX wave U6b-1, M4) ---------------------------------------------------------------------

// The strip scrolls by the least that shows the whole tab; nothing else scrolls (no ancestor, no window).
function revealTab(tab: HTMLElement | null): void {
  const strip = tab?.parentElement;
  if (!tab || !strip) return;
  const box = strip.getBoundingClientRect();
  const at = tab.getBoundingClientRect();
  if (at.left < box.left) strip.scrollLeft -= box.left - at.left;
  else if (at.right > box.right) strip.scrollLeft += Math.min(at.right - box.right, at.left - box.left);
}

// ---- where the keyboard goes after a strip's own act (UX wave U8b; the branch review's findings 4 and 5) -----------------

// A tab whose button takes the keyboard the next time it is drawn in `group`'s strip: after a move, in the strip it lands
// in; after a fold to its icon, which takes away the glyph that held the keyboard, in its own.
let keyboardFor: { tabId: string; group: SideGroupName } | null = null;
function handKeyboardTo(tabId: string, group: SideGroupName): void {
  keyboardFor = { tabId, group };
}
function takesKeyboard(tabId: string, group: SideGroupName): boolean {
  if (keyboardFor?.tabId !== tabId || keyboardFor.group !== group) return false;
  keyboardFor = null;
  return true;
}

// ---- a strip too narrow for its tabs (UX wave U8b, M2, decision 5) ------------------------------------------------------

export const ICON_TAB_PX = 28; // a tab drawn as its icon alone
export const MIN_TAB_PX = 72; // the tab in view is never cut below this (the strip scrolls instead)
const TAB_GAP_PX = 2; // the tablist's gap-0.5

export interface TabFit { icons: ReadonlySet<string>; shownMax: number | null }
const WHOLE: TabFit = { icons: new Set(), shownMax: null };

// What fits in `room` px of tabs whose whole widths are given in strip order: the tabs not in view become icons, the
// rightmost first, until the row fits; with all of them icons, the tab in view is cut to what is left, down to
// MIN_TAB_PX, below which the row scrolls.
export function fitTabs(room: number, tabs: readonly { id: string; whole: number }[], shownId: string | null): TabFit {
  let total = tabs.reduce((sum, tab) => sum + tab.whole, 0) + TAB_GAP_PX * Math.max(0, tabs.length - 1);
  if (total <= room) return WHOLE;
  const icons = new Set<string>();
  for (const tab of [...tabs].reverse()) {
    if (total <= room) break;
    if (tab.id === shownId || tab.whole <= ICON_TAB_PX) continue;
    icons.add(tab.id);
    total -= tab.whole - ICON_TAB_PX;
  }
  const shown = tabs.find((tab) => tab.id === shownId);
  if (total <= room || shown === undefined) return { icons, shownMax: null };
  return { icons, shownMax: Math.max(MIN_TAB_PX, Math.floor(shown.whole - (total - room))) };
}

const sameFit = (a: TabFit, b: TabFit) => a.shownMax === b.shownMax && a.icons.size === b.icons.size && [...a.icons].every((id) => b.icons.has(id));

// The strip's fit, followed through resizes of the row and of its tabs. A tab's whole width is read while it is drawn
// whole and kept for when it is not; a tab not measured yet is drawn whole first. A row not laid out (0 px) fits all.
function useTabFit(list: RefObject<HTMLDivElement | null>, tabs: readonly PanelTabRef[], shownId: string | null, group: SideGroupName): TabFit {
  const [fit, setFit] = useState<TabFit>(WHOLE);
  const whole = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const measure = () => {
      for (const node of element.querySelectorAll<HTMLElement>('[data-tab-id]')) {
        if (node.dataset.tabShape === 'whole') whole.current.set(node.dataset.tabId!, node.offsetWidth);
      }
      const room = element.clientWidth;
      const next = room === 0 ? WHOLE : fitTabs(room, tabs.map((tab) => ({ id: tab.id, whole: whole.current.get(tab.id) ?? MIN_TAB_PX })), shownId);
      // A tab that folds now while one of its glyphs holds the keyboard hands it to the tab's own button.
      const glyph = document.activeElement instanceof HTMLElement && document.activeElement.getAttribute('role') !== 'tab' ? document.activeElement : null;
      const holder = glyph && element.contains(glyph) ? glyph.closest<HTMLElement>('[data-tab-id]') : null;
      if (holder && holder.dataset.tabShape !== 'icon' && next.icons.has(holder.dataset.tabId!)) handKeyboardTo(holder.dataset.tabId!, group);
      setFit((previous) => (sameFit(previous, next) ? previous : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const node of element.children) observer.observe(node);
    return () => observer.disconnect();
  }, [list, tabs, shownId, fit, group]);
  return fit;
}

type TabShape = 'whole' | 'icon' | 'cut';

interface TabProps {
  tab: PanelTabRef;
  group: SideGroupName; // the group whose strip draws it
  selected: boolean;
  shape: TabShape;
  maxWidth: number | null;
  canPin: boolean;
  bodyId: string;
  onSelect(): void;
  moveTo: SideGroupName | null; // the group its menu offers to move it to
  onMove(to: SideGroupName): SideGroupName | null; // answers the group the tab ended up in
}

function Tab({ tab, group, selected, shape, maxWidth, canPin, bodyId, onSelect, moveTo, onMove }: TabProps) {
  const ref = toMain(tab);
  const label = useTabLabel(ref);
  const { title, secondary: suffix, path, preview = false, dirty = false } = label;
  const own = useLayout((s) => isOwnChat(shownKey(s), ref));
  const closing = usePanelHost((s) => s.closing.has(tab.id));
  const tool = usePanelHost((s) => (tab.tab === undefined ? (s.tools.get(tab.toolId)?.pinnable ?? true) : false));
  const pinnable = useLayout((s) => !paramsHoldFile(s.panelParams[tab.id])) && tool;
  const name = tabName(label);
  const iconOnly = shape === 'icon';
  const revealed = selected ? '' : 'hidden group-hover:inline-flex group-focus-within:inline-flex'; // unrevealed glyphs take no width
  // INV-5: a tab unmounting mid-drag ends its drag; UX wave U6b-1 (sequence 7): so does a file's tab given another file
  useEffect(() => () => endDragFrom('side', tab.id), [tab.id, path]);
  const button = useRef<HTMLButtonElement>(null);
  const outer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (takesKeyboard(tab.id, group)) button.current?.focus();
  });
  // UX wave U6b-1: in view when it becomes selected (by the host, a click, an opener), and again when its shape changes
  // under the selection (a tab drawn as its icon until now grows)
  useLayoutEffect(() => {
    if (selected) revealTab(outer.current);
  }, [selected, shape, maxWidth]);
  const element = (
    <div
      ref={outer}
      data-tab-id={tab.id}
      data-tab-shape={shape}
      data-preview={preview ? 'true' : undefined}
      data-dirty={dirty ? 'true' : undefined}
      draggable
      onDragStart={(event) => beginDrag(event, { source: 'side', tabId: tab.id })}
      onKeyDown={openMenuOnShiftF10}
      onAuxClick={(event) => event.button === 1 && void requestCloseTab(tab.id)}
      style={maxWidth === null ? undefined : { maxWidth }}
      className={`group flex h-7 shrink-0 items-center rounded-sm ${iconOnly ? 'w-7' : 'max-w-48 min-w-18'} ${selected ? 'bg-bg-active text-fg' : 'text-fg-muted hover:bg-bg-hover hover:text-fg'}`}
    >
      {/* UX wave U6e (decision 11): a file's tab has its full path as its tooltip and its description; a tab drawn as its
          icon alone has its name as its tooltip (ticket 815: a Tip the keyboard reaches, no longer a system title) */}
      <Tip content={path ?? (iconOnly || label.by !== undefined ? name : null)} description={path}>
        <button
          ref={button}
          type="button"
          role="tab"
          aria-selected={selected}
          aria-controls={selected ? bodyId : undefined}
          aria-label={iconOnly || label.by !== undefined || label.glyph ? name : undefined} // a conversation's state is no part of its name
          tabIndex={selected ? 0 : -1}
          onClick={onSelect}
          onFocus={() => revealTab(outer.current)} // the F6 stop and the arrows focus without scrolling
          onDoubleClick={preview ? () => keep(tab.id) : undefined}
          className={`flex h-full min-w-0 flex-1 items-center rounded-sm text-ui outline-focus focus-visible:outline-2 focus-visible:-outline-offset-2 ${iconOnly ? 'justify-center' : own ? 'gap-1.5 px-2' : 'gap-1.5 pr-1 pl-2'}`}
        >
          {iconOnly && label.short !== undefined ? <span aria-hidden className="font-medium">{label.short}</span> : label.glyph || label.file || label.icon ? <TabMark label={label} className="text-inherit" /> : iconOnly && <span aria-hidden>{title.slice(0, 1).toUpperCase()}</span>}
          {!iconOnly && (
            <span className={preview ? 'truncate italic' : 'truncate'}>
              {title}
              {suffix && <span className="text-fg-faint"> · {suffix}</span>}
            </span>
          )}
        </button>
      </Tip>
      {!iconOnly && dirty && <DirtyMark className="px-0.5" />}
      {!iconOnly && pinnable && (
        <GlyphButton
          label={tab.pinned ? COPY.unpin(title) : COPY.pin(title)}
          tip={tab.pinned ? COPY.unpinTip : COPY.pinTip}
          pressed={tab.pinned}
          disabled={!canPin}
          className={tab.pinned ? 'text-fg' : revealed}
          onClick={() => togglePinned(tab.id)}
        >
          <PinIcon className="size-3" />
        </GlyphButton>
      )}
      {!iconOnly && !own && (
        <GlyphButton label={COPY.close(title)} tip={COPY.closeTip} disabled={closing} className={revealed} onClick={() => void requestCloseTab(tab.id)}>
          <CloseIcon className="size-3" />
        </GlyphButton>
      )}
    </div>
  );
  // A move to the other group draws the tab again in its strip, which takes the keyboard, or leaves it in this one.
  const regroup = moveTo === null ? null : {
    to: moveTo,
    run: () => {
      if (onMove(moveTo) === group) button.current?.focus();
    },
  };
  return <TabMenu tab={ref} place="side" regroup={regroup}>{(trigger) => trigger(element)}</TabMenu>;
}

// The word cut (P11): the glyph's tooltip is its verb alone ("Pin", "Close"), a Tip the keyboard reaches; its accessible
// name keeps the tab's title ("Pin Terminal"), which the tooltip does not repeat as a description.
function GlyphButton(props: { label: string; tip: string; pressed?: boolean; disabled?: boolean; className: string; onClick(): void; children: ReactNode }) {
  return (
    <Tip content={props.tip}>
      <button
        type="button"
        aria-label={props.label}
        aria-describedby={undefined}
        aria-pressed={props.pressed}
        disabled={props.disabled}
        onClick={props.onClick}
        className={`inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-focus hover:bg-bg-hover hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:pointer-events-none disabled:text-fg-faint ${props.className}`}
      >
        {props.children}
      </button>
    </Tip>
  );
}
