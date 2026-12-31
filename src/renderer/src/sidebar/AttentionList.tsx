// The sidebar's first view (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar"): every session
// that is in some way the person's to know of, in four lists by where it stands, each by project. What needs them comes
// open and first; the other three say how many they hold and open when asked.
import type { CSSProperties } from 'react';
import { useNow } from '../app/use-now';
import { PLACE_WORDS, QUIET_WORDS, wakeWords } from '../triage/copy';
import type { Counts, PlacementKey } from '../triage/groups';
import type { GroupKey } from '../triage/places';
import type { AttentionLists } from './arrange';
import { SIDEBAR } from './copy';
import { Caption, clearOfHeadings, Heading, RowList, SHOW_MORE, WordRow } from './RowList';
import { ARCHIVED, listNodeId, moreNodeId } from './tree';
import type { Coverage } from './unreported';
import { UnreportedWords } from './UnreportedWords';

export const FOUR = ['attention', 'working', 'snoozed', 'completed'] as const;
export interface Tally extends Counts { quiet: number; nextWake: number | null }

export interface AttentionListProps {
  lists: AttentionLists;
  tally: Tally; // as the sessions stand now, a list held still or not
  unlisted: number; // how many need the person and are not in the held list yet
  open: ReadonlySet<PlacementKey>;
  nameOf(key: GroupKey): string;
  coverage: Coverage; // whether it can speak for every machine, and those it can't
  reconnecting: boolean; // this machine's sessions could not be read
  onToggle(id: string): void;
  onMore(id: string): void;
}

const LINE = 'm-0 px-2 pt-0.5 pb-2 text-ui-sm text-fg-muted';

export function AttentionList({ lists, tally, unlisted, open, nameOf, coverage, reconnecting, onToggle, onMore }: AttentionListProps) {
  const now = useNow();
  const hints: Record<(typeof FOUR)[number], string | null> = {
    attention: unlisted > 0 ? SIDEBAR.unlisted(unlisted) : null,
    working: tally.running > 0 ? SIDEBAR.running(tally.running) : null,
    snoozed: tally.nextWake === null ? null : SIDEBAR.next(wakeWords(tally.nextWake, now)),
    completed: null,
  };
  const groups = (key: PlacementKey, level: number) =>
    lists[key].groups.map((group, at) => {
      const caption = `list-${key}-${encodeURIComponent(group.key)}`;
      return (
        <div key={group.key} role="presentation">
          <Caption id={caption} first={at === 0}>{nameOf(group.key)}</Caption>
          <RowList rows={group.rows} level={level} within={`list-${key} ${caption}`} />
        </div>
      );
    });
  const more = (key: PlacementKey, level: number) => lists[key].more > 0 && <WordRow id={moreNodeId(key)} label={SHOW_MORE} level={level} onPress={onMore} />;
  const body = (key: (typeof FOUR)[number]) => {
    const silent = key === 'attention' && coverage.silent.length > 0 && <p data-unreported className={LINE}><UnreportedWords silent={coverage.silent} /></p>;
    if (key === 'attention' && lists.attention.groups.length === 0) {
      // The heading counts new requests even under the pointer. Keep the
      // warning in its line rather than swapping it out or moving a row.
      if (silent && !reconnecting) return silent;
      const words = unlisted > 0 ? SIDEBAR.listedSoon : reconnecting ? SIDEBAR.reconnecting : coverage.all ? SIDEBAR.nothing : '\u00a0';
      return <p className={LINE}>{words}</p>;
    }
    return (
      <>
        {groups(key, 2)}
        {more(key, 2)}
        {silent && <div className="pt-2" /* the list's, not its last project's */>{silent}</div>}
        {key === 'snoozed' && lists.quiet.any && (
          <>
            <Heading id={listNodeId('quiet')} labelId="list-quiet" label={QUIET_WORDS} count={tally.quiet} open={open.has('quiet')} level={2} place="snoozed" onToggle={onToggle} />
            {groups('quiet', 3)}
            {more('quiet', 3)}
          </>
        )}
        {key === 'completed' && <WordRow id={ARCHIVED} label={SIDEBAR.archived} level={2} onPress={onMore} />}
      </>
    );
  };
  return FOUR.map((key, stick) => (
    <div key={key} role="presentation" className="contents" data-list={key}>
      {stick === 1 && <div aria-hidden className="h-2" />}
      <Heading id={listNodeId(key)} labelId={`list-${key}`} label={PLACE_WORDS[key]} count={tally[key]} hint={hints[key]} spoken={hints[key] ?? undefined} open={open.has(key)} level={1} place={key} strong stick={stick} onToggle={onToggle} />
      {open.has(key) && (
        <div role="group" aria-labelledby={`list-${key}`} className="pb-1.5 [scroll-margin:var(--clear)] [&_[data-tree-id]]:[scroll-margin:var(--clear)]" style={{ '--clear': clearOfHeadings(stick) } as CSSProperties}>
          {body(key)}
        </div>
      )}
    </div>
  ));
}
