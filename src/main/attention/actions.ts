import { randomUUID } from 'node:crypto';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, AttentionId, EventId, RequestId } from '@shared/graph/ids';
import type { SessionEvent } from '@shared/graph/events';
import type { RequestAnswer } from '@shared/engine/answers';
import type { SpineView } from '@shared/spine/view';
import { outsideAnswers, shownCommand, type OutsideAnswers } from '@shared/attention/outside-answers';
import { waits } from '@shared/attention/kinds';
import { neutraliseGrant } from '@shared/engine/grant';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { IntentBook } from '../intents/book'; // RW6
import { mainClient } from '../ipc/clients';
import type { HostDispatch } from '../ipc/router';

/** What a permission's notification offers (UX wave U1a §H), and its body when that is the command it allows. */
export interface NotificationOffer extends OutsideAnswers { body: string | null }

const NOTHING: NotificationOffer = { allowOnce: false, deny: false, body: null };
const ANSWERS: Record<keyof OutsideAnswers, RequestAnswer> = {
  allowOnce: { kind: 'permission', decision: 'allow', scope: 'once' },
  deny: { kind: 'permission', decision: 'deny' },
};

const OFFERS_KEPT = 100; // the latest offers' events: one past it is answered in its session

// P5 O3-C (reader R2): a reply acquires the session, and the request's answers read it still waiting, through the spine's
// view. UX wave U1a §H: a permission's notification offers what the one rule admits for the request as the engine host
// holds it, and each action reads it again at the press and applies the rule to what it reads, so a request answered or
// replaced between the banner and the press is never answered from it. RW6: the answer names the event the banner was
// offered on, to which the engine host holds it as it writes.
export function notificationActions(deps: {
  local: MachineRef;
  dispatch: HostDispatch;
  view: Pick<SpineView, 'acquire' | 'attention'>;
  intents: Pick<IntentBook, 'begin' | 'send' | 'end'>;
}) {
  const offered = new Map<AttentionId, EventId>();
  // The request the item names, while the item is still the session's waiting permission for that request; else null.
  const requestOf = async (item: AttentionItem): Promise<{ requestId: RequestId; event: SessionEvent | null } | null> => {
    const current = deps.view.attention(item.appSessionId).find((listed) => listed.id === item.id);
    const requestId = current?.request.requestId ?? null;
    if (current?.kind !== 'permission' || !waits(current) || requestId === null || requestId !== item.request.requestId) return null;
    const result = await deps.dispatch('engine-host', 'session.pendingRequest', { appSessionId: item.appSessionId, requestId });
    return result.ok ? { requestId, event: (result.value as { event: SessionEvent | null }).event } : null;
  };
  const answer = async (item: AttentionItem, act: keyof OutsideAnswers, done: string) => {
    const read = await requestOf(item);
    const presentedEventId = offered.get(item.id); // none: offered too long ago to know what its banner showed
    if (read === null || presentedEventId === undefined || !outsideAnswers(read.event, 'notification')[act]) throw new Error(`This request can no longer be ${done} from its notification. Open the session to review it.`);
    const result = await deps.dispatch('engine-host', 'session.answer', { appSessionId: item.appSessionId, requestId: read.requestId, answer: ANSWERS[act], presentedEventId });
    if (!result.ok) throw new Error(result.error.message);
    if ((result.value as { outcome: string }).outcome !== 'delivered') throw new Error('The answer was not delivered. Open the session to review it.');
  };
  return {
    /** What the item's notification offers: nothing unless it is a waiting permission whose request reads. */
    async offer(item: AttentionItem): Promise<NotificationOffer> {
      const read = await requestOf(item);
      if (read === null) return NOTHING;
      const answers = outsideAnswers(read.event, 'notification');
      offered.delete(item.id);
      if (read.event !== null) offered.set(item.id, read.event.id);
      if (offered.size > OFFERS_KEPT) offered.delete(offered.keys().next().value!);
      return { ...answers, body: answers.allowOnce ? shownCommand(read.event, 'notification') : null };
    },
    allow: (item: AttentionItem): Promise<void> => answer(item, 'allowOnce', 'allowed'),
    deny: (item: AttentionItem): Promise<void> => answer(item, 'deny', 'denied'),
    /** One that fails says so in the session, where its words stand from the press on (RW6): a caller only leads there. */
    async reply(id: AppSessionId, typed: string): Promise<void> {
      if (!typed.trim()) return;
      const { intents } = deps;
      const text = neutraliseGrant(typed); // UX wave U1c: the one-writer rule (shared/engine/grant.ts), and what Send again sends
      const { id: intent, press } = intents.begin({ id: randomUUID(), to: addressOf(deps.local, id), pressedAt: Date.now(), conversation: null, draft: null, stored: false, after: true, files: false, text, doc: null }, mainClient);
      const ready = await deps.view.acquire(id, 'send').catch((error: Error) => ({ status: 'failed' as const, error }));
      if (ready.status !== 'ready') {
        intents.end(intent, press, { is: 'not-sent', why: 'Not sent: the session has to be opened first' }, mainClient);
        throw new Error('Open the session before sending this reply.');
      }
      // Same command as the hover card: the engine host owns the queue. Never steer.
      const sent = await intents.send(intent, press, 'session.send', { appSessionId: id, content: text }, mainClient);
      if (!sent.ok) throw new Error(sent.error.message);
    },
  };
}
export type NotificationActions = ReturnType<typeof notificationActions>;
