// What became of the messages a drawn conversation sent (RW10 G7), as its session's machine says it (`session.fates`),
// put to its rows through the store's `setFates`. One following a session, however many of its transcripts are drawn (a
// subagent's sends stand in the session's own listing): asked for as the first is drawn, let go with the last, read at
// each `session.fatesChanged`, and followed anew when its machine is back, which forgot who followed and told nothing
// meanwhile. It is kept nowhere else, so MAWS started again reads what it read before. Nothing is said of a machine that
// can't tell, is older, or tells it to no one but the session's owner: the rows then say what the tool said at once.
import { useEffect } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { IpcError } from '@shared/ipc/errors';
import { machineOf } from '@shared/machine/address';
import { ipc } from '../../ipc/client';
import { useMachines } from '../../stores/machines';
import { useTranscriptStore } from '../../stores/transcript';
import { fateLookupOf, type FateLookup } from '../model/fates';

interface Followed {
  keys: Map<string, number>; // the store keys drawn, and how often each is
  lookup: FateLookup | undefined;
  link?: number | null; // its machine's link as it was asked over: the generation it is up as, null while it is down
  again(): void;
  stop(): void;
}
const followed = new Map<AppSessionId, Followed>();

/** What a machine that is only away for now answers: what it said last stands. */
const away = (error: IpcError): boolean => error.code === 'host_unavailable' || error.code === 'timeout';

function follow(appSessionId: AppSessionId): Followed {
  let stopped = false;
  let asked = 0; // each reading wanted; the one under way is followed by one more where another was wanted meanwhile
  let reading = false;
  const it: Followed = {
    keys: new Map(), lookup: undefined,
    again: () => void ipc.invoke('session.fates.follow', { appSessionId, on: true }).then(read, read),
    stop() {
      stopped = true;
      off();
      void ipc.invoke('session.fates.follow', { appSessionId, on: false }).catch(() => {});
    },
  };
  async function read(): Promise<void> {
    asked += 1;
    if (reading || stopped) return;
    reading = true;
    for (let done = 0; done !== asked && !stopped; ) {
      done = asked;
      const result = await ipc.invoke('session.fates', { appSessionId }).catch(() => null);
      if (done !== asked) continue; // more has changed since this was asked, the right to know it perhaps: it is not shown
      if (stopped || result === null || (!result.ok && away(result.error))) continue;
      const next = result.ok ? fateLookupOf(result.value.messages, it.lookup) : undefined;
      if (next === it.lookup) continue;
      it.lookup = next;
      for (const key of it.keys.keys()) useTranscriptStore.getState().setFates(key, next);
    }
    reading = false;
  }
  const off = ipc.on('session.fatesChanged', (payload) => void (payload.appSessionId === appSessionId && read()));
  it.again();
  return it;
}

/** The session's messages' fates into the transcript store's key, while the transcript is mounted (none: no key). */
export function useMessageFates(storeKey: string | null, appSessionId: AppSessionId): void {
  useEffect(() => {
    if (storeKey === null) return;
    let held = followed.get(appSessionId);
    if (held === undefined) followed.set(appSessionId, (held = follow(appSessionId)));
    const it = held;
    const { keys, stop } = it;
    useTranscriptStore.getState().setFates(storeKey, it.lookup); // nothing known included: the store keeps what it was given
    keys.set(storeKey, (keys.get(storeKey) ?? 0) + 1);
    return () => {
      const left = keys.get(storeKey)! - 1;
      if (left > 0) return void keys.set(storeKey, left);
      keys.delete(storeKey);
      if (it.lookup !== undefined) useTranscriptStore.getState().setFates(storeKey, undefined); // told of no change from here on, it isn't left to say what was
      if (keys.size > 0) return;
      followed.delete(appSessionId);
      stop();
    };
  }, [storeKey, appSessionId]);

  // The machine's return: another machine's link up as a new generation, this one's host heard again
  const machine = machineOf(appSessionId);
  const generation = useMachines((state) => {
    const link = state.machines.get(machine);
    return link === undefined || link.local ? 0 : link.state === 'up' ? link.generation : null;
  });
  useEffect(() => {
    if (storeKey === null) return;
    const held = followed.get(appSessionId);
    if (held !== undefined && held.link !== generation) {
      if (held.link !== undefined && generation !== null) held.again();
      held.link = generation;
    }
    return ipc.on('host.status', (_status, from) => void (from.machine === machine && followed.get(appSessionId)?.again()));
  }, [storeKey, appSessionId, machine, generation]);
}
