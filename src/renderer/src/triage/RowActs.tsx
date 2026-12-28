// The two acts of a row in every list that places sessions, as its buttons (shown over its age while the pointer or the
// keyboard is on it) and as its keys: ⌃S snoozes, ⌃X completes, and ⌃X on a completed one archives. The buttons stay out
// of the tab order: the row is the list's stop, and its keys and menu carry the same acts.
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { ArchiveIcon, CheckIcon } from '../ui/icons';
import { NamedGlyph } from '../ui/glyph';
import { Mark } from '../ui/Mark';
import { complete, completeOrArchive, wake } from './acts';
import { ACT_KEYS, ACT_WORDS } from './copy';
import type { Listing } from './places';
import { openSnoozeMenu } from './SnoozeMenu';

const ClockIcon = ({ className = 'size-4' }: { className?: string }) => (
  <Mark className={className}>
    <circle cx="10" cy="10" r="7.3" />
    <path d="M10 5.8V10l3 1.9" />
  </Mark>
);
const BackIcon = ({ className = 'size-4' }: { className?: string }) => (
  <Mark className={className}>
    <path d="M10 16V4M5 9l5-5 5 5" />
  </Mark>
);
export { ClockIcon as SnoozeIcon, BackIcon as WakeIcon };

const BUTTON = 'inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-focus hover:bg-bg-active hover:text-fg focus-visible:outline-2';

export function RowActs({ listing, className = '' }: { listing: Listing; className?: string }) {
  const { id, placed } = listing;
  const { place } = placed;
  const button = (label: string, shortcut: string | null, icon: ReactNode, run: (event: MouseEvent<HTMLButtonElement>) => void) => (
    <NamedGlyph
      tabIndex={-1}
      label={label}
      shortcut={shortcut}
      className={BUTTON}
      onClick={(event) => {
        event.stopPropagation();
        run(event);
      }}
    >
      {icon}
    </NamedGlyph>
  );
  return (
    <span className={`inline-flex items-center gap-px ${className}`} data-row-acts="">
      {place === 'snoozed'
        ? button(ACT_WORDS.wake, null, <BackIcon />, () => void wake(id))
        : place === 'completed'
          ? button(ACT_WORDS.archive, ACT_KEYS.archive, <ArchiveIcon className="size-4" />, () => void completeOrArchive(id))
          : button(ACT_WORDS.snooze, ACT_KEYS.snooze, <ClockIcon />, (event) => openSnoozeMenu(id, event.currentTarget))}
      {place === 'completed'
        ? button(ACT_WORDS.reopen, null, <BackIcon />, () => void wake(id)) // where Complete was: a second press takes it back
        : button(ACT_WORDS.complete, ACT_KEYS.complete, <CheckIcon className="size-4" />, () => void complete(id))}
    </span>
  );
}

/**
 * A focused row's ⌃S and ⌃X; true when the key was one of them. `stay` is told before the act, so the list keeps the
 * row where it is (`useStay`).
 */
export function rowActKey(event: KeyboardEvent<HTMLElement>, id: AppSessionId, stay: (id: AppSessionId) => void): boolean {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  if (event.code === 'KeyS') openSnoozeMenu(id, event.currentTarget, { onSnoozed: () => stay(id) });
  else if (event.code === 'KeyX' && !event.repeat) {
    stay(id);
    void completeOrArchive(id);
  } else if (event.code !== 'KeyX') return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}
