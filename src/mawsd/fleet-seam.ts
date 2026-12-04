// Fleet View's seam (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, M1's Decisions; Interfaces, "The
// machine's side"): the `FleetSource` the endpoint's two Fleet View kinds read the machine through. Each call loads the
// spine as an event (`spine.ensure('event')`, which wakes no engine host), as store-seam.ts does for a kind's reads, and
// answers a failure, never a throw, while the spine cannot be loaded or a service fails.
//
// It holds nothing of the listing service and asks it only for `fresh()`, a read that starts after the call: the
// service's kept listing may predate the change a read is for (F8).
//
// Types alone from the services library and the endpoint's side: an unenrolled daemon loads none of this chunk's
// imports (endpoint-seam.ts's header).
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
    async act(line) {
      const channels = (await load())?.channels;
      return (await channels?.act(line).catch(() => null)) ?? { started: false };
    },
    async doorSet() {
      const channels = (await load())?.channels;
      return (await channels?.doorSet().catch(() => null)) ?? { is: 'unknown' };
    },
  };
}
