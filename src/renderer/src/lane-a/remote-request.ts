// A remote terminal session's request view, put back for a card whose answer was refused because the request changed (RW6):
// the attention store drops the view it had shown, and no command reads one of another machine's terminal session; the
// session's state here holds it.
import type { AttentionItem } from '@shared/graph/attention';
import { laneAEntryOf } from '@shared/lane-a/attention-entry';
import { useAttention } from '../stores/attention';
import { useLaneA } from '../stores/lane-a';

/** Shows `item`'s request as its session's state lists it now; false for a session this window mirrors no requests of. */
export function restateRemoteRequest(item: AttentionItem): boolean {
  const state = useLaneA.getState().states.get(item.appSessionId);
  if (state?.link === undefined) return false; // main gives every remote state its link
  const raised = state.pending.find((p) => p.request === item.request.requestId);
  if (raised !== undefined) {
    const { request } = laneAEntryOf(item.appSessionId, raised, item.createdAt);
    useAttention.setState((s) => ({ requests: new Map(s.requests).set(item.id, request) }));
  }
  return true;
}
