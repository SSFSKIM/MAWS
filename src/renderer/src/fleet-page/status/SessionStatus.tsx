// A session's status, over the right of the Fleet page (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "A
// session's status, at the side"): what it said since the person looked, what it waits for, where its work stands, and
// what they can do about it without opening it. Looking is not reading: nothing here shows the session or marks it read
// but a message whose end was before them (./Said.tsx); Open does. What is long scrolls, and the reply stays in sight.
import { useEffect, useRef, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useMachineMark } from '../../app/machine-mark';
import { useHoldsWhileShown } from '../../app/shown';
import { useRemoteLaneA } from '../../lane-a/remote-session';
import { watchLaneA } from '../../lane-a/watches';
import { STATUS } from '../../projects/copy';
import { openSessionTab } from '../../projects/open';
import { ReplyField } from '../../projects/ReplyField';
import { useAgents, useTitle, useWhen } from '../../projects/session-words';
import { placeWords } from '../../sessions/gone-folder';
import { PRIMARY, SECONDARY } from '../../sessions/ui';
import { branchName } from '@shared/sessions/branch';
import { machineOfRow, type RowKey } from '../../stores/org-projects';
import { useSessions } from '../../stores/sessions';
import { archive, complete, wake } from '../../triage/acts';
import { ACT_KEYS, ACT_WORDS } from '../../triage/copy';
import type { Listing } from '../../triage/places';
import { PlaceMark } from '../../triage/PlaceMark';
import { openSnoozeMenu } from '../../triage/SnoozeMenu';
import { useGroupNames, useListing } from '../../triage/use-places';
import { NamedGlyph } from '../../ui/glyph';
import { CloseIcon } from '../../ui/icons';
import { BLOCKS } from '../blocks/copy';
import { useChannelNames, useTeamWords } from '../blocks/RowCard';
import { useStateWords } from '../blocks/state';
import { useFleetLeftHere } from '../left';
import { SIDE } from './copy';
import { Said } from './Said';
import { Waits } from './Waits';
import { WorkStands } from './WorkStands';

export function SessionStatus({ id }: { id: AppSessionId }) {
  const listing = useListing(id);
  return listing === undefined ? null : <Status listing={listing} />;
}

function Status({ listing }: { listing: Listing }) {
  const { id, placed, group } = listing;
  useReached(id);
  const left = useFleetLeftHere();
  const scroller = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<string | null>(null); // whose question sheet is: its questions are answered there, wherever it runs
  const title = useTitle(id);
  const state = useStateWords(listing);
  const when = useWhen(listing);
  const nameOf = useGroupNames();
  const project = machineOfRow(group as RowKey) === null ? nameOf(group) : null; // of no project: the machine it is listed under is said below
  return (
    <aside
      aria-label={STATUS.region}
      data-fleet-status={id}
      // Esc from its field closes it too: what is written in it is kept
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
        event.preventDefault();
        left.setState({ status: null });
      }}
      className="absolute inset-y-0 right-0 z-20 flex w-[min(560px,92%)] flex-col border-l border-border bg-bg shadow-(--shadow-float)"
    >
      <header className="flex shrink-0 items-start gap-2.5 px-[22px] pt-4 pb-3">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 text-[17px] leading-[22px] font-semibold text-fg [overflow-wrap:anywhere]">{title}</h2>
          <p className="m-0 mt-1 flex min-w-0 items-center gap-1.5 text-ui-sm text-fg-muted">
            <PlaceMark listing={listing} />
            <span className="min-w-0 truncate">{[state, when, project].filter(Boolean).join(' · ')}</span>
          </p>
        </div>
        <NamedGlyph label={STATUS.close} shortcut="Esc" onClick={() => left.setState({ status: null })}><CloseIcon className="size-4" /></NamedGlyph>
      </header>
      <div ref={scroller} data-status-scroll="" className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-[22px] pb-4">
        <Said listing={listing} scroller={scroller} sheet={drawn}><Waits listing={listing} title={title} onSheet={setDrawn} /></Said>
        <WorkStands id={id} />
        <Facts listing={listing} />
      </div>
      <footer className="flex shrink-0 flex-col gap-2.5 border-t border-border px-[22px] pt-3 pb-4">
        <ReplyField id={id} title={title} waits={placed.why === 'blocked' && drawn === null} />
        <Acts listing={listing} />
      </footer>
    </aside>
  );
}

const SETTLE_MS = 150; // going down the rows by the arrows asks another Mac for none of those passed over
/** Another Mac's terminal session says how it is, and so what can be sent to it, only to a window that watches it: this one does while its status is on screen. */
function useReached(id: AppSessionId): void {
  const elsewhere = useRemoteLaneA(id);
  const [stays, setStays] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setStays(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);
  useHoldsWhileShown(elsewhere && stays ? [id] : [], (key) => watchLaneA(key as AppSessionId, () => {}));
}

/** What is so of it now, in one line that wraps. */
function Facts({ listing }: { listing: Listing }) {
  const { id } = listing;
  const agents = useAgents(id);
  const team = useTeamWords(listing);
  const channels = useChannelNames(id);
  const mac = useMachineMark(id);
  const branch = useSessions((s) => {
    const record = s.records.get(id);
    const told = s.told.get(id)?.parts.branch ?? null; // RW10 G3
    return record !== undefined ? placeWords(record) : told === null ? null : branchName(told);
  });
  const facts = [agents === null ? SIDE.subagentsUnknown : agents > 0 ? BLOCKS.agents(agents) : SIDE.noSubagents, team, branch, ...channels.map((name) => `# ${name}`), BLOCKS.on(mac.name)];
  return (
    <p data-status-facts="" className="m-0 flex flex-wrap gap-x-3.5 gap-y-1 text-ui-sm text-fg-muted">
      {facts.map((fact, n) => fact !== null && <span key={n} className="[overflow-wrap:anywhere]">{fact}</span>)}
      {mac.words !== null && <span className="text-warning">{mac.words}</span>}
    </p>
  );
}

/** Where Complete was, a completed session has Reopen: a second press there takes the first back, and archives nothing. */
function Acts({ listing: { id, placed: { place } } }: { listing: Listing }) {
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={(event) => openSessionTab(id, event.metaKey)} className={PRIMARY}>{STATUS.open}</button>
      {place === 'snoozed' ? (
        <button type="button" onClick={() => void wake(id)} className={SECONDARY}>{ACT_WORDS.wake}</button>
      ) : place === 'completed' ? (
        <button type="button" onClick={() => void archive(id)} className={SECONDARY}>{ACT_WORDS.archive}</button>
      ) : (
        <button type="button" aria-haspopup="menu" aria-keyshortcuts="Control+S" title={ACT_KEYS.snooze} onClick={(event) => openSnoozeMenu(id, event.currentTarget)} className={SECONDARY}>{ACT_WORDS.snooze}</button>
      )}
      {place === 'completed' ? (
        <button type="button" onClick={() => void wake(id)} className={SECONDARY}>{ACT_WORDS.reopen}</button>
      ) : (
        <button type="button" aria-keyshortcuts="Control+X" title={ACT_KEYS.complete} onClick={() => void complete(id)} className={SECONDARY}>{ACT_WORDS.complete}</button>
      )}
    </div>
  );
}
