// The source is the answer in the shown conversation, never a fetch of the new session.
// Only the usual Peers projection can supply a live row. No pending row is a control.
import { useEffect, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { bareOf, machineOf } from '@shared/machine/address';
import type { PeersRead } from '@shared/peers/model';
import { useWhileShown } from '../../app/shown';
import { nowClock } from '../../app/use-now';
import { ipc } from '../../ipc/client';
import { knownStore, spawnedKey } from '../../known/read';
import { useAccessGone } from '../../lane-b/access';
import { useCantRead } from '../../sessions/share/reader';
import { useServedNow } from '../../sessions/share/served-for';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { spawnsOf, type SpawnHint } from '../../transcript/model/spawns';
import { PeersIcon } from './PeersIcon';

type Waiting = SpawnHint & { late: boolean };
const STARTING_MS = 60_000;
const WAIT_MS = 120_000;
// Once seen (ended included), losing the peer is not a new start. Forget with the source transcript.
const listed = new WeakMap<object, Set<string>>();

export function usePendingSpawns(id: AppSessionId, answer: PeersRead | undefined, inView: boolean): Waiting[] {
  const gone = useAccessGone(id);
  const closed = useCantRead(id);
  const lane = useSessions((s) => s.listed.get(id)?.lane);
  const served = useServedNow(id, lane === 'B' ? 'reader' : 'policy');
  const allowed = machineOf(id) === ipc.localMachine || (lane !== undefined && served);
  const spawns = useTranscriptStore((s) => {
    const entry = s.entries[id];
    return inView && allowed && !gone && !closed && entry?.phase === 'live' && s.attached(id) ? spawnsOf(entry.state) : null;
  });
  const hints = spawns?.hints;
  const joined = useWhileShown(knownStore, (known) => {
    if (!hints?.size || !answer?.ok) return '';
    const targets = new Set(answer.spawned.map((peer) => peer.target));
    return [...hints.keys()].filter((target) => targets.has(spawnedKey(known, target) ?? (target as AppSessionId))).join('\n');
  });
  const lineage = spawns?.lineage;
  useEffect(() => {
    if (!lineage || !joined) return;
    const seen = listed.get(lineage) ?? new Set<string>();
    for (const target of joined.split('\n')) seen.add(target);
    listed.set(lineage, seen);
  }, [lineage, joined]);

  const [tick, expire] = useState(() => Date.now());
  const clock = useWhileShown(nowClock, (now) => hints?.size ? now : 0);
  const pending: Waiting[] = [];
  let next = Infinity;
  if (lineage && hints?.size) {
    const now = Math.max(tick, clock);
    const seen = listed.get(lineage);
    const live = new Set(joined.split('\n'));
    for (const hint of hints.values()) {
      const at = Date.parse(hint.at);
      if (live.has(hint.target) || seen?.has(hint.target) || !(at > now - WAIT_MS && at <= now + WAIT_MS)) continue;
      const late = now >= at + STARTING_MS;
      next = Math.min(next, at + (late ? WAIT_MS : STARTING_MS));
      pending.push({ ...hint, late });
    }
  }
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => expire(Date.now()), Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [next]);
  return pending;
}

export function Pending({ hint }: { hint: Waiting }) {
  return (
    <div data-pending-spawn="" className="flex min-h-12 items-center gap-2.5 px-3.5 py-2">
      <PeersIcon className="size-4 shrink-0 text-fg-muted" />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{hint.name || bareOf(hint.target).slice(0, 8)}</div>
        <div className="truncate text-ui-sm text-fg-muted">{hint.machine}</div>
      </div>
      <span className="max-w-1/2 text-right text-ui-sm wrap-anywhere text-fg-muted">{hint.late ? `${hint.machine} hasn’t shown it yet` : 'Starting'}</span>
    </div>
  );
}
