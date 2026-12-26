// What a line's call left behind that lives on, a pull request or a task on the person's board: opened from its name,
// and how it stands now where the app holds that (known/landed.ts). As with a session (Session.tsx), the newest row that
// names it says so, and an older one while it is pointed at (spec 2026-12-23, binding 5).
import { pullKey, pullOfUrl } from '@shared/graph/pull-request';
import { readable, useWhileShown } from '../../../app/shown';
import { useLanded } from '../../../known/landed';
import { useTranscriptStore } from '../../../stores/transcript';
import { landedKeyOf, newestNamingOf } from '../../model/newest';
import type { Cell } from '../../model/rows';
import { NO_ACTIONS, useActions, useRowSession, useTranscriptContext } from '../context';
import { StateDot } from './Session';

const landedStore = readable(useLanded);
const transcriptStore = readable(useTranscriptStore);
type LandedAs = NonNullable<NonNullable<Cell['outcome']>['landed']>;

/** Opens what the line names, null where there is nowhere to open it. */
export function useOpenLanded(landed: LandedAs | undefined): (() => void) | null {
  const { openExternal, openTaskBoard } = useActions();
  const session = useRowSession();
  if (landed?.url !== undefined && openExternal !== NO_ACTIONS.openExternal) return () => openExternal(landed.url!, session);
  return landed?.task !== undefined && openTaskBoard !== NO_ACTIONS.openTaskBoard ? () => openTaskBoard(landed.task!) : null;
}

const APART = '\u0000';
export function LandedStanding({ cell, landed }: { cell: Cell; landed: LandedAs }) {
  const { storeKey } = useTranscriptContext();
  const key = landedKeyOf(landed);
  const newest = useWhileShown(transcriptStore, (s) => { const state = s.entries[storeKey]?.state; return state === undefined || key === null || newestNamingOf(state, cell.id, [key]); });
  const said = useWhileShown(landedStore, ({ pulls, tasks }) => {
    const pull = landed.url === undefined || landed.kind === 'merge' ? null : pullOfUrl(landed.url);
    const now = pull !== null ? pulls.get(pullKey(pull)) : landed.task !== undefined ? tasks.get(landed.task) : undefined;
    return now === undefined ? '' : [now.state, now.words].join(APART);
  });
  if (said === '') return null;
  const [state, words] = said.split(APART) as [Parameters<typeof StateDot>[0]['state'], string];
  return (
    <span className="transcript-standing" data-on-pointing={newest ? undefined : ''} data-find-skip="">
      <StateDot state={state} />
      <span className="transcript-standing-words">{words}</span>
    </span>
  );
}
