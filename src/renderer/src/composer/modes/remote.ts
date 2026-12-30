// The command and note use one operation each. At the pending bound free the editor, not the
// operation: only its own answer can finish it. A late refusal or an unknown write isn't a Retry.
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { isUnsure, untilKnown } from '../../lane-b/late-outcome';
import { sameChatReader } from '../../sessions/chat-member';
import { useComposerStore, type MemoryTarget } from '../../stores/composer';
import { toast } from '../../stores/notices';
import type { Serialized } from '../editor/serialize';

export async function submitRemoteMode(client: MawsBridge, appSessionId: AppSessionId, s: Serialized, target: MemoryTarget, cwd: string): Promise<boolean> {
  const current = sameChatReader();
  const at = Date.now();
  const id = 'composer-act:' + crypto.randomUUID();
  const command = s.mode === 'bash';
  const result = command
    ? await client.invoke('session.bash', { appSessionId, command: s.text, cwd })
    : await client.invoke('session.memoryAppend', { appSessionId, text: s.text, target });
  if (!current()) return true;
  let pending = false;
  const announce = (text: string, level: 'warning' | 'info') => toast({ id, text, level, actions: [], dismissible: true });
  const end = untilKnown(client, result, (words) => {
    pending = true;
    announce(`${words} · ${s.display}`, 'info');
  });
  const finish = (answer: typeof result): boolean => {
    if (!current()) return true;
    if (answer.ok) {
      if ('path' in answer.value) announce(`Saved to ${answer.value.path}`, 'info');
      else if (pending) announce(`Command sent: ${s.display}`, 'info');
      return true;
    }
    if (!pending && !isUnsure(answer.error)) {
      announce(answer.error.message, 'warning');
      return false;
    }
    const entry = { text: s.display, at, ...(command ? {} : { target }) };
    useComposerStore.setState(({ uncertain }) => ({ uncertain: new Map(uncertain).set(appSessionId, [...(uncertain.get(appSessionId) ?? []).slice(-9), entry]) }));
    announce(`${answer.error.message}: ${s.display} · ↑ to recall`, 'warning');
    return true;
  };
  if (!pending) return finish(await end);
  void end.then(finish);
  return true;
}
