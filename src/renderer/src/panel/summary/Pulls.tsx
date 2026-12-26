// The Pull requests card (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Binding 5): every pull request the session
// opened, from its record, each open one with the one thing in its way in the words the Pull requests page has for it.
// Those merged and closed are a count that opens in place. A row opens its tab, where every act and its question is.
// GitHub is asked by the page's own two batched reads, only while the card is on screen: what each stands at, and, while
// one is open, the list its title and verdict come from. An answer that is not fresh says when it is from.
import { useEffect, useMemo } from 'react';
import { keepPreviousData, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { formatClock } from '@shared/app/date-format';
import type { AppSessionId } from '@shared/graph/ids';
import { pullKey, type CreatedPull } from '@shared/graph/pull-request';
import type { PullRow, PullState } from '@shared/ipc/schema/pulls';
import { useShown } from '../../app/shown';
import { ipc } from '../../ipc/client';
import { queryClient, useCommand } from '../../ipc/query';
import { PULLS, troubleWords } from '../../pulls/copy';
import { PullIcon } from '../../pulls/icons';
import { openPullTab } from '../../pulls/open';
import { TONE } from '../../pulls/parts';
import { EVERY_MS, listAgain, usePullsChanged } from '../../pulls/read';
import { repositoriesElsewhere } from '../../pulls/sessions';
import { standingOf } from '../../pulls/standing';
import { useSessions } from '../../stores/sessions';
import { Standing } from '../../ui/standing';
import { CARDS_COPY } from '../copy';
import { useHeldRecord } from '../../lane-a/terminal-records';
import { CardFrame, FOCUS, MoreButton, ROW, useCardChoice } from './parts';

const COPY = CARDS_COPY.pulls;
const ASKED = { staleTime: 10_000, refetchInterval: EVERY_MS, refetchIntervalInBackground: false, refetchOnWindowFocus: true, placeholderData: keepPreviousData } as const;
const NONE: readonly CreatedPull[] = [];

export function PullsCard({ appSessionId }: { appSessionId: AppSessionId }) {
  const made = useHeldRecord(appSessionId)?.pullRequests ?? NONE;
  if (made.length === 0) return null;
  return (
    <QueryClientProvider client={queryClient}>
      <Pulls appSessionId={appSessionId} made={made} />
    </QueryClientProvider>
  );
}

interface One { pull: CreatedPull; state: PullState | null; row: PullRow | null }

function Pulls({ appSessionId, made }: { appSessionId: AppSessionId; made: readonly CreatedPull[] }) {
  usePullsChanged();
  const client = useQueryClient();
  useEffect(() => ipc.on('pulls.changed', () => void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[1] === 'pulls.states' })), [client]);
  const shown = useShown();
  const refs = useMemo(() => [...made].reverse().map(({ repository, number }) => ({ repository, number })), [made]);
  const states = useCommand('pulls.states', { pulls: refs }, { ...ASKED, enabled: shown });
  const stands = states.data?.value ?? null;
  const openNow = stands === null || stands.some(({ state }) => state === 'open' || state === 'draft');
  const projects = useSessions((s) => s.projects);
  const also = useMemo(() => repositoriesElsewhere(projects), [projects]);
  const list = useCommand('pulls.list', { finished: false, also, again: false }, { ...ASKED, enabled: shown && openNow && stands !== null });
  const all = useMemo(() => {
    const at = new Map((stands ?? []).map((stand) => [pullKey(stand), stand.state]));
    const rows = new Map((list.data?.value?.rows ?? []).map((row) => [pullKey(row), row]));
    return [...made].reverse().map((pull): One => {
      const row = rows.get(pullKey(pull)) ?? null;
      const state = at.get(pullKey(pull)) ?? row?.state ?? null;
      return { pull, state, row: state === 'open' || state === 'draft' ? row : null };
    });
  }, [made, stands, list.data]);
  const over = useCardChoice(appSessionId, 'pulls-finished', false);
  const finished = all.filter(({ state }) => state === 'merged' || state === 'closed');
  const open = all.filter((one) => !finished.includes(one));
  const trouble = states.data?.trouble ?? list.data?.trouble ?? null;
  const readAt = list.data?.readAt ?? states.data?.readAt ?? null;
  const again = () => {
    void states.refetch();
    void listAgain(client, false, also);
  };
  // what could not be read is a failure only while nothing is held of any of them; else what is held is drawn, and as of when
  const why = trouble === null ? (states.error?.message ?? null) : troubleWords(trouble);
  const held = stands !== null || all.some(({ state }) => state !== null);
  const failure = held ? null : why;
  const numberOpen = open.filter(({ state }) => state !== null).length;
  return (
    <CardFrame title={COPY.title} right={numberOpen > 0 ? `${numberOpen} ${COPY.open}` : null}>
      {!held && failure === null ? (
        <Standing inCard className="px-1.5! pb-0!" state={{ kind: 'reading', what: COPY.reading, held: Math.min(made.length, 3), retry: again }} />
      ) : (
        open.map((one) => <PullLine key={pullKey(one.pull)} appSessionId={appSessionId} one={one} />)
      )}
      {failure !== null && <Standing inCard className="px-1.5! pb-1!" state={{ kind: 'failed', title: COPY.couldNot, reason: failure, retry: again }} />}
      {held && why !== null && <Stale why={why} readAt={readAt} />}
      {finished.length > 0 && (
        <MoreButton expanded={over.open} onClick={over.onToggle}>
          {COPY.finished(finished.filter(({ state }) => state === 'merged').length, finished.filter(({ state }) => state === 'closed').length)}
        </MoreButton>
      )}
      {over.open && finished.map((one) => <PullLine key={pullKey(one.pull)} appSessionId={appSessionId} one={one} />)}
    </CardFrame>
  );
}

const Stale = ({ why, readAt }: { why: string; readAt: string | null }) => (
  <p role="status" className="m-0 px-1.5 pb-1 text-ui-sm text-fg-muted">{readAt === null ? why : COPY.asOf(formatClock(Date.parse(readAt)), why)}</p>
);

function PullLine({ appSessionId, one: { pull, state, row } }: { appSessionId: AppSessionId; one: One }) {
  const standing = row === null ? null : standingOf(row);
  const words = standing?.words ?? (state === null ? COPY.unread : PULLS.state[state]);
  const name = `#${pull.number}${row === null ? '' : ` ${row.title}`}`;
  return (
    <button type="button" data-pull={pullKey(pull)} title={`${name}, ${pull.repository}`} onClick={() => openPullTab(appSessionId, { repository: pull.repository, number: pull.number })} className={`${ROW} ${FOCUS} hover:bg-bg-hover`}>
      <span aria-hidden className="grid size-[15px] shrink-0 place-items-center text-fg-muted"><PullIcon className="size-3.5" /></span>
      <span className="min-w-0 truncate">{name}</span>
      <span className={`ml-auto max-w-[45%] shrink-0 truncate text-ui-sm ${standing === null ? 'text-fg-muted' : TONE[standing.tone]}`}>{words}</span>
    </button>
  );
}
