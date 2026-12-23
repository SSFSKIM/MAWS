// What a press in the pull request surfaces does: an act on GitHub, told by how it ended, or words put in a session's
// message box for the person to send.
import type { AppSessionId } from '@shared/graph/ids';
import { pullUrl, type PullRef } from '@shared/graph/pull-request';
import type { PullAct, PullOutcome } from '@shared/ipc/schema/pulls';
import { ipc } from '../ipc/client';
import { openSessionTab } from '../projects/open';
import { displayTitle } from '../sessions/title';
import { queueComposerAttachment } from '../stores/composer';
import { toast } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { outcomeWords, TOLD } from './copy';
import { askText, type Ask } from './quote';

export const say = (text: string, level: 'info' | 'warning' = 'info', actions: { label: string; run: () => void }[] = []): void => void toast({ level, text, actions, dismissible: true });

/** Sends one act and says how it ended; whether it was done. */
export async function act(input: PullAct, done: string | null): Promise<boolean> {
  const result = await ipc.invoke('pulls.act', input);
  if (!result.ok) {
    say(result.error.message, 'warning');
    return false;
  }
  const words = outcomeWords(result.value);
  if (words !== null) say(words, 'warning');
  else if (done !== null) say(done);
  return result.value.result === 'done';
}

/** Says how one pull request of a question ended. */
export function tellOutcome(outcome: PullOutcome, done: string): void {
  const words = outcomeWords(outcome);
  if (words === null) say(done);
  else say(words, 'warning');
}

const archived = (id: AppSessionId): boolean => useSessions.getState().records.get(id)?.archived === true;
export const titleOfSession = (id: AppSessionId): string => displayTitle(useSessions.getState().records.get(id));

/** Opens the session with the words in its message box, after what stands there. Nothing is sent. */
export function putInBox(id: AppSessionId, text: string): void {
  if (archived(id)) {
    say(TOLD.archived, 'warning', [{ label: TOLD.reopenSession, run: () => void ipc.invoke('session.update', { appSessionId: id, patch: { archived: false } }).then((result) => {
      if (result.ok) put(id, text);
      else say(result.error.message, 'warning');
    }) }]);
    return;
  }
  put(id, text);
}
function put(id: AppSessionId, text: string): void {
  queueComposerAttachment(id, { files: [], text, end: true });
  openSessionTab(id);
}

export const sendAsk = (id: AppSessionId, pull: PullRef, ask: Ask): void => putInBox(id, askText(pull, ask));

export async function openOut(url: string): Promise<void> {
  const result = await ipc.invoke('layout.openExternal', { url });
  if (!result.ok) say(result.error.message, 'warning');
}
export const openPull = (pull: PullRef): Promise<void> => openOut(pullUrl(pull));
export async function copyLink(pull: PullRef): Promise<void> {
  await navigator.clipboard.writeText(pullUrl(pull));
  say(TOLD.copied);
}
