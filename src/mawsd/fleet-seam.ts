// Fleet View's seam (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, M1's Decisions; Interfaces, "The
// machine's side"): the `FleetSource` the endpoint's two Fleet View kinds read the machine through. Each call loads the
// spine as an event (`spine.ensure('event')`, which wakes no engine host), as store-seam.ts does for a kind's reads, and
// answers a failure, never a throw, while the spine cannot be loaded or a service fails.
//
// It holds nothing of the listing service and asks it only for `fresh()`, a read that starts after the call: the
// service's kept listing may predate the change a read is for (F8).
//
// F2's switch is read here too, once, where the daemon builds the endpoint's extras (`fleetExtras`).
//
// Types alone from the services library and the endpoint's side: an unenrolled daemon loads none of this chunk's
// imports (endpoint-seam.ts's header).
import type { FleetOptions } from '../endpoint/index';
import type { FleetSource } from '@shared/fleet/source';
import type { SpineRoot } from '../services/spine-root';
import type { LazySpine } from './spine-seam';

export function fleetSource(spine: Pick<LazySpine, 'ensure'>): FleetSource {
  const load = (): Promise<SpineRoot | null> => spine.ensure('event').catch(() => null);
  return {
    async fresh() {
      const root = await load();
      if (root === null) return { ok: false, why: 'no-spine' };
      if (root.peers === undefined) return { ok: false, why: 'no-listing' };
      const read = await root.peers.fresh().catch(() => null);
      if (read === null) return { ok: false, why: 'failed' };
      return read.ok ? { ok: true, readAt: read.readAt, rows: read.rows } : { ok: false, why: read.why };
    },
    async channel(id) {
      const channels = (await load())?.channels;
      return (await channels?.show(id).catch(() => null)) ?? { ok: false };
    },
    async act(line, token, stands) {
      const channels = (await load())?.channels;
      return (await channels?.act(line, token, stands).catch(() => null)) ?? { started: false };
    },
    async doorSet() {
      const channels = (await load())?.channels;
      return (await channels?.doorSet().catch(() => null)) ?? { is: 'unknown' };
    },
  };
}

/**
 * F2: what `MAWS_FLEET_STORE` decides where it is not set. False at landing, so no kind is given, no store engine exists
 * where no other kind is given, and every frame is today's; it turns true in the change that first needs the records on
 * every Mac (FV4's sitting or the store's switch-over).
 */
export const FLEET_STORE_DEFAULT_ON = false;

/**
 * F2's switch, from the daemon's own environment: `1`, both kinds on; `0`, both built and off, so the hub drops what it
 * held and a press is `switched-off`; unset (or any other value, said once), `FLEET_STORE_DEFAULT_ON` decides, and while
 * it is false nothing is handed to the endpoint.
 */
export function fleetExtras(spine: Pick<LazySpine, 'ensure'>, env: Readonly<Record<string, string | undefined>>, log: (line: string) => void): { fleet?: FleetOptions } {
  const value = env.MAWS_FLEET_STORE;
  if (value !== undefined && value !== '1' && value !== '0') log(`MAWS_FLEET_STORE is neither 1 nor 0; ${FLEET_STORE_DEFAULT_ON ? 'Fleet View’s kinds are on' : 'no Fleet View kind is given'}, as when it is unset`);
  const on = value === '1' || value === '0' ? value === '1' : FLEET_STORE_DEFAULT_ON;
  if (value !== '0' && !on) return {};
  return { fleet: { source: fleetSource(spine), on } };
}
