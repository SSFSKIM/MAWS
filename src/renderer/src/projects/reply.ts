// The reply under a session's status, kept by session: a draft survives a look at another row, and a send that is still
// out keeps its answer. It goes the way a quick reply does (`sendToSession`). A terminal session may not say whether the
// words arrived: where it named the delivery, they go to the list of those under the field (`PendingSends`), which follows
// it; where it did not, nothing will ever say, so they stay in the field with that said.
import { create } from 'zustand';
import { neutraliseGrant } from '@shared/engine/grant';
import type { AppSessionId } from '@shared/graph/ids';
import type { HumanPromptResult } from '../composer/submit/send-human-prompt';
import { wasUnsure } from '../lane-b/late-outcome';
import { sendToSession } from '../session/controls/controls-for';
import { STATUS } from './copy';

interface Told { text: string; as: 'said' | 'unsure' | 'failed' }
export interface Reply { value: string; sending: boolean; told: Told | null }
const EMPTY: Reply = { value: '', sending: false, told: null };

const useReplies = create<{ of: ReadonlyMap<AppSessionId, Reply> }>(() => ({ of: new Map() }));
export const useReply = (id: AppSessionId): Reply => useReplies((s) => s.of.get(id) ?? EMPTY);
export const clearReplies = (): void => useReplies.setState({ of: new Map() });

function change(id: AppSessionId, by: Partial<Reply>): void {
  useReplies.setState(({ of }) => {
    const next = { ...(of.get(id) ?? EMPTY), ...by };
    const out = new Map(of);
    if (next.value === '' && !next.sending && next.told === null) out.delete(id);
    else out.set(id, next);
    return { of: out };
  });
}
export const writeReply = (id: AppSessionId, value: string): void => change(id, { value, told: null });

// What a send's end says, and whether the words are out of the field's hands
function endOf({ disposition, reason, pendingKey }: HumanPromptResult): { told: Told | null; gone: boolean } {
  switch (disposition) {
    case 'refused':
    case 'held':
      return { told: { as: 'failed', text: reason ?? STATUS.notSent }, gone: false };
    case 'unconfirmed':
      return pendingKey !== undefined ? { told: null, gone: true } : { told: { as: 'unsure', text: STATUS.unsure }, gone: false };
    case 'sent':
      return { told: { as: 'said', text: STATUS.sent }, gone: true };
    case 'steered':
    case 'queued':
      return { told: { as: 'said', text: STATUS.queued }, gone: true };
  }
}

export async function sendReply(id: AppSessionId): Promise<void> {
  const { value, sending } = useReplies.getState().of.get(id) ?? EMPTY;
  if (sending || value.trim() === '') return;
  change(id, { sending: true, told: null });
  let end: ReturnType<typeof endOf>;
  try {
    end = endOf(await sendToSession(id, neutraliseGrant(value), { origin: 'reply' }));
  } catch (error) {
    end = { told: { as: wasUnsure(error) ? 'unsure' : 'failed', text: error instanceof Error ? error.message : STATUS.notSent }, gone: false };
  }
  const now = useReplies.getState().of.get(id)?.value ?? '';
  change(id, { sending: false, told: end.told, ...(end.gone && now === value && { value: '' }) });
}
