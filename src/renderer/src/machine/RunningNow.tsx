// What this person has running on the machine, what waits for them first: their chats, their sessions in a terminal and the
// terminals open here. Of a machine that is away it is what ran when it was last heard, and nobody knows whether it still
// does; the same holds of what a part of it that has stopped would tell: its chats, the sessions in a terminal, the
// terminals.
import { Fragment, useState } from 'react';
import type { MachineState } from '@shared/ipc/schema/machines';
import { heardLast, type Condition } from '@shared/machine/condition';
import { atTime } from '@shared/machine/page-words';
import { showsOffline } from '@shared/machine/link-phase';
import { panelHost } from '../panel/host';
import { useAgents, useTitle, useWhen } from '../projects/session-words';
import { openRow } from '../sidebar/open-row';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import type { TerminalInfo } from '../terminal/registry';
import type { Listing } from '../triage/places';
import { PlaceMark } from '../triage/PlaceMark';
import { useGroupNames } from '../triage/use-places';
import { AgentsIcon } from '../projects/icons';
import { TerminalIcon } from '../ui/workspace-icons';
import { MACHINE } from './copy';
import { MORE, ROW } from './Folders';
import { Part } from './Part';
import { useRunningOn, waits } from './there';

const FIRST = 8;
const PRESS = `${ROW} w-full cursor-default text-left outline-focus select-none hover:bg-bg-hover focus-visible:outline-2`;
const NOTE = 'm-0 px-2 pt-[3px] pb-[5px] text-ui-sm text-fg-muted';

export function RunningNow({ entry, condition, heard, now }: { entry: MachineState; condition: Condition; heard: number | null; now: number }) {
  const { sessions, terminals } = useRunningOn(entry.ref);
  const [all, setAll] = useState(false);
  const read = useMachines((s) => s.loaded.has(entry.ref));
  const laneA = useSessions((s) => s.listed);
  const away = showsOffline(condition.phase);
  const inTerminal = (listing: Listing) => laneA.get(listing.id)?.lane === 'A';
  const still = (listing: Listing) => heardLast(entry, inTerminal(listing) ? 'sminos' : 'chats');
  const told = sessions.filter((one) => !still(one));
  const asLast = [
    { of: 'chats' as const, those: sessions.filter((one) => still(one) && !inTerminal(one)) },
    { of: 'sminos' as const, those: sessions.filter((one) => still(one) && inTerminal(one)) },
  ].filter(({ those }) => those.length > 0);
  const terminalsStill = heardLast(entry, 'terminals') && terminals.length > 0;
  const count = sessions.length + terminals.length;
  if (count === 0 && (condition.phase !== 'up' || !read)) return null; // nothing is known of it, or not yet
  const shown = all || told.length <= FIRST + 1 ? told : told.slice(0, FIRST);
  return (
    <Part label={!away ? MACHINE.parts.running : heard === null ? MACHINE.parts.ranLast : MACHINE.parts.runningAt(atTime(heard, now))} name="running">
      {count === 0 && <p className="m-0 px-2 py-[5px] text-fg-muted">{MACHINE.nothingRuns}</p>}
      {shown.map((listing) => <Session key={listing.id} listing={listing} terminal={inTerminal(listing)} away={away} />)}
      {shown.length < told.length && <button type="button" className={MORE} onClick={() => setAll(true)}>{MACHINE.showAll(told.length)}</button>}
      {!terminalsStill && terminals.map((info) => <Terminal key={info.id} info={info} away={away} />)}
      {asLast.map(({ of, those }) => (
        <Fragment key={of}>
          <p className={NOTE}>{MACHINE.asLast[of]}</p>
          {those.map((listing) => <Session key={listing.id} listing={listing} terminal={false} away />)}
        </Fragment>
      ))}
      {terminalsStill && (
        <>
          <p className={NOTE}>{MACHINE.asLast.terminals}</p>
          {terminals.map((info) => <Terminal key={info.id} info={info} away />)}
        </>
      )}
      {away && <p className={NOTE}>{MACHINE.stillRuns}</p>}
    </Part>
  );
}

function Session({ listing, terminal, away }: { listing: Listing; terminal: boolean; away: boolean }) {
  const title = useTitle(listing.id);
  const when = useWhen(listing);
  const agents = useAgents(listing.id) ?? 0; // a row says nothing of a number that isn’t known
  const nameOf = useGroupNames();
  const where = [nameOf(listing.group), terminal ? MACHINE.inATerminal : null].filter(Boolean).join(', ');
  const end = !waits(listing) ? when : listing.placed.why === 'error' ? MACHINE.failed(when) : MACHINE.asks(when);
  return (
    <button type="button" className={PRESS} data-running={listing.id} onClick={() => void openRow(listing.id)}>
      <PlaceMark listing={listing} quiet />
      <span className={`min-w-0 truncate ${away ? 'text-fg-muted' : ''}`}>{title}</span>
      <span className="min-w-0 truncate text-ui-sm text-fg-faint">{where}</span>
      <span className="ml-auto flex shrink-0 items-center gap-2 pl-2 text-ui-sm text-fg-faint tabular-nums">
        {agents > 0 && !away && <span role="img" aria-label={MACHINE.agents(agents)} className="inline-flex items-center gap-[3px]"><AgentsIcon className="size-3.5" />{agents}</span>}
        {end}
      </span>
    </button>
  );
}

function Terminal({ info, away }: { info: TerminalInfo; away: boolean }) {
  const open = () => {
    useLayout.getState().openSession(info.appSessionId);
    panelHost.selectTab(info.label);
  };
  return (
    <button type="button" className={PRESS} data-running={info.id} onClick={open}>
      <span className="inline-grid w-4 shrink-0 place-items-center"><TerminalIcon className={`size-4 ${away ? 'text-fg-faint' : 'text-fg-muted'}`} /></span>
      <span className={`min-w-0 truncate ${away ? 'text-fg-muted' : ''}`}>{info.title ?? MACHINE.terminal}</span>
      <span className="min-w-0 truncate text-ui-sm text-fg-faint">{info.cwd.split('/').filter(Boolean).at(-1)}</span>
    </button>
  );
}
