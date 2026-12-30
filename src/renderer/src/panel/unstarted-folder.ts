// The folder on this Mac a New chat is to start in, which its Git tools read before it starts as Files does (RW9 F4): the
// one its setup intent names, by the rule main lists its files by (src/services/files/allowlist.ts). null once the chat
// has a record, with no folder chosen yet, for a chat whose own folder is made at Send, and for one set to another machine.
import type { AppSessionId } from '@shared/graph/ids';
import type { SetupIntent } from '@shared/sessions/intent';
import { awaitsChatFolder } from '@shared/machine/chat-folder';
import { placeOf, usePlace, type Place } from '../ipc/place';
import { ipc } from '../ipc/client';
import { useSetup } from '../sessions/store';
import { useSessions } from '../stores/sessions';

function folderOf(intent: SetupIntent | undefined, place: Place): string | null {
  const location = intent?.location ?? null;
  if (intent === undefined || location === null || awaitsChatFolder(location) || place.at !== 'session' || place.machine !== ipc.localMachine) return null;
  return location.kind === 'newWorktree' ? (intent.progress.worktree?.path ?? location.repoRoot) : location.path;
}

export function unstartedFolder(tab: AppSessionId): string | null {
  return useSessions.getState().records.has(tab) ? null : folderOf(useSetup.getState().intents.get(tab), placeOf(tab));
}

export function useUnstartedFolder(tab: AppSessionId | null): string | null {
  const place = usePlace(tab);
  const started = useSessions((s) => tab === null || s.records.has(tab));
  const folder = useSetup((s) => (tab === null ? null : folderOf(s.intents.get(tab), place)));
  return started ? null : folder;
}
