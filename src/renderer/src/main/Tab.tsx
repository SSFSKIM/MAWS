// One tab of the main area's row (§5.2; mockup 01 `.tab`; residue *Tab strip*): its mark (a session's status glyph, a file's
// or a tool's icon), its name, and a close control revealed on hover and focus, which a session's own chat has not (session
// tabs, Binding 3). It is a `div role="tab"` rather than a button because it holds that inner button and native drag
// attributes. A middle-click closes it; its context menu is `TabMenu`, the one both rows have.
import { useCallback, useEffect, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import type { TabRef } from '@shared/ipc/schema/layout';
import { CloseIcon, PinIcon, useChordHint } from '../app/IconButton';
import type { WaitingTone } from '../attention/derive';
import { requestCloseTab } from '../keymap/actions-runtime';
import { COPY } from '../panel/copy';
import { beginDrag, endDragFrom } from '../shell/transfer';
import { useLayout } from '../stores/layout';
import { isOwnChat, shownKey } from '../stores/spaces';
import { keep } from '../tools/code/files/tabs';
import { personsOpenBeside } from '../tools/code/open-file';
import { useViewer } from '../tools/code/viewer/viewer-store';
import { AttentionSymbol } from '../ui/AttentionSymbol';
import { NamedGlyph } from '../ui/glyph';
import { Tip } from '../ui/tip';
import { DirtyMark, FileTitle, TabMark, tabName, useHolderMark, useSessionOffline, useTabLabel } from './tab-label';
import { openMenuOnShiftF10, TabMenu } from './TabMenu';

// What a pin on a tab says: a tool shown in every session; or a tab pinned before session tabs, which keeps its place in front.
const pinHint = (tab: TabRef): string => (tab.kind === 'tool' ? COPY.pinnedTip : COPY.pinnedFirst);

// Out of a tab behind the front one while its row is tight, when the tab is a tool's: its icon stands for it.
const WHILE_WIDE = 'group-data-tool/tab:group-data-tight/strip:hidden';

export interface TabProps {
  tab: TabRef;
  pane: 0 | 1;
  domId: string;
  active: boolean;
  watchWaiting?: (mark: HTMLSpanElement, tone: WaitingTone) => (() => void) | undefined;
  stop: boolean; // the strip's one tab stop
  onKeyDown(event: KeyboardEvent<HTMLDivElement>): void;
}

export function Tab({ tab, pane, domId, active, watchWaiting, stop, onKeyDown }: TabProps) {
  const label = useTabLabel(tab);
  const waiting = label.waiting;
  const trackMark = useCallback((mark: HTMLSpanElement | null) => {
    if (mark && waiting) return watchWaiting?.(mark, waiting);
  }, [watchWaiting, waiting]);
  const offline = useSessionOffline(tab); // P5 O6 M5 (T5): an offline machine's kept tab, its title in the disabled token
  const name = tabName(label);
  const closeChord = useChordHint('tab.close');
  const own = useLayout((s) => isOwnChat(shownKey(s), tab));
  const holderMark = useHolderMark(tab); // P5 O9
  // W10: pointing at the mark shows the tab's tip. The region is always mounted (`contents`: no box, so no gap while
  // empty), since the tip reads it once and the mark comes and goes with the bridge.
  const holderRegion = useRef<HTMLElement>(null);
  // Board ticket 815: what the pin means is the tab's tip too, on pointing at the pin (a file's tab: anywhere on it)
  const pinRegion = useRef<HTMLElement>(null);
  const lines = [holderMark?.title ?? label.path ?? null, tab.pinned ? pinHint(tab) : null].filter((line) => line !== null);
  const tip = lines.length > 0 ? lines.join(' · ') : null;
  const pointed = holderMark ? holderRegion : tab.pinned && label.path === undefined ? pinRegion : undefined;
  // Inactive tabs yield first. Keep a recognizable name beside the permanent marks and close target;
  // even the shortest file still has a stem. The selected tab instead takes its natural width up to
  // the visible strip (or the title cap), so opening Files scrolls neighbours away before cutting it.
  const minWidth = Math.max(26, 18 + (label.glyph || label.file || label.icon ? 5 : 0) + (tab.pinned ? 5 : 0) + (label.dirty ? 4 : 0) + (label.secondary ? 16 : 0) + (holderMark ? 5 : 0));

  // Behind the front one in a tight row a tool is its mark, or its two letters, with its pin and its dirty mark.
  const compact = 8 + (tab.pinned ? 4.5 : 0) + (label.dirty ? 3.5 : 0);

  const onAuxClick = (event: MouseEvent) => {
    if (event.button === 1) void requestCloseTab(tab.id);
  };
  // P4-B3 (INV-5): a tab unmounting mid-drag (moved, closed) ends the drag it started, whose dragend reaches no one.
  useEffect(() => () => endDragFrom('main', tab.id), [tab.id]);

  const element = (
    <div
      role="tab"
      id={domId}
      aria-selected={active}
      aria-label={name}
      tabIndex={stop ? 0 : -1}
      data-tab-id={tab.id}
      data-dirty={label.dirty ? 'true' : undefined} // E5
      draggable
      onDragStart={(event) => beginDrag(event, { source: 'main', tabId: tab.id })}
      onClick={() => {
        useLayout.getState().activateTab(tab.id);
        // UX wave U6e (decision 19): the person's click on a file's tab is the person's open of the file: the agent's mark goes
        if (tab.kind === 'file') useViewer.getState().revisit(tab.id, tab.appSessionId);
        if (tab.kind === 'tool') personsOpenBeside(tab.id);
      }}
      onMouseDown={(event) => event.button === 1 && event.preventDefault()} // no autoscroll on a middle press
      onAuxClick={onAuxClick}
      onDoubleClick={label.preview ? () => keep(tab.id) : undefined}
      onKeyDown={(event) => {
        openMenuOnShiftF10(event);
        if (!event.defaultPrevented) onKeyDown(event);
      }}
      data-tool={label.tool && !active ? 'true' : undefined} // its icon alone while the row is tight (`TabStrip`)
      data-preview={label.preview ? 'true' : undefined}
      style={{ '--tab-min': `calc(var(--spacing) * ${minWidth})`, '--tab-compact': `calc(var(--spacing) * ${compact})` } as CSSProperties}
      className={`group/tab relative min-w-(--tab-min) data-tool:group-data-tight/strip:min-w-(--tab-compact) my-1.5 flex cursor-default items-center gap-1.5 rounded-sm px-2 text-ui-sm whitespace-nowrap outline-focus select-none focus-visible:outline-2 focus-visible:-outline-offset-2 ${
        active ? 'max-w-[min(100%,18rem)] shrink-0 bg-bg-active font-medium text-fg' : 'max-w-60 shrink text-fg-muted hover:bg-bg-hover hover:text-fg'
      }`}
    >
      <TabMark label={label} markRef={trackMark} className={label.short === undefined ? '' : WHILE_WIDE} />
      {label.short !== undefined && <span aria-hidden className="hidden shrink-0 font-medium group-data-tool/tab:group-data-tight/strip:inline">{label.short}</span>}
      {/* E11 F2b (plan 2.5): a pin you can see, saying what it does */}
      {tab.pinned && (
        <span ref={pinRegion} aria-label="Pinned" role="img" className="inline-flex shrink-0 text-fg-muted">
          <PinIcon className="size-3" />
        </span>
      )}
      {label.dirty && <DirtyMark />}{/* E5 */}
      {/* UX wave U6e (decision 11): a file's tab has its full path as its tooltip, a `Tip` the keyboard reaches (the word
          cut's fix wave for M4); any other tab its name, the system's, on the words it repeats (board ticket 815: not on
          the tab, so the pin and the close glyph show their own tips and no other tooltip over them). */}
      <span title={label.path === undefined ? name : undefined} data-tab-title className={`${WHILE_WIDE} min-w-0 flex-1 truncate`}>
        {label.file ? <FileTitle name={label.title} className={`${offline ? 'text-fg-faint' : ''} ${label.preview ? 'italic' : ''}`} /> : <span className={offline ? 'text-fg-faint' : ''}>{label.title}</span>}
      </span>
      <span ref={holderRegion} className="contents">
        {holderMark && ( // P5 O9 (Q1); the word cut (W10): the glyph, its word its name, the holder's line the tab's tip
          <small data-holder-marker role="img" aria-label={holderMark.text} className="shrink-0 text-info">
            <AttentionSymbol char="⌁" />
          </small>
        )}
      </span>
      {label.secondary && <small className={`${WHILE_WIDE} max-w-24 shrink-0 truncate text-fg-muted`}>{label.secondary}</small>}
      {/* board ticket 815: the named glyph, its tooltip `Close tab · ⌘W`; out of the Tab order, as the strip's one stop is the tab */}
      {!own && <NamedGlyph
        tabIndex={-1}
        label={`Close ${label.title}`}
        tip="Close tab"
        shortcut={closeChord}
        onClick={(event) => {
          event.stopPropagation();
          void requestCloseTab(tab.id);
        }}
        className={`${WHILE_WIDE} -mr-1 inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-fg-muted hover:bg-bg-active hover:text-fg ${
          active ? '' : 'invisible group-hover/tab:visible group-focus-visible/tab:visible'
        }`}
      >
        <CloseIcon className="size-3.5" />
      </NamedGlyph>}
    </div>
  );

  return (
    <TabMenu tab={tab} place="main" pane={pane}>
      {/* W10 (fix round 1): the holder's line is the tab's tip and description, shown at once on the tab's own focus stop
          and after the delay on pointing at the mark. A file's tab: its full path, on pointing at the tab or its focus */}
      {(trigger) => (
        <Tip content={tip} description={tip} pointedWithin={pointed}>
          {trigger(element)}
        </Tip>
      )}
    </TabMenu>
  );
}
