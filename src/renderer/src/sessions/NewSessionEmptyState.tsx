// C10's unstarted tab: the heading reflects the same target as the scope controls, including a new place on another
// machine. Don't discard a restored tab while the machine's record snapshot is still pending.
import { useEffect } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { machineOf } from '@shared/machine/address';
import { NEW_CHAT } from '../keymap/actions-runtime';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { folderNameOf } from './place-name'; // RW9 F2
import { PlaceLine } from './PlaceLine';
import { useSpawnTarget } from './remote-spawn';
import { RetainedWorktreeNote } from './RetainedWorktreeNote';
import { useSetup } from './store';
import { intentProjectName } from './useSetupIntent';

export function NewSessionEmptyState({ appSessionId }: { appSessionId: AppSessionId }) {
  const intent = useSetup((s) => s.intents.get(appSessionId) ?? null);
  const loaded = useSetup((s) => s.loaded);
  const hasRecord = useSessions((s) => s.records.has(appSessionId));
  const openedHere = useSessions((s) => s.unstarted.has(appSessionId)); // created in this window: its intent is on its way
  const project = useSessions((s) => (intent?.projectId ? s.projects.get(intent.projectId) : undefined));
  const target = useSpawnTarget(appSessionId, project?.org?.key ?? null);
  const unclaimed = loaded && intent === null && !hasRecord && !openedHere;
  const gone = useMachines((s) => unclaimed && s.loaded.has(machineOf(appSessionId)));

  useEffect(() => {
    if (!gone) return;
    useLayout.getState().dropSession(appSessionId);
    useSessions.getState().dropUnstarted(appSessionId);
  }, [gone, appSessionId]);

  if (intent === null) return null;
  // An org checkout keeps the project's name. A place chosen independently replaces it, even before a
  // folder there has been selected, and a machine's home is not a project.
  const name = target !== null && target.key === null ? folderNameOf(target) : intentProjectName(intent, project);
  return (
    <>
      <h1 className={`m-0 min-w-0 px-1 ${target === null ? 'pb-2' : 'pb-1'} font-ui text-[clamp(22px,2em,32px)] leading-tight font-medium tracking-[-0.025em] text-fg`}>
        {name ? (
          <span className="flex min-w-0 items-baseline">
            <span className="shrink-0 text-fg-muted">{NEW_CHAT} in</span>{' '}
            <span className="ml-[0.25em] truncate font-semibold" title={name}>{name}</span>
          </span>
        ) : NEW_CHAT}
      </h1>
      {target !== null && <PlaceLine appSessionId={appSessionId} />}
      <RetainedWorktreeNote appSessionId={appSessionId} />
    </>
  );
}
