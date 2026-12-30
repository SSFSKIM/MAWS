// What a tab gives its transcripts' find to look past what they have loaded: loaded with find itself.
import type { FindBeyond } from '../view/find-beyond';
import type { FarWindow } from './window';

/** `source`: the far window searched on from; null for the tab's present. */
export const beyondOf = (tab: string, source: FarWindow | null): FindBeyond => ({
  onward: source !== null,
  search: async (words, direction, told, ended) => (await import('./find')).findOnward(tab, source, words, direction, told, ended),
});
