// What a session that runs is at, in words, for a row, a card and the status over Fleet: this Mac's, or another machine's by
// what it told (./told.ts).
import type { AppSessionId } from '@shared/graph/ids';
import { BLOCKS, type Behind } from '../fleet-page/blocks/copy';
import type { SessionsState } from '../stores/sessions';
import { kindOf } from '../tools/agents/model/task-graph';
import { isInBackground, isMidTurn } from './listed-state';
import { agentsIn, digestOf } from './told';

type State = Pick<SessionsState, 'digests' | 'engine' | 'listed' | 'records' | 'told'>;

export function workWords(state: State, id: AppSessionId): string {
  const digest = digestOf(state, id);
  const agents = agentsIn(state, id) ?? 0;
  if (isMidTurn(digest, state.listed.get(id)) || !isInBackground(digest)) return agents > 0 ? BLOCKS.worksWith(agents) : BLOCKS.works;
  const kinds = (state.engine.get(id)?.backgroundTasks ?? []).filter((task) => !task.ambient).map(({ taskType }) => kindOf(taskType));
  const of = (kind: (typeof kinds)[number]) => kinds.filter((each) => each === kind).length;
  const behind: Behind = { agents: Math.max(agents, of('agent')), commands: of('shell'), monitors: of('monitor'), workflows: of('workflow'), other: of('other') };
  return BLOCKS.waitsOn(Object.values(behind).some((n) => n > 0) ? behind : { ...behind, other: 1 });
}

/** What of it runs beside its turn: what it waits for once that is over, else how many agents run; null for none known of. */
export function behindWords(state: State, id: AppSessionId): string | null {
  if (isInBackground(digestOf(state, id))) return workWords(state, id);
  const agents = agentsIn(state, id) ?? 0;
  return agents > 0 ? BLOCKS.agents(agents) : null;
}
