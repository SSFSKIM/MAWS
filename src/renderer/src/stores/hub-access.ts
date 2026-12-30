// The hub's access as main reports it (`org.status`'s `hubAccess`, followed by `org.changed`), for the sidebar's "Hub
// unreachable" (P5 O7 M2, A2; sidebar/HubNotice.tsx). Null while the app is in no org, or not yet read. Settings › Org
// reads the whole status itself (settings-tab/org/OrgSection.tsx); this is the one field the shell draws. P5 O8 M7a: and
// the signed-in member, whose words the project channel reads as yours (channel/ChannelView.tsx); null while signed out.
// Board ticket 1331: and the org state's warning, which the sidebar says (sidebar/OrgWarning.tsx).
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import type { OrgHeadWarning, OrgStatus } from '@shared/ipc/schema/org';
import type { HubAccess } from '@shared/machine/condition';
import { ipc } from '../ipc/client';

export type { HubAccess };

/** RW4: whether this Mac is signed in to its org, signed out, or was removed from it; null in none, or not yet read. */
export type OrgStanding = Extract<OrgStatus, { state: 'registered' }>['session'];

export const useHubAccess = create<{ access: HubAccess | null; member: string | null; account: string | null; standing: OrgStanding | null; warning: OrgHeadWarning | null }>()(() => ({ access: null, member: null, account: null, standing: null, warning: null }));

const accessOf = (status: OrgStatus): HubAccess | null => ('hubAccess' in status ? status.hubAccess : null);
const memberOf = (status: OrgStatus): string | null =>
  status.state === 'registered' ? (status.session === 'signed-in' ? status.member.id : null) : status.state === 'development' ? status.member : null;
const accountOf = (status: OrgStatus): string | null =>
  status.state === 'registered' || status.state === 'development' ? JSON.stringify([status.org, status.state === 'registered' ? status.member.id : status.member, status.device]) : null;
const stateOf = (status: OrgStatus) => ({ access: accessOf(status), member: memberOf(status), account: accountOf(status), standing: status.state === 'registered' ? status.session : null, warning: status.state === 'registered' ? (status.signer?.warning ?? null) : null });

// The status read once, each change followed; a change heard before the read answers is newer than it.
export function connectHubAccess(client: MawsBridge = ipc): () => void {
  let heard = false;
  let live = true;
  const off = client.on('org.changed', (status) => {
    heard = true;
    useHubAccess.setState(stateOf(status));
  });
  void client.invoke('org.status', undefined).then((result) => {
    if (!live || heard) return;
    if (result.ok) useHubAccess.setState(stateOf(result.value));
    else console.warn('[shell] org.status unavailable; no hub notice', result.error);
  });
  return () => {
    live = false;
    off();
  };
}
