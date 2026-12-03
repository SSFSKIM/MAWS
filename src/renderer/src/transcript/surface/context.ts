import { useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useTranscriptStore } from '../../stores/transcript';
import { readable, useWhileShown } from '../../app/shown';
import { shapeOf } from '../model/reduce';
import { deliveredSource } from './adapters';
import type { Row } from '../model/rows';
import { useTranscriptContext } from '../view/context';
const transcriptStore = readable(useTranscriptStore); // perf-under-load M7: the store as `useWhileShown` reads it

export function useTranscriptSurface(row: Pick<Row, 'turnId'>) {
  const { storeKey, variant } = useTranscriptContext();
  // perf-under-load M7, review round 1 (board 951): read while shown; hidden or covered it holds still, and reads once on return.
  // M5a: the state's shape, which a batch of streamed text alone does not move, so a delta draws no row but the streaming
  // one (`shapeOf`). A reader of a streaming block's text reads it apart (`liveBuffer`, `useDeliveredSource`).
  const state = useWhileShown(transcriptStore, (s) => {
    const current = s.entries[storeKey]?.state;
    return current && shapeOf(current);
  });
  return { appSessionId: variant === 'session' && storeKey ? storeKey as AppSessionId : null, storeKey, state, turn: row.turnId === null ? undefined : state?.turns.get(row.turnId) };
}

/** perf-under-load M5a (board 951): a row's turn in the state's shape (`shapeOf`), which a streamed delta does not move. */
export function useShapeTurn(row: Pick<Row, 'turnId'>) {
  const { storeKey } = useTranscriptContext();
  return useWhileShown(transcriptStore, (s) => {
    const state = s.entries[storeKey]?.state;
    return row.turnId === null || state === undefined ? undefined : shapeOf(state).turns.get(row.turnId);
  });
}

/**
 * perf-under-load M5a (board 951): a streaming assistant text's delivered source as it is now, which its ask carries; for
 * any other row, `undefined` with `live` false. It selects the string alone, so a delta to another block of the turn
 * draws nothing here.
 */
export function useDeliveredSource(row: Row | undefined): { source: string | undefined } | undefined {
  const { storeKey } = useTranscriptContext();
  const streaming = row?.kind === 'assistant_text' && row.live && row.turnId !== null;
  const source = useWhileShown(transcriptStore, (s) => (streaming ? deliveredSource(s.entries[storeKey]?.state.turns.get(row.turnId!), row as Extract<Row, { kind: 'assistant_text' }>) : undefined));
  return useMemo(() => (streaming ? { source } : undefined), [streaming, source]);
}

// P2-E1 (M2); UX wave U2b (panel finding 1): the session whose surface a row that draws the owner channel asks (assistant
// text, a message tool's message): none in a transcript mounted with `presentation: 'local'`, the comment card's, which
// draws that channel through MAWS whatever the attachment.
export function useOwnerChannelSurface(): AppSessionId | null {
  const { storeKey, variant, presentation } = useTranscriptContext();
  return variant === 'session' && storeKey && presentation !== 'local' ? storeKey as AppSessionId : null;
}
