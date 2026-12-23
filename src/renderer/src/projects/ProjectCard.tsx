// A project's card. The whole card is one button, laid over what it shows: it opens the project's list, or, while cards
// are being selected, it is the card's checkbox. Its menu's button lies above it.
import { formatAgo } from '@shared/app/date-format';
import type { ProjectRecord } from '@shared/ipc/schema';
import { MachineChip } from '../app/MachineChip';
import { useWhileShown } from '../app/shown';
import { nowClock } from '../app/use-now';
import { NamedGlyph } from '../ui/glyph';
import { CheckIcon, MoreIcon } from '../ui/icons';
import type { GroupKey } from '../triage/places';
import { countWords, needWords, PROJECTS } from './copy';
import type { Card } from './grid';
import { askForMenu } from './PageMenu';
import { SessionLine } from './SessionLine';

export interface CardFace {
  card: Card;
  name: string;
  folder: { project: ProjectRecord; path: string } | null;
  menu: string | null; // the sidebar menu's target; null, there is no menu for it
}
interface ProjectCardProps extends CardFace {
  picked: boolean | null; // null: cards are not being selected
  pickable: boolean;
  stop: boolean;
  onPress(key: GroupKey): void;
}

const useAgo = (at: number | null): string | null => useWhileShown(nowClock, (now) => (at === null ? null : formatAgo(Math.max(0, now - at))));

export function ProjectCard({ card, name, folder, menu, picked, pickable, stop, onPress }: ProjectCardProps) {
  const { key, counts, quiet: quietly, first, lastAt } = card;
  const ago = useAgo(first.length === 0 ? lastAt : null);
  const quiet = first.length > 0 ? null : ago === null ? PROJECTS.empty : PROJECTS.lastActive(ago);
  const words = countWords(counts, counts.attention + counts.working > 0 ? 0 : quietly);
  const selecting = picked !== null;
  return (
    <li
      data-menu={menu ?? undefined}
      data-people={card.people || undefined}
      className={`group/card relative flex min-h-[154px] min-w-0 flex-col rounded-lg border bg-bg-raised px-4 pt-3.5 pb-3 ${picked === true ? 'border-focus shadow-[0_0_0_1px_var(--focus)]' : 'border-border hover:border-border-strong'} ${selecting && !pickable ? 'opacity-50' : ''}`}
    >
      <button
        type="button"
        data-project-card={key}
        tabIndex={stop ? 0 : -1}
        aria-label={[name, folder?.path, ...words, quiet].filter(Boolean).join(', ')}
        {...(selecting && { role: 'checkbox', 'aria-checked': picked })}
        aria-disabled={(selecting && !pickable) || undefined}
        onClick={() => onPress(key)}
        className="absolute -inset-px z-10 cursor-default rounded-lg outline-focus focus-visible:outline-2"
      />
      <span className="truncate pr-7 text-[15px] leading-5 font-semibold text-fg">{name}</span>
      <span className="flex min-w-0 items-baseline gap-[5px] text-ui-sm text-fg-faint">
        {folder !== null && <span className="truncate" title={folder.path}>{folder.path}</span>}
        {folder !== null && <MachineChip address={folder.project.id} />}
      </span>
      <ul className="m-0 my-2.5 min-h-0 flex-1 list-none p-0 text-ui">
        {quiet !== null ? <li className="flex h-6 items-center text-fg-muted">{quiet}</li> : first.map((listing) => <SessionLine key={listing.id} listing={listing} />)}
      </ul>
      <span className="flex h-[18px] items-center gap-3 overflow-hidden text-ui-sm whitespace-nowrap text-fg-muted tabular-nums">
        {counts.attention > 0 && <span className="text-warning"><b className="font-semibold">{counts.attention}</b> {needWords(counts.attention)}</span>}
        {(counts.attention > 0 ? words.slice(1) : words).map((word) => <span key={word}>{word}</span>)}
      </span>
      {selecting ? (
        pickable && (
          <span aria-hidden className={`absolute top-3.5 right-3 grid size-[18px] place-items-center rounded-[5px] border ${picked ? 'border-focus bg-focus text-bg' : 'border-border-strong'}`}>
            {picked && <CheckIcon className="size-3.5" />}
          </span>
        )
      ) : menu !== null ? (
        <NamedGlyph
          label={PROJECTS.more(name)}
          tip="More"
          aria-haspopup="menu"
          tabIndex={stop ? 0 : -1}
          onClick={askForMenu}
          className="absolute top-2 right-2 z-20 inline-flex size-7 items-center justify-center rounded-sm text-fg-muted opacity-0 outline-focus group-focus-within/card:opacity-100 group-hover/card:opacity-100 hover:bg-bg-hover hover:text-fg focus-visible:outline-2"
        >
          <MoreIcon className="size-4" />
        </NamedGlyph>
      ) : null}
    </li>
  );
}
