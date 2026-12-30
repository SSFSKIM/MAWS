// Whose Discover this is: this Mac's, on Customize's page, or another of the person's machines', on that machine's page (RW10
// G11, P6; ../../machine/beside/AddPage.tsx). The catalog is one. For another machine a card says whether that one has the
// item, by the last look at it, and its press names the machine and asks there.
import { createContext, useContext } from 'react';
import type { CatalogItem, CatalogKindTab } from '@shared/ipc/schema/catalog';

export interface Whose {
  /** The machine by its name. */
  name: string;
  has(item: CatalogItem): boolean;
  /** A shelf's See all: its kind. */
  show(kind: CatalogKindTab): void;
}
export const WhoseDiscover = createContext<Whose | null>(null);
/** null: this Mac's. */
export const useWhose = (): Whose | null => useContext(WhoseDiscover);
/** Whether the item is installed where this Discover adds. */
export const installedFor = (whose: Whose | null, item: CatalogItem): CatalogItem['installed'] => (whose === null ? item.installed : whose.has(item) ? 'here' : 'no');
