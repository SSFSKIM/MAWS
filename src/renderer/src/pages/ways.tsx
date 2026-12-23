// The ways a page goes into a tab, the same for every page: ⌘-click, a middle click and the context menu of its row in the
// sidebar, the control at the end of the title bar over the page itself, and its row in the ⌘K palette. (The "+" of a
// row of tabs and the surfaces' menu offer the tools themselves.) None is there while no session is in front.
import { ContextMenu } from 'radix-ui';
import { useRef, type MouseEvent, type ReactElement } from 'react';
import type { Destination } from '@shared/ipc/schema/layout';
import type { ActionId } from '@shared/keymap/actions';
import { registerAction } from '../keymap/actions-runtime';
import { openMenuOnShiftF10 } from '../main/TabMenu';
import { useLayout } from '../stores/layout';
import { useTaskBoard } from '../stores/task-board';
import { useOtherMacs } from '../task-board-app/other-macs';
import { NamedGlyph } from '../ui/glyph';
import { PanelIcon } from '../ui/icons';
import { PAGES } from './copy';
import { openPageTab, PAGE_KINDS, pageOffered } from './open';
import type { PageKind } from './place';

const useOffered = (): boolean => useLayout((s) => s.shown !== null);

/** A page's row in the sidebar: a press opens the page; ⌘-click and a middle click, as on a session's row, a tab. */
export const pageRowPress = (kind: PageKind, open: () => void) => ({
  onClick: (event: MouseEvent) => {
    if (!event.metaKey || !openPageTab(kind)) open();
  },
  onAuxClick: (event: MouseEvent) => {
    if (event.button === 1) openPageTab(kind);
  },
});

export function PageRowMenu({ kind, children }: { kind: PageKind; children: ReactElement }) {
  const offered = useOffered();
  const opened = useRef(false); // the tab has the keyboard then, and the row does not take it back
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild disabled={!offered} onKeyDown={offered ? openMenuOnShiftF10 : undefined}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          onCloseAutoFocus={(event) => {
            if (opened.current) event.preventDefault();
            opened.current = false;
          }}
          className="z-50 min-w-48 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg">
          <ContextMenu.Item onSelect={() => void (opened.current = openPageTab(kind))} className="flex h-7 cursor-default items-center rounded-sm px-2 outline-none select-none data-highlighted:bg-bg-hover">{PAGES.asTab}</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

/** The page in front as a tab: at what it shows, with its filters. */
export function PageAsTab({ destination }: { destination: Destination }) {
  if (!useOffered()) return null;
  return <NamedGlyph label={PAGES.asTab} onClick={() => openPageTab(destination.kind, { at: destination, like: 'page' })}><PanelIcon className="size-4" /></NamedGlyph>;
}

const actionOf = (kind: PageKind): ActionId => `page.${kind}`;

/** Keeps the palette's rows there while they can run. */
export function connectPageActions(): () => void {
  const on = new Map<PageKind, () => void>();
  const update = () => {
    const front = useLayout.getState().shown !== null;
    for (const kind of PAGE_KINDS) {
      const wanted = front && pageOffered(kind);
      if (wanted === on.has(kind)) continue;
      if (wanted) on.set(kind, registerAction(actionOf(kind), () => void openPageTab(kind)));
      else {
        on.get(kind)!();
        on.delete(kind);
      }
    }
  };
  const offs = [
    useLayout.subscribe((state, before) => state.shown !== before.shown && update()),
    useTaskBoard.subscribe((state, before) => state.state !== before.state && update()),
    useOtherMacs.subscribe((state, before) => (state.counts === null) !== (before.counts === null) && update()),
  ];
  update();
  return () => {
    for (const off of [...offs, ...on.values()]) off();
    on.clear();
  };
}
