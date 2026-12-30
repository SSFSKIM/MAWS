import { useEffect, useState } from 'react';
import { bareOf } from '@shared/machine/address';
import { ipc } from '../../ipc/client';
import { useHubAccess } from '../../stores/hub-access';
import type { AppSessionId } from '@shared/graph/ids';
import { useMachineMark } from '../../app/machine-mark';
import { useRemoteUnavailable } from '../../lane-b/remote-unavailable';
import { Sheet, SheetForm } from '../../sessions/Sheet';
import { PRIMARY, QUIET } from '../../sessions/ui';
import { FolderBrowser } from '../../sidebar/FolderField';
import { policyAt, usePolicies } from '../../stores/policies';
import { useSessions } from '../../stores/sessions';

// The last read can miss a new share or co-owner. Ask again for the folder being added.
async function otherReaders(address: AppSessionId): Promise<boolean | null> {
  const result = await ipc.invoke('org.policy.get', { address, coOwners: true });
  if (!result.ok || !result.value.ok || !result.value.supported) return null;
  const policy = result.value.policies.find((p) => p.session === bareOf(address));
  if (!policy || 'unavailable' in policy) return null;
  if (policy.access === 'org-view' || policy.access === 'org-converse' || policy.shares.some((p) => p.grade !== 'list')) return true;
  return policy.coOwners ?? null;
}

export function localReach(appSessionId: AppSessionId): Promise<boolean | null> {
  const known = policyAt(usePolicies.getState().reads, appSessionId);
  const record = useSessions.getState().records.get(appSessionId);
  if (!known && (useHubAccess.getState().account === null || record?.projectId === null)) return Promise.resolve(false);
  return otherReaders(appSessionId);
}

export function DirectorySheet({ appSessionId, close, use: choose, picked }: { appSessionId: AppSessionId; picked?: { path: string; shared: true | null }; close(): void; use(path: string): void }) {
  const { machine, name } = useMachineMark(appSessionId);
  const unavailable = useRemoteUnavailable(appSessionId, 'session.addDirectory');
  const [remote, setRemote] = useState<boolean | null>(null);
  useEffect(() => {
    if (picked !== undefined) return;
    let live = true;
    void otherReaders(appSessionId).then((answer) => { if (live) setRemote(answer); });
    return () => { live = false; };
  }, [appSessionId, picked]);
  const shared = picked === undefined ? remote : picked.shared;
  const notice = shared !== false && <p className="mb-3 text-fg-muted">{shared ? 'People who can read this chat can read the files in this folder.' : 'Anyone who can read this chat can read the files in this folder.'}</p>;
  if (picked !== undefined) return (
    <Sheet title="Add this folder?" onClose={close}>
      <SheetForm canSubmit onSubmit={() => choose(picked.path)} submitLabel="Add folder" submitClass={PRIMARY}>
        <p className="mb-2 font-mono">{picked.path}</p>
        {notice}
      </SheetForm>
    </Sheet>
  );
  return (
    <Sheet title={`Add a folder on ${name}`} onClose={close}>
      {notice}
      {unavailable === null ? <FolderBrowser machine={machine} name={name} onUse={choose} /> : <p role="alert">{unavailable}</p>}
      <div className="mt-3 flex justify-end">
        <button type="button" className={QUIET} onClick={close}>Cancel</button>
      </div>
    </Sheet>
  );
}
