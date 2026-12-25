// The Inbox's projects: "All projects", then each with something in it, those that owe the person nothing muted, with the age
// of their last word. Where there is no room beside the list, they take its place until one is chosen.
import { useNow } from '../app/use-now';
import { ageOf } from '../task-board/words';
import { INBOX } from './copy';
import { COUNT_COLUMNS, InboxCounts } from './InboxCounts';
import type { InboxProject, ProjectRow } from './model';

interface Props {
  rows: readonly ProjectRow[];
  chosen: InboxProject | null;
  counts: { waiting: number; unread: number };
  nameOf(row: ProjectRow): string;
  shown: boolean; // in the list's place
  onChoose(project: InboxProject | null): void;
}

const LINE = 'col-span-full grid min-w-0 grid-cols-subgrid';
const ROW = 'col-span-full grid h-8 min-w-0 cursor-default grid-cols-subgrid items-center rounded-sm px-2 text-left text-ui outline-accent hover:bg-bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 aria-[current=true]:bg-bg-active';

export function Projects({ rows, chosen, counts, nameOf, shown, onChoose }: Props) {
  const now = useNow();
  return (
    <nav aria-label={INBOX.projects} className={`min-h-0 flex-1 overflow-y-auto border-border p-2 @min-[720px]/inbox:block @min-[720px]/inbox:w-[216px] @min-[720px]/inbox:flex-none @min-[720px]/inbox:border-r ${shown ? '' : 'hidden'}`}>
      <ul className={`m-0 grid list-none gap-x-1.5 gap-y-0.5 p-0 ${COUNT_COLUMNS}`}>
        <li data-inbox-project="" className={LINE}>
          <button type="button" aria-current={chosen === null} onClick={() => onChoose(null)} className={ROW}>
            <span className="min-w-0 truncate">{INBOX.all}</span>
            <InboxCounts {...counts} columns />
          </button>
        </li>
        {rows.map((row) => {
          const owes = row.waiting + row.unread > 0;
          return (
            <li key={row.key} data-inbox-project={row.key} className={LINE}>
              <button type="button" aria-current={chosen === row.key} onClick={() => onChoose(row.key)} className={ROW}>
                <span className={`min-w-0 truncate ${owes ? 'font-medium' : 'text-fg-muted'}`}>{nameOf(row)}</span>
                {owes ? <InboxCounts waiting={row.waiting} unread={row.unread} columns /> : row.lastAt !== null && <span className="col-span-2 justify-self-end text-ui-sm text-fg-faint tabular-nums">{ageOf(new Date(row.lastAt).toISOString(), now)}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
