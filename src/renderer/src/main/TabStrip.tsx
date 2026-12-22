// A pane's row of tabs (§5.2, D-13; residue *Tab strip*; session tabs, 2026-12-22): a custom `role="tablist"`,
// browser-like, holding the shown session's own tabs. One tab stop (the active tab); ArrowLeft and ArrowRight move focus
// along the strip, wrapping, Enter activates the focused tab and Delete closes it. A row too narrow for its names draws the
// tools behind the front one as their icons alone (`data-tight`), and then scrolls, the active tab kept in view. Drops: a
// tab of either place moves to the pointer's position, and a session's row opens its conversation there, both computed
// against the tabs' midpoints. Under a split the focused pane's strip carries an accent inset.
import { DropdownMenu } from 'radix-ui';
import type { TabRef } from '@shared/ipc/schema/layout';
import { waitingTone, WAITING_TONE_CLASS, type WaitingTone } from '../attention/derive';
import { ChevronDownIcon } from '../app/IconButton';
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type RefObject } from 'react';
import { requestCloseTab } from '../keymap/actions-runtime';
import { dragAccepted, dropOn } from '../shell/transfer'; // P4-B3
import { pageOpen, useLayout } from '../stores/layout';
import { currentSet } from '../stores/layout-model';
import { SPACE_COPY } from '../shell/copy';
import { AddTabMenu } from './AddTabMenu';
import { Tab } from './Tab';
import { TabMark, tabName, useTabLabel } from './tab-label';
import { GLYPH_BUTTON, NamedGlyph } from '../ui/glyph';

type Pane = 0 | 1;

// Where a drop at `clientX` lands: before the first tab whose midpoint lies right of it. `left` is where the insertion
// line goes, in the strip's own coordinates.
function dropPoint(strip: HTMLElement, clientX: number): { index: number; left: number } {
  const tabs = [...strip.querySelectorAll<HTMLElement>('[role="tab"]')];
  const index = tabs.findIndex((t) => {
    const rect = t.getBoundingClientRect();
    return clientX < rect.left + rect.width / 2;
  });
  if (index !== -1) return { index, left: tabs[index].offsetLeft };
  const last = tabs.at(-1);
  return { index: tabs.length, left: last ? last.offsetLeft + last.offsetWidth : 0 };
}

type WaitingBadge = { count: number; tone: WaitingTone };

// Watch just the waiting marks: a clipped title may still show its mark, and scrolling must
// neither measure the tabs again nor move the active tab back into view. One observer per pane.
function watchWaitingMarks(update: (badge: WaitingBadge) => void) {
  const marks = new Map<Element, { hidden: boolean; calm?: true }>();
  let observer: IntersectionObserver | null = null;
  const publish = () => {
    const hidden = [...marks.values()].filter((mark) => mark.hidden);
    update({ count: hidden.length, tone: waitingTone(hidden) });
  };
  return (mark: HTMLSpanElement, tone: WaitingTone) => {
    if (typeof IntersectionObserver === 'undefined') return;
    observer ??= new IntersectionObserver((entries, source) => {
      if (source !== observer) return;
      for (const entry of entries) {
        const tracked = marks.get(entry.target);
        if (tracked) tracked.hidden = entry.intersectionRatio < 0.5;
      }
      publish();
    }, { root: mark.closest('[role="tablist"]'), threshold: 0.5 });
    marks.set(mark, { hidden: false, calm: tone === 'calm' ? true : undefined });
    observer.observe(mark);
    return () => {
      const wasHidden = marks.get(mark)?.hidden;
      marks.delete(mark);
      observer?.unobserve(mark);
      if (marks.size === 0) {
        observer?.disconnect();
        observer = null;
      }
      if (wasHidden) publish();
    };
  };
}

export function TabStrip({ pane, split, idPrefix }: { pane: Pane; split: boolean; idPrefix: string }) {
  const state = useLayout((s) => currentSet(s.main).panes[pane]);
  const focused = useLayout((s) => currentSet(s.main).focusedPane === pane);
  const strip = useRef<HTMLDivElement>(null);
  useTightRow(strip, state?.tabs);
  // The insertion line's x while a drag hovers, and the outcome's label for a tab that comes from the other place (P4-B3, Z7).
  const [marker, setMarker] = useState<{ left: number; label: string | null; labelLeft: number } | null>(null);
  const activeTabId = state?.activeTabId;
  const [overflow, setOverflow] = useState(false);
  const [{ count, tone }, setBadge] = useState<WaitingBadge>({ count: 0, tone: 'warning' });
  const [watchWaiting] = useState(() => watchWaitingMarks((next) =>
    setBadge((now) => now.count === next.count && now.tone === next.tone ? now : next)));
  useEffect(() => {
    const element = strip.current;
    if (!element) return;
    const measure = () => {
      setOverflow(element.scrollWidth > element.clientWidth + 1);
      element.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    // A renamed title or a newly selected tab can change the fit without resizing the strip.
    element.querySelectorAll('[role="tab"]').forEach((tab) => observer?.observe(tab));
    return () => observer?.disconnect();
  }, [state?.tabs]);

  // Keep the active tab in view.
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeTabId]);

  // UX wave U7b (the branch review): a page widens the title bar across an open side column, which clamps this hidden
  // strip's offset; Back gives the strip the offset it had when the page opened. It is read in the store's write that
  // opens the page, before the wider strip is drawn, and given back before what keeps the tab in front in view runs.
  const page = useLayout(pageOpen);
  const offsetAtPage = useRef<number | null>(null);
  useEffect(() => useLayout.subscribe((now, before) => {
    if (pageOpen(now) && !pageOpen(before)) offsetAtPage.current = strip.current?.scrollLeft ?? null;
  }), []);
  useLayoutEffect(() => {
    if (page || offsetAtPage.current === null) return;
    if (strip.current) strip.current.scrollLeft = offsetAtPage.current;
    offsetAtPage.current = null;
  }, [page]);

  if (!state) return null;
  const tabs = state.tabs;

  const onTabKeyDown = (index: number) => (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const tab = tabs[index];
    const focusAt = (i: number) => strip.current?.querySelectorAll<HTMLElement>('[role="tab"]')[(i + tabs.length) % tabs.length]?.focus();
    switch (event.key) {
      case 'ArrowRight':
        focusAt(index + 1);
        break;
      case 'ArrowLeft':
        focusAt(index - 1);
        break;
      case 'Enter':
        useLayout.getState().activateTab(tab.id);
        break;
      case 'Delete':
      case 'Backspace':
        // Every close path shares the guard and focus handoff in requestCloseTab.
        void requestCloseTab(tab.id);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!dragAccepted('main')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const { left } = dropPoint(event.currentTarget, event.clientX);
    const across = useLayout.getState().dragging?.source !== 'main';
    setMarker({ left, label: across ? SPACE_COPY.mainSpace : null, labelLeft: left - event.currentTarget.scrollLeft });
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    setMarker(null);
    if (!dragAccepted('main')) return;
    event.preventDefault();
    const { index } = dropPoint(event.currentTarget, event.clientX);
    dropOn(event, { place: 'main', pane, index });
  };

  const label = split ? (pane === 0 ? 'Left pane tabs' : 'Right pane tabs') : 'Main space tabs';
  const stop = tabs.some((t) => t.id === state.activeTabId) ? state.activeTabId : tabs[0]?.id;

  return (
    <div className="relative flex h-full min-w-0 items-stretch pl-1 [-webkit-app-region:no-drag]">
      <div
        ref={strip}
        role="tablist"
        aria-label={label}
        aria-orientation="horizontal"
        data-focused={split && focused ? 'true' : undefined}
        onDragOver={onDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setMarker(null);
        }}
        onDrop={onDrop}
        className="group/strip relative flex min-w-0 flex-1 items-stretch overflow-x-auto [scrollbar-width:none]"
      >
        {tabs.map((tab, index) => (
          <Tab
            key={tab.id}
            tab={tab}
            pane={pane}
            domId={`${idPrefix}-tab-${index}`}
            active={tab.id === state.activeTabId}
            watchWaiting={overflow ? watchWaiting : undefined}
            stop={tab.id === stop}
            onKeyDown={onTabKeyDown(index)}
          />
        ))}
        {marker !== null && (
          <span aria-hidden className="pointer-events-none absolute inset-y-1 w-0.5 -translate-x-1/2 bg-accent" style={{ left: marker.left }} />
        )}
      </div>
      {/* P4-B3 (Z7): the outcome, beside the line; outside the scrolling list, so it never clips or scrolls it. */}
      {marker?.label && (
        <span className="pointer-events-none absolute top-1/2 z-20 ml-1.5 -translate-y-1/2 rounded-sm border border-border-strong bg-bg-overlay px-1.5 py-0.5 text-ui-sm whitespace-nowrap text-fg shadow-float" style={{ left: marker.labelLeft }}>
          {marker.label}
        </span>
      )}
      {overflow && <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <NamedGlyph label="All tabs" detail={count ? `${count} tab${count === 1 ? '' : 's'} waiting offscreen` : null} className={`${GLYPH_BUTTON} relative self-center`}>
            <ChevronDownIcon className={count ? 'absolute top-0.5 size-3.5' : 'size-4'} />
            {count > 0 && (
              <span aria-hidden className={`absolute bottom-0 text-ui-sm leading-4 font-medium tabular-nums ${WAITING_TONE_CLASS[tone]}`}>
                {count > 99 ? '99+' : count}
              </span>
            )}
          </NamedGlyph>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={4} className="z-50 max-h-80 min-w-48 max-w-96 overflow-y-auto rounded-md border border-border-strong bg-bg-overlay p-1 text-fg shadow-float">
          <DropdownMenu.RadioGroup value={activeTabId ?? ''} onValueChange={(id) => { useLayout.getState().focusPane(pane); useLayout.getState().activateTab(id); }}>
            {tabs.map((tab) => <OverflowTab key={tab.id} tab={tab} />)}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content></DropdownMenu.Portal>
      </DropdownMenu.Root>}
      <AddTabMenu place="main" pane={pane} />
      {/* The focused pane's mark under a split, drawn over the tabs rather than under their backgrounds. */}
      {split && focused && <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 bg-accent" />}
    </div>
  );
}

// A row whose names do not all fit is `data-tight`, which draws the tools behind the front one as their icons alone (`Tab`).
// Whether they fit is asked of the row with every name drawn, in one go before paint, so the answer never depends on the
// last one.
function useTightRow(strip: RefObject<HTMLDivElement | null>, tabs: readonly TabRef[] | undefined): void {
  useLayoutEffect(() => {
    const element = strip.current;
    if (!element) return;
    const measure = () => {
      element.removeAttribute('data-tight');
      const names = [...element.querySelectorAll<HTMLElement>('[data-tab-title]')];
      const last = element.querySelector<HTMLElement>('[role="tab"]:last-of-type');
      // a name longer than any tab is drawn is cut in a row with room as well
      const full = last === null || last.offsetLeft + last.offsetWidth >= element.clientWidth - 1;
      const cut = element.scrollWidth > element.clientWidth + 1 || (full && names.some((name) => name.scrollWidth > name.clientWidth + 1));
      if (cut) element.setAttribute('data-tight', 'true');
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    // a name that changes (a session's title, a page's) changes what fits with the row as wide as it was
    const renamed = new MutationObserver(measure);
    renamed.observe(element, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      renamed.disconnect();
    };
  }, [strip, tabs]);
}

// A line of the All tabs menu: the tab's full name.
function OverflowTab({ tab }: { tab: TabRef }) {
  const label = useTabLabel(tab);
  const name = tabName(label);
  return <DropdownMenu.RadioItem value={tab.id} textValue={name} aria-label={name} aria-description={label.glyph?.label} className="flex min-h-8 items-center gap-2 rounded-sm px-2 py-1 text-ui outline-none data-highlighted:bg-bg-hover data-[state=checked]:bg-bg-active">
    <span aria-hidden className="flex w-4 shrink-0 items-center justify-center">
      <TabMark label={label} />
    </span>
    <span className="min-w-0 wrap-anywhere">{label.title}{label.secondary && <small className="ml-2 text-ui-sm text-fg-muted">{label.secondary}</small>}</span>
  </DropdownMenu.RadioItem>;
}
