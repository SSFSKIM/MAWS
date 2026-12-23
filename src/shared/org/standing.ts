// Whether this device is in the org for its member, as the app's status says it (docs/doperpowers/plans/2026-12-22-hosted-
// store-h8-app.md, sections 1 and 5): the one rule for what is kept of the person's other Macs, main's file and client
// (src/main/store/) and a window's drafts and notices alike. A device once registered stays `registered` when the member
// signs out or it is removed, so `state` alone never says it.
import type { OrgStatus } from '../ipc/schema/org';

/** `out`: signed out, removed, or no longer admitted by the hub. `in` also where only the hub's sign-in has ended or the
 * hub is not reached: nothing is lost by that. `unknown` while a session is being made. */
export function orgStanding(status: OrgStatus): 'in' | 'out' | 'unknown' {
  if (status.state !== 'registered') return status.state === 'none' ? 'out' : 'unknown';
  return status.session === 'signed-in' && status.hubAccess !== 'denied' ? 'in' : 'out';
}
