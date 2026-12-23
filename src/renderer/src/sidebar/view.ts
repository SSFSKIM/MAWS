// How the person left the sidebar (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar"): the view
// that shows, the lists open in the Attention view, the one project open in the Projects view and its open lists. Read
// once at the start from the layout key `sidebar.view`, and written whole 250 ms after the last change and at once when
// the page unloads, as `stores/people.ts` keeps its own. A change made before the read answered is made again over what
// the read brings, so an early click neither loses the stored state nor is lost to it.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import { SIDEBAR_VIEW_DEFAULT, SidebarViewSchema, type SidebarView } from '@shared/ipc/schema/layout';
import { ipc } from '../ipc/client';

export const VIEW_KEY = 'sidebar.view';
export const VIEW_WRITE_DELAY_MS = 250;

/** The Attention view's lists that open and close; `quiet` sits inside `snoozed`. */
export type AttentionFold = SidebarView['open'][number];
/** A project's: what needs attention and what is in work always shows while it is open. */
export type ProjectFold = SidebarView['inProject'][number];

export interface SidebarViewStore {
  state: SidebarView;
  load(): Promise<void>; // the first call reads; later calls share it
  show(view: SidebarView['view']): void;
  fold(list: AttentionFold, open: boolean): void;
  openProject(key: string | null): void; // opening one closes the other, and shows it with its own lists closed
  foldInProject(list: ProjectFold, open: boolean): void;
}

const withFold = <T extends string>(folds: readonly T[], fold: T, open: boolean): T[] => [...folds.filter((other) => other !== fold), ...(open ? [fold] : [])];

export function createSidebarViewStore(client: MawsBridge, options: { writeDelayMs?: number } = {}) {
  let reading: Promise<void> | null = null;
  let loaded = false;
  let early: ((state: SidebarView) => SidebarView)[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let hooked = false;

  return create<SidebarViewStore>()((set, get) => {
    const write = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      const failed = (error: unknown) => console.error(`[sidebar] layout.set ${VIEW_KEY} failed`, error);
      void client.invoke('layout.set', { key: VIEW_KEY, value: get().state }).then((result) => void (!result.ok && failed(result.error)), failed);
    };
    const schedule = () => {
      if (!hooked) {
        hooked = true;
        window.addEventListener('beforeunload', () => timer !== null && write());
      }
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(write, options.writeDelayMs ?? VIEW_WRITE_DELAY_MS);
    };
    const answered = (stored: unknown) => {
      const parsed = stored === null ? null : SidebarViewSchema.safeParse(stored);
      if (parsed?.success === false) console.warn(`[sidebar] ${VIEW_KEY} is not a valid value; the default shows`);
      const state = early.reduce((at, change) => change(at), parsed?.success ? parsed.data : SIDEBAR_VIEW_DEFAULT);
      loaded = true;
      set({ state });
      if (early.length > 0) schedule();
      early = [];
    };
    const change = (make: (state: SidebarView) => SidebarView) => {
      set({ state: make(get().state) });
      if (loaded) return schedule();
      early.push(make);
      void get().load();
    };
    return {
      state: SIDEBAR_VIEW_DEFAULT,
      load() {
        const refused = (error: unknown) => {
          console.error(`[sidebar] layout.get ${VIEW_KEY} failed; the default shows`, error);
          answered(null);
        };
        reading ??= client.invoke('layout.get', { key: VIEW_KEY }).then((result) => (result.ok ? answered(result.value.value) : refused(result.error)), refused);
        return reading;
      },
      show: (view) => change((at) => ({ ...at, view })),
      fold: (list, open) => change((at) => ({ ...at, open: withFold(at.open, list, open) })),
      openProject: (project) => change((at) => (at.project === project ? at : { ...at, project, inProject: [] })),
      foldInProject: (list, open) => change((at) => ({ ...at, inProject: withFold(at.inProject, list, open) })),
    };
  });
}

export const useSidebarView = createSidebarViewStore(ipc);
