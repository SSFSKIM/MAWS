// The sidebar's row of the Inbox: what waits for the person in the warning's tone, and the messages they have not read in
// the accent's pill (docs/doperpowers/specs/2026-12-25-inbox-design.md). It is drawn all the time, beside sessions that
// change every second, so it reads two numbers and nothing else; the board is kept read for the first of them while the row
// is on screen.
import { useHoldsWhileShown } from '../app/shown';
import { openTaskBoard } from '../main/task-board';
import { PageRowMenu, pageRowPress } from '../pages/ways';
import { useLayout } from '../stores/layout';
import { taskBoard } from '../stores/task-board';
import { InboxIcon } from '../ui/workspace-icons';
import { INBOX } from './copy';
import { InboxCounts } from './InboxCounts';
import { unreadIn, useInboxMessages } from './messages-store';
import { countOf } from './model';
import { useInboxWaiting } from './waiting';

const BOARD = ['board'];

export function InboxRow() {
  const waiting = useInboxWaiting((s) => countOf(s.items));
  const unread = useInboxMessages((s) => unreadIn(s.projects));
  const current = useLayout((s) => s.destination?.kind === 'taskBoard');
  useHoldsWhileShown(BOARD, () => taskBoard.watch());
  return (
    <PageRowMenu kind="taskBoard">
      <button
        type="button"
        data-inbox-row=""
        aria-current={current ? 'page' : undefined}
        {...pageRowPress('taskBoard', openTaskBoard)}
        className={`flex h-(--row-h) w-full cursor-default items-center gap-2 rounded-sm pr-1 pl-2 text-ui text-fg outline-accent select-none hover:bg-bg-hover focus-visible:outline-2 ${current ? 'bg-bg-active' : ''}`}
      >
        <InboxIcon />
        <span className="min-w-0 flex-1 truncate text-left">{INBOX.row}</span>
        <InboxCounts waiting={waiting} unread={unread} />
      </button>
    </PageRowMenu>
  );
}
