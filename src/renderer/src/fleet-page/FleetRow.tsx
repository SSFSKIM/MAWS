// The sidebar's row of the Fleet page: what waits for the person in the warning's tone, and the messages they have not read
// in the accent's pill, those of teams' members not among them (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "The
// page"). It is drawn all the time, beside sessions that change every second, so it reads two numbers and nothing else; the
// board is kept read for the first of them while the row is on screen.
import { useHoldsWhileShown } from '../app/shown';
import { countOf } from '../inbox/model';
import { useInboxWaiting } from '../inbox/waiting';
import { PageRowMenu, pageRowPress } from '../pages/ways';
import { useLayout } from '../stores/layout';
import { taskBoard } from '../stores/task-board';
import { FleetIcon } from '../ui/workspace-icons';
import { FLEET } from './copy';
import { useUnreadMessages } from './counts';
import { openFleet } from './open';

const BOARD = ['board'];

export function FleetRow() {
  const waiting = useInboxWaiting((s) => countOf(s.items));
  const { own: unread } = useUnreadMessages();
  const current = useLayout((s) => s.destination?.kind === 'taskBoard');
  useHoldsWhileShown(BOARD, () => taskBoard.watch());
  return (
    <PageRowMenu kind="taskBoard">
      <button
        type="button"
        data-fleet-row=""
        aria-current={current ? 'page' : undefined}
        {...pageRowPress('taskBoard', () => openFleet())}
        className={`flex h-(--row-h) w-full cursor-default items-center gap-2 rounded-sm pr-1 pl-2 text-ui text-fg outline-accent select-none hover:bg-bg-hover focus-visible:outline-2 ${current ? 'bg-bg-active' : ''}`}
      >
        <FleetIcon />
        <span className="min-w-0 flex-1 truncate text-left">{FLEET.name}</span>
        {waiting + unread > 0 && (
          <span className="grid shrink-0 grid-cols-[auto_minmax(20px,auto)] items-center gap-x-1.5 text-ui-sm tabular-nums">
            {waiting > 0 && <span role="img" data-fleet-waiting="" aria-label={FLEET.waiting(waiting)} className="col-start-1 justify-self-end text-warning">{waiting}</span>}
            {unread > 0 && <span role="img" data-fleet-unread="" aria-label={FLEET.unread(unread)} className="col-start-2 justify-self-end rounded-full bg-accent-soft px-1.5 font-medium text-accent">{unread}</span>}
          </span>
        )}
      </button>
    </PageRowMenu>
  );
}
