// A session's sheet drawn in place, compact (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §H; the
// composite's §8.1; frame 5): where the Overview's session card and the project channel's waiting cards would mount a
// request card for a sheet question, the session's sheet questions together mount one `SessionSheet` at `density:
// 'compact'`, each question folded to its line until chosen, one Send, over the same store and host as the side sheet.
// A session with no sheet this window can read (another machine's that does not serve the sheet) draws `fallback`, today's
// card. C6.2 (Z21): another machine's sheet is drawn here as the side sheet draws it, its stubs as too large.
// The hosted store's H8: a sheet of a Mac that is offline is drawn here from its copy at the hub (./use-session-sheet.ts).
// MAWS issue 1123 (C9's E11): an HTML preview stops while the place is not on screen, as the side sheet's does: the window
// hidden or minimized, or a host covering what holds it (a page over the main area's channel tab). Scrolled away, or
// in a box no longer laid out, the frame part's own nearness unmounts it.
import type { ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useShown } from '../../app/shown';
import { SessionSheet } from '../../sheet';
import { useSheetInView } from './in-view';
import { useSessionSheet } from './use-session-sheet';

/** `head`: drawn above the sheet, inside its frame, when the sheet is drawn. */
export function SheetInPlace({ appSessionId, chosen = null, className, head = null, fallback = null }: {
  appSessionId: AppSessionId;
  chosen?: string | null;
  className?: string;
  head?: ReactNode;
  fallback?: ReactNode;
}) {
  const sheet = useSessionSheet(appSessionId, true, chosen, 'retire');
  const inView = useShown();
  useSheetInView(sheet.shown === 'sheet' ? sheet.session : null, inView); // H8
  if (sheet.shown === 'reading') return null;
  if (sheet.shown !== 'sheet') return fallback;
  return (
    <div className={className} data-sheet-in-place={sheet.session}>
      {head}
      <SessionSheet {...sheet.mount} density="compact" inView={inView} />
    </div>
  );
}
