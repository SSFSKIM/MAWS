// The Projects page's grid (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The Projects page and one
// project's list"): the projects with something open, then the rest, then what the grid leaves out. Cards hold still
// while the pointer or the keyboard is on them. Several are removed at once from here.
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { readable, useWhileShown, type ReadableStore } from '../app/shown';
import { useKept, usePagePlace } from '../pages/place';
import { QUIET, SECONDARY, PRIMARY } from '../sessions/ui';
import { removeProjects } from '../sessions/actions';
import { runAddProject, useAddProjectEnabled } from '../sidebar/project-actions';
import { machineOfRow, type RowKey } from '../stores/org-projects';
import { usePeople } from '../stores/people';
import { useSessions } from '../stores/sessions';
import { useTriage } from '../triage/store';
import { placesStore, type Filing, type GroupKey, type Places } from '../triage/places';
import { useFiling, useGroupNames } from '../triage/use-places';
import { PlusIcon } from '../ui/icons';
import { QuietSpinner } from '../ui/spinner';
import { UNAVAILABLE_LOOK, UnavailableButton } from '../ui/tip';
import { SearchField } from '../widgets/plugins/LibraryHeader';
import { PROJECTS } from './copy';
import { gridOf, heldGrid, isProject, leftOutOf, leftOutWords, removedOf, steadyGrid, type Card, type Grid } from './grid';
import { LeftOut } from './LeftOut';
import { useFolders, useShortPath } from './names';
import { listOf } from './open';
import { PageMenu } from './PageMenu';
import { ProjectCard } from './ProjectCard';
import { useBackAt } from './use-back-at';

const sessionsStore = readable(useSessions);
const triageStore = readable(useTriage);

// The grid as it is drawn, the same object until something on it changes
function gridSelector(): (places: Places, filing: Filing, people: ReadonlySet<string>) => Grid {
  let last: { places: Places; filing: Filing; people: ReadonlySet<string>; grid: Grid } | null = null;
  return (places, filing, people) => {
    if (last === null || last.places !== places || last.filing !== filing || last.people !== people) {
      last = { places, filing, people, grid: steadyGrid(gridOf(filing, places.of, people), last?.grid ?? null) };
    }
    return last.grid;
  };
}
// `filing` beside the places: a project with no session comes and goes without any session's place changing
function useGrid(filing: Filing, holding: boolean): Grid {
  const people = usePeople((s) => s.on);
  const [select] = useState(gridSelector);
  const grid = useWhileShown(placesStore as ReadableStore<Places>, (places) => select(places, filing, people));
  const [settled, setSettled] = useState(grid);
  if (!holding && settled !== grid) setSettled(grid);
  return holding && settled !== grid ? heldGrid(grid, settled) : grid;
}

export function ProjectGrid({ from }: { from: GroupKey | null }) {
  const [on, setOn] = useState({ pointer: false, keyboard: false });
  const filing = useFiling();
  const grid = useGrid(filing, on.pointer || on.keyboard);
  const nameOf = useGroupNames();
  const folderOf = useFolders();
  const pathOf = useShortPath();
  const projects = useWhileShown(sessionsStore, (s) => s.projects);
  const loaded = useWhileShown(sessionsStore, (s) => s.loaded);
  const gone = useWhileShown(triageStore, (s) => s.gone);
  const canAdd = useAddProjectEnabled();
  const { go } = usePagePlace();
  const [query, setQuery] = useKept('query', '');
  const [picks, setPicks] = useState<ReadonlySet<RowKey> | null>(null);
  const [at, setAt] = useState<GroupKey | null>(from);
  const scroller = useRef<HTMLDivElement>(null);
  const select = useRef<HTMLButtonElement>(null);
  useBackAt(scroller, from);

  const q = query.trim().toLowerCase();
  const holds = (...words: string[]) => q === '' || words.some((word) => word.toLowerCase().includes(q));
  const matches = ({ key }: Card) => {
    const folder = folderOf(key);
    return holds(nameOf(key), ...(folder === null ? [] : [folder.path, folder.project.directory]));
  };
  const active = grid.active.filter(matches);
  const rest = grid.rest.filter(matches);
  const cards = [...active, ...rest];
  const there = new Set<GroupKey>([...grid.active, ...grid.rest].map(({ key }) => key));
  const picked = picks === null ? null : [...picks].filter((key) => there.has(key));
  const stop = cards.some(({ key }) => key === at) ? at : (cards[0]?.key ?? null);

  const left = useMemo(() => leftOutOf(filing, gone), [filing, gone]);
  const removed = useMemo(() => removedOf(projects.values()), [projects]);
  const leftShown = left.filter(({ project }) => holds(project.name, project.directory, pathOf(project)));
  const removedShown = removed.filter((project) => holds(project.name, project.directory, pathOf(project)));

  const press = (key: GroupKey) => {
    setAt(key);
    if (picks === null) go(listOf(key));
    else if (isProject(key)) {
      const next = new Set(picks);
      if (!next.delete(key)) next.add(key);
      setPicks(next);
    }
  };
  const stopPicking = () => {
    setPicks(null);
    requestAnimationFrame(() => select.current?.focus({ preventScroll: true }));
  };
  const remove = async () => {
    if (picked !== null && picked.length > 0 && (await removeProjects(picked))) stopPicking();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' && picks !== null && !event.defaultPrevented && !event.nativeEvent.isComposing) {
      event.preventDefault();
      stopPicking();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || !(event.target instanceof HTMLElement)) return;
    const from = event.target.closest('[data-project-card]');
    const search = event.target.matches('[data-widget-search]');
    if (from === null && !(search && event.key === 'ArrowDown')) return;
    const to = nextCard(event.currentTarget, from, event.key);
    if (to === null) return;
    event.preventDefault();
    to.focus();
  };

  const face = (card: Card) => {
    const { key } = card;
    const folder = folderOf(key);
    const machine = machineOfRow(key);
    const registry = filing.index.orgs.get(key as RowKey)?.registry;
    const menu = folder !== null ? `project:${folder.project.id}` : machine !== null ? `machine:${machine}` : registry !== undefined ? `registry:${registry.id}` : null;
    return (
      <ProjectCard
        key={key}
        card={card}
        name={nameOf(key)}
        folder={folder}
        menu={menu}
        picked={picks === null ? null : picks.has(key as RowKey)}
        pickable={isProject(key)}
        stop={stop === key}
        onPress={press}
      />
    );
  };
  const place = (title: string, of: Card[], pickAll: boolean) => of.length > 0 && (
    <section className="mb-6">
      <div className="mb-2.5 flex h-6 items-center gap-2">
        <h2 className="m-0 text-ui font-medium text-fg-muted">{title}</h2>
        {pickAll && picks !== null && (
          <button type="button" onClick={() => setPicks(new Set([...picks, ...of.flatMap(({ key }) => (isProject(key) ? [key] : []))]))} className={`${QUIET} text-ui-sm`}>
            {PROJECTS.selectAll}
          </button>
        )}
      </div>
      <ul aria-label={title} className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(268px,1fr))] gap-3 p-0">{of.map(face)}</ul>
    </section>
  );

  return (
    <PageMenu>
      <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
        <div className="mx-auto flex w-full max-w-[1180px] shrink-0 flex-wrap items-center gap-2.5 px-6 pt-5 pb-3 @max-lg/projects:px-3">
          <SearchField label={PROJECTS.search} value={query} onChange={setQuery} className="h-8 w-64" />
          <span className="flex-1" />
          {picked !== null ? (
            <>
              <span role="status" className="text-ui-sm text-fg-muted tabular-nums">{PROJECTS.selected(picked.length)}</span>
              <button type="button" onClick={stopPicking} className={SECONDARY}>{PROJECTS.cancel}</button>
              <button type="button" disabled={picked.length === 0} onClick={() => void remove()} className={PRIMARY}>{PROJECTS.remove}</button>
            </>
          ) : (
            <>
              {there.size > 0 && <button ref={select} type="button" onClick={() => setPicks(new Set())} className={QUIET}>{PROJECTS.select}</button>}
              <UnavailableButton reason={canAdd ? null : PROJECTS.unavailable}>
                <button type="button" onClick={runAddProject} className={`${SECONDARY} ${UNAVAILABLE_LOOK} inline-flex items-center gap-1.5`}>
                  <PlusIcon className="size-4" />
                  {PROJECTS.addProject}
                </button>
              </UnavailableButton>
            </>
          )}
        </div>
        <div ref={scroller} data-projects-scroll className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
          <div
            className="mx-auto w-full max-w-[1180px] px-6 pt-1 pb-8 @max-lg/projects:px-3"
            onPointerEnter={() => setOn((was) => ({ ...was, pointer: true }))}
            onPointerLeave={() => setOn((was) => ({ ...was, pointer: false }))}
            onFocus={(event) => {
              const key = event.target.getAttribute('data-project-card') as GroupKey | null;
              if (key !== null) setAt(key);
              setOn((was) => ({ ...was, keyboard: true }));
            }}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setOn((was) => ({ ...was, keyboard: false }));
            }}
          >
            {!loaded && projects.size === 0 ? (
              <div className="flex py-3"><QuietSpinner label={PROJECTS.loading} /></div>
            ) : cards.length === 0 && leftShown.length === 0 && removedShown.length === 0 ? (
              <p className="m-0 py-3 text-fg-muted">{q === '' ? PROJECTS.none : PROJECTS.noMatch}</p>
            ) : (
              <>
                {q !== '' && cards.length === 0 && <p className="m-0 mb-6 py-3 text-fg-muted">{PROJECTS.noMatch}</p>}
                {place(PROJECTS.active, active, false)}
                {place(PROJECTS.rest, rest, true)}
                {leftShown.length > 0 && (
                  <LeftOut line={leftOutWords(left)} label={PROJECTS.leftOut} open={q !== ''}
                    folders={leftShown.map(({ project, why }) => ({ project, gone: why === 'gone', why: why === 'gone' ? PROJECTS.folderGone : PROJECTS.temporary }))} />
                )}
                {removedShown.length > 0 && (
                  <LeftOut line={PROJECTS.removedLine(removed.length)} label={PROJECTS.removed} open={q !== ''}
                    folders={removedShown.map((project) => ({ project, gone: gone.has(project.id), why: gone.has(project.id) ? PROJECTS.folderGone : null }))} />
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </PageMenu>
  );
}

/** The card an arrow key goes to from `from`, by where the cards are drawn; the first one from the search field. */
function nextCard(page: HTMLElement, from: Element | null, key: string): HTMLElement | null {
  const cards = [...page.querySelectorAll<HTMLElement>('[data-project-card]')];
  if (from === null) return cards[0] ?? null;
  const i = cards.indexOf(from as HTMLElement);
  if (key === 'ArrowRight') return cards[i + 1] ?? null;
  if (key === 'ArrowLeft') return cards[i - 1] ?? null;
  if (key === 'Home') return cards[0] ?? null;
  if (key === 'End') return cards.at(-1) ?? null;
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return null;
  const down = key === 'ArrowDown';
  const here = from.getBoundingClientRect();
  const boxes = cards.map((card) => ({ card, box: card.getBoundingClientRect() })).filter(({ box }) => (down ? box.top > here.top + 1 : box.top < here.top - 1));
  if (boxes.length === 0) return null;
  const line = down ? Math.min(...boxes.map(({ box }) => box.top)) : Math.max(...boxes.map(({ box }) => box.top));
  const off = ({ box }: { box: DOMRect }) => Math.abs(box.left - here.left);
  return boxes.filter(({ box }) => Math.abs(box.top - line) < 1).sort((a, b) => off(a) - off(b))[0]!.card;
}
