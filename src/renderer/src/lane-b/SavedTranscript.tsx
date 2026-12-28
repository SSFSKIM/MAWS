// The copy this Mac kept of a session's conversation, in its transcript's place (RW5; ./saved-copy.ts): drawn at rest, with
// nothing in it that acts, where the reader left the conversation. Beside it, not under it, the session's own transcript is
// brought in, which takes this one's place once it has something to say; what keeps it from coming is said above the copy.
import { lazy, Suspense, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { machineOf } from '@shared/machine/address';
import { useLinkPhase } from '../app/machine-mark';
import { useRemoteLaneA } from '../lane-a/remote-session';
import { usePromptAuthor } from '../sessions/share/reader';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { HYDRATION } from '../transcript/model/copy';
import { hasConversation } from '../transcript/model/rows';
import { ipcSource } from '../transcript/source/ipc';
import type { TranscriptSource } from '../transcript/source/types';
import type { TranscriptActions } from '../transcript/view/context';
import { useRegisteredActions } from '../transcript/view/registry';
import { Transcript } from '../transcript/view/Transcript';
import { LIVE_LINE_ALONE, loadRemoteView, useViewLane } from '../transcript/view/TranscriptSlot';
import { LinkStatusLine, SavedAgeSaid, useSavedAge } from './link-status';
import { useRemoteOpening } from './remote-connect';
import { letGoOfPast, savedClassOf, type SavedCopy } from './saved-copy';

// with the view that takes over, which then draws in the step its rows are there
const BringTerminal = lazy(() => Promise.all([import('../lane-a/view/BringTerminal'), loadRemoteView()]).then(([module]) => ({ default: module.BringTerminal })));

/** How long what brought a transcript holds it on, for the view that takes over to take hold of it. */
export const HANDOVER_MS = 1_000;

export function useBrought(key: string, source: TranscriptSource | null): void {
  useEffect(() => {
    if (source === null) return;
    const { attach, detach, hold } = useTranscriptStore.getState();
    void attach(key, source);
    return () => {
      const letGo = hold(key); // of this source: another may stand under the key by then
      detach(key);
      setTimeout(letGo, HANDOVER_MS);
    };
  }, [key, source]);
}

/** A transcript's older history, as a source or a terminal's plane has it. */
interface Older {
  state: { getState(): { more: boolean; loadingOlder: boolean; olderFailed: string | null }; subscribe(listener: () => void): () => void };
  loadOlder(): void;
}

/** Reads back, as a pane that shows it would, until there is something of the conversation or nothing older. */
export function useReadToConversation(key: string, older: Older | undefined): void {
  useEffect(() => {
    if (older === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        letGoOfPast(); // nothing older may be all it waited for
        const entry = useTranscriptStore.getState().entries[key];
        const { more, loadingOlder, olderFailed } = older.state.getState();
        if (entry?.phase === 'live' && !hasConversation(entry.rows) && more && !loadingOlder && olderFailed === null) older.loadOlder();
      });
    };
    const offs = [older.state.subscribe(next), useTranscriptStore.subscribe((now, before) => now.entries[key] !== before.entries[key] && next())];
    next();
    return () => {
      clearTimeout(timer);
      offs.forEach((off) => off());
    };
  }, [key, older]);
}

/** Over a copy: that the session itself could not be read, with another try. */
function NotRead({ words, retry }: { words: string; retry(): void }) {
  return (
    <div role="status" className="flex shrink-0 items-center gap-2 border-b border-border bg-bg px-4 py-1.5 text-ui-sm text-fg-muted">
      <span className="min-w-0 flex-1">{words}</span>
      <button type="button" onClick={retry} className="shrink-0 rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">
        {HYDRATION.retry}
      </button>
    </div>
  );
}

export function NotReadLine({ storeKey, older }: { storeKey: string; older: Older | undefined }) {
  const failed = useTranscriptStore((s) => s.entries[storeKey]?.phase === 'failed');
  const olderFailed = useSyncExternalStore(older?.state.subscribe ?? NOTHING, () => (older?.state.getState().olderFailed ?? null) !== null);
  if (failed) return <NotRead words={HYDRATION.failed} retry={() => void useTranscriptStore.getState().retry(storeKey)} />;
  return olderFailed ? <NotRead words={HYDRATION.failed} retry={() => older!.loadOlder()} /> : null;
}
const NOTHING = () => () => {};

/** A session MAWS runs there is read once this window has its record and its machine is there, as a pane of it does. */
function BringSession({ appSessionId }: { appSessionId: AppSessionId }) {
  const up = useLinkPhase(machineOf(appSessionId)) === 'up';
  const known = useSessions((s) => s.records.has(appSessionId));
  const source = up && known ? ipcSource(appSessionId) : null;
  const opening = useRemoteOpening(appSessionId);
  useBrought(appSessionId, source);
  useReadToConversation(appSessionId, source?.older);
  if (up && !known && opening.retry !== null) return <NotRead words={opening.words} retry={opening.retry} />;
  return source === null ? null : <NotReadLine storeKey={appSessionId} older={source.older} />;
}

export function SavedTranscript({ appSessionId, copy, className }: { appSessionId: AppSessionId; copy: SavedCopy; className: string | undefined }) {
  const terminal = useRemoteLaneA(appSessionId);
  const registered = useRegisteredActions();
  const ownerLane = useViewLane(appSessionId);
  const promptAuthor = usePromptAuthor(appSessionId);
  const age = useSavedAge(appSessionId);
  const said = useContext(SavedAgeSaid);
  // Its rows name no session (model/keys.ts, `savedKeyOf`), so nothing in them acts or looks anything up; what the reader follows goes to the session's machine
  const actions = useMemo<Partial<TranscriptActions>>(
    () => ({ openExternal: (url, _, options) => registered.openExternal?.(url, appSessionId, options), openFile: (path, line, _, options) => registered.openFile?.(path, line, appSessionId, options) }),
    [registered, appSessionId],
  );
  return (
    <div className={`flex min-h-0 flex-col ${className ?? ''}`}>
      {age !== null && !said && <LinkStatusLine phase="up" words={age} />}
      {terminal ? <Suspense fallback={null}><BringTerminal appSessionId={appSessionId} /></Suspense> : <BringSession appSessionId={appSessionId} />}
      <Transcript
        source={copy.source}
        place={appSessionId}
        variant="session"
        actions={actions}
        acts="none"
        atRest
        browserActivity={false}
        className={`${savedClassOf(appSessionId)} flex-1`}
        ownerLane={ownerLane}
        promptAuthor={promptAuthor}
        summaries={LIVE_LINE_ALONE}
        navigationKeys
      />
    </div>
  );
}
