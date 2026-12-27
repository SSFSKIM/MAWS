// RW6: the stored draft whose words a message was, cleared: once the session has the message, or the person let it go. The
// draft goes only while it still is that version, wherever it is kept: the session's store on its machine, or this app's
// memory for a machine that keeps none.
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { clearDraftVersion } from '../../lane-b/remote-drafts';
import { draftKept } from '../../stores/intents';
import { forgetRemembered } from './drafts';

export async function clearLineDraft(client: MawsBridge, appSessionId: AppSessionId, version: string): Promise<void> {
  if (forgetRemembered(appSessionId, version)) return draftKept(client, appSessionId, null, true);
  await clearDraftVersion(client, appSessionId, version);
}
