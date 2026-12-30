// The layout as `layout.json` holds it (session tabs, Binding 7), and one write of it: what the store and its reading
// (`layout-read.ts`) share with its writing (`layout-persist.ts`). Nothing beneath the layout store imports the store's
// value or its writing: a cycle through `layout.ts` lets a module that arrives while the store still loads get it without
// `useLayout` (Vite's module runner, so every unit suite). The linter holds it (`maws-layout/beneath`).
import type { MawsBridge } from '@shared/ipc/schema';
import type { Destination, LayoutKey } from '@shared/ipc/schema/layout';
import type { LayoutState } from './layout';
import { spaceStoreKey, spaceValues } from './spaces-stored';

export type Entry = { key: LayoutKey; value: unknown };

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
  const values = spaceValues(state);
  for (const [id, space] of state.withheldSpaces) values.set(spaceStoreKey(id), space);
  return values
    .set('regions', state.regions)
    .set('cards.open', { version: 1, open: state.cardsOpen })
    .set('machines.departed', state.departed)
    .set('destination', page === null ? null : { version: 1, destination: page.kind === 'projects' ? { kind: 'projects' } : page })
    .set('projects.open', project === null ? null : { version: 1, project });
}
