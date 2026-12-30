// A request of another machine's terminal session that no window here watches yet (RW10 G1): its card, in the sidebar,
// on Fleet or in a channel, is drawn from the machine's attention feed and the request's own view, and is answered with
// no watch opened for it. Everything else of the session stays as `port` has it, closed until it is opened. What the
// answer is held against comes with the view that is drawn (`askedOfView`), never from a later read, which could be of the
// next process's. Whether the request still stands, and whether this person may answer it, is the machine's to say.
import type { RequestAnswer } from '@shared/engine/answers';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandResult, MawsBridge } from '@shared/ipc/schema';
import type { LaneAAnswerOutput, LaneARaised } from '@shared/ipc/schema/lane-a';
import { presentedOf, raisedOf, UNHEARD } from '@shared/lane-a/asked';
import { REQUEST_CHANGED_WORDS } from '@shared/lane-a/presented';
import { machineOf } from '@shared/machine/address';
import { silentWords } from '@shared/machine/condition';
import { linkWordsNow } from '../../app/machine-mark';
import { pastWindow, RACE } from '../../lane-a/race';
import { askedOfView, useAttention } from '../../stores/attention';
import { toldOf, useLaneA } from '../../stores/lane-a';
import { answered, closed, failed, laneAAnswerCapability, type LaneAInputs } from './lane-a';
import { UNBOUND_ANSWER, type Capability, type SessionControls } from './types';

const AVAILABLE: Capability = { available: true };

export function unwatchedControls(port: SessionControls, { appSessionId, client, remote }: { appSessionId: AppSessionId; client: MawsBridge; remote: NonNullable<LaneAInputs['remote']> }): SessionControls {
  const { machine } = remote;
  const at = machineOf(appSessionId);
  const away = (): Capability | null => (useAttention.getState().offline.has(at) ? closed(linkWordsNow(at, machine) ?? silentWords(machine)) : null);
  const viewOf = (item: AttentionItem) => useAttention.getState().requests.get(item.id) ?? null;
  return {
    ...port,
    capability: (key) => (key === 'answer' ? (away() ?? AVAILABLE) : port.capability(key)),
    answerCapability(item, answer) {
      const view = viewOf(item);
      const asked = askedOfView(view);
      const raised = view === null || asked === null ? null : (raisedOf(view, asked) as LaneARaised);
      const told = item.request.requestId === null ? null : toldOf(useLaneA.getState().told.get(appSessionId)?.get(item.request.requestId), asked);
      if (told?.terminalOnly === true || (raised !== null && pastWindow(raised, Date.now()))) return closed(RACE.terminal);
      return away() ?? laneAAnswerCapability(raised, answer, UNHEARD, remote);
    },
    async answer(item: AttentionItem, answer: RequestAnswer, presentedEventId) {
      const { requestId } = item.request;
      if (presentedEventId == null || requestId === null) return failed(UNBOUND_ANSWER, { refusal: 'not-presented' });
      const view = viewOf(item);
      const asked = askedOfView(view);
      if (view === null || asked === null || view.id !== presentedEventId) return failed(REQUEST_CHANGED_WORDS(machine), { refusal: 'request-changed' });
      const result: CommandResult<'laneA.answer'> = await client.invoke('laneA.answer', { appSessionId, request: requestId, answer, presented: await presentedOf(view, asked) });
      return result.ok ? answered(appSessionId, requestId, result.value as LaneAAnswerOutput, { of: asked }) : { ok: false, error: result.error };
    },
  };
}
