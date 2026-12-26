// Customize's page, held for the app run and never stored (UX wave U11c, docs/doperpowers/plans/2026-11-14-ux-wave-U11c-customize.md,
// §D, §H): My items' one search text, which every Show value narrows by (the session's `/plugins` and `/skills` keep the
// library store's), and a request that My items open a plugin's detail once its list holds it (`openMine`), for the
// place and the Show value it was made at. Where the page is, its view and Show, is U7b's `destination`. Each place
// the page is drawn in has its own of both (`pages/place.ts`).
import type { StoreApi } from 'zustand';
import type { Destination } from '@shared/ipc/schema/layout';
import { pageState } from '../pages/place';

export type CustomizeShow = Extract<Destination, { kind: 'customize' }>['show'];

export const [useCustomizePage, useCustomizePageHere] = pageState<{ search: string }>('customize', 'search', { search: '' });
export function useClearSearch(): () => void {
  const here = useCustomizePageHere();
  return () => here.setState({ search: '' });
}

/** A detail My items opens when its list holds the plugin: asked at `place` (the page's folder, null for the user
 * configuration) with `show`; it ends when it opens, when another row opens, or when the page is elsewhere. */
export interface OpenRequest {
  pluginId: string;
  place: string | null;
  show: CustomizeShow;
}

type Requests = { request: OpenRequest | null };
export const [useOpenRequest, useOpenRequestHere] = pageState<Requests>('customize', 'request', { request: null });

export const dropOpenRequest = (of: Pick<StoreApi<Requests>, 'getState' | 'setState'>): void => {
  if (of.getState().request !== null) of.setState({ request: null });
};
