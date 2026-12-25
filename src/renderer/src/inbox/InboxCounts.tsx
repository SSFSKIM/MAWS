// The Inbox's two numbers, the same wherever they stand: what waits, and what is unread. One that is 0 is not drawn.
import { INBOX } from './copy';

export function InboxCounts({ waiting, unread }: { waiting: number; unread: number }) {
  if (waiting + unread === 0) return null;
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-ui-sm tabular-nums">
      {waiting > 0 && (
        <span role="img" data-inbox-waiting="" aria-label={INBOX.waiting(waiting)} className="text-warning">
          {waiting}
        </span>
      )}
      {unread > 0 && (
        <span role="img" data-inbox-unread="" aria-label={INBOX.unread(unread)} className="rounded-full bg-accent-soft px-1.5 font-medium text-accent">
          {unread}
        </span>
      )}
    </span>
  );
}
