// The context menu of the page's cards and rows, which is the sidebar's: one menu, for the element whose `data-menu` is
// under the pointer or holds the keyboard. A card's More button asks for the same one.
import { ContextMenu } from 'radix-ui';
import { useState, type MouseEvent, type ReactNode } from 'react';
import { menuTargetOf, SidebarMenuContent, type MenuTarget } from '../sidebar/menus';

export function PageMenu({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<MenuTarget | null>(null);
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild>
        <div
          className="flex min-h-0 flex-1 flex-col"
          onContextMenu={(event) => {
            const next = menuTargetOf(event.target as Element);
            if (next === null) event.preventDefault(); // nothing of the page's here: no menu
            else setTarget(next);
          }}
        >
          {children}
        </div>
      </ContextMenu.Trigger>
      <SidebarMenuContent target={target} />
    </ContextMenu.Root>
  );
}

/** Opens that menu from a button, under it. */
export function askForMenu(event: MouseEvent<HTMLButtonElement>): void {
  const { left, bottom } = event.currentTarget.getBoundingClientRect();
  event.stopPropagation();
  event.currentTarget.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: left, clientY: bottom + 4 }));
}
