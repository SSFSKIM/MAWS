// The page's bar: its four parts with what each counts, and the search over the blocks
// (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "The page"). Beside the sidebar it stands in the title bar,
// where every page has its name; in a tab, at the head of the tab's body.
import { useMemo } from 'react';
import type { Destination } from '@shared/ipc/schema/layout';
import { SearchIcon } from '../app/IconButton';
import { boardOnOf, useTaskBoard } from '../stores/task-board';
import { useOtherMacs } from '../task-board-app/other-macs';
import { usePagePlace } from '../pages/place';
import { NamedGlyph } from '../ui/glyph';
import { ChevronLeftIcon } from '../ui/icons';
import { useGroupNames } from '../triage/use-places';
import { FLEET } from './copy';
import { useQuestionCount, useTaskCount, useUnreadMessages } from './counts';
import { PARTS, useFleetLeft, useFleetLeftHere, type Part } from './left';

const LIST = { kind: 'taskBoard', task: null } as const;
export const partOf = (part: Part, at: Destination): Part => (at.kind === 'taskBoard' && at.task !== null ? 'tasks' : part);

export function FleetBar({ at, headingId }: { at: Destination; headingId?: string }) {
  const place = usePagePlace();
  const store = useFleetLeftHere();
  const chosen = useFleetLeft((s) => s.part);
  const block = useFleetLeft((s) => s.block);
  const find = useFleetLeft((s) => s.find);
  const name = useGroupNames();
  const boards = useTaskBoard((s) => s.state === null || boardOnOf(s));
  const others = useOtherMacs((s) => s.counts !== null);
  const part = partOf(chosen, at);
  const { own } = useUnreadMessages();
  const questions = useQuestionCount();
  const tasks = useTaskCount();
  const counts = useMemo((): Record<Part, number> => ({ fleet: 0, messages: own, questions, tasks }), [own, questions, tasks]);
  const show = (next: Part) => {
    store.setState({ part: next, status: null, ...(next === 'fleet' && part === 'fleet' && { block: null }) }); // Fleet pressed at one block: all of them
    if (at.kind === 'taskBoard' && at.task !== null) place.go(LIST);
  };
  return (
    <div data-fleet-bar="" className="@container/bar flex min-w-0 flex-1 items-center gap-1">
      <h1 id={headingId} className="sr-only">{FLEET.name}</h1>
      {part === 'fleet' && block !== null && (
        <NamedGlyph label={FLEET.allBlocks} shortcut="Esc" onClick={() => store.setState({ block: null, status: null })}><ChevronLeftIcon /></NamedGlyph>
      )}
      <div role="group" aria-label={FLEET.partsName} className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
        {PARTS.filter((each) => each !== 'tasks' || boards || others || tasks > 0 || part === 'tasks').map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={part === each}
            onClick={() => show(each)}
            className="flex h-7 shrink-0 cursor-default items-center gap-1.5 rounded-sm px-1.5 text-ui whitespace-nowrap text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 aria-pressed:bg-bg-active aria-pressed:font-medium aria-pressed:text-fg @min-[420px]/bar:px-2.5 [-webkit-app-region:no-drag]"
          >
            {FLEET.parts[each]}
            {counts[each] > 0 && <span data-fleet-count={each} className={`text-ui-sm tabular-nums ${each === 'questions' ? 'font-medium text-warning' : 'text-fg-faint'}`}>{counts[each]}</span>}
          </button>
        ))}
      </div>
      {part === 'fleet' && block !== null && <span className="min-w-0 truncate pl-1 text-ui text-fg-muted">{name(block)}</span>}
      {part === 'fleet' && (
        // with little room it is its glass alone until it is pressed: the parts and what waits in each stay in sight
        <label className={`${find === '' ? 'w-7 border-transparent hover:bg-bg-hover focus-within:w-40 focus-within:border-border focus-within:bg-bg-raised @min-[620px]/bar:border-border @min-[620px]/bar:bg-bg-raised' : 'w-40 border-border bg-bg-raised'} mr-2 ml-auto flex h-7 shrink-0 items-center gap-1.5 overflow-hidden rounded-sm border px-1.5 text-fg-faint focus-within:outline-2 focus-within:outline-accent @min-[620px]/bar:w-52 [-webkit-app-region:no-drag]`}>
          <SearchIcon className="size-3.5 shrink-0" />
          <input
            type="search"
            data-escape-clears
            value={find}
            aria-label={FLEET.find}
            placeholder={FLEET.find}
            onChange={(event) => store.setState({ find: event.target.value })}
            className="min-w-0 flex-1 bg-transparent text-ui text-fg outline-none placeholder:text-fg-faint"
          />
        </label>
      )}
    </div>
  );
}
