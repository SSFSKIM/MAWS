// The right sidebar's place while it is closed (session tabs, 2026-12-22): a drag that may go there shows it at the main
// area's right edge, and a drop opens the sidebar with what was dropped.
import { useState } from 'react';
import { surfaceTabs } from '../panel/surface-model';
import { useLayout, type LayoutState } from '../stores/layout';
import { SPACE_COPY } from './copy';
import { dropOn, useDragAccepted } from './transfer';

export const SIDE_EDGE_PX = 180;

/** Whether the right sidebar shows nothing: closed, or with no tab in view. */
export const sideClosed = (state: LayoutState): boolean => state.regions.panel.collapsed || surfaceTabs(state, state.shown).length === 0;

export function SideDropEdge() {
  const closed = useLayout(sideClosed);
  const accepted = useDragAccepted('side');
  const [over, setOver] = useState(false);
  if (!closed || !accepted) {
    if (over) setOver(false);
    return null;
  }
  return (
    <div
      data-testid="side-drop-edge"
      style={{ width: SIDE_EDGE_PX }}
      onDragEnter={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        dropOn(event, { place: 'side' });
      }}
      className="absolute inset-y-0 right-0 z-40 bg-bg p-2"
    >
      <div className={`flex h-full items-center justify-center rounded-md border px-2 text-center text-ui-sm ${over ? 'border-accent bg-accent-soft text-fg' : 'border-dashed border-border-strong text-fg-muted'}`}>
        {SPACE_COPY.rightSidebar}
      </div>
    </div>
  );
}
