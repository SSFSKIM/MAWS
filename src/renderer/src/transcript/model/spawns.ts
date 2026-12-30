// RW10 G8. The active branch's spawn answers, as the reader already sees them (docs/protocol/spawn-hint.md).
// Read the same per-turn messages as newest.ts: folding a turn doesn't remove a spawn, rewinding it does.
import { sameValue } from '../../stores/same';
import type { TranscriptState } from './reduce';
import type { PeerMessage } from './rows';

export type SpawnHint = NonNullable<PeerMessage['spawnHint']> & { name: string | null };
interface Spawns {
  lineage: TranscriptState['lineage'];
  hints: Map<string, SpawnHint>;
  later: Map<string, string>;
}
const byState = new WeakMap<TranscriptState, Spawns>();
const latest = new WeakMap<TranscriptState['lineage'], Spawns>();

export function spawnsOf(state: TranscriptState): Spawns {
  const held = byState.get(state);
  if (held) return held;
  const hints = new Map<string, SpawnHint>();
  const later = new Map<string, string>();
  const requests = new Map<string, string>();
  for (const turn of state.order) {
    for (const row of state.memo.get(turn)?.messages ?? []) {
      if (row.kind !== 'agent_message' || !row.peer) continue;
      const { parties, started, spawnHint } = row.peer;
      const alias = parties?.[0]?.name;
      if (started?.request && alias) requests.set(started.request, alias);
      if (!spawnHint) continue;
      const { target, request } = spawnHint;
      if (request) later.set(request, target);
      hints.set(target, { ...spawnHint, name: (request ? requests.get(request) : alias) ?? null });
    }
  }
  // A streaming delta doesn't redraw Peers. Only the hints carry new data; later is an index of those.
  const { lineage } = state;
  const last = latest.get(lineage);
  const made = last && sameValue([...hints.values()], [...last.hints.values()]) ? last : { lineage, hints, later };
  byState.set(state, made);
  latest.set(lineage, made);
  return made;
}
