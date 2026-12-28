// RW6: how an answer to a request ended, where nobody who gave it heard: main keeps its record until a window says it (./connect.ts).
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { Intent } from '@shared/ipc/schema/intent';
import { incarnationOf, selectQuestion, useAttention, type Delivery } from '../stores/attention';
import { laneAStateOf, useLaneA } from '../stores/lane-a';

/** How long an answer's end waits for its request to be listed: one that never is was settled meanwhile. */
const ADOPT_MS = 60_000;
/** Whether the item is the raise of its request that the answer was given on, once this window knows which it shows; null: not yet. */
function raisedAs(item: AttentionItem, { appearance, lane }: Pick<Intent, 'appearance' | 'lane'>): boolean | null {
  if (appearance === null) return true;
  const { requests } = useAttention.getState();
  if (lane !== 'A') return requests.has(item.id) ? requests.get(item.id)?.id === appearance : null;
  const state = laneAStateOf(item.appSessionId);
  return state === null ? null : state.pending.find((raised) => raised.request === item.request.requestId)?.appearance === appearance;
}
/**
 * Said on its request's card as a delivery's end is, in the place of what the card says of that answer already. One not
 * sent is asked for again. One nobody can say about is not, where MAWS runs the session; a terminal takes one answer to a
 * request whoever asks, so its card warns, and answers.
 */
export function adoptAnswer(client: MawsBridge, answer: Pick<Intent, 'to' | 'request' | 'appearance' | 'lane' | 'stands'>, why: string): void {
  const appSessionId = answer.to as AppSessionId;
  const unsure = answer.stands === 'unknown';
  let written = false; // its own write is heard here too
  const said = (): boolean => {
    if (written) return true;
    const item = (useAttention.getState().bySession.get(appSessionId) ?? []).find((one) => one.request.requestId === answer.request);
    if (item === undefined) return false;
    const same = raisedAs(item, answer);
    if (same === null) {
      if (answer.lane !== 'A') void useAttention.getState().loadRequest(client, item);
      return false;
    }
    written = true;
    const held = useAttention.getState().deliveries.get(item.id);
    if (same && (held === undefined || held.phase === 'unconfirmed' || (held.phase === 'failed' && held.unsure))) {
      const entry: Delivery = unsure && answer.lane !== 'A' ? { phase: 'unconfirmed', detail: why } : { phase: 'failed', detail: why, answer: null, recovered: true, ...(unsure && { unsure: true as const }) };
      useAttention.setState((s) => {
        const deliveries = new Map(s.deliveries).set(item.id, entry);
        const record = selectQuestion(s, item); // a question's card reads its attempt, this one's where it is that answer's
        if (held === undefined || record?.attempt?.status !== held) return { deliveries };
        const status = entry.phase === 'failed' && entry.unsure ? { phase: 'unsure' as const } : entry;
        return { deliveries, questions: new Map(s.questions).set(incarnationOf(item), { ...record, attempt: { ...record.attempt, status } }) };
      });
    }
    return true;
  };
  if (said()) return;
  const stop = () => {
    offs.forEach((off) => off());
    clearTimeout(timer);
  };
  const again = () => void (said() && stop());
  const offs = [useAttention.subscribe(again), useLaneA.subscribe(again)];
  const timer = setTimeout(stop, ADOPT_MS);
}
