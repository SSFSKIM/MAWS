import type { AppSessionId } from '@shared/graph/ids';
import { useMachineMark } from '../../app/machine-mark';
import { useRemoteUnavailable } from '../../lane-b/remote-unavailable';
import { Sheet } from '../../sessions/Sheet';
import { QUIET } from '../../sessions/ui';
import { FolderBrowser } from '../../sidebar/FolderField';
import { policyAt, usePolicies } from '../../stores/policies';
import { useSessions } from '../../stores/sessions';

export function useOtherReaders(appSessionId: AppSessionId | undefined): boolean {
  const policy = usePolicies((s) => appSessionId && policyAt(s.reads, appSessionId));
  const owners = useSessions((s) => appSessionId ? s.listed.get(appSessionId)?.owners.length ?? 0 : 0);
  return owners > 1 || !!(policy && !('unavailable' in policy) && (policy.access === 'org-view' || policy.access === 'org-converse' || policy.shares.some((p) => p.grade !== 'list')));
}

export function DirectorySheet({ appSessionId, close, use: choose }: { appSessionId: AppSessionId; close(): void; use(path: string): void }) {
  const { machine, name } = useMachineMark(appSessionId);
  const unavailable = useRemoteUnavailable(appSessionId, 'session.addDirectory');
  const shared = useOtherReaders(appSessionId);
  return (
    <Sheet title={`Add a folder on ${name}`} onClose={close}>
      {shared && <p className="mb-3 text-fg-muted">People who can read this chat can read the files in this folder.</p>}
      {unavailable === null ? <FolderBrowser machine={machine} name={name} onUse={choose} /> : <p role="alert">{unavailable}</p>}
      <div className="mt-3 flex justify-end">
        <button type="button" className={QUIET} onClick={close}>Cancel</button>
      </div>
    </Sheet>
  );
}
