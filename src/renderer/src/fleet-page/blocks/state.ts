// What the rows, the hover and the status say of a session besides its place: how many questions of its wait, what it is
// at work on or waits for, in words. Each reads its own session and answers a plain value, so a session that writes
// draws its own row and only when that changes.
import type { AppSessionId } from '@shared/graph/ids';
import { useWhileShown, readable } from '../../app/shown';
import { useNow } from '../../app/use-now';
import type { WaitingItem } from '../../inbox/model';
import { useInboxWaiting } from '../../inbox/waiting';
import { agentsOf } from '../../sessions/activity';
import { isInBackground, isMidTurn } from '../../sessions/listed-state';
import { useSessions, type SessionsState } from '../../stores/sessions';
import { kindOf } from '../../tools/agents/model/task-graph';
import { wakeWords } from '../../triage/copy';
import type { Listing } from '../../triage/places';
import { usePlaceWord } from '../../triage/PlaceMark';
import { BLOCKS, type Behind } from './copy';

const waitingStore = readable(useInboxWaiting);
const sessionsStore = readable(useSessions);

let counted: { items: readonly WaitingItem[]; of: ReadonlyMap<AppSessionId, number> } | null = null;
function questionsIn(items: readonly WaitingItem[]): ReadonlyMap<AppSessionId, number> {
  if (counted?.items === items) return counted.of;
  const of = new Map<AppSessionId, number>();
  for (const item of items) if ((item.kind === 'questions' || item.kind === 'ask') && item.session !== null) of.set(item.session, (of.get(item.session) ?? 0) + item.count);
  counted = { items, of };
  return of;
}
/** How many questions of the session's wait, as the Questions part counts them. */
export const useQuestions = (id: AppSessionId): number => useWhileShown(waitingStore, (s) => questionsIn(s.items).get(id) ?? 0);

/** What a session that runs is at, in words. */
export function workWords(state: Pick<SessionsState, 'digests' | 'engine' | 'listed'>, id: AppSessionId): string {
  const digest = state.digests.get(id);
  const agents = agentsOf(digest);
  if (isMidTurn(digest, state.listed.get(id)) || !isInBackground(digest)) return agents > 0 ? BLOCKS.worksWith(agents) : BLOCKS.works;
  const kinds = (state.engine.get(id)?.backgroundTasks ?? []).filter((task) => !task.ambient).map(({ taskType }) => kindOf(taskType));
  const of = (kind: (typeof kinds)[number]) => kinds.filter((each) => each === kind).length;
  const behind: Behind = { agents: Math.max(agents, of('agent')), commands: of('shell'), monitors: of('monitor'), workflows: of('workflow'), other: of('other') };
  return BLOCKS.waitsOn(Object.values(behind).some((n) => n > 0) ? behind : { ...behind, other: 1 });
}

/** Its state in words: what it waits for the person with, else what it is at, else its mark's own word. */
export function useStateWords(listing: Listing): string {
  const { id, placed, running } = listing;
  const now = useNow();
  const word = usePlaceWord(listing);
  const questions = useQuestions(id);
  const work = useWhileShown(sessionsStore, (s) => (running ? workWords(s, id) : null));
  if (questions > 0 && placed.place === 'attention') return BLOCKS.questions(questions);
  if (placed.place === 'snoozed' && !placed.quiet && placed.wakesAt !== null) return `${word} until ${wakeWords(placed.wakesAt, now)}`;
  if (work === null || placed.place === 'snoozed' || placed.place === 'completed' || (placed.place === 'attention' && placed.why !== 'addressed')) return word;
  return work;
}
