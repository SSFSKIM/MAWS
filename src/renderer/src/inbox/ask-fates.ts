// What the person wrote for a question that is on no sheet, and what is known of an answer they gave it, kept by the request
// for the window's life. The attention store lets a request's draft and delivery go with the request, which leaves its
// session's list as the answer is taken, in flight or not; it may be asked again; and the card is mounted anew with each
// list. So it is kept here, wherever in the window it was written or given, and the card (./AskWaiting.tsx) says only this.
import { create } from 'zustand';
import type { RequestAnswer } from '@shared/engine/answers';
import type { AttentionItem } from '@shared/graph/attention';
import type { AttentionId, EventId } from '@shared/graph/ids';
import type { QuestionDraft } from '../request-card/question-steps';
import { LANE_A_WORDS } from '../session/controls/lane-a';
import { useAttention, type AttentionState, type Delivery, type Outcome } from '../stores/attention';

type As = 'sent' | 'dismissed';
export interface AskFate {
  of: string; // when it was raised: another request under the same id is another question
  draft: QuestionDraft | null;
  later: boolean; // the draft was changed after that answer, so what it says now was given to nobody
  /** The last answer given. `known`: true, the session took it; false, it may have; null, that is not told yet. `again`:
   * one before it was taken, or may have been, which stands where this one is refused. */
  tried: { as: As; known: boolean | null; again: boolean } | null;
}
type Fates = ReadonlyMap<AttentionId, AskFate>;
export const useAskFates = create<{ fates: Fates }>()(() => ({ fates: new Map() }));

const NEW = { draft: null, later: false, tried: null };
export const fateOf = ({ fates }: { fates: Fates }, { id, createdAt }: AttentionItem): AskFate | null => {
  const fate = fates.get(id);
  return fate?.of === createdAt ? fate : null;
};
const keep = (item: AttentionItem, change: Partial<Omit<AskFate, 'of'>>) =>
  useAskFates.setState((state) => ({ fates: new Map(state.fates).set(item.id, { of: item.createdAt, ...NEW, ...fateOf(state, item), ...change }) }));

function tried(item: AttentionItem, known: boolean | null | 'refused', as?: As): void {
  const last = fateOf(useAskFates.getState(), item)?.tried ?? null;
  const again = last !== null && (last.known !== null || last.again);
  if (known === 'refused') return keep(item, { tried: again ? { ...last, known: false } : null });
  keep(item, { tried: { as: as ?? last?.as ?? 'sent', known, again }, ...(known === null && { later: false }) });
}

const isUnknown = (entry: Delivery): boolean => entry.phase === 'unconfirmed' || (entry.phase === 'failed' && entry.detail === LANE_A_WORDS.unknownAnswer);

function ended(item: AttentionItem, outcome: Outcome): void {
  if (outcome === 'delivered') return tried(item, true);
  if (outcome === 'unconfirmed') return tried(item, false);
  // its entry says more (`note`); one that left with its request while the answer was out proves nothing
  if (outcome === 'write_failed' && !useAttention.getState().deliveries.has(item.id)) tried(item, false);
  else if (outcome === 'not_pending') tried(item, 'refused');
}

/** Gives the answer, or its dismissal, by the road the form in the session's chat takes. */
export function giveAsk(item: AttentionItem, answer: RequestAnswer, presented: EventId, as: As): void {
  tried(item, null, as);
  void useAttention.getState().deliver(item, answer, presented).then((outcome) => ended(item, outcome));
}

/** Follows the drafts and the deliveries of the questions, from whichever card of the window they come. */
export function followAsks(): () => void {
  const note = (now: AttentionState, before: AttentionState) => {
    if (now.drafts === before.drafts && now.deliveries === before.deliveries) return;
    const listed = (id: AttentionId) => [...now.bySession.values()].flat().find((item) => item.id === id && (item.kind === 'question' || item.kind === 'async_input'));
    for (const [id, draft] of now.drafts) {
      const item = draft === before.drafts.get(id) ? undefined : listed(id);
      if (item !== undefined) keep(item, { draft, later: fateOf(useAskFates.getState(), item)?.tried != null });
    }
    for (const [id, entry] of now.deliveries) {
      const item = entry === before.deliveries.get(id) ? undefined : listed(id);
      if (item === undefined) continue;
      if (entry.phase === 'answering') {
        if (fateOf(useAskFates.getState(), item)?.tried?.known === null) continue; // given here (`giveAsk`)
        // given in its chat: the request may leave the list, and the entry with it, before the outcome is told
        tried(item, null, 'sent');
        queueMicrotask(() => void useAttention.getState().answerOut(item)?.then((outcome) => ended(item, outcome)));
      } else tried(item, entry.phase === 'sent' ? true : isUnknown(entry) ? false : 'refused');
    }
  };
  const off = useAttention.subscribe(note);
  return () => {
    off();
    useAskFates.setState({ fates: new Map() });
  };
}
