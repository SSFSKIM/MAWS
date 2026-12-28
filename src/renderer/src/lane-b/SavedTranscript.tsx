// The copy this Mac kept of a session's conversation, in its transcript's place (RW5; ./saved-copy.ts): drawn at rest, with
// nothing in it that acts, where the reader left the conversation. Beside it, not under it, the session's own transcript is
// brought in, which takes this one's place once it has something to say.
import { lazy, Suspense, useEffect } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { machineOf } from '@shared/machine/address';
import { useLinkPhase } from '../app/machine-mark';
import { useRemoteLaneA } from '../lane-a/remote-session';
import { usePromptAuthor } from '../sessions/share/reader';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { ipcSource } from '../transcript/source/ipc';
import type { TranscriptSource } from '../transcript/source/types';
import { useRegisteredActions } from '../transcript/view/registry';
import { Transcript } from '../transcript/view/Transcript';
import { LIVE_LINE_ALONE, peerActions, useViewLane } from '../transcript/view/TranscriptSlot';
import { SAVED_MARK, type SavedCopy } from './saved-copy';

const BringTerminal = lazy(() => import('../lane-a/view/BringTerminal').then((module) => ({ default: module.BringTerminal })));

/** How long what brought a transcript holds it on, for the view that takes over to take hold of it. */
export const HANDOVER_MS = 1_000;

export function useBrought(key: string, source: TranscriptSource | null): void {
  useEffect(() => {
    if (source === null) return;
    void useTranscriptStore.getState().attach(key, source);
    return () => void setTimeout(() => useTranscriptStore.getState().detach(key), HANDOVER_MS);
  }, [key, source]);
}

/** A session MAWS runs there is read once this window has its record and its machine is there, as a pane of it does. */
function BringSession({ appSessionId }: { appSessionId: AppSessionId }) {
  const up = useLinkPhase(machineOf(appSessionId)) === 'up';
  const known = useSessions((s) => s.records.has(appSessionId));
  useBrought(appSessionId, up && known ? ipcSource(appSessionId) : null);
  return null;
}

export function SavedTranscript({ appSessionId, copy, className }: { appSessionId: AppSessionId; copy: SavedCopy; className: string | undefined }) {
  const terminal = useRemoteLaneA(appSessionId);
  const registered = useRegisteredActions();
  const ownerLane = useViewLane(appSessionId);
  const promptAuthor = usePromptAuthor(appSessionId);
  return (
    <>
      {terminal ? <Suspense fallback={null}><BringTerminal appSessionId={appSessionId} /></Suspense> : <BringSession appSessionId={appSessionId} />}
      <Transcript
        source={copy.source}
        place={appSessionId}
        variant="session"
        actions={peerActions(registered)}
        acts="none"
        atRest
        browserActivity={false}
        className={`${SAVED_MARK} ${className ?? ''}`}
        ownerLane={ownerLane}
        promptAuthor={promptAuthor}
        summaries={LIVE_LINE_ALONE}
        navigationKeys
      />
    </>
  );
}
