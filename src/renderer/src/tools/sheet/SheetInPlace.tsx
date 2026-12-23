// A session's sheet drawn in place, compact (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §H; the
// composite's §8.1; frame 5): where the Overview's session card and the project channel's waiting cards would mount a
// request card for a sheet question, the session's sheet questions together mount one `SessionSheet` at `density:
// 'compact'`, each question folded to its line until chosen, one Send, over the same store and host as the side sheet.
// A session with no sheet this window can read (another machine's that does not serve the sheet) draws `fallback`, today's
// card. C6.2 (Z21): another machine's sheet is drawn here as the side sheet draws it, its stubs as too large.
// The hosted store's H8: a sheet of a Mac that is offline is drawn here from its copy at the hub (./use-session-sheet.ts).
// The main area draws it in full (`density`), at the question it was opened for (`focus`), and while its Mac comes back
// (`keep`) keeps the sheet it drew until the link has read one, so a field being typed in stays the same field.
// MAWS issue 1123 (C9's E11): an HTML preview stops while the place is not on screen, as the side sheet's does: the window
// hidden or minimized, or a host covering what holds it (a page over the main area's channel tab). Scrolled away, or
// in a box no longer laid out, the frame part's own nearness unmounts it.
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useShown } from '../../app/shown';
import { SessionSheet } from '../../sheet';
import { useSheetInView } from './in-view';
import { useSessionSheet } from './use-session-sheet';

/** How long a sheet that is kept waits for its Mac's link to read it. */
const KEEP_MS = 10_000;

/** What was drawn last, for as long as `keep` says where nothing is drawn now; the same mount throughout. */
function Kept({ keep, children }: { keep: boolean; children: ReactElement | null }) {
  const [last, setLast] = useState(children);
  const [over, setOver] = useState(false);
  if (children !== null && children !== last) setLast(children);
  const waiting = keep && children === null && last !== null;
  if (over && !waiting) setOver(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setOver(true), KEEP_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  return children ?? (waiting && !over ? last : null);
}

/**
 * `head`: drawn above the sheet, inside its frame, when the sheet is drawn. `aged`: false where what stands around the
 * sheet says that its Mac is offline and since when. `onFocused`: the question `focus` names has its card, which has the keyboard.
 */
export function SheetInPlace({ appSessionId, chosen = null, className, head = null, fallback = null, density = 'compact', aged, focus = null, onFocused, keep = false }: {
  appSessionId: AppSessionId;
  chosen?: string | null;
  className?: string;
  head?: ReactNode;
  fallback?: ReactNode;
  density?: 'full' | 'compact';
  aged?: boolean;
  focus?: { id: string; request: number } | null;
  onFocused?(): void;
  keep?: boolean;
}) {
  const sheet = useSessionSheet(appSessionId, true, chosen, 'retire');
  const inView = useShown();
  useSheetInView(sheet.shown === 'sheet' ? sheet.session : null, inView); // H8
  const listed = focus !== null && sheet.shown === 'sheet' && sheet.mount.model.open.some((question) => question.id === focus.id);
  useEffect(() => {
    if (listed) onFocused?.(); // after the sheet's own effect, which puts the keyboard on the card
  }, [listed, onFocused]);
  const drawn = sheet.shown !== 'sheet' ? null : (
    <div className={className} data-sheet-in-place={sheet.session}>
      {head}
      <SessionSheet {...sheet.mount} density={density} aged={aged} focus={focus} inView={inView} />
    </div>
  );
  return (
    <>
      <Kept keep={keep}>{drawn}</Kept>
      {drawn === null && !keep && sheet.shown !== 'reading' && fallback}
    </>
  );
}
