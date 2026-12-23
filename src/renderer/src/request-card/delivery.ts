// How a request's answer leaves a surface that draws it: the once-only allow and the plain deny an answer from outside the
// chat may give, the one delivery every surface of a request shares, and a button only a pointer's own press answers.
// Read by the request card (./RequestCard.tsx) and the session cards' "Waiting for you" (./WaitingCard.tsx).
import { useCallback, useRef, type MouseEvent, type PointerEvent } from 'react';
import type { AttentionItem } from '@shared/graph/attention';
import type { RequestAnswer } from '@shared/engine/answers';
import { useAttention, type Outcome } from '../stores/attention';
import { toAnswer } from './answers';

// U1a §H: the two answers the hover card may give, the once-only allow and the plain deny
export const ALLOW_ONCE = toAnswer({ kind: 'permission', decision: 'allow', scope: 'once' });
export const DENY = toAnswer({ kind: 'permission', decision: 'deny', message: '' });

// `sent`: the answer was delivered, and the card stands as it was, its controls disabled, until the session's list no
// longer holds its item, which every route's holder says at once (UC-1, U1a's §C); the card never hides on its own word.
export type Phase = 'pending' | 'answering' | 'sent' | 'not_pending' | 'closed';

// A delivered answer's follow-up (`submit`'s third argument: a dialog's Edit prompt opens the prompt's edit), by item,
// while its write is out or failed, so a Retry from a card mounted again still runs it.
const followUps = new Map<AttentionItem['id'], () => void>();

// The one delivery path, held by the request (UX wave U1b M2, decision 17): the attention store's `deliver` sends the
// answer, keeps its phase under the item's id (a failure with the answer a Retry sends again; answered elsewhere for two
// seconds) and writes a question's receipt; every mounted card of the item reads that one entry.
export function useDelivery(item: AttentionItem, onAnswered: ((outcome: Outcome) => void) | undefined) {
  const entry = useAttention((s) => s.deliveries.get(item.id));

  const submit = useCallback(
    (answer: RequestAnswer, _what: string, delivered?: () => void) => { // the card draws no "Answered · <what>" (§C)
      if (item.request.requestId === null) return;
      const held = useAttention.getState().deliveries.get(item.id);
      if (held !== undefined && held.phase !== 'failed') return; // one answer per request: in flight, sent, or answered elsewhere
      if (delivered) followUps.set(item.id, delivered);
      else followUps.delete(item.id);
      void useAttention.getState().deliver(item, answer).then((outcome: Outcome) => {
        onAnswered?.(outcome);
        if (outcome === 'write_failed') return;
        const then = followUps.get(item.id);
        followUps.delete(item.id);
        if (outcome === 'delivered') then?.();
      });
    },
    [item, onAnswered],
  );

  const phase: Phase = entry === undefined || entry.phase === 'failed' ? 'pending' : entry.phase;
  const failed = entry?.phase === 'failed' ? { retry: () => submit(entry.answer, '', followUps.get(item.id)), detail: entry.detail } : null;
  return { phase, failed, submit, entry };
}

// A click counts only as the release of a pointer press on the same button (`detail` > 0).
export function usePointerOnly() {
  const pressed = useRef<EventTarget | null>(null);
  return {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void (pressed.current = event.currentTarget),
    byPointer: (event: MouseEvent<HTMLButtonElement>) => {
      const genuine = event.detail > 0 && pressed.current === event.currentTarget;
      pressed.current = null;
      return genuine;
    },
  };
}
