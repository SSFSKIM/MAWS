// The sessions an earlier build hid from its sidebar (`sidebar.hidden`), handed over once as sessions snoozed until the
// person wakes them (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Stored state"). The service takes
// them the first time any window asks, once it knows its sessions, and passes over a session with a triage of its own. It
// refuses with no engine host, so the read and the hand-over are asked until answered. The key stays as it was, for the
// earlier build to read.
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { SidebarHiddenSchema } from '@shared/ipc/schema/layout';
import { askUntilAnswered } from '../ipc/until-answered';
import { keyOf } from '../triage/store';

const KEY = 'sidebar.hidden';

export function connectTakeHidden(client: MawsBridge): () => void {
  return askUntilAnswered(client, async () => {
    const stored = await client.invoke('layout.get', { key: KEY });
    if (!stored.ok) return false;
    if (stored.value.value === null) return true;
    const hidden = SidebarHiddenSchema.safeParse(stored.value.value);
    if (!hidden.success) {
      console.warn(`[sidebar] ${KEY} is not a valid value; no session is taken from it`);
      return true;
    }
    const sessions = Object.keys(hidden.data.hidden).map((id) => keyOf(id as AppSessionId, client.localMachine));
    // Asked with none, the service would take that as the one time, and pass over what the earlier build hides later
    if (sessions.length === 0) return true;
    return (await client.invoke('triage.takeHidden', { sessions })).ok;
  });
}
