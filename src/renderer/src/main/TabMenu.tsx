// A tab's context menu, the one both rows of a session's space have (session tabs, 2026-12-22): where the tab can go, for a
// guest its own session, whether a tool is shown in every session, and its close. Every move a drag makes is here, so the
// keyboard can make it (Shift+F10, or the menu key), and the keyboard stays on the tab that moved.
import { ContextMenu } from 'radix-ui';
import { useRef, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import type { Strip, TabRef } from '@shared/ipc/schema/layout';
import { requestCloseTab } from '../keymap/actions-runtime';
import { COPY } from '../panel/copy';
import { usePanelHost } from '../panel/host';
import type { SideGroupName } from '../panel/surface-model';
import { SPACE_COPY } from '../shell/copy';
import { moveTab, useRefusal } from '../shell/transfer';
import { useLayout } from '../stores/layout';
import { currentSet, paramsHoldFile } from '../stores/layout-model';
import { isOwnChat, shownKey } from '../stores/spaces';
import { RefusedMenuItem } from '../ui/refused-menu-item';

/** Shift+F10 opens a tab's menu at the tab, as it opens a surface icon's. */
export function openMenuOnShiftF10(event: KeyboardEvent<HTMLElement>): void {
  if (!event.shiftKey || event.key !== 'F10') return;
  event.preventDefault();
  const box = event.currentTarget.getBoundingClientRect();
  event.currentTarget.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left, clientY: box.bottom }));
}

interface Props {
  tab: TabRef;
  place: 'main' | 'side';
  pane?: 0 | 1; // of the main area
  regroup?: { to: SideGroupName; run(): void } | null; // the sidebar's other group, when the tab can go there
  children(trigger: (element: ReactElement) => ReactElement<{ 'aria-describedby'?: string }>): ReactNode;
}

export function TabMenu({ tab, place, pane = 0, regroup = null, children }: Props) {
  // A move takes the tab, and the keyboard with it: the menu's close then gives none back to where it stood.
  const moved = useRef(false);
  const session = useLayout((s) => s.shown);
  const own = useLayout((s) => isOwnChat(shownKey(s), tab));
  const canPin = usePanelHost((s) => tab.kind === 'tool' && (tab.pinned || s.tools.get(tab.toolId)?.pinnable === true));
  const holdsFile = useLayout((s) => paramsHoldFile(s.panelParams[tab.id]));
  const other = place === 'main' ? 'side' : 'main';
  const refusal = useRefusal(tab.id, other);
  const act = (run: () => void) => () => {
    moved.current = true;
    run();
  };
  return (
    <ContextMenu.Root modal={false}>
      {children((element) => <ContextMenu.Trigger asChild>{element}</ContextMenu.Trigger>)}
      <ContextMenu.Portal>
        <ContextMenu.Content
          data-tab-focus-owner={tab.id}
          onCloseAutoFocus={(event) => {
            if (moved.current) event.preventDefault();
            moved.current = false;
          }}
          className="z-50 min-w-48 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg"
        >
          <Item reason={refusal} onSelect={act(() => moveTab(tab.id, { place: other }, { focus: true }))}>{other === 'side' ? SPACE_COPY.toSide : SPACE_COPY.toMain}</Item>
          {place === 'main' && <Item onSelect={act(() => moveToOtherPane(tab.id, pane))}>Move to other pane</Item>}
          {regroup && <Item onSelect={act(regroup.run)}>{regroup.to === 'lower' ? COPY.moveBelow : COPY.moveAbove}</Item>}
          {tab.kind === 'session' && !own && <Item onSelect={act(() => useLayout.getState().openSession(tab.appSessionId))}>{SPACE_COPY.goTo}</Item>}
          {canPin && (
            <Item reason={holdsFile ? SPACE_COPY.holdsFile : null} onSelect={() => useLayout.getState().setPanelTabPinned(session, tab.id, !tab.pinned)}>
              {tab.pinned ? SPACE_COPY.onlyHere : SPACE_COPY.everywhere}
            </Item>
          )}
          {tab.kind !== 'tool' && tab.pinned && <Item onSelect={() => useLayout.getState().togglePinned(tab.id)}>{COPY.unpinTab}</Item>}
          <ContextMenu.Separator className="my-1 h-px bg-border" />
          <Item reason={own ? SPACE_COPY.chatStays : null} onSelect={() => void requestCloseTab(tab.id)}>{SPACE_COPY.close}</Item>
          {place === 'main' && <CloseMoreItems id={tab.id} pane={pane} />}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

const MENU_ITEM = 'flex h-7 cursor-default items-center rounded-sm px-2 outline-none select-none data-disabled:text-fg-faint aria-disabled:text-fg-faint data-highlighted:bg-bg-hover';

// The word cut (N94): an item greyed with a reason stays in the menu's keyboard, its reason its description and its note.
function Item({ children, onSelect, disabled = false, reason = null }: { children: string; onSelect(): void; disabled?: boolean; reason?: string | null }) {
  if (reason !== null) return <RefusedMenuItem kit={ContextMenu} label={children} reason={reason} className={MENU_ITEM} />;
  return (
    <ContextMenu.Item onSelect={onSelect} disabled={disabled} className={MENU_ITEM}>
      {children}
    </ContextMenu.Item>
  );
}

function moveToOtherPane(id: string, pane: 0 | 1): void {
  moveTab(id, { place: 'main', pane: pane === 0 ? 1 : 0 }, { focus: true });
}

// What "Close other tabs" and "Close tabs to the right" (U13a, A10) close, in order, each through its close guard: never a
// pinned tab, nor the session's own chat.
const closable = (tabs: readonly TabRef[], session: string | null): TabRef[] => tabs.filter((tab) => !tab.pinned && !(tab.kind === 'session' && tab.appSessionId === session));
const tabsOf = (main: Strip, pane: 0 | 1): TabRef[] => currentSet(main).panes[pane]?.tabs ?? [];
const othersOf = (main: Strip, id: string, pane: 0 | 1) => tabsOf(main, pane).filter((tab) => tab.id !== id);
const rightOf = (main: Strip, id: string, pane: 0 | 1) => {
  const tabs = tabsOf(main, pane);
  const at = tabs.findIndex((tab) => tab.id === id);
  return at === -1 ? [] : tabs.slice(at + 1);
};

// It stops once another session's space is shown: `requestCloseTab` closes in the space on screen, which may hold a tab of
// the same id.
async function closeAll(tabs: (main: Strip) => TabRef[]): Promise<void> {
  const { main, shown } = useLayout.getState();
  for (const tab of closable(tabs(main), shown)) {
    if (useLayout.getState().shown !== shown) return;
    await requestCloseTab(tab.id);
  }
}

function CloseMoreItems({ id, pane }: { id: string; pane: 0 | 1 }) {
  const noOthers = useLayout((s) => closable(othersOf(s.main, id, pane), s.shown).length === 0);
  const noneRight = useLayout((s) => closable(rightOf(s.main, id, pane), s.shown).length === 0);
  return (
    <>
      <Item disabled={noOthers} onSelect={() => void closeAll((main) => othersOf(main, id, pane))}>Close other tabs</Item>
      <Item disabled={noneRight} onSelect={() => void closeAll((main) => rightOf(main, id, pane))}>Close tabs to the right</Item>
    </>
  );
}
