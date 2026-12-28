// RW6: whether the session's own surfaces have a message the session took: its row in the conversation, or in the stack
// of waiting messages. Matched by the uuid or the queue id main heard, never by the words.
import type { Intent } from '@shared/ipc/schema/intent';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import { remoteViewOf } from '../lane-b/remote-session';
import { useQueueStore } from '../stores/queue';
import { useTranscriptStore, type TranscriptStore } from '../stores/transcript';

type Queue = ReturnType<ReturnType<typeof useQueueStore.getState>['bySession']['get']>;

export function rowShown(intent: Pick<Intent, 'to' | 'messageUuid' | 'queueId'>, transcripts: Pick<TranscriptStore, 'entries'>, queue: Queue): boolean {
  const { messageUuid, queueId } = intent;
  if (messageUuid === null && queueId === null) return false;
  const rows = transcripts.entries[intent.to]?.state.index.messages;
  const inConversation = (uuid: string | null) => uuid !== null && rows?.has(uuid as MessageUuid) === true;
  if (inConversation(messageUuid)) return true;
  if (queue === undefined) return false;
  if (queue.steers.some((steer) => steer.messageUuid === messageUuid)) return true;
  // an entry on its way to the engine is drawn by neither for a moment: the line keeps it until one has it
  const entry = queue.entries.find((one) => one.queueId === queueId || (messageUuid !== null && one.messageUuid === messageUuid));
  return entry !== undefined && (entry.state === 'queued' || inConversation(entry.messageUuid));
}

/** Whether this window follows the session's conversation now, up to its newest: then a row it has not is none to come. */
export function followsNow(to: string): boolean {
  const view = remoteViewOf(to as AppSessionId);
  const { entries, attached } = useTranscriptStore.getState();
  return entries[to]?.phase === 'live' && attached(to) && (view === null || view.state === 'current');
}
/** Whether this window has the session's conversation at all. */
export const hasConversation = (to: string): boolean => useTranscriptStore.getState().entries[to] !== undefined;
/** Whether the session took it, by a name its row will have, and this window's conversation and queue have no such row yet. */
export const rowMissing = (intent: Intent): boolean =>
  intent.stands === 'landed' && !intent.seen && (intent.messageUuid !== null || intent.queueId !== null) && hasConversation(intent.to) && !rowShown(intent, useTranscriptStore.getState(), useQueueStore.getState().bySession.get(intent.to as AppSessionId));
