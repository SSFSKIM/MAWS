// Writing `layout.json` (session tabs, Binding 7). Every change of the layout is written 250 ms after it, all the keys it
// changed in one write of the file (`layout.commit`), so what is stored is always the whole of one moment: a tab is never
// in no place, in two, or in one the older build's copy does not know of. A failed write is sent again with the next
// change. Nothing is written before hydration.
// A key can be written again with nothing changed (`writeAgain`), for what main does whenever it is written.
// l1-sessions-13: main keeps awake every session `main.tabs` holds, so a session that joins it is written at once rather
// than after the delay; one leaving waits as any change does.
import type { MawsBridge } from '@shared/ipc/schema';
import type { Destination, LayoutKey } from '@shared/ipc/schema/layout';
import { sameJson } from './side-scopes';
import { useLayout, type LayoutState } from './layout';
import { openSessions, spaceValues } from './spaces-stored';

export const LAYOUT_WRITE_DELAY_MS = 250;

type Entry = { key: LayoutKey; value: unknown };

export async function commitLayout(client: MawsBridge, entries: Entry[]): Promise<boolean> {
  if (entries.length === 0) return true;
  const result = await client.invoke('layout.commit', { entries });
  if (!result.ok) console.error('[layout] layout.commit failed', result.error);
  return result.ok;
}

// The Projects page at one project's list, which is stored beside the page (`projects.open`) and not in it: the build
// before it reads the page strictly.
export const openProjectOf = (page: Destination | null): string | null => (page?.kind === 'projects' ? (page.project ?? null) : null);

/** Every key this build keeps, as this state is stored: null for one the file should not hold. */
export function storedLayout(state: LayoutState): Map<LayoutKey, unknown> {
  const { destination: page } = state;
  const project = openProjectOf(page);
  return spaceValues(state)
    .set('regions', state.regions)
    .set('cards.open', { version: 1, open: state.cardsOpen })
    .set('destination', page === null ? null : { version: 1, destination: page.kind === 'projects' ? { kind: 'projects' } : page })
    .set('projects.open', project === null ? null : { version: 1, project });
}

// What of the state is stored; anything else (a drag, the Overview, the dialog) schedules nothing.
const STORED: readonly (keyof LayoutState)[] = [
  'regions', 'shown', 'main', 'spaces', 'recent', 'mainPins', 'panelPinned', 'panelBySession', 'panelHome', 'panelActiveNoSession', 'panelParams', 'panelSurfaces', 'panelGroups', 'panelWidths', 'cardsOpen', 'destination',
];

const running = new Map<typeof useLayout, (key: LayoutKey) => void>();
/** Writes `key` again now, changed or not, in one write with whatever else is waiting. */
export const writeAgain = (key: LayoutKey, store = useLayout): void => running.get(store)?.(key);

export function persistLayout(client: MawsBridge, store = useLayout): () => void {
  let written = store.getState().hydrated ? storedLayout(store.getState()) : null; // hydration wrote what differed
  let open = new Set(written === null ? [] : openSessions(store.getState()));
  let timer: ReturnType<typeof setTimeout> | null = null;
  let flights = 0;
  let again = false; // a change came while a write was on its way
  let flying: LayoutKey[] = []; // the keys of the write on its way: sent again beside what an unload sends, should it fail
  const marks = ({ unstored }: LayoutState) => {
    for (const key of unstored?.keys ?? []) written?.set(key, UNWRITTEN);
  };

  const changed = (values: ReadonlyMap<LayoutKey, unknown>): Entry[] => {
    const now = [...values].flatMap(([key, value]) => (sameJson(value, written?.get(key) ?? null) ? [] : [{ key, value }]));
    const gone = [...(written ?? [])].flatMap(([key, value]) => (values.has(key) || value === null ? [] : [{ key, value: null }]));
    const entries = [...now, ...gone];
    if (entries.length === 0) return entries;
    const sent = new Set(entries.map(({ key }) => key));
    return [...entries, ...flying.flatMap((key) => (sent.has(key) ? [] : [{ key, value: values.get(key) ?? null }]))];
  };
  const flush = (last = false) => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const state = store.getState();
    if (written === null || !state.hydrated) return;
    if (flights > 0 && !last) return void (again = true);
    const values = storedLayout(state);
    const entries = changed(values);
    if (entries.length === 0) return;
    written = values;
    flights += 1;
    flying = entries.map(({ key }) => key);
    void commitLayout(client, entries).then((ok) => {
      flights -= 1;
      if (flights === 0) flying = [];
      if (!ok) for (const { key } of entries) written?.set(key, UNWRITTEN);
      if (again) {
        again = false;
        flush();
      }
    });
  };
  const schedule = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => flush(), LAYOUT_WRITE_DELAY_MS);
  };

  const rewrite = (key: LayoutKey) => {
    written?.set(key, UNWRITTEN);
    flush();
  };
  running.set(store, rewrite);
  marks(store.getState());
  const unsubscribe = store.subscribe((state, before) => {
    if (!state.hydrated) return;
    if (written === null) {
      written = storedLayout(state);
      open = new Set(openSessions(state));
      return;
    }
    if (state.unstored !== before.unstored) return marks(state);
    if (STORED.every((key) => state[key] === before[key])) return;
    const now = openSessions(state);
    const joined = now.some((id) => !open.has(id));
    open = new Set(now);
    if (joined) flush();
    else schedule();
  });
  const unload = () => flush(true);
  window.addEventListener('beforeunload', unload);
  return () => {
    unsubscribe();
    if (running.get(store) === rewrite) running.delete(store);
    window.removeEventListener('beforeunload', unload);
    flush(true);
  };
}

// Differs from every value, so the key is written again.
const UNWRITTEN = Symbol('unwritten');

