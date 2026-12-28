// A session's sheet drawn in place, compact (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §H; the
// composite's §8.1; frame 5): where a session's status and the project channel's waiting cards would mount a
// request card for a sheet question, the session's sheet questions together mount one `SessionSheet` at `density:
// 'compact'`, each question folded to its line until chosen, one Send, over the same store and host as the side sheet.
// A session with no sheet this window can read (another machine's that does not serve the sheet) draws `fallback`, today's
// card. C6.2 (Z21): another machine's sheet is drawn here as the side sheet draws it, its stubs as too large.
// The hosted store's H8: a sheet of a Mac that is offline is drawn here from its copy at the hub (./use-session-sheet.ts).
// The main area draws it in full (`density`), at the question it was opened for (`focus`), and keeps it between its two
// roads (`keep`, ./KeptSheet.tsx).
// MAWS issue 1123 (C9's E11): an HTML preview stops while the place is not on screen, as the side sheet's does: the window
// hidden or minimized, or a host covering what holds it (a page over the main area's channel tab). Scrolled away, or
// in a box no longer laid out, the frame part's own nearness unmounts it.
import { useEffect, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useShown } from '../../app/shown';
import { SessionSheet } from '../../sheet';
import { KeptSheet } from './KeptSheet';
import { useSessionSheet } from './use-session-sheet';

/**
 * `head`: drawn above the sheet, inside its frame, when the sheet is drawn. `aged`: false where what stands around the
 * sheet says that its Mac is offline and since when. `onFocused`: the question `focus` names has its card, which has the keyboard.
 * `onDrawn`: whose sheet is drawn, by its session, and null once it is not.
 */
export function SheetInPlace({ appSessionId, chosen = null, className, head = null, fallback = null, density = 'compact', aged, focus = null, onFocused, onDrawn, keep = false }: {
  appSessionId: AppSessionId;
  chosen?: string | null;
  className?: string;
  head?: ReactNode;
  fallback?: ReactNode;
  density?: 'full' | 'compact';
  aged?: boolean;
  focus?: { id: string; request: number } | null;
  onFocused?(): void;
  onDrawn?(session: string | null): void;
  keep?: boolean;
}) {
  const sheet = useSessionSheet(appSessionId, true, chosen, 'retire');
  const inView = useShown();
  const listed = focus !== null && sheet.shown === 'sheet' && sheet.mount.model.open.some((question) => question.id === focus.id);
  useEffect(() => {
    if (listed) onFocused?.(); // after the sheet's own effect, which puts the keyboard on the card
  }, [listed, onFocused]);
  return (
    <KeptSheet sheet={sheet} keep={keep} inView={inView}>
      {(drawn) => (drawn === null ? sheet.shown !== 'reading' && fallback : (
        <div className={className} data-sheet-in-place={drawn.session}>
          {head}
          <SessionSheet {...drawn.mount} density={density} aged={aged} focus={focus} inView={inView} />
          {onDrawn !== undefined && <Told session={drawn.session} onDrawn={onDrawn} />}
        </div>
      ))}
    </KeptSheet>
  );
}

function Told({ session, onDrawn }: { session: string; onDrawn(session: string | null): void }) {
  useEffect(() => {
    onDrawn(session);
    return () => onDrawn(null);
  }, [session, onDrawn]);
  return null;
}
