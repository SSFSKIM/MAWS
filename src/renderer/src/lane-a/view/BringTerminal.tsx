// Brings a terminal session's own transcript in while its saved copy is drawn (../../lane-b/SavedTranscript.tsx). Loaded
// only then, as the plane transcript is.
import { useEffect } from 'react';
import { useStore } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { HANDOVER_MS, NotReadLine, useBrought, useReadToConversation } from '../../lane-b/SavedTranscript';
import { holdRemoteTranscript, useRemoteTranscript } from '../remote-source';

export function BringTerminal({ appSessionId }: { appSessionId: AppSessionId }) {
  const transcript = useRemoteTranscript(appSessionId)!;
  useEffect(() => {
    const letGo = holdRemoteTranscript(appSessionId, transcript);
    return () => void setTimeout(letGo, HANDOVER_MS);
  }, [appSessionId, transcript]);
  useBrought(transcript.key, useStore(transcript.state, (state) => state.source));
  useReadToConversation(transcript.key, transcript);
  return <NotReadLine storeKey={transcript.key} older={transcript} />;
}
