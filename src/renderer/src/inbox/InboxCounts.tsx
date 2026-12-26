// The Inbox's two numbers, the same wherever they stand: what waits, and what is unread. One that is 0 is not drawn and keeps
// its place, so the first stands where it stood when the last message is read. In the page's projects both are columns of
// the list (`columns`), as wide as its widest.
import { INBOX } from './copy';

/** The two columns, for a grid the counts take part in. */
export const COUNT_COLUMNS = 'grid-cols-[minmax(0,1fr)_auto_minmax(20px,auto)]';

export function InboxCounts({ waiting, unread, columns = false }: { waiting: number; unread: number; columns?: boolean }) {
  if (waiting + unread === 0) return null;
  return (
    <span className={`grid shrink-0 items-center gap-x-1.5 text-ui-sm tabular-nums ${columns ? 'col-span-2 grid-cols-subgrid' : 'grid-cols-[auto_minmax(20px,auto)]'}`}>
      {waiting > 0 && (
        <span role="img" data-inbox-waiting="" aria-label={INBOX.waiting(waiting)} className="col-start-1 justify-self-end text-warning">
          {waiting}
        </span>
      )}
      {unread > 0 && (
        <span role="img" data-inbox-unread="" aria-label={INBOX.unread(unread)} className="col-start-2 justify-self-end rounded-full bg-accent-soft px-1.5 font-medium text-accent">
          {unread}
        </span>
      )}
    </span>
  );
}
