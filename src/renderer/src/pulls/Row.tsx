// One pull request in the list: what it is, who made it, and the one thing in its way; its acts take that word's place
// while it is pointed at or holds the keyboard.
import type { KeyboardEvent, MouseEvent } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { pullKey } from '@shared/graph/pull-request';
import type { PullRow } from '@shared/ipc/schema/pulls';
import { dateFormats } from '@shared/app/date-format';
import { useNow } from '../app/use-now';
import { displayTitle } from '../sessions/title';
import { CHOICE, SECONDARY } from '../sessions/ui';
import { useSessions } from '../stores/sessions';
import { nameOf, PULLS } from './copy';
import { PullIcon } from './icons';
import { TONE } from './parts';
import type { Author } from './sessions';
import type { Standing } from './standing';

const MARK = { open: TONE.good, draft: TONE.quiet, merged: TONE.info, closed: TONE.bad } as const;

export function Row({ row, standing, author, stop, open, picked, picking, onPick, onOpen, onKey, onMerge, onSession }: {
  row: PullRow;
  standing: Standing;
  author: Author;
  stop: boolean; // the one row the keyboard enters the list at
  open: boolean;
  picked: boolean;
  picking: boolean;
  onPick: (() => void) | null;
  onOpen(): void;
  onKey(event: KeyboardEvent<HTMLElement>, row: PullRow): void;
  onMerge: (() => void) | null;
  onSession(id: AppSessionId, newTab?: boolean): void;
}) {
  const now = useNow();
  const session = author.made ?? author.guess;
  const made = useSessions((s) => (author.made === null ? null : displayTitle(s.records.get(author.made))));
  const age = row.updatedAt === '' ? '' : dateFormats().age(Math.max(0, now - Date.parse(row.updatedAt)));
  const small = [nameOf(row), made ?? row.author, age].filter(Boolean).join(' · ');
  const inner = stop ? 0 : -1;
  const own = (run: () => void) => (event: MouseEvent) => {
    event.stopPropagation();
    run();
  };
  const swap = onMerge !== null || session !== null; // there is something to put in the word's place
  return (
    <div
      role="row"
      tabIndex={inner}
      aria-selected={onPick === null ? undefined : picked}
      aria-current={open || undefined}
      aria-label={[row.title, small, standing.words].join(', ')}
      data-pull-row={pullKey(row)}
      onClick={onOpen}
      onKeyDown={(event) => event.target === event.currentTarget && onKey(event, row)}
      className={`group/row flex min-h-[52px] cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 outline-focus -outline-offset-2 select-none focus-visible:outline-2 ${open ? 'bg-bg-active' : 'hover:bg-bg-hover'}`}
    >
      {onPick !== null && (
        <span role="gridcell" className="grid place-items-center">
          <input
            type="checkbox"
            tabIndex={inner}
            checked={picked}
            aria-label={PULLS.select(row.title)}
            onClick={(event) => event.stopPropagation()}
            onChange={onPick}
            className={`${CHOICE} size-3.5 outline-focus focus-visible:outline-2 ${picked || picking ? '' : 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 group-focus-visible/row:opacity-100'}`}
          />
        </span>
      )}
      <span role="gridcell" className={`grid place-items-center ${MARK[row.state]}`}><PullIcon className="size-4" /></span>
      <span role="gridcell" className="min-w-0 flex-1">
        <span className="block truncate font-medium">{row.title}</span>
        <small className="block truncate text-ui-sm text-fg-muted" title={`${row.repository}#${row.number}`}>{small}</small>
      </span>
      <span role="gridcell" className={`shrink-0 text-ui-sm whitespace-nowrap ${TONE[standing.tone]} ${swap ? 'group-focus-within/row:hidden group-hover/row:hidden group-focus-visible/row:hidden' : ''}`}>{standing.words}</span>
      {swap && (
        <span role="gridcell" className="sr-only shrink-0 gap-1.5 group-focus-within/row:not-sr-only group-focus-within/row:flex group-hover/row:not-sr-only group-hover/row:flex group-focus-visible/row:not-sr-only group-focus-visible/row:flex">
          {onMerge !== null && <button type="button" tabIndex={inner} onClick={own(onMerge)} className={SECONDARY}>{PULLS.merge}</button>}
          {session !== null && <button type="button" tabIndex={inner} onClick={(event) => own(() => onSession(session, event.metaKey))(event)} className={SECONDARY}>{PULLS.goToSession}</button>}
        </span>
      )}
    </div>
  );
}
