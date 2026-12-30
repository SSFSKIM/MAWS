// A session tab's word on its machine's link (the UX wave, U9: the ticket on a pane kept through a link's loss and O-39; docs/doperpowers/plans/2026-11-12-ux-wave-
// U9-other-machines.md, M3). While the link is not up the tab says the phase's words (app/machine-mark.ts): in one thin
// status line above a pane that has something to keep, which stays mounted whatever the phase, or in the pane's middle
// for a tab that has never had such a pane in this run. The line takes the shape of the transcript's "older messages
// didn't load" bar (transcript/view/Transcript.tsx), in the flow above the pane rather than over it.
//
// A pane has something to keep once the window holds what it is drawn from: a record (of either lane), or a terminal
// session's listing on another machine, which has no record by design and is drawn from its remote state
// (`useRemoteLaneA`). Once a tab has had such a pane it keeps it for the life of its mount, whatever leaves the stores
// during an outage; the words in the middle are for a session MAWS runs whose record main has not read in this run.
//
// RW4: while the link is up the line is the session's own: what keeps what the tab shows from being its machine's now
// (`viewLine`, @shared/machine/view-words, of the view main says), or nothing. Where access to the session was taken away
// (./access.ts) there is no pane at all: its words stand in the middle.
import { createContext, useEffect, useState } from 'react';
import { formatAgo } from '@shared/app/date-format';
import type { AppSessionId } from '@shared/graph/ids';
import type { LinkPhase } from '@shared/ipc/remote-unavailable';
import type { RemoteView } from '@shared/ipc/schema/remote';
import type { MachineRef } from '@shared/machine/ref';
import { savedWords, viewLine } from '@shared/machine/view-words';
import { useMachineMark } from '../app/machine-mark';
import { useNowEvery } from '../app/use-now';
import { useCondition } from '../machine/condition';
import { SeeMachine } from '../machine/See';
import { useSessions } from '../stores/sessions';
import { useAccessGone } from './access';
import { useRemoteView } from './remote-session';
import { useSavedCopy } from './saved-copy';

/** Whether the tab has a pane to keep: what it is drawn from is held now, or was at any point of this mount. */
export function usePaneToKeep(appSessionId: AppSessionId): boolean {
  const held = useSessions((s) => s.records.has(appSessionId) || s.listed.get(appSessionId)?.lane === 'A');
  const saved = useSavedCopy(appSessionId) !== null; // RW5: or this Mac kept a copy of it
  const [kept, setKept] = useState<AppSessionId | null>(held ? appSessionId : null);
  if (held && kept !== appSessionId) setKept(appSessionId); // the first render that holds it; a render-phase update
  return held || kept === appSessionId || saved;
}

/**
 * What the tab of a session says above it: its link's phase, else, once it stands, what keeps its view from being current.
 * `gone`: why nothing of it is shown any more, said in the pane's place. `see`: the machine, where it is what is in the way.
 */
export function useLinkLine(appSessionId: AppSessionId): { phase: LinkPhase; machine: string; words: string | null; gone: string | null; see: MachineRef | null } {
  const { machine: ref, phase, name: machine, words: link, short } = useMachineMark(appSessionId);
  const gone = useAccessGone(appSessionId);
  const view = useRemoteView(appSessionId);
  const service = useServiceWords(appSessionId, ref, view);
  const viewed = view === null ? null : viewLine(view, machine);
  const line = viewed === null || service === null ? viewed : { ...viewed, words: service };
  const afterMs = line?.afterMs ?? 0;
  const wait = line !== null && afterMs > 0 ? line.words : null;
  const [stood, setStood] = useState<string | null>(null);
  useEffect(() => {
    if (wait === null) return;
    const timer = setTimeout(() => setStood(wait), afterMs);
    return () => {
      clearTimeout(timer);
      setStood(null);
    };
  }, [wait, afterMs]);
  const said = line === null || (wait !== null && stood !== wait) ? null : line.words;
  return { phase, machine, words: gone === null ? (link ?? said) : null, gone, see: short !== null || (link === null && said !== null && view?.reason === 'service') ? ref : null };
}

/** What the machine itself says is in the way of a session whose service there doesn't answer; null where it doesn't, or can't, say. */
function useServiceWords(appSessionId: AppSessionId, machine: MachineRef, view: RemoteView | null): string | null {
  const terminal = useSessions((s) => s.listed.get(appSessionId)?.lane === 'A');
  const doing = useCondition(machine)?.condition.does[terminal ? 'session' : 'chat'];
  return view?.reason === 'service' && doing?.is === 'no' && (doing.why?.kind === 'service' || doing.why?.kind === 'bridge') ? doing.why.words : null;
}

/** RW5: from when what is shown of the session is, where that is this Mac's copy of it. */
export function useSavedAge(appSessionId: AppSessionId): string | null {
  const copy = useSavedCopy(appSessionId);
  const now = useNowEvery(60_000);
  return copy === null ? null : savedWords(formatAgo(Math.max(0, now - Date.parse(copy.asOf))));
}
/** Whether what holds the conversation says that above it, as a tab does (`useTabLine`); elsewhere the copy says it itself. */
export const SavedAgeSaid = createContext(false);

/** RW5: the line of a tab, with what it shows of the session where that is this Mac's copy: from when it is. */
export function useTabLine(appSessionId: AppSessionId): ReturnType<typeof useLinkLine> {
  const line = useLinkLine(appSessionId);
  const from = useSavedAge(appSessionId);
  if (from === null || line.gone !== null) return line;
  return { ...line, words: line.words === null ? from : `${line.words}${line.words.endsWith('…') ? '' : '.'} ${from}` };
}

/** The words in one line above the kept pane. */
export function LinkStatusLine({ phase, words, see = null }: { phase: LinkPhase; words: string; see?: MachineRef | null }) {
  return (
    <div role="status" data-link-phase={phase} data-link-words="line" className="flex shrink-0 items-center gap-2 border-b border-border bg-bg px-4 py-1.5 text-ui-sm text-fg-muted">
      <span className="min-w-0">{words}</span>
      {see !== null && <>{' '}<SeeMachine machine={see} className="shrink-0" /></>}
    </div>
  );
}

/** The words in the middle of a tab that has no pane to keep, or whose access was taken away. */
export function LinkMiddleWords({ phase, words, see = null }: { phase: LinkPhase; words: string; see?: MachineRef | null }) {
  return (
    <p role="status" data-link-phase={phase} data-link-words="middle" className="m-0 flex h-full flex-wrap content-center items-baseline justify-center gap-x-2 p-6 text-ui text-fg-muted">
      <span className="min-w-0">{words}</span>
      {see !== null && <>{' '}<SeeMachine machine={see} className="shrink-0" /></>}
    </p>
  );
}
