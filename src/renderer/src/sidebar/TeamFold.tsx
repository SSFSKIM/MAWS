// What a row says of its team (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Teams in the sidebar"): the lead's,
// how many are in it, how many messages of theirs are unread, and the chevron that opens it; a member's that stands on its
// own, whose team it is in, as far as its own name leaves room.
import type { AppSessionId } from '@shared/graph/ids';
import { useWhileShown, readable } from '../app/shown';
import { MessageIcon } from '../fleet-page/blocks/marks';
import { useTeamUnread, useUnread } from '../fleet-page/roster';
import { useSessions } from '../stores/sessions';
import { ChevronDownIcon } from '../ui/icons';
import { titleOf } from '../triage/copy';
import { useTree } from './tree';

const sessionsStore = readable(useSessions);

export function TeamFold({ lead, size, open }: { lead: AppSessionId; size: number; open: boolean }) {
  const tree = useTree();
  const unread = useTeamUnread(lead);
  const label = `Team of ${size}${unread > 0 ? `, ${unread} unread message${unread === 1 ? '' : 's'}` : ''}`;
  return (
    <button
      type="button"
      tabIndex={-1} // the row's arrow keys open and close it
      aria-label={label}
      title={label}
      data-team-fold
      onClick={(event) => {
        event.stopPropagation();
        tree.onTeam(lead, !open);
      }}
      className="-my-1 flex shrink-0 items-center gap-1 rounded-sm px-1 py-1 text-ui-sm text-fg-muted tabular-nums hover:bg-bg-active hover:text-fg"
    >
      {unread > 0 && <span className="mr-1 inline-flex items-center gap-[3px] text-fg-faint"><MessageIcon className="size-3.5" />+{unread}</span>}
      <span>{size}</span>
      <ChevronDownIcon className={`size-3 text-fg-faint transition-transform motion-reduce:transition-none ${open ? '' : '-rotate-90'}`} />
    </button>
  );
}

/** Its own unread messages, on a member's row in its team: its mark has no dot for them, as its lead's has. */
export function RowUnread({ id }: { id: AppSessionId }) {
  const unread = useUnread(id);
  const label = `${unread} unread message${unread === 1 ? '' : 's'}`;
  return unread === 0 ? null : <span role="img" aria-label={label} title={label} className="shrink-0 text-ui-sm font-medium text-info tabular-nums">{unread}</span>;
}

export function LeadName({ lead }: { lead: AppSessionId }) {
  const name = useWhileShown(sessionsStore, () => titleOf(lead));
  return (
    <span data-lead title={`In ${name}’s team`} className="min-w-0 flex-[1_1_0] truncate text-ui-sm text-fg-faint">
      {name}
    </span>
  );
}
