// What the sessions told the person (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Messages"): the projects at
// the left with what is unread in each, and the chosen one's messages, or all, at the right (./Feed.tsx). What members of
// teams say is counted apart, on the line it stands behind.
import { useEffect, useMemo, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { readable, useWhileShown } from '../../app/shown';
import { useNow } from '../../app/use-now';
import { INBOX } from '../../inbox/copy';
import { useInboxMessages } from '../../inbox/messages-store';
import { NO_PROJECT, projectRows, type InboxProject, type ProjectRow } from '../../inbox/model';
import { useInboxWaiting } from '../../inbox/waiting';
import { ageOf } from '../../task-board/words';
import { placesStore, type GroupKey } from '../../triage/places';
import { useGroupNames } from '../../triage/use-places';
import { useFleetLeft, useFleetLeftHere } from '../left';
import { ROW, TwoPane } from '../TwoPane';
import { Feed } from './Feed';
import { membersIn, NOBODY } from './members';

const messagesStore = readable(useInboxMessages);

export function MessagesPart() {
  const store = useFleetLeftHere();
  const project = useFleetLeft((s) => s.project);
  const message = useFleetLeft((s) => s.message);
  const told = useWhileShown(messagesStore, (s) => s.projects);
  const by = useWhileShown(messagesStore, (s) => s.by);
  const filer = useInboxWaiting((s) => s.filer);
  const names = useGroupNames();
  const stood = useMembers();
  const members = by === null ? NOBODY : stood;

  const rows = useMemo(() => {
    const inTeams = new Set(members);
    const inside = new Map<string, number>();
    for (const { id, project: place, unread } of by ?? []) if (inTeams.has(id)) inside.set(place, (inside.get(place) ?? 0) + unread);
    return projectRows(told ?? [], filer, inside);
  }, [told, by, filer, members]);
  // one read to its end stays where it stands in the list; a project that spoke for the first time comes first
  const [order, setOrder] = useState<readonly InboxProject[]>([]);
  const come = rows.flatMap(({ key }) => (order.includes(key) ? [] : [key]));
  if (come.length > 0) setOrder([...come, ...order]);
  const listed = order.flatMap((key) => rows.find((row) => row.key === key) ?? []);

  const nameOf = ({ key, given }: Pick<ProjectRow, 'key' | 'given'>): string => (key.startsWith('sminos:') ? (given ?? names('chats')) : names(key as GroupKey));
  const [turned, setTurned] = useState(false); // narrow: the projects are in the messages' place
  const choose = (next: InboxProject | null) => {
    store.setState({ project: next, message: null });
    setTurned(false);
  };
  const row = project === null ? null : (rows.find(({ key }) => key === project) ?? null);
  const all = rows.reduce((n, { unread }) => n + unread, 0);
  const ids = project === null ? null : (row?.ids ?? []);
  const title = project === null ? INBOX.all : nameOf(row ?? { key: project, given: null });
  return (
    <TwoPane
      name={INBOX.projects}
      listed={turned}
      list={
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          <Project name={INBOX.all} current={project === null} unread={all} onChoose={() => choose(null)} />
          {listed.map((each) => (
            <Project key={each.key} project={each.key} name={nameOf(each)} current={each.key === project} unread={each.unread} lastAt={each.lastAt} onChoose={() => choose(each.key)} />
          ))}
        </ul>
      }
    >
      <Feed
        key={`${project} ${ids === null ? '' : [...ids].sort().join('\n')}`}
        title={title}
        ids={ids}
        unread={project === null ? all : (row?.unread ?? 0)}
        inside={project === null ? rows.reduce((n, each) => n + each.inside, 0) : (row?.inside ?? 0)}
        members={members}
        nameOf={project === null ? (id) => nameOf(rows.find((each) => each.ids.includes(id)) ?? { key: NO_PROJECT, given: null }) : null}
        led={message}
        onProjects={() => setTurned(true)}
        onAsked={(asks) => store.setState({ part: 'questions', asks })}
      />
    </TwoPane>
  );
}

const SETTLE_MS = 250;
/** The members of teams. While the person writes a reply they stand as they were: its message must not leave from under it. */
function useMembers(): readonly AppSessionId[] {
  const now = useWhileShown(placesStore, membersIn);
  const [stood, setStood] = useState(now);
  useEffect(() => {
    if (stood === now) return;
    const timer = setInterval(() => document.activeElement?.matches('[data-messages] textarea') !== true && setStood(now), SETTLE_MS);
    return () => clearInterval(timer);
  }, [stood, now]);
  return stood;
}

function Project({ project, name, current, unread, lastAt = null, onChoose }: { project?: InboxProject; name: string; current: boolean; unread: number; lastAt?: number | null; onChoose(): void }) {
  const now = useNow();
  return (
    <li data-messages-project={project ?? ''}>
      <button type="button" aria-current={current} onClick={onChoose} className={`${ROW} ${unread > 0 || current ? '' : 'text-fg-muted'}`}>
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {unread > 0 ? (
          <span role="img" data-messages-unread="" aria-label={INBOX.unread(unread)} className="shrink-0 rounded-full bg-accent-soft px-1.5 text-ui-sm font-medium text-accent tabular-nums">{unread}</span>
        ) : (
          lastAt !== null && <span className="shrink-0 text-ui-sm font-normal text-fg-faint tabular-nums">{ageOf(new Date(lastAt).toISOString(), now)}</span>
        )}
      </button>
    </li>
  );
}
