import type { AppSessionId } from '@shared/graph/ids';
import { useTranscriptStore } from '../../stores/transcript';
import { readable, useWhileShown } from '../../app/shown';
import { shapeOf } from '../model/reduce';
import type { Row } from '../model/rows';
import { useTranscriptContext } from '../view/context';
const transcriptStore = readable(useTranscriptStore); // perf-under-load M7: the store as `useWhileShown` reads it

export function useTranscriptSurface(row: Pick<Row, 'turnId'>) {
  const { storeKey, variant } = useTranscriptContext();
  // perf-under-load M7, review round 1 (board 951): read while shown; hidden or covered it holds still, and reads once on return.
  // M5a: the state's shape, which a batch of streamed text alone does not move, so a delta draws no row but the streaming
  // one (`shapeOf`). A reader of a streaming block's text reads it apart (`liveBuffer`, `useLiveTurn`).
  const state = useWhileShown(transcriptStore, (s) => {
    const current = s.entries[storeKey]?.state;
    return current && shapeOf(current);
  });
  return { appSessionId: variant === 'session' && storeKey ? storeKey as AppSessionId : null, storeKey, state, turn: row.turnId === null ? undefined : state?.turns.get(row.turnId) };
}

/**
 * perf-under-load M5a (board 951): a turn as it is now, its streaming blocks' text included, for a row whose drawing reads
 * that text (a streaming assistant text's ask carries its delivered source); every other row reads the turn of the state's
 * shape (`useTranscriptSurface`), which a delta does not move.
 */
export function useLiveTurn(row: Pick<Row, 'turnId'>, live: boolean) {
  const { storeKey } = useTranscriptContext();
  return useWhileShown(transcriptStore, (s) => {
    const state = s.entries[storeKey]?.state;
    return row.turnId === null || state === undefined ? undefined : (live ? state : shapeOf(state)).turns.get(row.turnId);
  });
}

// P2-E1 (M2); UX wave U2b (panel finding 1): the session whose surface a row that draws the owner channel asks (assistant
// text, a message tool's message): none in a transcript mounted with `presentation: 'local'`, the comment card's, which
// draws that channel through MAWS whatever the attachment.
export function useOwnerChannelSurface(): AppSessionId | null {
  const { storeKey, variant, presentation } = useTranscriptContext();
  return variant === 'session' && storeKey && presentation !== 'local' ? storeKey as AppSessionId : null;
}
