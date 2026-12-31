// The hosted page's addresses as the registrations name them (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md,
// section 1), while this Mac syncs what they show: Fleet Web's own (apps/fleet-web/src/addresses.ts, which hosted.test.ts
// holds these to). On the daemon's run path and pure. The site's host comes from the hub, on the store's link; none is
// written in MAWS.

/** Where the hosted page shows this machine's records of a kind: the site's host, and the machine's ref. */
export type HostedPage = { site: string; ref: string };

/** The board's complete address there, as the board's registration names it. */
export const hostedBoardUrl = ({ site }: HostedPage): string => `https://${site}/tasks`;

/** The address of this machine's sheets there, as the sheet's registration names it: a reader appends `/s/<session>`. */
export const hostedSheetUrl = ({ site, ref }: HostedPage): string => `https://${site}/machines/${encodeURIComponent(ref)}`;
