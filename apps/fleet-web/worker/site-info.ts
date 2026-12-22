// What the site says of itself at `/site.json` (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2), in a
// module that imports nothing, so the page reads the shape without the Worker's imports (site.ts re-exports both).
export const SITE_INFO_PATH = '/site.json';
/** The two origins the site was deployed with: the hub it is backed by, and its frame host. */
export type SiteInfo = { v: 1; hub: string; frames: string };
