// The drop zone that opens the split (residue *Split*): a strip along the right of the main region's content (below the
// strips, which win over it, Z4), shown only while a drag it takes is under way and there is no second pane
// (`dragAccepted('split')`). While the right sidebar is closed its own target stands at the window's edge
// (`shell/SideDropEdge.tsx`), and this one beside it. While hovered, the right half is highlighted, the pane that will open
// (Z6), labelled with the outcome. What is dropped there goes into a new right pane.
import { useState } from 'react';
import { DropHighlight } from '../shell/DropOverlay';
import { SPACE_COPY } from '../shell/copy';
import { SIDE_EDGE_PX, sideClosed } from '../shell/SideDropEdge';
import { dropOn } from '../shell/transfer';
import { useLayout } from '../stores/layout';

const CONTENT_ROW = { gridRow: 3, gridColumn: 1 } as const; // the region's content row (MainArea's grid), below the strips

export function DropEdge() {
  const [over, setOver] = useState(false);
  const right = useLayout((s) => (sideClosed(s) ? SIDE_EDGE_PX : 0));
  return (
    <>
      {over && <DropHighlight data-testid="drop-edge-highlight" label={SPACE_COPY.split} style={CONTENT_ROW} className="inset-y-0 right-0 z-20 w-1/2" />}
      <div
        data-testid="drop-edge"
        style={{ ...CONTENT_ROW, right }}
        onDragEnter={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          dropOn(event, { place: 'main', pane: 1, index: 0 });
        }}
        className={`absolute inset-y-0 z-30 flex w-[15%] items-center justify-center border-l-2 border-dashed text-ui-sm ${
          over ? 'border-accent text-fg' : 'border-border-strong bg-bg-hover text-fg-muted'
        }`}
      >
        {!over && SPACE_COPY.split}
      </div>
    </>
  );
}
