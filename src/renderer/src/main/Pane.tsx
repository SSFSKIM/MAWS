// One pane of the main region (§5.2, D-8; residue *Split*): its tab strip over the active tab's content. A pointer
// press or focus anywhere inside makes it the focused pane, the target of ⌘1…9, ⌘\ and ⌃Tab. Only the active tab's
// content is mounted; a tab's content remounts when it becomes active again. With no tab open, the
// pane offers Fleet and a new session, once the saved layout has applied. P4-B3 (X38): while a panel
// tab is dragged, the pane's body is covered by a target that appends a record here as a main tab, the whole pane
// highlighted, and refuses (no drop cursor) what the transfer refuses.
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { spaceKeyOf } from '@shared/layout/spaces';
import { useChordHint } from '../app/IconButton';
import { NEW_CHAT, newChat, runAction, useActionEnabled, useSessionCreatorRegistered } from '../keymap/actions-runtime';
import { FLEET } from '../fleet-page/copy';
import { DropOverlay } from '../shell/DropOverlay'; // P4-B3 M4
import { TabOutlet } from '../shell/tab-bodies';
import { dropOn, useCoverState } from '../shell/transfer'; // P4-B3 M4
import { SPACE_COPY } from '../shell/copy';
import { useLayout } from '../stores/layout';
import { currentSet } from '../stores/layout-model';
import { Tip, UNAVAILABLE_LOOK, UnavailableButton } from '../ui/tip';
import { useChromeTabs } from './chrome-tabs';
import { paneDomId } from './pane-dom';
import { ToolHeader } from './TabBody';
import { TabStrip } from './TabStrip';

type PaneIndex = 0 | 1;
const HIDDEN = { visibility: 'hidden', overflow: 'hidden' } as const;

// `column` is the pane's column in the main region's grid (MainArea), where its strip and its content are placed.
// `collapsed` (P4-B3 M1): the pane's column is at 0 px while a divider drag has armed its float; the strip and content
// stay mounted but hidden, so a disarm in the same drag brings them back as they were. M6: the hidden content keeps the
// width it was last laid out at, overflowing its 0 px column over the other pane (the left pane from its start, the right
// from its end), so nothing in it reflows at no width: a transcript re-measured at 0 px scrolled to other rows, and the
// carry its float records named a row the reader never saw.
export function Pane({ index, split, column, collapsed = false }: { index: PaneIndex; split: boolean; column: number; collapsed?: boolean }) {
  const chrome = useChromeTabs((s) => s.panes[index]);
  const pane = useLayout((s) => currentSet(s.main).panes[index]);
  const hydrated = useLayout((s) => s.hydrated);
  const cover = useCoverState('main'); // P4-B3 (Z5): a panel record dragged here appends to this pane
  const space = useLayout((s) => spaceKeyOf(s.shown));
  const idPrefix = useId();
  const body = useRef<HTMLDivElement>(null); // P4-B3 M6
  const laidOut = useLaidOutWidth(body, collapsed); // P4-B3 M6
  if (!pane) return null;
  const activeIndex = pane.tabs.findIndex((t) => t.id === pane.activeTabId);
  const active = pane.tabs[activeIndex] ?? null;

  const focus = () => {
    const layout = useLayout.getState();
    if (currentSet(layout.main).focusedPane !== index || layout.focusedPlace !== 'main') layout.focusPane(index);
  };

  return (
    <section
      id={paneDomId(index)}
      aria-label={split ? (index === 0 ? 'Left pane' : 'Right pane') : 'Pane'}
      data-pane={index}
      onPointerDownCapture={focus}
      onFocusCapture={focus}
      className="contents"
    >
      {chrome ? createPortal(
        <div data-pane-strip data-chrome-pane={index} className="h-full min-w-0 flex-1" style={collapsed ? { display: 'none' } : undefined}>
          <TabStrip pane={index} split={split} idPrefix={idPrefix} />
        </div>, chrome
      ) : <div data-pane-strip className="h-(--toolbar-h) min-w-0" style={{ gridRow: 1, gridColumn: column, ...(collapsed ? HIDDEN : null) }}>
        <TabStrip pane={index} split={split} idPrefix={idPrefix} />
      </div>}
      <div
        ref={body}
        role="tabpanel"
        aria-labelledby={active ? `${idPrefix}-tab-${activeIndex}` : undefined}
        aria-label={active || !hydrated ? undefined : 'No open tabs'}
        aria-busy={active || hydrated ? undefined : true}
        className="relative min-h-0 min-w-0 overflow-hidden"
        style={{ gridRow: 3, gridColumn: column, ...(collapsed ? collapsedBody(index, laidOut) : null) }}
      >
        {/* Until the saved layout applies, an empty pane is only not yet restored: it draws nothing rather than "No open
            tabs" (a relaunch flashed it). A tab opened before then draws at once. */}
        {active ? (
          <div className="flex h-full min-h-0 flex-col">
            {active.kind === 'tool' && <ToolHeader tabId={active.id} paneIndex={index} />}
            <div className="min-h-0 flex-1"><TabOutlet space={space} tab={active} place={index} /></div>
          </div>
        ) : hydrated && <EmptyPane />}
        {cover !== null && !collapsed && (
          <DropOverlay data-pane-drop-target={index} accepts={cover === 'accepted'} label={SPACE_COPY.mainSpace} onDrop={(event) => dropOn(event, { place: 'main', pane: index, index: Number.MAX_SAFE_INTEGER })} />
        )}
      </div>
    </section>
  );
}

const TEXT_BUTTON =
  'rounded-sm border border-border-strong px-2.5 py-1 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 disabled:border-border disabled:text-fg-faint disabled:hover:bg-transparent';

// The word cut (W22, W23): an empty main area draws its two ways in, which say what to do (the pane's tabpanel is named "No
// open tabs" for a screen reader), and Fleet's chord waits in its tooltip, which focus reaches.
function EmptyPane() {
  const canCreate = useSessionCreatorRegistered();
  const canOpenFleet = useActionEnabled('tab.overview');
  const chord = useChordHint('tab.overview');
  return (
    <div data-empty-pane className="flex h-full flex-col items-center justify-center gap-3 text-ui text-fg-muted">
      <div className="flex gap-2">
        <Tip content={chord} description={chord}>
          <button type="button" disabled={!canOpenFleet} onClick={() => runAction('tab.overview')} className={TEXT_BUTTON}>
            {FLEET.name}
          </button>
        </Tip>
        <UnavailableButton reason={canCreate ? null : 'Not available here'}>
          <button type="button" onClick={() => void newChat()} className={`${TEXT_BUTTON} ${UNAVAILABLE_LOOK}`}>
            {NEW_CHAT}
          </button>
        </UnavailableButton>
      </div>
    </div>
  );
}

// P4-B3 M6: the body hidden in its 0 px column at the width it was last laid out at, from the column's start (the left
// pane) or its end (the right pane), so it overflows over the other pane, invisible and never hit.
function collapsedBody(index: PaneIndex, width: number | null): CSSProperties {
  return width === null ? HIDDEN : { ...HIDDEN, width, justifySelf: index === 0 ? 'start' : 'end' };
}

// The element's width while the pane is not collapsed, kept as the last one measured above 0 once it collapses.
function useLaidOutWidth(ref: RefObject<HTMLElement | null>, collapsed: boolean): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || collapsed || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, collapsed]);
  return width;
}
