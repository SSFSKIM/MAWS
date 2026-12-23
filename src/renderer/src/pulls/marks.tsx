// The mark on a session's row while a pull request it opened is open (docs/doperpowers/specs/2026-12-22-pull-requests-design.md,
// "In a session"). What each stands at is asked for all of them in one small request, every few minutes while the session
// list is on screen, sooner after an act or a report of a session's own, and never for one that was merged.
import { useEffect, useMemo } from 'react';
import { keepPreviousData, QueryClientProvider } from '@tanstack/react-query';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { pullKey, type CreatedPull, type PullRef } from '@shared/graph/pull-request';
import type { SessionRecord } from '@shared/graph/session';
import type { PullStand } from '@shared/ipc/schema/pulls';
import { useShown } from '../app/shown';
import { ipc } from '../ipc/client';
import { queryClient, useCommand } from '../ipc/query';
import { useSessions } from '../stores/sessions';
import { Tip } from '../ui/tip';
import { markWords } from './copy';
import { PullIcon } from './icons';
import { indexAuthors } from './sessions';

const EVERY_MS = 5 * 60_000;
const AT_MOST = 1_000; // the newest; main asks about none that it knows was merged

export interface PullMark { state: 'open' | 'draft'; words: string }
type Marks = ReadonlyMap<AppSessionId, PullMark>;
interface Opened { session: AppSessionId; pull: CreatedPull }
const usePullMarks = create<{ marks: Marks }>()(() => ({ marks: new Map() }));

const NONE = new Map<never, never>();
/** The pull requests that sessions on the list opened, each once and under its author, the newest first. */
export function openedBy(records: ReadonlyMap<AppSessionId, SessionRecord>): Opened[] {
  const opened = [...indexAuthors(records, NONE, []).made].flatMap(([key, session]): Opened[] => {
    const record = records.get(session)!;
    return record.archived ? [] : [{ session, pull: record.pullRequests!.find((pull) => pullKey(pull) === key)! }];
  });
  return opened.sort((a, b) => b.pull.at.localeCompare(a.pull.at)).slice(0, AT_MOST);
}

export function marksOf(opened: readonly Opened[], stands: readonly PullStand[]): Marks {
  const states = new Map(stands.map((stand) => [pullKey(stand), stand.state]));
  const open = Map.groupBy(opened.filter(({ pull }) => states.get(pullKey(pull)) === 'open' || states.get(pullKey(pull)) === 'draft'), ({ session }) => session);
  return new Map([...open].map(([session, these]) => {
    const state = these.some(({ pull }) => states.get(pullKey(pull)) === 'open') ? 'open' : 'draft';
    return [session, { state, words: markWords(these.map(({ pull }) => pull), state) }];
  }));
}

function setMarks(next: Marks): void {
  const { marks } = usePullMarks.getState();
  const kept = new Map([...next].map(([id, mark]) => { const was = marks.get(id); return [id, was?.words === mark.words && was.state === mark.state ? was : mark]; }));
  if (kept.size !== marks.size || [...kept].some(([id, mark]) => marks.get(id) !== mark)) usePullMarks.setState({ marks: kept });
}

/** Mounted once, with the session list, and on screen with it: reads what the marks say. */
export const PullMarks = () => <QueryClientProvider client={queryClient}><Reader /></QueryClientProvider>;

function Reader() {
  const records = useSessions((s) => s.records);
  const opened = useMemo(() => openedBy(records), [records]);
  const pulls = useMemo(() => opened.map(({ pull: { repository, number } }): PullRef => ({ repository, number })), [opened]);
  const shown = useShown();
  const some = pulls.length > 0;
  const { data } = useCommand('pulls.states', { pulls }, { enabled: shown && some, staleTime: 60_000, refetchInterval: EVERY_MS, refetchIntervalInBackground: false, refetchOnWindowFocus: true, placeholderData: keepPreviousData });
  useEffect(() => (some ? ipc.on('pulls.changed', () => void queryClient.invalidateQueries({ predicate: ({ queryKey }) => queryKey[1] === 'pulls.states' })) : undefined), [some]);
  const stands = data?.value ?? null;
  useEffect(() => {
    if (stands !== null) setMarks(marksOf(opened, stands));
    else if (opened.length === 0) setMarks(NONE);
  }, [opened, stands]);
  return null;
}

/** The hover card's line, which the row's focus opens: the mark in words. */
export function PullLine({ session }: { session: AppSessionId }) {
  const mark = usePullMarks((s) => s.marks.get(session));
  if (mark === undefined) return null;
  return (
    <p data-testid="hover-pull" className="m-0 flex min-w-0 items-center gap-1.5 text-fg-muted">
      <PullIcon className={`size-[13px] ${mark.state === 'open' ? 'text-success' : 'text-fg-faint'}`} />
      <span className="min-w-0 truncate">{mark.words}</span>
    </p>
  );
}

export function PullMark({ session }: { session: AppSessionId }) {
  const mark = usePullMarks((s) => s.marks.get(session));
  if (mark === undefined) return null;
  return (
    <Tip content={mark.words} description={null}>
      <span role="img" aria-label={mark.words} data-pull-mark={mark.state} className={`shrink-0 ${mark.state === 'open' ? 'text-success' : 'text-fg-faint'}`}>
        <PullIcon className="size-[13px]" />
      </span>
    </Tip>
  );
}
