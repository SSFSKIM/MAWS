// A request of another machine's terminal session that no window here watches yet (RW10 G1): its card, in the sidebar,
// on Fleet or in a channel, is drawn from the machine's attention feed and the request's own view, and is answered with
// no watch opened for it. Everything else of the session stays as `port` has it, closed until it is opened. What the
// answer is held against comes with the view (`askedOfView`), or is read again where the view shown was a watch's, gone
// since. Whether the request still stands, and whether this person may answer it, is the machine's to say.
import type { RequestAnswer } from '@shared/engine/answers';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandResult, MawsBridge } from '@shared/ipc/schema';
import type { LaneAAnswerOutput, LaneAAsked, LaneARaised } from '@shared/ipc/schema/lane-a';
import { presentedOf, raisedOf } from '@shared/lane-a/asked';
import { REQUEST_CHANGED_WORDS } from '@shared/lane-a/presented';
import { machineOf } from '@shared/machine/address';
import { pastWindow, RACE } from '../../lane-a/race';
import { askedOfView, useAttention } from '../../stores/attention';
import { useLaneA } from '../../stores/lane-a';
import { answered, closed, failed, LANE_A_WORDS, laneAAnswerCapability } from './lane-a';
import { UNBOUND_ANSWER, type Capability, type SessionControls } from './types';

const AVAILABLE: Capability = { available: true };
const SCOPED = { 'decide.scope': AVAILABLE }; // the machine's bridge says no where it has none

/** The request as its card shows it, as far as its answers are offered by it; the parts only `asked` says left out without it. */
function raisedShown(view: SessionEvent | null, asked: LaneAAsked | null): LaneARaised | null {
  if (view === null) return null;
  const tool = view.kind === 'permission.requested' ? view.toolName : view.kind === 'question.requested' ? 'AskUserQuestion' : 'ExitPlanMode';
  return raisedOf(view, asked ?? { tool, launch: null, inputSha256: '' }) as LaneARaised;
}

export function unwatchedControls(port: SessionControls, { appSessionId, client, machine }: { appSessionId: AppSessionId; client: MawsBridge; machine: string }): SessionControls {
  const away = (): Capability | null => (useAttention.getState().offline.has(machineOf(appSessionId)) ? closed(LANE_A_WORDS.agentOffline(machine)) : null);
  const viewOf = (item: AttentionItem) => useAttention.getState().requests.get(item.id) ?? null;
  return {
    ...port,
    capability: (key) => (key === 'answer' ? (away() ?? AVAILABLE) : port.capability(key)),
    answerCapability(item, answer) {
      const view = viewOf(item);
      const raised = raisedShown(view, askedOfView(view));
      const told = item.request.requestId === null ? undefined : useLaneA.getState().told.get(appSessionId)?.get(item.request.requestId);
      if (told?.terminalOnly === true || (raised !== null && pastWindow(raised, Date.now()))) return closed(RACE.terminal);
      return away() ?? laneAAnswerCapability(raised, answer, SCOPED, machine);
    },
    async answer(item: AttentionItem, answer: RequestAnswer, presentedEventId) {
      const { requestId } = item.request;
      if (presentedEventId == null || requestId === null) return failed(UNBOUND_ANSWER, { refusal: 'not-presented' });
      let view = viewOf(item);
      let asked = askedOfView(view);
      if (asked === null) {
        const read: CommandResult<'attention.request'> = await client.invoke('attention.request', { appSessionId, requestId });
        if (!read.ok) return { ok: false, error: read.error };
        view = read.value.event;
        asked = read.value.asked ?? null;
        if (view === null || asked === null) return { ok: true, value: { outcome: 'not_pending' } };
      }
      if (view!.id !== presentedEventId) return failed(REQUEST_CHANGED_WORDS(machine), { refusal: 'request-changed' });
      const result: CommandResult<'laneA.answer'> = await client.invoke('laneA.answer', { appSessionId, request: requestId, answer, presented: await presentedOf(view!, asked) });
      return result.ok ? answered(appSessionId, requestId, result.value as LaneAAnswerOutput) : { ok: false, error: result.error };
    },
  };
}
