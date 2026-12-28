// One project's block (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Fleet"): its head, what needs the person,
// what is at work with what does not run folded behind a line, what they put away in one line, and a field that starts
// another. It holds its order while the person is in its column (./order.ts), and each row draws itself (./BlockRow.tsx).
//
// A session dropped on a list's heading is put there, as on the sidebar's; on a team, it joins that team; anywhere else in
// the block, it stands on its own here (../acts/move.ts).
import { memo, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useKept } from '../../pages/place';
import { menuOf } from '../../projects/names';
import { NewSessionField } from '../../projects/NewSessionField';
import { SIDEBAR } from '../../sidebar/copy';
import { couldTake, dropOn, type DropPlace } from '../../sidebar/drop';
import { countsOf, placements, type PlacementKey } from '../../triage/groups';
import { placesStore, type GroupKey } from '../../triage/places';
import { useFiling } from '../../triage/use-places';
import { ChevronDownIcon } from '../../ui/icons';
import { moveTo } from '../acts/move';
import { useFleet } from '../store';
import { useFleetView } from '../view';
import { BLOCK_DRAG_TYPE, idOf, useBoard, useBoardStore, zoneHandlers, type Dragged } from './board';
import { BlockRow } from './BlockRow';
import { BLOCKS, LIST_WORDS } from './copy';
import { useHeldPlacement } from './order';
import { channelOf, listsOf, type RowIn, type Rows } from './rows';

export interface BlockProps {
  block: GroupKey;
  name: string;
  apart: string | null; // the folder it is in, where another block has its name
  also: string; // the other projects its sessions come from, by name
  column: number;
  rows: Rows; // as they are listed: one acted on by key as it was (`BoardState.kept`)
  live: Rows; // as they are, which is what is counted
  found: ReadonlySet<AppSessionId> | null; // while something is looked for: these alone
  alone: boolean; // the page shows this one
  people: boolean; // its menu has the People toggle
}
type Foldable = 'snoozed' | 'quiet' | 'completed' | 'resting';

const FIRST: Partial<Record<PlacementKey, number>> = { completed: 10 }; // drawn before it is asked for more; what needs the person is never cut
const MORE = 100;
const NONE: readonly Foldable[] = [];
const HEAD = 'flex h-[26px] items-center gap-[7px] rounded-sm px-2.5 text-ui-sm font-medium text-fg-muted';
const COUNT = 'font-normal text-fg-faint tabular-nums';
const LINE = 'ml-[34px] cursor-default rounded-sm py-0.5 text-ui-sm text-fg-faint outline-focus hover:text-fg focus-visible:outline-2';

export const Block = memo(function Block({ block, name, apart, also, column, rows, live, found, alone, people }: BlockProps) {
  const board = useBoard();
  const pointer = useBoardStore((s) => s.drag !== null || s.pointer === column);
  const keyboard = useBoardStore((s) => s.keyboard === column);
  const focused = useBoardStore((s) => (s.keyboard === column && s.at !== null && rows.has(idOf(s.at)) ? idOf(s.at) : null));
  const staying = useBoardStore((s) => (s.kept !== null && rows.has(s.kept.id) ? s.kept.id : null));
  const lifted = useBoardStore((s) => (s.headings && s.drag?.kind === 'session' && rows.has(s.drag.id) ? s.drag.id : null)); // dragged from here, and the empty lists that could take it show
  const over = useBoardStore((s) => (s.over?.startsWith(`${block}\n`) === true ? s.over.slice(block.length + 1) : null));
  const { placed, resting, unlisted } = useHeldPlacement(rows, { pointer, keyboard, focused, staying });
  const folded = useFleetView((s) => s.state.folded.includes(block)) && !alone && found === null;
  const open = useFleetView((s) => s.state.open[block] ?? NONE);
  const teams = useFleetView((s) => s.state.pageTeams);
  const [shown, setShown] = useKept<Partial<Record<PlacementKey, number>>>(`shown ${block}`, FIRST);
  const filing = useFiling();
  const lists = listsOf(placed, resting, found);
  const now = placements(live.values());
  const counts = countsOf(now);
  const { running } = counts; // as the sidebar and the project's card count it

  const toBlock = ({ id }: Extract<Dragged, { kind: 'session' }>, lead: AppSessionId | null, session: string | null) => void moveTo(id, { lead, block, name }, session);
  const stands = (part: DropPlace, id: AppSessionId): boolean => {
    const at = placesStore.getState().of.get(id)?.placed;
    return at?.place === part && !at.quiet;
  };
  // One of this block's let go on its own list's heading stays as it is, in its team too: that is no drop on the block
  const heading = (part: DropPlace) => zoneHandlers(board.store, () => [
    { name: '', kind: 'session', takes: (drag) => drag?.kind === 'session' && rows.has(drag.id) && stands(part, drag.id), drop: () => {} },
    {
      name: `${block}\n${part}`,
      kind: 'session',
      takes: (drag) => drag?.kind !== 'session' || rows.has(drag.id),
      drop: (dropped, event, session) => {
        if (dropped.kind !== 'session') return;
        if (rows.has(dropped.id)) dropOn(part, dropped.id, event.currentTarget);
        else toBlock(dropped, null, session);
      },
    },
  ]);
  const team = (lead: AppSessionId) => zoneHandlers(board.store, () => [{ name: `${block}\nteam ${lead}`, kind: 'session', drop: (dropped, _event, session) => dropped.kind === 'session' && toBlock(dropped, lead, session) }]);
  const whole = zoneHandlers(board.store, () => [{
    name: `${block}\n`,
    kind: 'session',
    drop: (dropped, event, session) => {
      const row = (event.target as Element).closest('[data-fleet-session]')?.getAttribute('data-fleet-session');
      if (dropped.kind === 'session' && row !== dropped.id) toBlock(dropped, null, session); // let go on itself, it goes nowhere
    },
  }]);

  const change = (part: Foldable) => useFleetView.getState().change((at) => {
    const was = at.open[block] ?? NONE;
    return { ...at, open: { ...at.open, [block]: was.includes(part) ? was.filter((each) => each !== part) : [...was, part] } };
  });
  const fold = () => useFleetView.getState().change((at) => ({ ...at, folded: at.folded.includes(block) ? at.folded.filter((key) => key !== block) : [...at.folded, block] }));

  const drawRow = ({ listing: { id }, team: members, via }: RowIn): ReactNode => {
    if (members === null) return <BlockRow key={id} id={id} via={via} />;
    const opened = teams.includes(id);
    return (
      <div key={id} role="rowgroup" data-fleet-team={id} {...team(id)} className={`mx-0.5 my-1 rounded-md border bg-bg ${over === `team ${id}` ? 'border-accent outline outline-accent' : 'border-border'}`}>
        <BlockRow id={id} via={via} size={members.length} open={opened} />
        {opened && <div role="presentation" className="border-t border-border py-[3px]">{members.map((member) => <BlockRow key={member.id} id={member.id} inTeam={id} />)}</div>}
      </div>
    );
  };
  const drawRows = (part: PlacementKey, of: readonly RowIn[]) => {
    const most = found !== null ? of.length : (shown[part] ?? of.length);
    return of.length > 0 && (
      <>
        <div role="grid" aria-label={`${LIST_WORDS[part]}, ${name}`}>{of.slice(0, most).map(drawRow)}</div>
        {of.length > most && <button type="button" onClick={() => setShown((was) => ({ ...was, [part]: most + MORE }))} className={LINE}>{BLOCKS.showMore(Math.min(of.length - most, MORE))}</button>}
      </>
    );
  };
  const takes = (part: DropPlace) => lifted !== null && couldTake(part, lifted);
  const head = (part: DropPlace, count: number, hint: string | null = null) => (
    <h3 {...heading(part)} className={`m-0 ${HEAD} ${over === part ? 'bg-accent-soft' : ''}`}>
      <span>{LIST_WORDS[part]}</span>
      <span className={COUNT}>{count}</span>
      {hint !== null && <span className="font-normal text-warning">{hint}</span>}
    </h3>
  );
  const away = (part: 'snoozed' | 'completed', count: number, more: string | null) => (
    <button type="button" {...heading(part)} aria-expanded={open.includes(part)} onClick={() => change(part)} className={`${HEAD} cursor-default outline-focus -outline-offset-2 hover:text-fg focus-visible:outline-2 ${over === part ? 'bg-accent-soft' : ''}`}>
      <span>{LIST_WORDS[part]}</span>
      <span className={COUNT}>{count}</span>
      {more !== null && <span className={COUNT}>{more}</span>}
    </button>
  );

  return (
    <section
      aria-label={apart === null ? name : `${name} · ${apart}`}
      data-block={block}
      {...whole}
      className={`min-w-0 rounded-lg border bg-bg-raised p-1.5 ${over === '' ? 'border-accent outline outline-accent' : 'border-border'}`}
    >
      <Head block={block} name={name} apart={apart} also={also} live={live} need={counts.attention} running={running} folded={folded} onFold={alone ? null : fold} menu={menuOf(filing, block)} people={people} />
      {found !== null ? (
        (['attention', 'working', 'snoozed', 'quiet', 'completed'] as const).map((part) => lists[part].length > 0 && (
          <div key={part}>
            <h3 className={`m-0 ${HEAD}`}><span>{LIST_WORDS[part]}</span><span className={COUNT}>{lists[part].length}</span></h3>
            {drawRows(part, lists[part])}
          </div>
        ))
      ) : !folded && (
        <>
          {live.size === 0 && <p className="m-0 px-2.5 py-1 text-ui text-fg-muted">{BLOCKS.empty}</p>}
          {(placed.attention.length + unlisted > 0 || takes('attention')) && head('attention', counts.attention, unlisted > 0 ? SIDEBAR.unlisted(unlisted) : null)}
          {drawRows('attention', lists.attention)}
          {(placed.working.length > 0 || takes('working')) && head('working', counts.working)}
          {drawRows('working', lists.working)}
          {lists.resting.length > 0 && (
            <>
              <button type="button" aria-expanded={open.includes('resting')} onClick={() => change('resting')} className={LINE}>{open.includes('resting') ? BLOCKS.hideNotRunning : BLOCKS.notRunning(lists.resting.length)}</button>
              {open.includes('resting') && drawRows('working', lists.resting)}
            </>
          )}
          {live.size > 0 && (
            <div className="flex flex-wrap items-center gap-x-1">
              {away('snoozed', counts.snoozed, now.quiet.length > 0 ? BLOCKS.quietInside(now.quiet.length) : null)}
              {away('completed', counts.completed, null)}
            </div>
          )}
          {open.includes('snoozed') && (
            <>
              {drawRows('snoozed', lists.snoozed)}
              {lists.quiet.length > 0 && (
                <h4 className="m-0">
                  <button type="button" aria-expanded={open.includes('quiet')} onClick={() => change('quiet')} className={`${HEAD} cursor-default font-normal outline-focus -outline-offset-2 hover:text-fg focus-visible:outline-2`}>
                    <span>{LIST_WORDS.quiet}</span>
                    <span className={COUNT}>{now.quiet.length}</span>
                    <ChevronDownIcon className={`size-3 text-fg-faint ${open.includes('quiet') ? '' : '-rotate-90'}`} />
                  </button>
                </h4>
              )}
              {open.includes('quiet') && drawRows('quiet', lists.quiet)}
            </>
          )}
          {open.includes('completed') && lists.completed.length > 0 && (
            <>
              {open.includes('snoozed') && <h4 className={`m-0 ${HEAD}`}>{LIST_WORDS.completed}</h4>}
              {drawRows('completed', lists.completed)}
            </>
          )}
          <NewSessionField project={block} />
        </>
      )}
    </section>
  );
});

interface HeadProps { block: GroupKey; name: string; apart: string | null; also: string; live: Rows; need: number; running: number; folded: boolean; onFold: (() => void) | null; menu: string | undefined; people: boolean }
/** Its name, the channel most of it is in, and its two counts, which tell while it is folded that something waits. A press folds it, and it is dragged by it. */
function Head({ block, name, apart, also, live, need, running, folded, onFold, menu, people }: HeadProps) {
  const board = useBoard();
  const channel = useFleet((s) => {
    const id = channelOf(live.values(), s.sessions);
    return id === null ? null : (s.channels.get(id) ?? null);
  });
  const words = (
    <>
      {/* its name is whole while anything beside it can give way */}
      <span className="min-w-0 truncate text-[14px] font-semibold text-fg">{name}</span>
      {apart !== null && <span title={apart} className="min-w-0 shrink-[99] truncate text-ui-sm text-fg-faint">{apart}</span>}
      {also !== '' && <span title={BLOCKS.withOthers([also])} className="min-w-0 shrink-[999] truncate text-ui-sm text-fg-muted">{BLOCKS.withOthers([also])}</span>}
      {channel !== null && <span title={channel} className="min-w-0 shrink-[9999] truncate text-ui-sm text-fg-muted"># {channel}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-3 text-ui-sm tabular-nums">
        {need > 0 && <span className="font-medium text-warning">{BLOCKS.needs(need)}</span>}
        {running > 0 && <span className="text-fg-muted">{BLOCKS.running(running)}</span>}
      </span>
    </>
  );
  const look = 'flex h-[34px] w-full min-w-0 items-center gap-2 rounded-sm px-2.5 text-left';
  return (
    <h2 className="m-0" data-menu={menu} data-people={people || undefined}>
      {onFold === null ? <span className={look}>{words}</span> : (
        <button
          type="button"
          aria-expanded={!folded}
          data-block-head=""
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData(BLOCK_DRAG_TYPE, block);
            event.dataTransfer.effectAllowed = 'move';
            board.store.setState({ drag: { kind: 'block', key: block } });
          }}
          onClick={onFold}
          className={`${look} cursor-grab outline-focus -outline-offset-2 focus-visible:outline-2`}
        >
          {words}
        </button>
      )}
    </h2>
  );
}
