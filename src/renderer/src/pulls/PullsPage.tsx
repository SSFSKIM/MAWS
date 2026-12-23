// The Pull requests page: the open pull requests of every project's repository on GitHub, by what they need, the
// finished ones apart (docs/doperpowers/specs/2026-12-22-pull-requests-design.md, "The page"). Its name and its way back
// are the title bar's. A row opens beside the list. It reads GitHub only while it is on screen. As a tab of a session
// (`pages/PageTab.tsx`) it is left by itself, and a row opens as another tab of that session.
import { ToggleGroup } from 'radix-ui';
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { pullKey, type PullRef } from '@shared/graph/pull-request';
import type { PullList, PullRow } from '@shared/ipc/schema/pulls';
import { dateFormats } from '@shared/app/date-format';
import { useKept, usePagePlace } from '../pages/place';
import { shownSession } from '../panel/host';
import { openSessionTab } from '../projects/open';
import { SECONDARY } from '../sessions/ui';
import { useSessions } from '../stores/sessions';
import { NamedGlyph } from '../ui/glyph';
import { QuietSpinner } from '../ui/spinner';
import { SearchField } from '../widgets/plugins/LibraryHeader';
import { titleOfSession } from './acts';
import { PULLS, SHEET, troubleWords, VIEW } from './copy';
import { RefreshIcon } from './icons';
import { openPullTab } from './open';
import { NOTE } from './parts';
import { PullView } from './PullView';
import { listAgain, usePullsChanged, useList } from './read';
import { Row } from './Row';
import { authorIn, repositoriesElsewhere, useAuthors } from './sessions';
import { AskSheet, SeveralSheet } from './sheets';
import { standingOf, type Group } from './standing';
import { usePage, usePageHere } from './store';

const GROUPS: readonly Group[] = ['ready', 'settle', 'waiting'];
const NO_PROJECTS: PullList['projects'] = [];
const rowsIn = (list: HTMLElement): HTMLElement[] => [...list.querySelectorAll<HTMLElement>('[data-pull-row]')];

export function PullsPage() {
  const { finished, search, open: beside } = usePage();
  const { setState: setPage } = usePageHere();
  const { tab } = usePagePlace();
  const open = tab === null ? beside : null;
  // in a tab, one is a tab of its own of the same session, as from a link
  const show = (pull: PullRef) => (tab === null ? setPage({ open: pull }) : openPullTab(shownSession(), pull));
  const projects = useSessions((s) => s.projects);
  const loaded = useSessions((s) => s.loaded);
  const also = useMemo(() => repositoriesElsewhere(projects), [projects]);
  const { data, isPending, isPlaceholderData, error } = useList(finished, also);
  usePullsChanged();
  const client = useQueryClient();
  const [reading, setReading] = useState(false);
  const value = isPlaceholderData ? null : (data?.value ?? null);
  const own = data?.value?.projects ?? NO_PROJECTS;
  const authors = useAuthors(own);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [at, setAt] = useKept<string | null>('row', null);
  const [asking, setAsking] = useState<{ kind: 'one'; row: PullRow } | { kind: 'merge' | 'close'; rows: PullRow[]; left: number } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const focused = useRef<{ element: HTMLElement; index: number } | null>(null);

  const rows = useMemo(() => {
    const wanted = search.trim().toLowerCase();
    return (value?.rows ?? []).map((row) => ({ row, key: pullKey(row), standing: standingOf(row), author: authorIn(authors, row) }))
      .filter(({ row, author }) => wanted === '' || `${row.title} ${row.repository} #${row.number} ${row.author ?? ''} ${row.head.ref} ${author.made === null ? '' : titleOfSession(author.made)}`.toLowerCase().includes(wanted));
  }, [value, authors, search]);
  const groups = finished ? (['finished'] as const) : GROUPS;
  const drawn = groups.map((group) => ({ group, rows: rows.filter((each) => each.standing.group === group) }));
  const stops = drawn.flatMap((each) => each.rows);
  const stop = stops.some(({ key }) => key === at) ? at : (stops[0]?.key ?? null);
  const chosen = rows.filter(({ key }) => picked.has(key));
  const openKey = open === null ? null : pullKey(open);

  // A row that goes while the keyboard is on it, merged by its own press or by someone else, hands it to its neighbour.
  useLayoutEffect(() => {
    const had = focused.current;
    if (had === null || had.element.isConnected || (document.activeElement !== null && document.activeElement !== document.body)) return;
    const left = list.current === null ? [] : rowsIn(list.current);
    focused.current = null;
    left[Math.min(had.index, left.length - 1)]?.focus({ preventScroll: true });
  });

  const pick = (key: string) => setPicked((was) => {
    const next = new Set(was);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const onKey = (event: KeyboardEvent<HTMLElement>, row: PullRow) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Enter') show({ repository: row.repository, number: row.number });
    else if (event.key === ' ') pick(pullKey(row));
    else {
      const all = rowsIn(list.current!);
      const i = all.indexOf(event.currentTarget);
      const to = event.key === 'ArrowDown' ? all[i + 1] : event.key === 'ArrowUp' ? all[i - 1] : event.key === 'Home' ? all[0] : event.key === 'End' ? all.at(-1) : null;
      if (to === null) return;
      to?.focus();
      to?.scrollIntoView({ block: 'nearest' });
    }
    event.preventDefault();
  };
  const closeView = () => {
    setPage({ open: null });
    if (list.current !== null) (rowsIn(list.current).find((row) => row.dataset.pullRow === openKey) ?? list.current.querySelector<HTMLElement>('[tabindex="0"]'))?.focus({ preventScroll: true });
  };
  // Esc leaves what it is in, one thing at a time: the view beside the list, then what is selected, then the page
  const escape = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || (event.target as Element).closest('[role="dialog"], [role="menu"]') !== null) return;
    if ((event.target as Element).matches('textarea, input:not([type="checkbox"])')) return; // the page's own handler leaves a field first (DestinationPage)
    if (open !== null) closeView();
    else if (picked.size > 0) setPicked(new Set());
    else return;
    event.preventDefault();
  };
  const showFinished = (next: boolean) => {
    setPicked(new Set());
    setPage({ finished: next });
  };
  const readNow = () => {
    setReading(true);
    void listAgain(client, finished, also).finally(() => setReading(false));
  };
  const several = (kind: 'merge' | 'close') => {
    const fit = chosen.filter(({ row, standing }) => (kind === 'merge' ? standing.group === 'ready' && row.method !== null : row.state === 'open' || row.state === 'draft')).map(({ row }) => row).slice(0, 50);
    setAsking({ kind, rows: fit, left: chosen.length - fit.length });
  };
  const ready = chosen.some(({ row, standing }) => standing.group === 'ready' && row.method !== null);

  const trouble = data?.trouble ?? null;
  const told = trouble !== null ? `${troubleWords(trouble)}${data?.readAt != null ? ` ${VIEW.asOf(dateFormats().clock(Date.parse(data.readAt)))}` : ''}` : error !== null ? error.message : null;
  const empty = value === null ? null : value.repositories.length === 0 && value.refused.length === 0 ? PULLS.noProjects : search.trim() !== '' && value.rows.length > 0 ? PULLS.noMatch : finished ? PULLS.nothingFinished : PULLS.nothing;
  const segment = 'h-6 rounded-sm px-2.5 text-ui text-fg-muted outline-focus hover:text-fg focus-visible:outline-2 data-[state=on]:bg-bg data-[state=on]:text-fg data-[state=on]:ring-1 data-[state=on]:ring-border';
  return (
    <div className="@container/pulls relative flex h-full min-h-0 min-w-0 bg-bg text-ui text-fg" onKeyDown={escape}>
      <div className="@container/list flex min-w-0 flex-1 flex-col">
        <div className="flex h-11 shrink-0 items-center gap-2.5 border-b border-border px-5">
          <ToggleGroup.Root type="single" aria-label={PULLS.which} value={finished ? 'finished' : 'open'} onValueChange={(next) => next !== '' && showFinished(next === 'finished')} className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-bg-active p-0.5">
            <ToggleGroup.Item value="open" className={segment}>{PULLS.open}</ToggleGroup.Item>
            <ToggleGroup.Item value="finished" className={segment}>{PULLS.finished}</ToggleGroup.Item>
          </ToggleGroup.Root>
          <span className="flex-1" />
          <SearchField label={PULLS.searchLabel} value={search} onChange={(next) => setPage({ search: next })} className="w-48 shrink" />
          <NamedGlyph label={PULLS.refresh} aria-busy={reading || undefined} onClick={readNow}>{reading ? <QuietSpinner label={PULLS.reading} /> : <RefreshIcon className="size-4" />}</NamedGlyph>
        </div>
        <div
          ref={list}
          data-pull-list=""
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 pt-3 pb-6"
          onFocus={(event) => {
            const row = event.target.closest<HTMLElement>('[data-pull-row]');
            if (row === null) return;
            focused.current = { element: row, index: rowsIn(event.currentTarget).indexOf(row) };
            setAt(row.dataset.pullRow!);
          }}
          onBlur={(event) => {
            if (event.target.isConnected && !event.currentTarget.contains(event.relatedTarget)) focused.current = null;
          }}
        >
          {told !== null && (
            <div role="status" className="mx-2 mb-3 flex items-center gap-2.5 rounded-md border border-border bg-bg-raised py-2 pr-2 pl-3 text-fg-muted">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{told}</span>
              <button type="button" disabled={reading} onClick={readNow} className={SECONDARY}>{VIEW.tryAgain}</button>
            </div>
          )}
          {!loaded || ((isPending || isPlaceholderData) && value === null) ? (
            <p className="m-0 px-2"><QuietSpinner label={PULLS.reading} /></p>
          ) : (
            stops.length === 0 && empty !== null && <p className="m-0 px-2 text-fg-muted">{empty}</p>
          )}
          {drawn.map(({ group, rows: these }) => these.length > 0 && (
            <section key={group} aria-label={PULLS.groups[group]} className="mb-3.5">
              {!finished && <h2 className="mt-0 mb-1 px-2 text-ui font-semibold">{PULLS.groups[group]}<span className="ml-1.5 font-normal text-fg-faint tabular-nums">{these.length}</span></h2>}
              <div role="grid" aria-label={PULLS.groups[group]} aria-multiselectable={!finished || undefined}>
                {these.map(({ row, key, standing, author }) => (
                  <Row
                    key={key}
                    row={row}
                    standing={standing}
                    author={author}
                    stop={stop === key}
                    open={openKey === key}
                    picked={picked.has(key)}
                    picking={picked.size > 0}
                    onPick={finished ? null : () => pick(key)}
                    onOpen={() => show({ repository: row.repository, number: row.number })}
                    onKey={onKey}
                    onMerge={standing.group === 'ready' && row.method !== null ? () => setAsking({ kind: 'one', row }) : null}
                    onSession={openSessionTab}
                  />
                ))}
              </div>
            </section>
          ))}
          {value?.refused.map(({ repository, detail }) => <p key={repository} className={`${NOTE} px-2 text-ui-sm`}>{PULLS.refused(repository, detail)}</p>)}
          {value !== null && value.more.length > 0 && <p className={`${NOTE} px-2 text-ui-sm`}>{PULLS.more(value.more)}</p>}
        </div>
        {chosen.length > 0 && (
          <div role="toolbar" aria-label={PULLS.selected(chosen.length)} className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border px-3 py-2">
            <span role="status" className="min-w-0 flex-1 px-2">{PULLS.selected(chosen.length)}</span>
            <button type="button" disabled={!ready} onClick={() => several('merge')} className={SECONDARY}>{PULLS.mergeReady}</button>
            <button type="button" onClick={() => several('close')} className={SECONDARY}>{PULLS.close}</button>
            <button type="button" onClick={() => setPicked(new Set())} className={SECONDARY}>{PULLS.cancel}</button>
          </div>
        )}
      </div>
      {open !== null && (
        <aside aria-label={SHEET.beside} className="w-[46%] max-w-[900px] min-w-[390px] shrink-0 border-l border-border bg-bg @max-[840px]/pulls:absolute @max-[840px]/pulls:inset-y-0 @max-[840px]/pulls:right-0 @max-[840px]/pulls:z-30 @max-[840px]/pulls:w-[min(100%,560px)] @max-[840px]/pulls:min-w-0 @max-[840px]/pulls:shadow-(--shadow-float)">
          <PullView pull={open} projects={own} onClose={closeView} />
        </aside>
      )}
      {asking?.kind === 'one' && <AskSheet question={{ act: 'merge', pulls: [{ repository: asking.row.repository, number: asking.row.number, head: asking.row.head.oid, base: asking.row.base, method: asking.row.method!, queue: asking.row.queue }] }} view={{ ...asking.row, methods: [asking.row.method!] }} onClose={() => setAsking(null)} />}
      {asking !== null && asking.kind !== 'one' && asking.rows.length > 0 && <SeveralSheet kind={asking.kind} rows={asking.rows} left={asking.left} onClose={() => setAsking(null)} onDone={() => setPicked(new Set())} />}
    </div>
  );
}
