// The reply under a session's status, kept by session: a draft survives a look at another row, and a send that is still
// out keeps its answer. It goes the way a quick reply does (`sendToSession`).
import { create } from 'zustand';
import { neutraliseGrant } from '@shared/engine/grant';
import type { AppSessionId } from '@shared/graph/ids';
import { sendToSession } from '../session/controls/controls-for';
import { STATUS } from './copy';

export interface Reply { value: string; sending: boolean; told: { text: string; failed: boolean } | null }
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

export async function sendReply(id: AppSessionId): Promise<void> {
  const { value, sending } = useReplies.getState().of.get(id) ?? EMPTY;
  if (sending || value.trim() === '') return;
  change(id, { sending: true, told: null });
  let told: NonNullable<Reply['told']>;
  try {
    const result = await sendToSession(id, neutraliseGrant(value), { origin: 'reply' });
    const refused = result.disposition === 'refused' || result.disposition === 'held';
    told = refused ? { failed: true, text: result.reason ?? STATUS.notSent } : { failed: false, text: result.disposition === 'sent' ? STATUS.sent : STATUS.queued };
  } catch (error) {
    told = { failed: true, text: error instanceof Error ? error.message : STATUS.notSent };
  }
  const now = useReplies.getState().of.get(id)?.value ?? '';
  change(id, { sending: false, told, ...(!told.failed && now === value && { value: '' }) });
}
