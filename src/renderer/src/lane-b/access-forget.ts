// What this window read of a session on another machine goes with the access to it (./access.ts), whichever tab shows it
// and whether or not it is on screen. What the person wrote and did not send stays theirs: their messages, their notes on
// a request, their edits of a file. It is that member's alone: it goes when another member signs in (`forgetUnsent`).
import type { AppSessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { resetRemoteDrafts } from '../composer/editor/drafts';
import { ipc } from '../ipc/client';
import { queryClient } from '../ipc/query';
import { forgetTerminalRecords } from '../lane-a/terminal-records';
import { forgetSideQuestions } from '../side/store';
import { useAttention } from '../stores/attention';
import { useCatalogStore } from '../stores/catalog';
import { useHubAccess } from '../stores/hub-access';
import { forgetLaneAContent } from '../stores/lane-a';
import { useMachines } from '../stores/machines';
import { useQueueStore } from '../stores/queue';
import type { useSessions } from '../stores/sessions';
import { useSheets } from '../stores/sheet';
import { useTranscriptStore } from '../stores/transcript';
import { useFiles } from '../tools/code/files/store';
import { useViewer } from '../tools/code/viewer/viewer-store';
import { accessGone, machineGone } from './access';

/** The shell's own stores of what its machines say (../ipc/events.ts). */
interface Shell {
  sessions: typeof useSessions;
  attention: typeof useAttention;
}

/** Lets go of everything this window read of the sessions `of` names, as `prefix` spells their address or machine, and `words` why. */
function forget(prefix: string, machine: MachineRef, of: (appSessionId: AppSessionId) => boolean, words: string, shell: Shell): void {
  const transcripts = useTranscriptStore.getState();
  for (const key of Object.keys(transcripts.entries)) if (of(key.split(':')[0] as AppSessionId)) transcripts.drop(key); // a session's own, and its agents' (`<address>:<agent>`)
  shell.sessions.getState().forgetSessions(machine, of);
  shell.attention.getState().forgetSessions(of);
  forgetSideQuestions(of);
  useViewer.getState().forget(of, words);
  useFiles.getState().forget(of);
  const without = <T,>(map: ReadonlyMap<AppSessionId, T>): ReadonlyMap<AppSessionId, T> => new Map([...map].filter(([id]) => !of(id)));
  useQueueStore.setState((s) => ({ bySession: without(s.bySession) }));
  useCatalogStore.setState((s) => ({ bySession: without(s.bySession) }));
  forgetTerminalRecords(of);
  forgetLaneAContent(of);
  // what the window asked and holds of them (files, diffs, listings): each key names the address it was asked of
  queryClient.removeQueries({ predicate: (query) => JSON.stringify(query.queryKey).includes(prefix) });
}

export const forgetSessionContent = (appSessionId: AppSessionId, shell: Shell): void => forget(`"${appSessionId}"`, machineOf(appSessionId), (id) => id === appSessionId, accessGone(appSessionId) ?? '', shell);

export const forgetMachineContent = (machine: MachineRef, shell: Shell): void =>
  forget(`"${machine}`, machine, (id) => isAddress(id) && machineOf(id) === machine, machineGone(useMachines.getState(), useHubAccess.getState().standing, machine) ?? '', shell);

/** Another member signed in on this Mac: what the one before wrote for sessions of other machines, and never sent, is not theirs to find. */
export function forgetUnsent(): void {
  resetRemoteDrafts();
  const elsewhere = (id: string) => isAddress(id) && machineOf(id) !== ipc.localMachine;
  const here = <K extends string, T>(map: ReadonlyMap<K, T>, idOf: (key: K) => string = (key) => key): Map<K, T> => new Map([...map].filter(([key]) => !elsewhere(idOf(key))));
  useAttention.setState((s) => ({ textDrafts: here(s.textDrafts), elicitationDrafts: here(s.elicitationDrafts), questions: here(s.questions, (incarnation) => (JSON.parse(incarnation) as string[])[0]!) }));
  useSheets.setState((s) => ({ memories: here(s.memories) }));
  useViewer.getState().forget(elsewhere, '', true);
}
