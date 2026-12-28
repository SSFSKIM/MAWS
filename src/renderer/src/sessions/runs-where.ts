// What the stores say of a session as a message to it is made outside its composer: the engine conversation it shows, and
// the folder its next message runs in (UX wave U8c-2, M4 decision 1: the agent's as the record says; the engine status's
// only without a record).
import type { AppSessionId } from '@shared/graph/ids';
import { runFolder } from '@shared/sessions/working-folder';
import { useSessions } from '../stores/sessions';
import { goneNow } from './gone-folder';

export function conversationOf(appSessionId: AppSessionId): string | null {
  const { engine, records } = useSessions.getState();
  return engine.get(appSessionId)?.engineSessionId ?? records.get(appSessionId)?.engineSessionId ?? null;
}

export function runsWhere(appSessionId: AppSessionId): string {
  const { engine, records } = useSessions.getState();
  const record = records.get(appSessionId);
  return record ? (goneNow(record)?.runsIn ?? runFolder(record).cwd) : (engine.get(appSessionId)?.cwd ?? '');
}
