// The wire over the machine's listing (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md, Interfaces, M1's
// Decisions "Across the process boundary"): five commands only main may send, and `peers.listingChanged`, which only
// main hears; and M4's two, the wake's send and its receipt, main's alone too. A listing crosses with its rows cut to `SminosRow`. A hold is the asking client's, kept by its ref and let
// go at that client's end, so a main that quits or loses its link leaves nothing running; main asks again each time
// `mawsd` streams. main's hold asks for the time signal.
import type { ServiceHandler } from '@shared/spine/bus';
import { cutRowAt, type SminosRow, type WireListingRead } from '@shared/peers/model';
import type { PeersSender } from './send';
import type { ListingRead, PeersListingService } from './service';

type PeersCommand = 'peers.listing' | 'peers.fresh' | 'peers.history' | 'peers.hold' | 'peers.dirty' | 'peers.send' | 'peers.seen';
type Register = <N extends PeersCommand>(name: N, handler: ServiceHandler<N>) => void;

/** A listing as main is handed it: each row cut to the fields Peers and the Fleet page read. */
export const wireListing = (read: ListingRead): WireListingRead =>
  read.ok ? { ok: true, readAt: read.readAt, sminos: read.sminos, rows: read.rows.map((row) => cutRowAt(row, read.readAt)).filter((row): row is SminosRow => row !== null) } : read;

export function registerPeers(service: PeersListingService, sender: PeersSender, register: Register, emit: () => void): () => void {
  const holds = new Map<string, () => void>(); // by the asking client's id: its release, which also stops following its end
  register('peers.listing', async () => wireListing(await service.listing()));
  register('peers.fresh', async () => wireListing(await service.fresh()));
  register('peers.history', async () => wireListing(await service.history()));
  register('peers.hold', ({ on }, { client }) => {
    if (!on) return void holds.get(client.id)?.();
    if (holds.has(client.id)) return;
    const release = service.hold(`client:${client.id}`, { interval: true });
    let unfollow = () => {};
    const end = () => {
      if (holds.get(client.id) !== end) return;
      holds.delete(client.id);
      unfollow();
      release();
    };
    holds.set(client.id, end);
    unfollow = client.onGone(end); // at once for a client already gone, which then holds nothing
  });
  register('peers.dirty', ({ why, session }) => service.dirty(why, session));
  // M4: the wake's guarded send, and its receipt (./send.ts)
  register('peers.send', ({ session, text }) => sender.send(session, text));
  register('peers.seen', async ({ session, id }) => ({ seen: await sender.seen(session, id) }));
  return service.onChanged(emit);
}
