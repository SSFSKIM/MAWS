// The slot component C8a registers into C5's `panelHost` slot (C8a execution document, M1). A tab appearing for the
// first time gets its instance here (`createState` with the shown session and, P4-B3, the params its tool persisted).
// UX wave U8b (M2 and M3; its execution document, Interfaces §B): the side column draws each group of
// `sideGroups`, one or two, one above the other: the group's strip, the tool's own header row only for a tab that
// registers one (X32), then the body of its one tab in view. Between two groups a bar shares the height (`groupSplit`).
// Nothing is drawn while the column is hidden for the scope (the cards show). Under the first group's strip stands the line
// that speaks for the session's cards where they have no room beside the tab (./CardsLine.tsx).
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { PanelTabRef } from '@shared/ipc/schema/layout';
import { useLayout } from '../stores/layout';
import { Resizer } from '../app/Resizer';
import { COPY } from './copy';
import { GROUP_BAR_PX, groupSplit } from './group-split';
import { spaceKeyOf, toMain, type SpaceKey } from '@shared/layout/spaces';
import { useTabLabel } from '../main/tab-label';
import { SideOutlet } from '../shell/tab-bodies';
import { DropOverlay } from '../shell/DropOverlay';
import { SPACE_COPY } from '../shell/copy';
import { dropOn, useCoverState } from '../shell/transfer';
import { shownGroups } from './shown-groups';
import { sideGroups, type SideGroupName } from './surface-model';
import { PanelHeader, StripControls } from './PanelHeader';
import { ensureShownInstances, usePanelHost } from './host';
import type { PanelHostProps } from './host-slot';
// Summary cards live over main; the panel never reserves a summary column.
import { LowerGroupDrop, TabStrip } from './TabStrip';
import { CardsLine } from './CardsLine';
import { useCardColumn } from '../app/shell-view';

export const PANEL_BODY_ID = 'panel-host-body';
const groupId = (name: SideGroupName) => `panel-host-group-${name}`;
// Before the column has a height (a first render, a test), a nominal one stands in.
const NOMINAL_HEIGHT_PX = 806;

export function PanelHost({ appSessionId, tabs }: PanelHostProps) {
  const tools = usePanelHost((s) => s.tools); // a tool that registers later than its tab appeared
  const layout = useLayout();
  const groups = sideGroups(layout, appSessionId);
  const drawn = shownGroups(layout, appSessionId);
  const stack = useRef<HTMLDivElement>(null);
  const height = useHeight(stack);
  const room = (height > 0 ? height : NOMINAL_HEIGHT_PX) - GROUP_BAR_PX;
  const split = drawn.length === 2 && groups.lower !== null ? groupSplit(room, groups.lower.share) : null;

  // Before paint: every shown tab of a registered tool gets its instance (a tool that registers later than the tab
  // appeared gets it here too, since `tools` changes).
  useLayoutEffect(() => {
    ensureShownInstances(tabs.filter((t) => t.tab === undefined), appSessionId);
  }, [appSessionId, tabs, tools]);

  const hide = () => useLayout.getState().hideSurfaces(appSessionId);
  const { session: spoken, place } = useCardColumn();
  return (
    <div ref={stack} className="flex h-full min-h-0 flex-col" data-surface-stack>
      {drawn.flatMap(({ name, tabs: strip, shown }, index) => {
        const bodyId = `${PANEL_BODY_ID}-${name}`;
        const below = split !== null && index === 1;
        return [
          ...(below ? [
            <Resizer
              key="bar"
              label={COPY.resizeGroups}
              controls={groupId('lower')}
              orientation="horizontal"
              value={split.lower}
              min={split.min}
              max={split.max}
              defaultValue={Math.round(room / 2)}
              grow={-1}
              percentOf={room}
              onChange={(px) => useLayout.getState().setGroupShare(appSessionId, px / room)}
              onReset={() => useLayout.getState().setGroupShare(appSessionId, 0.5)}
              // Leave the inner half of PanelRegion’s width handle draggable at the junction.
              className="ml-0.75 shrink-0"
            />,
          ] : []),
          <Group
            key={name}
            name={name}
            shown={shown}
            bodyId={bodyId}
            space={spaceKeyOf(appSessionId)}
            style={below ? { height: split.lower } : undefined}
            className={`flex min-h-0 min-w-0 flex-col overflow-hidden bg-bg-raised ${below ? 'shrink-0 border-t border-border' : 'flex-1'}`}
          >
            <TabStrip appSessionId={appSessionId} group={name} tabs={strip} activeTabId={shown.id} bodyId={bodyId} trailing={<StripControls tab={shown} hide={index === 0 ? hide : undefined} />} />
            {index === 0 && place === 'line' && spoken !== null && <CardsLine key={spoken} session={spoken} />}
          </Group>,
        ];
      })}
      {drawn.length === 1 && <LowerGroupDrop appSessionId={appSessionId} />}{/* UX wave U6b-1 (M4): while a side tab drags */}
    </div>
  );
}

interface GroupProps { name: SideGroupName; shown: PanelTabRef; bodyId: string; space: SpaceKey; style?: CSSProperties; className: string; children: ReactNode }

// One group: its row of tabs (`children`), the header of the tool in view, and its body, which is one drop target while a tab
// of the main area or a session is dragged (the row takes a drop at a spot).
function Group({ name, shown, bodyId, space, style, className, children }: GroupProps) {
  const { title } = useTabLabel(toMain(shown));
  const cover = useCoverState('side');
  // A press or the keyboard in the group's row or header makes it the one in use; its body says so itself (`TabBodies`).
  const use = () => useLayout.getState().focusPlace('side', name);
  return (
    <section id={groupId(name)} data-side-group={name} aria-label={title} onPointerDownCapture={use} onFocusCapture={use} style={style} className={className}>
      {children}
      <div data-surface={shown.toolId} aria-label={title} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {shown.tab === undefined && <PanelHeader tab={shown} />}
        <div id={bodyId} role="tabpanel" aria-label={title} className="min-h-0 flex-1 overflow-auto wrap-anywhere">
          <SideOutlet space={space} tab={shown} />
        </div>
        {cover !== null && <DropOverlay data-side-drop-target={name} accepts={cover === 'accepted'} label={SPACE_COPY.rightSidebar} onDrop={(event) => dropOn(event, { place: 'side', group: name })} />}
      </div>
    </section>
  );
}

// The column's height, followed through its resizes (0 until the observer first reports it, which it does on observing).
function useHeight(element: RefObject<HTMLDivElement | null>): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const node = element.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => setHeight(Math.round(entries?.[0]?.contentRect.height ?? node.clientHeight)));
    observer.observe(node);
    return () => observer.disconnect();
  }, [element]);
  return height;
}
