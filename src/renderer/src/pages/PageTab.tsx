// The one tool that draws a page of the sidebar as a tab: a declaration for each page (`pageTools`), the same body for all.
// The tab holds the page's address and how it was left (`place.ts`), stores both for the next start, and keeps where it was
// scrolled while it is behind another tab, when it has no body. What stands in the title bar over the page, the way back
// from a project's list or, where there is no room beside the list, from a task's card, stands over the tab's body here.
//
// While the same page is open beside the sidebar, which covers the tab, only that one is drawn: each keeps its own state,
// and what one page may have open once (a sheet, the board's reads) is open once.
import { useEffect, useLayoutEffect, useRef, type ComponentType, type FocusEvent, type KeyboardEvent, type RefObject, type UIEvent } from 'react';
import { createStore, useStore, type StoreApi } from 'zustand';
import { DestinationSchema, type Destination } from '@shared/ipc/schema/layout';
import { escapeTaker } from '../destination/escape';
import { PageBody } from '../destination/DestinationPage';
import type { PanelTool, PanelToolContext } from '../panel/tool';
import { ProjectTitle } from '../projects/ProjectTitle';
import { PullIcon } from '../pulls/icons';
import { useLayout } from '../stores/layout';
import type { GroupKey } from '../triage/places';
import { ChevronLeftIcon } from '../ui/icons';
import { ArtifactsIcon, CustomizeIcon, ProjectsIcon, TasksIcon } from '../ui/workspace-icons';
import { BOARD_WIDE_PX } from '../task-board';
import { PAGES } from './copy';
import { PAGE_KINDS, pageOffered, pageToolId, START, type PageOpen } from './open';
import { holdPage, letPageGo, likeThePage, PagePlaceContext, type PageKind, type PagePlace } from './place';

const ICONS: Record<PageKind, ComponentType<{ className?: string }>> = { taskBoard: TasksIcon, projects: ProjectsIcon, pulls: PullIcon, library: ArtifactsIcon, customize: CustomizeIcon };

interface PageTabState {
  id: string;
  kind: PageKind;
  at: StoreApi<{ to: Destination }>;
  place: PagePlace;
  scrolled: Map<string, Map<string, number>>; // by address, then by where the scroller is in the body
}
/** What a tab stores, and what an open may hand it. */
type PageParams = PageOpen & { state?: unknown };

function addressOf(kind: PageKind, at: unknown): Destination | null {
  const read = DestinationSchema.safeParse(at);
  return read.success && read.data.kind === kind ? read.data : null;
}

function pageTool(kind: PageKind): PanelTool<PageTabState, PageParams | undefined> {
  return {
    id: pageToolId(kind),
    title: PAGES.names[kind],
    icon: ICONS[kind],
    pinnable: true,
    multiInstance: false,
    page: true,
    offered: () => pageOffered(kind),
    createState({ instanceId, params, restored }) {
      const at = createStore<{ to: Destination }>()(() => ({ to: addressOf(kind, params?.at) ?? START[kind] }));
      let kept: Record<string, unknown> = {};
      const store = () => useLayout.getState().setPanelParams(instanceId, { at: at.getState().to, ...(Object.keys(kept).length > 0 && { state: kept }) });
      if (typeof params?.state === 'object' && params.state !== null) kept = { ...params.state };
      holdPage(instanceId, kind, kept, (stored) => {
        kept = stored;
        store();
      });
      if (params?.like === 'page') likeThePage(instanceId);
      if (restored !== true) store();
      const place: PagePlace = {
        tab: instanceId,
        go(to) {
          if (to.kind !== kind) return useLayout.getState().openDestination(to);
          at.setState({ to });
          store();
        },
      };
      return { id: instanceId, kind, at, place, scrolled: new Map() };
    },
    open({ id, place }, params) {
      const to = addressOf(kind, params?.at);
      if (to !== null) place.go(to);
      if (params?.like === 'page') likeThePage(id);
    },
    beforeClose: async () => true, // what is typed and not sent is kept by what it is about, as when the page is left
    dispose: ({ id }) => letPageGo(id),
    render: PageTab,
  };
}
export const pageTools: readonly PanelTool<PageTabState, PageParams | undefined>[] = PAGE_KINDS.map(pageTool);

const focusSeen = new WeakMap<PageTabState, number>(); // the last focus request each tab's body answered

function PageTab({ state, ctx }: { state: PageTabState; ctx: PanelToolContext }) {
  const { kind, place } = state;
  const to = useStore(state.at, (s) => s.to);
  const covered = useLayout((s) => s.destination?.kind === kind);
  const box = useRef<HTMLDivElement>(null);
  const address = JSON.stringify(to);
  const held = useKeyboard(box, to, address);
  const onScroll = useScrolled(box, state, address, covered);
  useEffect(() => {
    if (covered || ctx.focusRequest <= (focusSeen.get(state) ?? 0)) return;
    focusSeen.set(state, ctx.focusRequest);
    if (!box.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true });
  }, [covered, ctx.focusRequest, state]);

  if (covered) return null;
  const back = to.kind === 'projects' && to.project !== undefined ? START.projects : to.kind === 'taskBoard' && to.task !== null ? START.taskBoard : null;
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || back === null || !event.currentTarget.contains(event.target as Node)) return;
    if (kind === 'taskBoard' && event.currentTarget.clientWidth >= BOARD_WIDE_PX) return; // the list stands beside the card
    const taker = escapeTaker(event.target, event.nativeEvent);
    if (taker === 'own') return;
    event.preventDefault();
    if (taker === 'field') event.currentTarget.focus({ preventScroll: true });
    else place.go(back);
  };
  return (
    <PagePlaceContext.Provider value={place}>
      <div ref={box} tabIndex={-1} data-page-tab={kind} onKeyDown={onKeyDown} onScrollCapture={onScroll} {...held} className="@container/page-tab flex h-full min-h-0 min-w-0 flex-col bg-bg text-ui text-fg outline-none">
        {back !== null && (
          <div data-page-back="" className={`flex h-10 shrink-0 items-center border-b border-border px-1.5 ${kind === 'taskBoard' ? '@min-[900px]/page-tab:hidden' : ''}`}>
            {to.kind === 'projects' ? (
              <ProjectTitle project={to.project as GroupKey} onBack={() => place.go(back)} />
            ) : (
              <button type="button" onClick={() => place.go(back)} className="inline-flex h-7 cursor-default items-center gap-1 rounded-sm pr-2 pl-1 text-ui text-fg-muted outline-focus hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
                <ChevronLeftIcon className="size-4" />
                {PAGES.allTasks}
              </button>
            )}
          </div>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <PageBody destination={to} />
        </div>
      </div>
    </PagePlaceContext.Provider>
  );
}

// A press that shows something else takes what was pressed away, and the keyboard with it. It stays in the tab: on the row
// of the card just left, else on the tab's body, from where Tab goes on and Esc goes back.
function useKeyboard(box: RefObject<HTMLDivElement | null>, to: Destination, address: string) {
  const within = useRef(false);
  const last = useRef(to);
  useLayoutEffect(() => {
    const from = last.current;
    last.current = to;
    if (!within.current || (document.activeElement !== null && document.activeElement !== document.body)) return;
    const row = from.kind === 'taskBoard' && from.task !== null ? box.current?.querySelector<HTMLElement>(`[data-task-row="${CSS.escape(from.task)}"] :is(a, button)`) : null;
    (row ?? box.current)?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `address` is `to`, by its value
  }, [address]);
  return {
    onFocusCapture: () => void (within.current = true),
    onBlurCapture: (event: FocusEvent<HTMLElement>) => {
      if (event.target.isConnected && !event.currentTarget.contains(event.relatedTarget)) within.current = false;
    },
  };
}

const pathOf = (root: Element, element: Element): string => {
  const path: number[] = [];
  for (let at = element; at !== root && at.parentElement !== null; at = at.parentElement) path.unshift([...at.parentElement.children].indexOf(at));
  return path.join('.');
};
const elementAt = (root: Element, path: string): Element | undefined => path.split('.').reduce<Element | undefined>((element, index) => element?.children[Number(index)], root);
const FRAMES = 20; // how long what is still being drawn is waited for

// A body drawn again (from behind another tab, or back at a list its card took the place of) is scrolled as it was left. An
// element that stayed is where the person has it.
function useScrolled(box: RefObject<HTMLDivElement | null>, { scrolled }: PageTabState, address: string, covered: boolean) {
  const stayed = useRef(new WeakSet<Element>());
  useLayoutEffect(() => {
    const root = box.current;
    const left = scrolled.get(address);
    if (covered || root === null || left === undefined) return;
    const wanted = new Map([...left].filter(([path]) => { const element = elementAt(root, path); return element === undefined || !stayed.current.has(element); }));
    let [frame, frames] = [0, FRAMES];
    const put = () => {
      for (const [path, top] of wanted) {
        const element = elementAt(root, path);
        if (element === undefined) continue;
        element.scrollTop = top;
        if (Math.abs(element.scrollTop - top) <= 1) wanted.delete(path);
      }
      if (wanted.size > 0 && (frames -= 1) > 0) frame = requestAnimationFrame(put);
    };
    const stop = () => cancelAnimationFrame(frame);
    root.addEventListener('wheel', stop, { passive: true, once: true });
    put();
    return () => {
      stop();
      root.removeEventListener('wheel', stop);
    };
  }, [box, scrolled, address, covered]);
  return (event: UIEvent<HTMLElement>) => {
    const element = event.target as Element;
    if (!event.currentTarget.contains(element)) return; // a menu's or a sheet's, drawn elsewhere
    stayed.current.add(element);
    const left = scrolled.get(address) ?? new Map<string, number>();
    scrolled.set(address, left.set(pathOf(event.currentTarget, element), element.scrollTop));
  };
}
