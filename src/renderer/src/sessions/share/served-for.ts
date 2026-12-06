// Whom another machine's session was last served for, in this window (Peers, the closing review's scalpel-1#1 and its
// fix check; docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §3). The page keeps a session's rows under its
// address after its view goes, and a transcript draws what is kept before a fresh read is in, while a Peers answer
// proves only that the reader may list a peer. So a peer's mount of another machine's session draws only while the
// session was served for the reader and the session's policy as they are now (`useServedNow`); otherwise it waits,
// drawing none, for a read made for them, or for the refusal that closes it.
//
// Served is what the machine gave the reader to read: a terminal session's snapshot, noted where its plane transcript
// takes one, whatever holds that transcript (`lane-a/remote-source.ts`); a session MAWS runs there, its record as main
// read it and said it, noted at each record main says (`connectServedRecords`, from `reader-connect.ts`). Each is
// stamped with the signed-in member and the session's listing (whether it is the member's, its policy revision and
// audience) at that moment.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import { ipc } from '../../ipc/client';
import { useSessions, type SessionsState } from '../../stores/sessions';

const useServedFor = create<{ served: ReadonlyMap<AppSessionId, string> }>()(() => ({ served: new Map() }));

const readerOf = (s: Pick<SessionsState, 'member' | 'listed'>, appSessionId: AppSessionId): string => {
  const row = s.listed.get(appSessionId);
  return JSON.stringify([s.member, row?.mine ?? null, row?.policyRev ?? null, row?.audience ?? null]);
};

/** The session was served now: for the reader and its listing as they are. */
export function noteServed(appSessionId: AppSessionId): void {
  const now = readerOf(useSessions.getState(), appSessionId);
  if (useServedFor.getState().served.get(appSessionId) === now) return;
  useServedFor.setState((s) => ({ served: new Map(s.served).set(appSessionId, now) }));
}

/** Whether the session was served for the reader and its listing as they are now. */
export function useServedNow(appSessionId: AppSessionId): boolean {
  const reader = useSessions((s) => readerOf(s, appSessionId));
  const served = useServedFor((s) => s.served.get(appSessionId));
  return served === reader;
}

const elsewhere = (appSessionId: AppSessionId): boolean => isAddress(appSessionId) && machineOf(appSessionId) !== ipc.localMachine;

/** Each record main says of another machine's session (its read for the reader) notes it served; those held now too. */
export function connectServedRecords(): () => void {
  for (const appSessionId of useSessions.getState().records.keys()) if (elsewhere(appSessionId)) noteServed(appSessionId);
  return useSessions.subscribe((s, before) => {
    if (s.records === before.records) return;
    for (const [appSessionId, record] of s.records) if (record !== before.records.get(appSessionId) && elsewhere(appSessionId)) noteServed(appSessionId);
  });
}

/** Tests: nothing was served for anyone. */
export function resetServedFor(): void {
  useServedFor.setState({ served: new Map() });
}
