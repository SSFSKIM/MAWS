// A session, an agent or a machine a row names, as MAWS knows it now (spec 2026-12-23, bindings 4 to 6): its name, which
// opens it where MAWS knows it, and how it stands. What a name is known as is read from one index (../../../known), a
// value at a time, so a row draws again when what it shows of its own session changes and not with every digest.
import type { ReactNode } from 'react';
import { useWhileShown } from '../../../app/shown';
import { knownStore, sessionAt, sessionNamed, spawnedKey, type Known, type KnownState } from '../../../known/read';
import type { AppSessionId } from '@shared/graph/ids';
import { MESSAGE, STANDING } from '../../model/copy';
import type { MessageParty } from '../../model/rows';
import { NO_ACTIONS, useActions, useRowSession } from '../context';

export type DotState = KnownState | 'on' | 'bad';
/** How it stands, as one mark: at work, waiting for the person, there, gone. */
export function StateDot({ state }: { state: DotState }) {
  return <span className="transcript-dot" data-state={state} role={state in STANDING ? 'img' : undefined} aria-label={STANDING[state as KnownState]} data-find-skip="" />;
}

/** Whom a message names: a button to the session or the agent where there is one to open, else the name as written. */
export function PartyName({ party, spawn }: { party: MessageParty; spawn?: string | undefined }) {
  const actions = useActions();
  const from = useRowSession();
  const known = useWhileShown(knownStore, (s) => spawn ? sessionAt(s, spawnedKey(s, spawn) ?? '') : sessionNamed(s, party.address, from));
  const agent = party.agent;
  const open = known !== null && actions.known !== undefined ? () => actions.known!.open(known.key) : agent !== undefined && actions.openSubagent !== NO_ACTIONS.openSubagent ? () => actions.openSubagent(agent) : null;
  const name = known?.name ?? party.name;
  if (open === null) return <span className="transcript-name">{name}</span>;
  return <button type="button" className="transcript-name transcript-name-link" onClick={open}>{name}</button>;
}

const APART = '\u0000';
function standingOf(known: Known, addresses: readonly string[], from: AppSessionId | null, spawn?: string): string {
  const exact = spawn && spawnedKey(known, spawn);
  const found = exact ? [sessionAt(known, exact)].filter((session) => session !== null) : addresses.flatMap((address) => sessionNamed(known, address, from) ?? []);
  if (found.length === 0) return '';
  const of = (state: KnownState) => found.filter((session) => session.state === state).length;
  const lead: KnownState = of('needs') > 0 ? 'needs' : of('working') > 0 ? 'working' : of('idle') > 0 ? 'idle' : found[0]!.state;
  if (lead === 'unknown') return '';
  if (found.length === 1) return [lead, found[0]!.doing ?? STANDING[lead]].join(APART);
  if (of(lead) === found.length) return [lead, lead === 'working' ? (found.length === 2 ? MESSAGE.both : MESSAGE.all) : STANDING[lead]].join(APART);
  const said = (['needs', 'working', 'idle'] as const).filter((state) => of(state) > 0).map((state) => `${of(state)} ${STANDING[state]}`);
  return [lead, said.join(' · ')].join(APART);
}

/** How the sessions of those addresses stand now, in a word or in what the one session does; nothing where MAWS knows none. */
export function NowStanding({ addresses, quiet = false, spawn }: { addresses: readonly string[]; quiet?: boolean; spawn?: string | undefined }): ReactNode {
  const from = useRowSession();
  const said = useWhileShown(knownStore, (known) => standingOf(known, addresses, from, spawn));
  if (said === '') return null;
  const [state, words] = said.split(APART) as [KnownState, string];
  return (
    <span className="transcript-standing" data-on-pointing={quiet ? '' : undefined} data-find-skip="">
      <StateDot state={state} />
      <span className="transcript-standing-words">{words}</span>
    </span>
  );
}
