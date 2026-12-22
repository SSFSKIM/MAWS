// Board 951 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3 "Typing resumes", DL-18): the first
// edit in a released session's composer acquires the session through Send's own path (`acquireSession`, reason `send`),
// so the engine is starting or ready by the time the person sends. Once per release: a release is its released mark's
// `at` (the digest's, main's), so typing on acquires nothing more, and the next release's first edit acquires again.
// Nothing is shown at the keystroke: no card docks and a refusal or a failure is dropped, since Send, acquiring again,
// says why as it always has. `requireEmptyMessage`: a prompt retained behind an earlier card or refusal is never sent by
// a keystroke (the guard refuses instead, the prompt left where it is); Send, which asks without it, still sends it.
// `speculative`: the attempt is invisible until Send (the M14 panel's sweep#2, scalpel-4#1 and #3): main records
// nothing of it in the acquisition memory, Send never joins it (so its guard never answers Send) and the supervisor
// banner counts it as no launch. A session with no released mark (live, starting, stopped by hand, an unstarted tab) is
// never acquired by typing, nor is one whose machine does not list `rl2.speculative-acquire` (an older daemon or endpoint
// would drop the flag or refuse the request; M14's confirming review): it is asked at a later keystroke of the same
// release once its machine says so, and Send acquires it in any case.
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { SPECULATIVE_ACQUIRE_CAPABILITY } from '@shared/ipc/schema/session';
import { isAddress, machineOf } from '@shared/machine/address';
import { ipc } from '../ipc/client';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { acquireSession } from './acquire';

const acquiredFor = new Map<AppSessionId, string>(); // the release whose first edit already acquired, by session

export function noteReleasedEdit(appSessionId: AppSessionId, client: MawsBridge = ipc): void {
  const released = useSessions.getState().digests.get(appSessionId)?.released;
  if (released === undefined || acquiredFor.get(appSessionId) === released.at) return;
  const machine = isAddress(appSessionId) ? machineOf(appSessionId) : client.localMachine;
  if (useMachines.getState().machines.get(machine)?.capabilities?.includes(SPECULATIVE_ACQUIRE_CAPABILITY) !== true) return;
  acquiredFor.set(appSessionId, released.at);
  acquireSession(appSessionId, 'send', { requireEmptyMessage: true, speculative: true, current: () => false }, client).catch(() => {});
}

export function resetTypingResume(): void {
  acquiredFor.clear();
}
