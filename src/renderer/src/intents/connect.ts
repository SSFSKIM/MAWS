// RW6: what every window does of main's records without being asked, from load on (App.tsx): follows them; tells main when
// a message the session took is in its conversation or its queue here (`intent.seen`); clears the stored draft whose words
// a message was, once the session has it or the person let it go; and says what became of a Stop or an answer whose own
// window never heard it (its window is gone, or its machine could say only later): main publishes those alone.
import type { MawsBridge } from '@shared/ipc/schema';
import type { Intent } from '@shared/ipc/schema/intent';
import type { AppSessionId } from '@shared/graph/ids';
import { clearLineDraft } from '../composer/editor/line-draft';
import { sayStopEnded } from '../lane-b/stop-act';
import { tellAllApart } from '../lane-b/remote-drafts';
import { useRemoteLaneB } from '../lane-b/remote-session';
import { followIntents, intentOf, pressedHere, useIntents } from '../stores/intents';
import { useQueueStore } from '../stores/queue';
import { useTranscriptStore } from '../stores/transcript';
import { adoptAnswer } from './adopt-answer';
import { followsNow, hasConversation, rowShown } from './shown';

/** How long a conversation that is followed may show no row of a message its session took: some leave none (a command). */
export const NO_ROW_MS = 10_000;
/** The same for one whose row nobody can name. */
export const UNNAMED_ROW_MS = 1_000;

export function connectIntents(client: MawsBridge): () => void {
  const told = new Set<string>(); // `seen` asked
  const waits = new Map<string, ReturnType<typeof setTimeout>>();
  const cleared = new Set<string>(); // the drafts asked to be cleared, by message and version
  const said = new Set<string>(); // the Stops and answers asked for
  const seen = (id: string) => {
    unwait(id);
    if (told.has(id)) return;
    told.add(id);
    void client.invoke('intent.seen', { id });
  };
  const unwait = (id: string) => {
    clearTimeout(waits.get(id));
    waits.delete(id);
  };
  // the wait counts only while the conversation is followed; one behind or cut off starts it again
  const counts = ({ id, to }: Intent) => (hasConversation(to) ? followsNow(to) : pressedHere(id));
  const rowless = (intent: Intent) => {
    const { id } = intent;
    if (!counts(intent)) unwait(id);
    else if (!waits.has(id)) waits.set(id, setTimeout(() => over(id), intent.messageUuid === null && intent.queueId === null ? UNNAMED_ROW_MS : NO_ROW_MS));
  };
  // what it counted may have changed with nothing here told of it
  const over = (id: string) => {
    unwait(id);
    const intent = intentOf(id);
    if (intent?.stands === 'landed' && counts(intent)) seen(id);
  };
  const look = () => {
    const { intents, standing } = useIntents.getState();
    for (const intent of intents.values()) {
      if (intent.kind !== 'message') {
        if ((intent.stands === 'not-sent' || intent.stands === 'unknown') && !said.has(intent.id)) {
          said.add(intent.id);
          void say(client, intent);
        }
        continue;
      }
      const landed = intent.stands === 'landed';
      const { draft } = intent;
      // one that landed before it had a line was cleared by its box
      if (draft !== null && (intent.hidden || (landed && standing.has(intent.id))) && !cleared.has(`${intent.id} ${draft}`)) {
        cleared.add(`${intent.id} ${draft}`);
        void clearLineDraft(client, intent.to as AppSessionId, draft);
      }
      if (!landed || intent.seen || told.has(intent.id)) continue;
      if (rowShown(intent, useTranscriptStore.getState(), useQueueStore.getState().bySession.get(intent.to as AppSessionId))) seen(intent.id);
      else rowless(intent);
    }
    for (const key of [...told, ...cleared, ...said, ...waits.keys()]) {
      if (intents.has(key.split(' ')[0]!)) continue;
      for (const held of [told, cleared, said]) held.delete(key);
      unwait(key);
    }
  };
  tellAllApart(client);
  const offs = [followIntents(client), ...[useIntents, useTranscriptStore, useQueueStore, useRemoteLaneB].map((store) => store.subscribe(look))];
  look();
  return () => {
    offs.forEach((off) => off());
    waits.forEach((timer) => clearTimeout(timer));
  };
}

// Said once, by the window that takes it.
async function say(client: MawsBridge, intent: Intent): Promise<void> {
  const { id, press, kind, to, why } = intent;
  const closed = await client.invoke('intent.close', { id, press, as: 'dismiss' });
  if (!closed.ok || !closed.value.won || why === null) return;
  if (kind === 'stop') sayStopEnded(to as AppSessionId, why);
  else adoptAnswer(client, intent, why);
}
