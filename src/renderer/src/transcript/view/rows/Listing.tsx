// What a listing row opens to (spec 2026-12-23, binding 6): the sessions, agents, machines or pages the call answered with,
// a line each. A session's and a machine's mark is how it stands now, where MAWS knows it (else as it was listed); the
// rest is what the list said, and the line under a list of sessions says when it was made. Open and Message show on the
// pointed line, on focus within it, and always where nothing points.
import type { ReactNode } from 'react';
import { useKnownMachine, useKnownSession } from '../../../known/hooks';
import { hostOf, LISTING, plural } from '../../model/copy';
import { machinesNow, type Listing } from '../../model/listing';
import type { Cell } from '../../model/rows';
import type { FoundSession, ListedAgent, ListedMachine, ListedSession } from '../../model/sminos';
import { wasToday, whenWords } from '../../model/time';
import { useActions, useDisclosure, useRowSession, useTranscriptContext } from '../context';
import { PeerComposer } from './PeerComposer';
import { StateDot, type DotState } from './Session';

/** A line of a list: its mark, its name, what it says, and at its end a fact that gives way to its actions. */
export function ListLine({ mark = null, name, says = null, fact = null, acts = null, title }: { mark?: ReactNode; name: ReactNode; says?: ReactNode; fact?: ReactNode; acts?: ReactNode; title?: string }) {
  return (
    <div className="transcript-list-line" title={title}>
      {mark}
      <span className="transcript-list-name">{name}</span>
      <span className="transcript-list-says">{says}</span>
      {fact !== null && fact !== '' && <span className="transcript-list-fact">{fact}</span>}
      {acts !== null && <span className="transcript-list-acts">{acts}</span>}
    </div>
  );
}
export const ListAct = ({ children, label, expanded, onClick }: { children: string; label: string; expanded?: boolean; onClick: () => void }) => (
  <button type="button" className="transcript-list-act" aria-label={label} aria-expanded={expanded} onClick={onClick}>{children}</button>
);

const joined = (...parts: (string | null)[]) => parts.filter((part) => part !== null && part !== '').join(' · ');
const DOT: Record<ListedSession['state'], DotState> = { working: 'working', needs: 'needs', idle: 'idle', stopped: 'off', unknown: 'unknown' };

function SessionLine({ session, shared, keptAs, why }: { session: ListedSession; shared: string | null; keptAs: string; why?: string | null }) {
  const from = useRowSession();
  const actions = useActions();
  const known = useKnownSession(session.id === null ? session.address || null : `@${session.id}`, from);
  const canMessage = useTranscriptContext().acts === undefined && session.address !== '';
  const [messaging, toggle] = useDisclosure(`listing-message:${keptAs}`);
  const open = known !== null && actions.known !== undefined ? () => actions.known!.open(known.key) : null;
  const name = known?.name ?? session.name;
  const state = known === null || known.state === 'unknown' ? DOT[session.state] : known.state;
  return (
    <li data-name={name} data-messaging={messaging ? '' : undefined}>
      <ListLine
        mark={<StateDot state={state} />}
        name={open === null ? name : <button type="button" className="transcript-name-link" onClick={open}>{name}</button>}
        says={known?.doing ?? why ?? session.doing ?? session.made}
        fact={joined(session.project === shared ? null : session.project, session.machine, session.place, session.age)}
        title={session.held ?? undefined}
        acts={open === null && !canMessage ? null : (
          <>
            {open !== null && <ListAct label={LISTING.openNamed(name)} onClick={open}>{LISTING.open}</ListAct>}
            {canMessage && <ListAct label={LISTING.messageNamed(name)} expanded={messaging} onClick={toggle}>{LISTING.message}</ListAct>}
          </>
        )}
      />
      {canMessage && messaging && <PeerComposer appSessionId={from} target={{ address: session.address, name: session.name, mode: 'message' }} label={name} keptAs={`peer-composer:${keptAs}`} />}
    </li>
  );
}

const AGENT_DOT: Record<ListedAgent['state'], DotState> = { running: 'working', waiting: 'working', done: 'off', unknown: 'unknown' };
const AgentLine = ({ agent }: { agent: ListedAgent }) => (
  <li>
    <ListLine mark={<StateDot state={AGENT_DOT[agent.state]} />} name={agent.name ?? agent.task ?? agent.id.slice(0, 8)} says={agent.doing ?? (agent.name === null ? null : agent.task)} fact={joined(agent.type, agent.time)} />
  </li>
);

function MachineLine({ machine, project }: { machine: ListedMachine; project: string | null }) {
  const from = useRowSession();
  const known = useKnownMachine(machine.name);
  const actions = useActions();
  const online = known?.online ?? machine.online;
  const counts = known !== null && known.open !== null ? LISTING.sessions(known.working ?? 0, known.open) : null;
  // asked as it stands when the line is drawn; it draws again when what is known of the machine changes
  const start = online === true ? (actions.known?.newSessionOn(machine.name, from) ?? null) : null;
  const says = online === true ? counts : online === false ? (known?.since != null ? LISTING.offlineSince(whenWords(known.since)) : machine.since === null ? LISTING.offline : LISTING.offlineSince(/^\d{4}-\d\d-\d\dT/.test(machine.since) ? whenWords(machine.since) : machine.since)) : null;
  return (
    <li data-name={machine.name}>
      <ListLine
        mark={<StateDot state={online === true ? 'on' : online === false ? 'off' : 'unknown'} />}
        name={known?.here === true ? LISTING.here : machine.name}
        says={joined(says, machine.retired ? LISTING.retired : null)}
        fact={machine.hasProject === true ? LISTING.hasProject(project) : machine.canStart === false && online !== false ? machine.why : null}
        acts={start === null ? null : <ListAct label={LISTING.newSessionOn(machine.name)} onClick={start}>{LISTING.newSession}</ListAct>}
      />
    </li>
  );
}

const PAGES = 8;
function Pages({ cell, listing }: { cell: Cell; listing: Extract<Listing, { kind: 'pages' }> }) {
  const actions = useActions();
  const session = useRowSession();
  const [all, toggle] = useDisclosure(`pages:${cell.id}`);
  const shown = all ? listing.pages : listing.pages.slice(0, PAGES);
  return (
    <>
      <ul className="transcript-list">
        {shown.map((page) => (
          <li key={page.url}>
            <ListLine name={<button type="button" className="transcript-name-link" title={page.url} onClick={(event) => (event.metaKey ? actions.openExternal(page.url, session, { external: true }) : actions.openExternal(page.url, session))}>{page.title}</button>} fact={hostOf(page.url)} />
          </li>
        ))}
      </ul>
      {listing.pages.length > PAGES && <button type="button" className="transcript-list-foot" aria-expanded={all} onClick={toggle}>{all ? LISTING.fewer : LISTING.more(listing.pages.length - PAGES)}</button>}
    </>
  );
}

const Notes = ({ lines }: { lines: readonly string[] }) => (lines.length === 0 ? null : <p className="transcript-list-foot">{lines.join('\n')}</p>);

export function ListingDetail({ cell, listing }: { cell: Cell; listing: Listing }) {
  const live = useActions().known !== undefined; // a mount that knows no session draws every mark as it was listed
  switch (listing.kind) {
    case 'sessions': case 'found': {
      const sessions = listing.kind === 'sessions' ? listing.sessions : listing.found;
      const agents = listing.kind === 'sessions' ? listing.agents : [];
      const made = cell.endedAt ?? cell.startedAt;
      const projects = new Set(sessions.map((session) => session.project));
      const shared = listing.kind === 'sessions' && projects.size === 1 ? [...projects][0]! : null;
      return (
        <div>
          {sessions.length > 0 && <ul className="transcript-list">{sessions.map((session, i) => <SessionLine key={`${session.id ?? session.name}:${i}`} session={session} shared={shared} keptAs={`${cell.id}:${session.id ?? i}`} why={'why' in session ? (session as FoundSession).why : null} />)}</ul>}
          {agents.length > 0 && (
            <>
              {sessions.length > 0 && <p className="transcript-list-foot">{plural(agents.length, 'agent')}</p>}
              <ul className="transcript-list">{agents.map((agent) => <AgentLine key={agent.id} agent={agent} />)}</ul>
            </>
          )}
          <Notes lines={listing.rest} />
          {sessions.length > 0 && <p className="transcript-list-foot">{LISTING.listed(whenWords(made), wasToday(made), live)}</p>}
        </div>
      );
    }
    case 'machines':
      return (
        <div>
          <ul className="transcript-list">{machinesNow(listing).map((machine) => <MachineLine key={machine.name} machine={machine} project={listing.project} />)}</ul>
          <Notes lines={listing.rest} />
        </div>
      );
    case 'pages': return <Pages cell={cell} listing={listing} />;
    case 'stopped': return <Notes lines={[listing.why, listing.kept === true ? LISTING.kept(listing.branch) : listing.kept === false ? LISTING.notKept : null].filter((line): line is string => line !== null)} />;
  }
}
