// What this window read of a session on another machine goes with the access to it (./access.ts), whichever tab shows it
// and whether or not it is on screen. What the person wrote and did not send stays theirs: their messages, their notes on
// a request, their edits of a file. It is that member's alone: it goes when another member signs in (`forgetUnsent`).
import type { AppSessionId } from '@shared/graph/ids';
import { bareOf, isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { forgetGivenBack } from '../composer/editor/controller';
import { resetRemoteDrafts } from '../composer/editor/drafts';
import { ipc } from '../ipc/client';
import { folderStandingOf, forgetFolders, sayFolder } from '../ipc/place';
import { queryClient } from '../ipc/query';
import { forgetTerminalRecords } from '../lane-a/terminal-records';
import { forgetReplies } from '../projects/reply';
import { useRemoteSpawn } from '../sessions/spawn-target';
import { forgetSideQuestions } from '../side/store';
import { useAttention } from '../stores/attention';
import { useCatalogStore } from '../stores/catalog';
import { useHubAccess } from '../stores/hub-access';
import { forgetLaneAContent } from '../stores/lane-a';
import { useMachines } from '../stores/machines';
import { useQueueStore } from '../stores/queue';
import type { ListedSession, useSessions } from '../stores/sessions';
import { useSheets } from '../stores/sheet';
import { useTranscriptStore } from '../stores/transcript';
import { useFiles } from '../tools/code/files/store';
import { useViewer } from '../tools/code/viewer/viewer-store';
import { endFarOf } from '../transcript/far/go';
import { accessGone, machineGone } from './access';
import { forgetDraftRecovery } from './remote-drafts';
import { forgetSavedCopies } from './saved-copy';

/** The shell's own stores of what its machines say (../ipc/events.ts). */
interface Shell {
  sessions: typeof useSessions;
  attention: typeof useAttention;
}

/** Lets go of everything this window read of the sessions `of` names, as `prefix` spells their address or machine, and `words` why. */
// `there`: whether it goes with the machine it was read on, whatever the id says (a New chat's, of a folder on another machine: RW9 F1).
function forget(prefix: string, machine: MachineRef, of: (appSessionId: AppSessionId) => boolean, words: string, shell: Shell, there: (machine: MachineRef | null) => boolean = () => false): void {
  const transcripts = useTranscriptStore.getState();
  for (const key of Object.keys(transcripts.entries)) if (of(key.split(':')[0] as AppSessionId)) transcripts.drop(key); // a session's own, and its agents' (`<address>:<agent>`)
  forgetDraftRecovery(of);
  forgetSavedCopies(of); // RW5
  endFarOf(of, (at) => there(at as MachineRef)); // RW10: a far window's content is under a key of its own
  shell.sessions.getState().forgetSessions(machine, of);
  shell.attention.getState().forgetSessions(of);
  forgetSideQuestions(of);
  useViewer.getState().forget((id, at) => of(id) || there(at), words);
  useFiles.getState().forget((id, at) => of(id) || there(at));
  const without = <T,>(map: ReadonlyMap<AppSessionId, T>): ReadonlyMap<AppSessionId, T> => new Map([...map].filter(([id]) => !of(id)));
  useQueueStore.setState((s) => ({ bySession: without(s.bySession) }));
  useCatalogStore.setState((s) => ({ bySession: without(s.bySession) }));
  forgetTerminalRecords(of);
  forgetLaneAContent(of);
  // what the window asked and holds of them (files, diffs, listings): each key names the address it was asked of
  queryClient.removeQueries({ predicate: (query) => JSON.stringify(query.queryKey).includes(prefix) });
}

export const forgetSessionContent = (appSessionId: AppSessionId, shell: Shell): void => forget(`"${appSessionId}"`, machineOf(appSessionId), (id) => id === appSessionId, accessGone(appSessionId) ?? '', shell);

export function forgetMachineContent(machine: MachineRef, shell: Shell): void {
  for (const [tab, target] of useRemoteSpawn.getState().chosen) if (target.machine === machine && target.folder !== undefined) sayFolder(tab, target, { at: 'unreached' }); // RW9 F1
  const gone = machineGone(useMachines.getState(), useHubAccess.getState().standing, machine) ?? '';
  forget(`"${machine}`, machine, (id) => isAddress(id) && machineOf(id) === machine, gone, shell, (at) => at === machine);
}

/** RW5: whose each session was that this window keeps something of, and of which lane, whose rows are not the other's, as the lists last said: they can lack one for a while. */
let ownersOf = new Map<AppSessionId, string>();
/**
 * RW5: what this window keeps of a session no tab of it shows goes once the machines' lists give it another owner, or have
 * it on another machine and not there; main lets its own go by the same (src/main/sessions/kept.ts).
 */
export function forgetMoved(before: ReadonlyMap<AppSessionId, ListedSession>, after: ReadonlyMap<AppSessionId, ListedSession>): void {
  const transcripts = useTranscriptStore.getState();
  const listed = new Set([...after.values()].map((row) => row.session));
  const ownersIn = (rows: ReadonlyMap<AppSessionId, ListedSession>, id: AppSessionId) => {
    const row = rows.get(id);
    return row && [row.lane, ...row.owners.toSorted()].join(' ');
  };
  const owners = new Map<AppSessionId, string>();
  for (const key of Object.keys(transcripts.entries)) {
    const id = key.split(':')[0] as AppSessionId;
    if (!isAddress(id) || machineOf(id) === ipc.localMachine) continue;
    const [was, now] = [ownersIn(before, id) ?? ownersOf.get(id), ownersIn(after, id)];
    const gone = now === undefined ? listed.has(bareOf(id)) : was !== undefined && was !== now;
    if (gone && !transcripts.attached(key)) transcripts.drop(key);
    else if ((now ?? was) !== undefined) owners.set(id, (now ?? was)!);
  }
  ownersOf = owners;
}

/** Another member signed in on this Mac: what the one before wrote for sessions of other machines, and never sent, is not theirs to find. */
export function forgetUnsent(): void {
  resetRemoteDrafts();
  const elsewhere = (id: string) => isAddress(id) && machineOf(id) !== ipc.localMachine;
  forgetGivenBack(elsewhere);
  forgetReplies(elsewhere); // RW10 G3
  const here = <K extends string, T>(map: ReadonlyMap<K, T>, idOf: (key: K) => string = (key) => key): Map<K, T> => new Map([...map].filter(([key]) => !elsewhere(idOf(key))));
  useAttention.setState((s) => ({ textDrafts: here(s.textDrafts), elicitationDrafts: here(s.elicitationDrafts), questions: here(s.questions, (incarnation) => (JSON.parse(incarnation) as string[])[0]!) }));
  useSheets.setState((s) => ({ memories: here(s.memories) }));
  // RW9 F1: and of a folder there a New chat of theirs is set to: what was read of it, and which it is. The chat stays set to
  // that machine, with no place there: it is not to start on this Mac instead
  const there = (at: MachineRef | null) => at !== null && at !== ipc.localMachine;
  endFarOf(elsewhere, (at) => there(at as MachineRef)); // RW10: read by the right of the one before, and asked for anew by this one's
  useViewer.getState().forget((id, at) => elsewhere(id) || there(at), '', true);
  useFiles.getState().forget((id, at) => !elsewhere(id) && there(at));
  for (const [tab, { machine, name, folder }] of useRemoteSpawn.getState().chosen)
    if (folder !== undefined || folderStandingOf(tab) !== null) useRemoteSpawn.getState().choose(tab, { machine, name, checkout: null, key: null });
  forgetFolders();
}
