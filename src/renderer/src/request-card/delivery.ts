// How a request's answer leaves a surface that draws it: the once-only allow and the plain deny an answer from outside the
// chat may give, the one delivery every surface of a request shares, and a button only a pointer's own press answers.
// Read by the request card (./RequestCard.tsx) and the session cards' "Waiting for you" (./WaitingCard.tsx).
import { useCallback, useRef, type MouseEvent, type PointerEvent } from 'react';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { EventId } from '@shared/graph/ids';
import type { RequestAnswer } from '@shared/engine/answers';
import { useAttention, type Outcome } from '../stores/attention';
import { toAnswer } from './answers';

// U1a §H: the two answers the hover card may give, the once-only allow and the plain deny
export const ALLOW_ONCE = toAnswer({ kind: 'permission', decision: 'allow', scope: 'once' });
export const DENY = toAnswer({ kind: 'permission', decision: 'deny', message: '' });

// `sent`: the answer was delivered, and the card stands as it was, its controls disabled, until the session's list no
// longer holds its item, which every route's holder says at once (UC-1, U1a's §C); the card never hides on its own word.
// RW1: `unconfirmed`, main could not tell whether the answer was applied: the card stands disabled, saying so, with no Retry.
export type Phase = 'pending' | 'answering' | 'sent' | 'not_pending' | 'closed' | 'unconfirmed';

// RW1 delayed approval: the exact event the card shows for its item's request, which its answer names (null: none shown,
// or one of another request). Read from what is drawn, never from the request as read again at the send.
const presentedOf = (item: AttentionItem, request: SessionEvent | null): EventId | null =>
  request !== null && 'requestId' in request && request.requestId === item.request.requestId ? request.id : null;

// A delivered answer's follow-up (`submit`'s third argument: a dialog's Edit prompt opens the prompt's edit), by item,
// while its write is out or failed, so a Retry from a card mounted again still runs it.
const followUps = new Map<AttentionItem['id'], () => void>();

// The one delivery path, held by the request (UX wave U1b M2, decision 17): the attention store's `deliver` sends the
// answer, keeps its phase under the item's id (a failure with the answer a Retry sends again; answered elsewhere for two
// seconds) and writes a question's receipt; every mounted card of the item reads that one entry. RW1: an answer goes with
// the event drawn when it was given (`request`), and a Retry with the one its failure kept, never the one drawn since.
export function useDelivery(item: AttentionItem, request: SessionEvent | null, onAnswered: ((outcome: Outcome) => void) | undefined) {
  const entry = useAttention((s) => s.deliveries.get(item.id));

  const send = useCallback(
    (answer: RequestAnswer, presented: EventId | null | undefined, delivered?: () => void) => {
      if (item.request.requestId === null) return;
      const held = useAttention.getState().deliveries.get(item.id);
      if (held !== undefined && held.phase !== 'failed') return; // one answer per request: in flight, sent, answered elsewhere, or unconfirmed
      if (delivered) followUps.set(item.id, delivered);
      else followUps.delete(item.id);
      void useAttention.getState().deliver(item, answer, presented).then((outcome: Outcome) => {
        onAnswered?.(outcome);
        if (outcome === 'write_failed' || outcome === 'unconfirmed') return; // RW1: an unconfirmed one may yet get its Retry
        const then = followUps.get(item.id);
        followUps.delete(item.id);
        if (outcome === 'delivered') then?.();
      });
    },
    [item, onAnswered],
  );
  const presented = presentedOf(item, request);
  const submit = useCallback(
    (answer: RequestAnswer, _what: string, delivered?: () => void) => send(answer, presented, delivered), // the card draws no "Answered · <what>" (§C)
    [send, presented],
  );

  const phase: Phase = entry === undefined || entry.phase === 'failed' ? 'pending' : entry.phase;
  const failed = entry?.phase === 'failed' ? { retry: entry.answer === null ? null : () => send(entry.answer!, entry.presented, followUps.get(item.id)), detail: entry.detail, unsure: entry.unsure === true, changed: entry.answer === null && !entry.recovered } : null;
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
