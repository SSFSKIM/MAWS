// Whether a machine reads the keystroke's speculative `session.acquire` (board 951, perf-under-load M14's confirming
// review). `speculative` is an optional field a reader that predates it mishandles either way: a tolerant decoder drops
// it, and the acquisition is then recorded, joined by Send and counted as a launch; a strict one (the remote `machine.op`
// path) refuses the request as malformed. So the keystroke sends it only to a reader that knows it, and asks nothing of
// any other. Another machine reads it when its RL2 handshake lists `rl2.speculative-acquire` (remote lane B checks it,
// src/main/lane-b/remote.ts). This Mac's daemon may be of another build; its wire minor says it, so the local machine's
// state carries the same capability while its daemon reads it, and the route refuses, unsent, what it would not. The
// shape is the project acts' (./project-acts-peer.ts).
import type { BeforeHook } from '../ipc/router';
import { ipcError } from '@shared/ipc/errors';
import { SPECULATIVE_ACQUIRE_CAPABILITY, SPECULATIVE_ACQUIRE_MINOR } from '@shared/ipc/schema/session';
import type { WirePeer } from '@shared/ipc/wire';
import type { CapabilitySource } from './git-reads-peer';
import { refusalError } from './remote/dispatch';

/** Whether a `session.acquire`'s input asks for the speculative attempt. */
export const isSpeculativeAcquire = (input: unknown): boolean =>
  (input as { options?: { speculative?: unknown } } | null | undefined)?.options?.speculative === true;

/** This Mac's machine's capabilities as far as the speculative acquisition goes; null while no daemon has welcomed. */
export function localSpeculativeAcquire(peer: Pick<WirePeer, 'minor'> | null): readonly string[] | null {
  if (peer === null) return null;
  return peer.minor >= SPECULATIVE_ACQUIRE_MINOR ? [SPECULATIVE_ACQUIRE_CAPABILITY] : [];
}

/** The same from the attached daemon's welcome, heard again at each of its state's changes. */
export function localSpeculativeAcquireSource(hosts: { peer(owner: 'machine'): Pick<WirePeer, 'minor'> | null; onState(owner: 'machine', listener: () => void): () => void }): CapabilitySource {
  return { read: () => localSpeculativeAcquire(hosts.peer('machine')), onChange: (listener) => hosts.onState('machine', () => listener()) };
}

/**
 * The host route's hook on `session.acquire`: a speculative one the attached daemon would not read is refused
 * `not-offered`, unsent; with no daemon welcomed it is `host_unavailable`. Any other acquisition goes on.
 */
export function refuseUnservedSpeculative(peer: () => Pick<WirePeer, 'minor'> | null, machineName: string): BeforeHook {
  return async (name, input) => {
    if (name !== 'session.acquire' || !isSpeculativeAcquire(input)) return undefined;
    const daemon = peer();
    if (daemon === null) return { ok: false, error: ipcError('host_unavailable', `${name}: ${machineName}'s daemon is not connected now`) };
    return daemon.minor >= SPECULATIVE_ACQUIRE_MINOR ? undefined : refusalError(name, machineName, { code: 'not-offered' });
  };
}
