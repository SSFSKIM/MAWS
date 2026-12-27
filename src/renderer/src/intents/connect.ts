// RW6: what every window does of main's records without being asked, from load on (App.tsx): follows them; tells main when
// a message the session took is in its conversation or its queue here (`intent.seen`); clears the stored draft whose words
// a message was, once the session has it; and says what became of a Stop or an answer another run of this window made.
import type { MawsBridge } from '@shared/ipc/schema';
import type { Intent } from '@shared/ipc/schema/intent';
import type { AppSessionId } from '@shared/graph/ids';
import { clearLineDraft } from '../composer/editor/line-draft';
import { sayStopEnded } from '../lane-b/stop-act';
import { adoptAnswer } from '../stores/attention';
import { followIntents, intentsListed, pressedHere, useIntents } from '../stores/intents';
import { useQueueStore } from '../stores/queue';
import { useTranscriptStore } from '../stores/transcript';
import { followsNow, hasConversation, rowShown } from './shown';

/** How long a conversation that is followed may show no row of a message its session took: some leave none (a command). */
export const NO_ROW_MS = 10_000;
/** The same for one whose row nobody can name. */
export const UNNAMED_ROW_MS = 1_000;

export function connectIntents(client: MawsBridge): () => void {
  const told = new Set<string>(); // `seen` asked
  const waits = new Map<string, ReturnType<typeof setTimeout>>();
  const cleared = new Set<string>();
  const seen = (id: string) => {
    clearTimeout(waits.get(id));
    waits.delete(id);
    if (told.has(id)) return;
    told.add(id);
    void client.invoke('intent.seen', { id });
  };
  // the wait counts only while the conversation is followed; one behind or cut off starts it again
  const rowless = (intent: Intent) => {
    const { id, to } = intent;
    const counts = hasConversation(to) ? followsNow(to) : pressedHere(id);
    if (!counts) {
      clearTimeout(waits.get(id));
      waits.delete(id);
    } else if (!waits.has(id)) waits.set(id, setTimeout(() => seen(id), intent.messageUuid === null && intent.queueId === null ? UNNAMED_ROW_MS : NO_ROW_MS));
  };
  const look = () => {
    const { intents } = useIntents.getState();
    for (const intent of intents.values()) {
      if (intent.kind !== 'message' || intent.stands !== 'landed') continue;
      if (intent.draft !== null && !cleared.has(intent.id) && useIntents.getState().standing.has(intent.id)) {
        cleared.add(intent.id);
        void clearLineDraft(client, intent.to as AppSessionId, intent.draft);
      }
      if (intent.seen || told.has(intent.id)) continue;
      if (rowShown(intent, useTranscriptStore.getState(), useQueueStore.getState().bySession.get(intent.to as AppSessionId))) seen(intent.id);
      else rowless(intent);
    }
    for (const id of [...told, ...cleared, ...waits.keys()]) {
      if (intents.has(id)) continue;
      told.delete(id);
      cleared.delete(id);
      clearTimeout(waits.get(id));
      waits.delete(id);
    }
  };
  const offs = [followIntents(client), useIntents.subscribe(look), useTranscriptStore.subscribe(look), useQueueStore.subscribe(look)];
  const adopted = new Set<string>();
  void intentsListed(client).then(() => {
    for (const { id, kind } of useIntents.getState().intents.values()) if (kind !== 'message') adopted.add(id);
    adopt();
  });
  // A Stop's or an answer's end, which the window that made it would have said: said once, by the window that takes it.
  const adopt = () => {
    for (const id of [...adopted]) {
      const intent = useIntents.getState().intents.get(id);
      if (intent === undefined || intent.stands === 'landed') adopted.delete(id);
      else if (intent.stands === 'not-sent' || intent.stands === 'unknown') {
        adopted.delete(id);
        void say(client, intent);
      }
    }
  };
  offs.push(useIntents.subscribe(adopt));
  return () => {
    offs.forEach((off) => off());
    waits.forEach((timer) => clearTimeout(timer));
  };
}

async function say(client: MawsBridge, { id, kind, to, why, stands, request }: Intent): Promise<void> {
  const closed = await client.invoke('intent.close', { id });
  if (!closed.ok || !closed.value.won || why === null) return;
  if (kind === 'stop') sayStopEnded(to as AppSessionId, why);
  else if (request !== null) adoptAnswer(to as AppSessionId, request, why, stands === 'unknown');
}
