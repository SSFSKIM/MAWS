// C10's entries in C5's action registries (C10 execution document, "Actions registered into C5"): the per-session
// entries C5's menus, hover actions and toolbar menu render through `runSessionAction`, the per-project entries its
// project menu renders through `runProjectAction`, and the workspace's "Add project" (`registerAddProject`) over C7's
// native directory chooser (`layout.pickFiles`). New chat (2026-10-01): ⌘N's `session.new` is registered with the
// session creator in C5's runtime (`registerSessionCreator`), so it follows wherever a session can be made.
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { ProjectRecord } from '@shared/ipc/schema';
import { registerSessionAction } from '../app/session-actions';
import { isRemoteLaneB } from '../lane-b/remote-session';
import { ipc } from '../ipc/client';
import { registerAddProject, registerProjectAction } from '../sidebar/project-actions';
import { useLayout } from '../stores/layout';
import { toast } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { attachOrSay } from './attach';
import { cleanupTargetOf } from './CleanupDialog';
import { confirm, openDialog } from './dialogs';
import { archiveSession, forkInPlace, takeOverSession } from './record-ops';
import { resumeSession } from './setup-actions';
import { displayTitle } from './title';
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { selectOffline, useMachines } from '../stores/machines';
import { rowOfListed, rowProjects, selectOrgIndex, sessionsOfRow, type RowKey } from '../stores/org-projects';
import { isRegistryRecord, locationAddress, type OrgProjectLocation } from '../stores/registry'; // the project registry
import { addFolder, cancelRemoval, removeLocation } from '../sidebar/registry-acts';
import { archive, sayUndoable } from '../triage/acts';
import { placesStore, type Listing } from '../triage/places';

const fail = (text: string) => toast({ level: 'danger', text, actions: [], dismissible: true });

function removeWorktree(appSessionId: AppSessionId): void {
  if (isRemoteLaneB(appSessionId)) return openDialog({ kind: 'removeThere', appSessionId });
  const record = useSessions.getState().records.get(appSessionId);
  const target = record ? cleanupTargetOf(record) : null;
  if (target) openDialog({ kind: 'cleanup', target });
}

// P5 O6 M5: a project's row is its org project's, spanning machines. Its actions reach the row's checkouts and sessions on
// every machine that is up; a checkout on an offline machine stays as it is, listed.
const up = (machine: MachineRef) => !selectOffline(useMachines.getState(), machine);
function rowOf(projectId: ProjectId) {
  const sessions = useSessions.getState();
  const project = sessions.projects.get(projectId);
  if (!project) return null;
  const index = selectOrgIndex(sessions, ipc.localMachine);
  return { sessions, project, key: index.keyOf(project), index };
}

const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

interface Removal {
  name: string;
  records: ProjectRecord[]; // each folder on a machine that is up, which hides it itself
  locations: OrgProjectLocation[]; // the registry's, by the machine that holds each
  project: string | null; // their project's id
  offline: string[]; // the machines whose folder stays, being off
  sessions: number;
}

// Everything a project's row or card stands for, on every machine: folders the person added and ones discovery found alike,
// or what was left of it would keep it in the lists.
function removalOf(key: RowKey, listings: readonly Listing[]): Removal | null {
  const index = selectOrgIndex(useSessions.getState(), ipc.localMachine);
  const all = (index.projects.get(key) ?? []).filter((project) => !project.hidden);
  if (all.length === 0) return null;
  // The project registry (Interfaces §I, design §6): each location of its project on a machine you own, hidden there now
  // while that machine is up, else held by main and sent when it is next up.
  const registered = index.orgs.get(key)?.registry;
  const locations = registered?.locations.filter((location) => location.acts) ?? [];
  const named = new Set(locations.map(locationAddress));
  const own = all.filter((project) => !named.has(project.id) && !isRegistryRecord(project));
  return {
    name: index.orgs.get(key)?.name ?? all[0]!.name,
    records: own.filter((project) => up(machineOf(project.id))),
    locations,
    project: registered?.id ?? null,
    offline: [...new Set(own.filter((project) => !up(machineOf(project.id))).map((project) => nameOfMachine(machineOf(project.id))))],
    sessions: listings.filter((listing) => listing.group === key && listing.inProject).length,
  };
}
const nameOfMachine = (machine: MachineRef): string => useMachines.getState().machines.get(machine)?.name ?? machine;

/**
 * Takes projects out of MAWS, after one question for all of them: each folder is hidden on its own machine, with its
 * sessions, and nothing on disk is touched. The toast's Undo adds every one of them again. False: declined, or nothing done.
 */
export async function removeProjects(keys: readonly RowKey[]): Promise<boolean> {
  const listings = [...placesStore.getState().of.values()];
  const removals = keys.flatMap((key) => removalOf(key, listings) ?? []);
  if (removals.length === 0) return false;
  const single = removals.length === 1 ? removals[0]!.name : null;
  const sessions = removals.reduce((sum, { sessions: n }) => sum + n, 0);
  const offline = [...new Set(removals.flatMap((removal) => removal.offline))];
  const yes = await confirm({
    title: `Remove ${single ?? counted(removals.length, 'project')} from MAWS?`,
    body: [
      sessions > 0 && `${single !== null ? 'Its' : 'Their'} ${counted(sessions, 'session')} ${sessions === 1 ? 'leaves' : 'leave'} the lists too.`,
      `Nothing on disk is deleted, and you can add ${single !== null ? 'the' : 'a'} project again.`,
      offline.length > 0 && `${single !== null ? 'Its folder' : 'A folder'} on ${offline.join(' and ')} stays listed until that machine answers.`,
    ].filter(Boolean).join(' '),
    confirmLabel: 'Remove',
    destructive: false,
  });
  if (!yes) return false;
  const back: { name: string; add(): Promise<string | null> }[] = []; // the way back of each folder removed; what refused it, in words
  let removed = 0;
  for (const removal of removals) {
    const before = back.length;
    for (const project of removal.records) {
      const result = await ipc.invoke('session.projects.remove', { id: project.id }); // routed by the project's address
      if (!result.ok) fail(result.error.message);
      else back.push({ name: removal.name, add: () => addFolderAgain(project.directory, machineOf(project.id)) });
    }
    for (const location of removal.locations) {
      const linked = location.machine === ipc.localMachine || useMachines.getState().machines.get(location.machine)?.state === 'up';
      // the location's path and project, which another machine expects (panel 1, A2)
      const answer = await removeLocation({ address: locationAddress(location), machine: location.machine, pid: location.pid, path: location.path, project: removal.project!, local: location.machine === ipc.localMachine, up: linked }, nameOfMachine(location.machine));
      if (!answer.ok) fail(answer.words);
      else back.push({ name: removal.name, add: () => (linked ? addFolderAgain(location.path, location.machine) : letGo(location)) });
    }
    if (back.length > before) removed += 1;
  }
  if (removed === 0) return false;
  sayUndoable(`${single ?? counted(removed, 'project')} removed`, {
    title: single ?? counted(removed, 'project'),
    back: async () => {
      for (const { name, add } of back) {
        const refused = await add();
        if (refused !== null) fail(`${name} was not brought back: ${refused}`);
      }
      return true;
    },
  });
  return true;
}
// Another machine's link offers `addFolder` and no plain add. The folder's own link to its project, which removing left
// on its machine, counts again there, so none is named.
/** Lists a folder again on the machine it is on; the refusal in words, or null. */
export async function addFolderAgain(directory: string, machine: MachineRef): Promise<string | null> {
  if (machine !== ipc.localMachine) {
    const answer = await addFolder(machine, nameOfMachine(machine), { directory });
    return answer.ok ? null : answer.words;
  }
  const result = await ipc.invoke('session.projects.add', { directory }, { machine });
  return result.ok ? null : result.error.message;
}
// A removal that still waits for its machine
async function letGo({ machine, pid }: OrgProjectLocation): Promise<string | null> {
  const held = useSessions.getState().registry.removals.find((removal) => removal.machine === machine && removal.pid === pid);
  if (held === undefined) return `${nameOfMachine(machine)} has it removed already`;
  const answer = await cancelRemoval(held.id);
  return answer.ok ? null : answer.words;
}

async function removeProject(projectId: ProjectId): Promise<void> {
  const row = rowOf(projectId);
  if (row) await removeProjects([row.key]);
}

// The UX wave, U9 (R2, S-02, A9): the project-wide acts stay this Mac's. "Archive sessions" walks this Mac's records only:
// with `session.archive` offered on other machines, the row's walk would end processes there, more than one click on a
// project was ever asked to do; its sheet says so where the project has sessions on other machines.
async function archiveProjectSessions(projectId: ProjectId): Promise<void> {
  const row = rowOf(projectId);
  if (!row) return;
  const { sessions, project, key, index } = row;
  const local = ipc.localMachine;
  const open = sessionsOfRow(sessions, local, key).filter((r) => !r.archived);
  const ids = open.filter((r) => machineOf(r.appId) === local).map((r) => r.appId);
  if (ids.length === 0) return;
  const elsewhere = open.some((r) => machineOf(r.appId) !== local) || [...sessions.listed.values()].some((l) => !sessions.records.has(l.appId) && rowOfListed(index, l) === key);
  const yes = await confirm({
    title: `Archive ${ids.length} ${ids.length === 1 ? 'session' : 'sessions'} in ${index.orgs.get(key)?.name ?? project.name}?`,
    body: `Running sessions stop; transcripts stay where Claude Code keeps them, and every session can be unarchived from Archived sessions.${elsewhere ? ' Sessions on other machines are not archived from here.' : ''}`,
    confirmLabel: 'Archive',
    destructive: false,
  });
  if (!yes) return;
  const refused: string[] = [];
  for (const id of ids) {
    const answer = await archiveSession(id);
    if ('error' in answer) refused.push(`${displayTitle(sessions.records.get(id))}: ${answer.error}`);
  }
  if (refused.length > 0) fail(`Not archived: ${refused.join('; ')}`);
}

// The UX wave, U9 (S-02, "Not included"): "Archive sessions older than a week" acts on this Mac's checkouts only; it is no
// longer sent to the row's other machines, whose link refused it in engineer's words.
async function archiveOlder(projectId: ProjectId): Promise<void> {
  const row = rowOf(projectId);
  const here = (id: ProjectId) => machineOf(id) === ipc.localMachine;
  const targets = (row ? rowProjects(row.index, row.key, up).map((p) => p.id) : [projectId]).filter(here); // one the page does not know: main says
  let archived = 0;
  let skipped = 0;
  for (const target of targets) {
    const result = await ipc.invoke('session.archiveOlder', { projectId: target, days: 7 });
    if (!result.ok) {
      fail(result.error.message);
      return;
    }
    archived += result.value.archived;
    skipped += result.value.skipped;
  }
  toast({ level: 'info', text: `${archived} sessions archived; ${skipped} kept`, actions: [], dismissible: true });
}

async function revealProject(projectId: ProjectId): Promise<void> {
  const project = useSessions.getState().projects.get(projectId);
  if (!project) return;
  const result = await ipc.invoke('session.revealPath', { path: project.directory }, { machine: machineOf(projectId) }); // the project's machine's Finder (the stand-in's: B's)
  if (!result.ok) fail(result.error.message);
}

// "Add project": the native directory chooser, then the index's project for that directory (nothing on cancel).
async function addProject(): Promise<void> {
  const picked = await ipc.invoke('layout.pickFiles', { kind: 'directory', directory: null, multiple: false });
  if (!picked.ok) {
    fail(picked.error.message);
    return;
  }
  const directory = picked.value.files[0]?.path;
  if (directory === undefined) return;
  const added = await ipc.invoke('session.projects.add', { directory }, { machine: ipc.localMachine }); // P5 O6 M4: this Mac's chooser, this machine's folder
  if (!added.ok) fail(added.error.message);
}

export function registerSessionActions(): () => void {
  const offs = [
    // the session's tab first, so a trust or relay card its start docks is on screen
    registerSessionAction('resume', (id) => {
      useLayout.getState().openSession(id);
      return resumeSession(id);
    }),
    registerSessionAction('rename', (id) => openDialog({ kind: 'rename', appSessionId: id })),
    registerSessionAction('fork', (id) => forkInPlace(id)),
    registerSessionAction('forkToWorktree', (id) => openDialog({ kind: 'fork', appSessionId: id })),
    registerSessionAction('archive', archive),
    registerSessionAction('deleteConversation', (id) => openDialog({ kind: 'delete', appSessionId: id })),
    registerSessionAction('removeWorktree', removeWorktree),
    registerSessionAction('attach', (id) => attachOrSay(id)),
    // P5 O9 M5: Take over from the menu of a terminal session MAWS drives through its bridge, with today's confirm
    registerSessionAction('takeOver', (id) => {
      const holder = useSessions.getState().records.get(id)?.holder;
      if (holder && (holder.kind === 'terminal' || holder.kind === 'background_job')) return takeOverSession(id, holder);
    }),
    registerProjectAction('removeProject', removeProject),
    registerProjectAction('archiveSessions', archiveProjectSessions),
    registerProjectAction('archiveOlder', archiveOlder),
    registerProjectAction('revealInFinder', revealProject),
    registerProjectAction('archivedSessions', (projectId) => openDialog({ kind: 'archived', projectId })),
    registerProjectAction('worktrees', (projectId) => openDialog({ kind: 'worktrees', projectId })), // C12
    registerAddProject(addProject),
  ];
  return () => offs.forEach((off) => off());
}
