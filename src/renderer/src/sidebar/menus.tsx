// The sidebar's context menus (§5.1 session and project actions), one Radix ContextMenu for the whole sidebar whose
// items follow the row under the pointer (or the focused row, for the keyboard's context-menu key). Actions another
// child answers render disabled until its handler registers.
//
// A session's (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar"): the opens, then what the
// person does with it whoever runs it (Snooze…, Complete, or the way back; Move to Working for one that only wrote to
// them; Archive), then its team, its project and its channels (`TeamMenuItems`), then the rest of its actions (`sessionActionsFor`; another machine's, `remoteSessionActions`), read and
// unread, Keep running, Share and Add owner…. A session held by a terminal or a background job offers no action on its
// record (D-12). A listed session opens through its lane's opener. An act that can't work on the session's machine is
// drawn refused, with the reason.
//
// A project's: its new chat, Resume…, Mark all read, its People toggle where the row offers it (`data-people`), Channel
// for one the hub knows, Add location… and Rename… for a registry project, then `PROJECT_ACTIONS`. A machine's row
// offers its page, a New chat and a folder there (RW11 H1), its archived sessions and its People toggle, and a project seen only through its sessions its Channel.
import { ContextMenu } from 'radix-ui';
import type { ReactNode } from 'react';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { remoteSessionActions, runSessionAction, SESSION_ACTIONS, sessionActionsFor, useSessionActionEnabled, type SessionActionId } from '../app/session-actions';
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { toast } from '../stores/notices';
import { discardChat, newChat, useSessionCreatorRegistered } from '../keymap/actions-runtime';
import { openDialog } from '../sessions/dialogs';
import { useRecord } from '../sessions/record-ops';
import { idKey, machineKey } from '@shared/machine/org-key';
import { selectOrgIndex, sessionsOfRow, type RowKey } from '../stores/org-projects';
import { useLayout } from '../stores/layout'; // P5 O8 M7a
import { CHANNEL } from '../channel/copy'; // P5 O8 M7a
import { useLaneAState } from '../stores/lane-a'; // P5 O9 M5
import { usePeople } from '../stores/people'; // P5 O8 M5
import { useSessions, type ListedSession } from '../stores/sessions';
import { useSetup } from '../sessions/store';
import { openListed, remoteOpenerFor } from '../sessions/remote-openers'; // UX wave U7
import { useMachines } from '../stores/machines'; // the project registry
import { locationAddress, type OrgProjectLocation } from '../stores/registry'; // the project registry
import { REGISTRY } from './registry-copy'; // the project registry
import { registrySpawnTarget } from './registry-new-chat'; // the project registry
import { PROJECT_ACTION_IDS, PROJECT_ACTIONS, runProjectAction, useProjectActionEnabled, type ProjectActionId } from './project-actions';
import { openResumeChooser } from '../resume/host'; // P2-D
import { KEEP_RUNNING, READING, SIDEBAR } from './copy'; // P5 O2 M2
import { isRemoteLaneB } from '../lane-b/remote-session'; // P5 O7 M2
import { goneFolder, workingFolder } from '@shared/sessions/working-folder'; // RW9 F2
import { foldersOf, OpenFolderItems } from './open-folder-items';
import { closedNow } from '@shared/machine/condition'; // RW11 H1
import { chooseFolderOn, newChatOn } from '../machine/acts'; // RW11 H1
import { useCondition } from '../machine/condition'; // RW11 H1
import { openMachine } from '../machine/open'; // RW11 H1
import { useWhyNotOpen } from '../sessions/open-folder'; // RW11 H1
import { setRemoteReading } from '../lane-b/remote-reading'; // P5 O8 M6a
import { useReaderRowsOf } from '../lane-b/reader-rows'; // P5 O8 M6a
import { useSessionActionUnavailable } from '../lane-b/remote-unavailable'; // the UX wave, U9
import { openAddOwner, openShare, useCanAddOwner, useCanShare } from '../sessions/share/target'; // P5 O8 M6b, M5b
import { OWNER, SHARE } from '../sessions/share/copy'; // P5 O8 M6b, M5b
import { setSessionUnread } from '../keymap/session-navigation';
import { archive, complete, moveToWorking, wake } from '../triage/acts';
import { ACT_KEYS, ACT_WORDS } from '../triage/copy';
import { openSnoozeMenu } from '../triage/SnoozeMenu';
import { useListing } from '../triage/use-places';
import { TeamMenuItems } from '../fleet-page/acts/MenuItems';
import { OpenInSubmenu } from '../open-in/OpenInMenu'; // UX wave U6b-4a
import { RefusedMenuItem } from '../ui/refused-menu-item'; // board ticket 815

// P5 O8 M5: a project's or machine's `people` says whether its row offers the People toggle.
export type MenuTarget =
  | { kind: 'machine'; machine: MachineRef; people: boolean }
  | { kind: 'session'; appSessionId: AppSessionId; row: HTMLElement } // `row`: where the menu was opened, as a session can have a row in two lists
  | { kind: 'project'; projectId: ProjectId; people: boolean }
  | { kind: 'registry'; id: string; people: boolean }; // the project registry: a row with no location to act on

// The target a `data-menu` attribute names: `session:<appSessionId>`, `project:<projectId>` (an org project's row, by the
// checkout its actions act on) or `machine:<ref>` (a machine's own row, P5 O6 M5).
export function menuTargetOf(element: Element | null): MenuTarget | null {
  const row = element?.closest('[data-menu]') ?? null;
  const value = row?.getAttribute('data-menu') ?? null;
  const people = row?.hasAttribute('data-people') ?? false;
  if (value?.startsWith('machine:')) return { kind: 'machine', machine: value.slice('machine:'.length) as MachineRef, people };
  if (value?.startsWith('session:')) return { kind: 'session', appSessionId: value.slice('session:'.length) as AppSessionId, row: row as HTMLElement };
  if (value?.startsWith('project:')) return { kind: 'project', projectId: value.slice('project:'.length) as ProjectId, people };
  if (value?.startsWith('registry:')) return { kind: 'registry', id: value.slice('registry:'.length), people };
  return null;
}

const ITEM =
  'flex h-7 cursor-default items-center rounded-sm px-2 outline-none select-none data-disabled:text-fg-faint aria-disabled:text-fg-faint data-highlighted:bg-bg-hover';

// The word cut (W68): a disabled item with no reason of its own says nothing, where it said "Not available here".
function Item({ enabled = true, keys, onSelect, children }: { enabled?: boolean; keys?: string; onSelect(): void; children: ReactNode }) {
  return (
    <ContextMenu.Item disabled={!enabled} aria-keyshortcuts={keys === undefined || keys.includes(' ') ? undefined : keys.replace('⌃', 'Control+')} onSelect={onSelect} className={ITEM}>
      {children}
      {keys !== undefined && <kbd aria-hidden className="ml-auto pl-6 font-ui text-ui-sm text-fg-faint">{keys}</kbd>}
    </ContextMenu.Item>
  );
}
const Rule = () => <ContextMenu.Separator className="my-1 h-px bg-border" />;

export function SidebarMenuContent({ target }: { target: MenuTarget | null }) {
  return (
    <ContextMenu.Portal>
      <ContextMenu.Content onCloseAutoFocus={closed} className="z-50 min-w-48 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg">
        {target?.kind === 'machine' && (
          <>
            <MachineItems machine={target.machine} />
            <Item onSelect={() => openDialog({ kind: 'archived', projectId: null, machine: target.machine })}>{SIDEBAR.archived}</Item>
            {target.people && <PeopleItem rowKey={machineKey(target.machine)} />}
          </>
        )}
        {target?.kind === 'session' && <SessionItems appSessionId={target.appSessionId} row={target.row} />}
        {target?.kind === 'project' && <ProjectItems projectId={target.projectId} people={target.people} />}
        {target?.kind === 'registry' && <RegistryItems id={target.id} people={target.people} />}
      </ContextMenu.Content>
    </ContextMenu.Portal>
  );
}

// RW11 H1: what a machine of the person's offers from its row, each refused with what is in its way. Not this Mac's.
function MachineItems({ machine }: { machine: MachineRef }) {
  const found = useCondition(machine);
  const why = useWhyNotOpen({ machine, path: '' });
  if (found === null) return null;
  const { name } = found.entry;
  const closed = closedNow(found.condition, 'chat')?.words ?? null;
  return (
    <>
      <Item onSelect={() => openMachine(machine)}>{SIDEBAR.machinePage(name)}</Item>
      {closed === null ? <Item onSelect={() => void newChatOn(machine)}>{SIDEBAR.chatOn(name)}</Item> : <RefusedMenuItem kit={ContextMenu} label={SIDEBAR.chatOn(name)} reason={closed} className={ITEM} />}
      {why === null ? <Item onSelect={() => void chooseFolderOn(machine)}>{SIDEBAR.folderOn(name)}</Item> : <RefusedMenuItem kit={ContextMenu} label={SIDEBAR.folderOn(name)} reason={why} className={ITEM} />}
      <Rule />
    </>
  );
}

const OPENING: readonly SessionActionId[] = ['open', 'openHereMain', 'openHereSide', 'resume', 'attach'];

function SessionItems({ appSessionId, row }: { appSessionId: AppSessionId; row: HTMLElement }) {
  const record = useSessions((s) => s.records.get(appSessionId));
  const listing = useSessions((s) => s.listed.get(appSessionId)); // `mine`, and a listed row's lane
  const bridged = useLaneAState(appSessionId)?.bridge === 'live'; // P5 O9 M5
  // P5 O2 M2: undefined while no status reports it; another machine's is its launch's, so it goes with it (RW10 G2)
  const kept = useSessions((s) => {
    const status = s.engine.get(appSessionId);
    return status?.process === 'exited' && machineOf(appSessionId) !== ipc.localMachine ? undefined : status?.kept;
  });
  const remoteReading = useReaderRowsOf(appSessionId) !== 'refused'; // P5 O8 M6a
  const draft = useSetup((s) => s.intents.has(appSessionId));
  const shareable = useCanShare(appSessionId); // P5 O8 M6b
  const ownable = useCanAddOwner(appSessionId); // P5 O8 M5b
  const mine = listing?.mine ?? false;
  // RW9 F2: the folder of your own session on another machine, which no app here can open: MAWS does
  const opensThere = record !== undefined && mine && isRemoteLaneB(appSessionId) && goneFolder(record) === null && workingFolder(record).path !== '' ? { machine: machineOf(appSessionId), path: workingFolder(record).path } : null;
  if (record === undefined && listing === undefined && draft) return <DraftItems appSessionId={appSessionId} />;
  if (record === undefined && listing === undefined) return shareable ? <ShareItem appSessionId={appSessionId} /> : null;
  const actions = record !== undefined
    ? sessionActionsFor(record, { bridged, remote: isRemoteLaneB(appSessionId), remoteReading, mine })
    : remoteSessionActions({ lane: listing!.lane, record: false, mine, remoteReading });
  const foreign = record !== undefined && (record.holder.kind === 'terminal' || record.holder.kind === 'background_job');
  const rest = actions.filter((id) => !OPENING.includes(id) && id !== 'archive');
  const item = (id: SessionActionId) => <SessionItem key={id} id={id} appSessionId={appSessionId} label={id === 'pin' && record?.pinned === true ? 'Unpin' : SESSION_ACTIONS[id]} />;
  return (
    <>
      {record === undefined ? <ListedOpenItems listed={listing!} /> : actions.filter((id) => OPENING.includes(id)).map(item)}
      {record !== undefined && opensThere !== null ? <OpenFolderItems folders={[opensThere]} /> : <OpenInSubmenu appSessionId={appSessionId} menu="context" />}
      <Rule />
      <PlaceItems appSessionId={appSessionId} row={row} />
      {actions.includes('archive') && <ArchiveItem appSessionId={appSessionId} />}
      <Rule />
      <TeamMenuItems id={appSessionId} />
      <Rule />
      {rest.map(item)}
      {record === undefined && listing?.lane === 'B' && mine && <ListedWorktree key={appSessionId} appSessionId={appSessionId} />}
      {record !== undefined && <Item onSelect={() => void setSessionUnread(appSessionId, !record.unread)}>{record.unread ? READING.markRead : READING.markUnread}</Item>}
      {kept !== undefined && !foreign && <KeepItem appSessionId={appSessionId} kept={kept} />}
      {shareable && <ShareItem appSessionId={appSessionId} />}
      {ownable && <AddOwnerItem appSessionId={appSessionId} />}
    </>
  );
}

// A listing has no directory. Read the record only while its menu is open.
function ListedWorktree({ appSessionId }: { appSessionId: AppSessionId }) {
  const record = useRecord(appSessionId);
  return record?.worktree ? <SessionItem id="removeWorktree" appSessionId={appSessionId} label={SESSION_ACTIONS.removeWorktree} /> : null;
}

// A chat not started yet: its space, its conversation as a tab here, and its end.
function DraftItems({ appSessionId }: { appSessionId: AppSessionId }) {
  const opens: SessionActionId[] = ['open', 'openHereMain', 'openHereSide'];
  return (
    <>
      {opens.map((id) => <SessionItem key={id} id={id} appSessionId={appSessionId} label={SESSION_ACTIONS[id]} />)}
      <Rule />
      <Item onSelect={() => void discardChat(appSessionId)}>{SIDEBAR.discardDraft}</Item>
    </>
  );
}

// What the person does with the session's place, on this window's view alone, so it holds for any session and never waits
// for a handler.
function PlaceItems({ appSessionId, row }: { appSessionId: AppSessionId; row: HTMLElement }) {
  const placed = useListing(appSessionId)?.placed;
  if (placed === undefined) return null;
  const { place, why } = placed;
  return (
    <>
      {place === 'snoozed' && <Item onSelect={() => void wake(appSessionId)}>{ACT_WORDS.wake}</Item>}
      {place === 'completed' && <Item onSelect={() => void wake(appSessionId)}>{ACT_WORDS.reopen}</Item>}
      {/* One already snoozed too: until another time; and a quiet one, which has none */}
      {place !== 'completed' && <Item keys={ACT_KEYS.snooze} onSelect={() => (afterClose = { run: () => snoozeFrom(appSessionId, row), keyboard: 'taken' })}>{`${ACT_WORDS.snooze}…`}</Item>}
      {place !== 'completed' && <Item keys={ACT_KEYS.complete} onSelect={() => void complete(appSessionId)}>{ACT_WORDS.complete}</Item>}
      {why === 'addressed' && <Item onSelect={() => void moveToWorking(appSessionId)}>{ACT_WORDS.toWorking}</Item>}
    </>
  );
}

// Archived at once with Undo, and asked about first while it runs (`triage/acts.ts`)
function ArchiveItem({ appSessionId }: { appSessionId: AppSessionId }) {
  const why = useSessionActionUnavailable('archive', appSessionId);
  const completed = useListing(appSessionId)?.placed.place === 'completed';
  if (why !== null) return <RefusedMenuItem kit={ContextMenu} label={ACT_WORDS.archive} reason={why} className={ITEM} />;
  return <Item keys={completed ? ACT_KEYS.archive : `${ACT_KEYS.complete} ${ACT_KEYS.archive}`} onSelect={() => (afterClose = { run: () => void archive(appSessionId), keyboard: 'back' })}>{ACT_WORDS.archive}</Item>;
}

// What may open a menu or a sheet waits until this menu has closed, which gives the keyboard back to its row as it goes:
// it would take it from the snooze menu, which has it from this one; the archive's sheet returns it to the row.
let afterClose: { run(): void; keyboard: 'taken' | 'back' } | null = null;
const closed = (event: Event) => {
  const next = afterClose;
  afterClose = null;
  if (next?.keyboard === 'back') return void setTimeout(next.run);
  if (next === null) return;
  event.preventDefault();
  next.run();
};
// It hangs from the row the menu was opened on, and gives the keyboard back to it. A list that moved the row to another
// place meanwhile drew it anew: that one then, a tree's or a grid's as the first was.
function snoozeFrom(appSessionId: AppSessionId, row: HTMLElement): void {
  const now = row.isConnected ? row : document.querySelector<HTMLElement>(`[role="${row.getAttribute('role')}"][data-menu="${CSS.escape(`session:${appSessionId}`)}"]`);
  if (now !== null) openSnoozeMenu(appSessionId, now);
}

// A listing's two opens, each through its lane's opener, never the session actions' handlers, whose layout-store
// `openSession` skips the opener and its retry; drawn disabled where its lane has registered none.
function ListedOpenItems({ listed }: { listed: ListedSession }) {
  const enabled = remoteOpenerFor(listed.lane) !== null;
  return (
    <>
      <Item enabled={enabled} onSelect={() => openListed(listed.appId)}>
        {SESSION_ACTIONS.open}
      </Item>
      <Item enabled={enabled} onSelect={() => openListed(listed.appId, { here: true })}>
        {SESSION_ACTIONS.openHereMain}
      </Item>
    </>
  );
}

// P5 O8 M6b: the session's Share sheet
function ShareItem({ appSessionId }: { appSessionId: AppSessionId }) {
  return <Item onSelect={() => openShare(appSessionId)}>{SHARE.menuItem}</Item>;
}

// P5 O8 M5b: the session's Add owner sheet
function AddOwnerItem({ appSessionId }: { appSessionId: AppSessionId }) {
  return <Item onSelect={() => openAddOwner(appSessionId)}>{OWNER.menuItem}</Item>;
}

// P5 O2 M2: the owner's Keep running mark (`session.setKeep`), offered beside a session MAWS may act on
function KeepItem({ appSessionId, kept }: { appSessionId: AppSessionId; kept: boolean }) {
  const toggle = async () => {
    const result = await ipc.invoke('session.setKeep', { appSessionId, keep: !kept });
    if (!result.ok) toast({ level: 'warning', text: result.error.message, actions: [], dismissible: true });
  };
  return (
    <Item onSelect={() => void toggle()}>
      {kept ? KEEP_RUNNING.stopKeeping : KEEP_RUNNING.keep}
    </Item>
  );
}

// The UX wave, U9: greyed with the window's helper's sentence where the act can't work on the session's machine; board
// ticket 815: a refused item, which keeps the menu's keyboard and says why in its row note.
function SessionItem({ id, appSessionId, label }: { id: SessionActionId; appSessionId: AppSessionId; label: string }) {
  const why = useSessionActionUnavailable(id, appSessionId);
  const enabled = useSessionActionEnabled(id);
  if (why !== null) return <RefusedMenuItem kit={ContextMenu} label={label} reason={why} className={ITEM} />;
  return (
    <Item enabled={enabled} onSelect={() => runSessionAction(id, appSessionId)}>
      {label}
    </Item>
  );
}

// The project's row in the tree, which a chooser opened from its menu returns the keyboard to.
const projectRowOf = (projectId: ProjectId): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>('[role="treeitem"][data-menu]')].find((el) => el.dataset.menu === `project:${projectId}`) ?? null;

function ProjectItems({ projectId, people }: { projectId: ProjectId; people: boolean }) {
  const creator = useSessionCreatorRegistered();
  const here = machineOf(projectId) === ipc.localMachine;
  const records = useSessions((s) => s.records);
  const projects = useSessions((s) => s.projects);
  const registry = useSessions((s) => s.registry);
  const listed = useSessions((s) => s.listed); // ticket 644: another machine's record is the row's its listing files it under
  const project = projects.get(projectId);
  const index = useSessions((s) => selectOrgIndex(s, ipc.localMachine));
  const rowKey = project === undefined ? null : index.keyOf(project);
  // the row's sessions, from every machine
  const unread = rowKey === null ? [] : sessionsOfRow({ records, projects, registry, listed }, ipc.localMachine, rowKey).filter((r) => r.unread && !r.archived);
  // P5 O8 M7a: the org project's sminos id, which keys its channel at the hub; the project registry: a hub project's only
  const org = rowKey === null ? undefined : index.orgs.get(rowKey);
  const smnsId = org?.registry?.hub === false ? null : (org?.smnsId ?? null);
  const registered = org?.registry;
  const machines = useMachines((s) => s.machines);
  const renameAt = registered === undefined || !registered.renamable ? null : renameTarget(registered.locations, machines);
  // a New chat on another machine is O7's picker; the project registry: a project with no folder here starts on one of its
  // locations elsewhere, the machine already chosen (registry-new-chat.ts)
  const elsewhere = here || registered === undefined ? null : registrySpawnTarget(registered, machines);
  const canCreate = creator && (here || elsewhere !== null);
  return (
    <>
      <Item enabled={canCreate} onSelect={() => void newChat({ row: rowKey ?? projectId })}>
        New chat
      </Item>
      {project !== undefined && <OpenFolderItems folders={foldersOf(project, registered)} />}
      {/* W11 (I7): the project's Resume… picker, as the row's search icon opens it */}
      <Item onSelect={() => openResumeChooser(projectId, projectRowOf(projectId))}>
        Resume…
      </Item>
      <Item enabled={unread.length > 0} onSelect={() => void markAllRead(unread)}>
        Mark all read
      </Item>
      {people && rowKey !== null && <PeopleItem rowKey={rowKey} />}
      {smnsId !== null && (
        <Item onSelect={() => useLayout.getState().openTab({ kind: 'channel', project: smnsId })}>
          {CHANNEL.menuItem}
        </Item>
      )}
      {registered !== undefined && registered.hub && (
        <Item onSelect={() => openDialog({ kind: 'addProject', into: registered.id })}>
          {REGISTRY.addLocation}
        </Item>
      )}
      {registered !== undefined && renameAt !== null && (
        <Item onSelect={() => openDialog({ kind: 'renameProject', address: renameAt, name: registered.name })}>
          {REGISTRY.rename}
        </Item>
      )}
      <Rule />
      {PROJECT_ACTION_IDS.map((id) => (
        <ProjectItem key={id} id={id} projectId={projectId} />
      ))}
    </>
  );
}

// The project registry: a row of a project you see only through its sessions (no location to act on): its People toggle
// where it has others' sessions (as any project row's), and its Channel.
function RegistryItems({ id, people }: { id: string; people: boolean }) {
  const hub = useSessions((s) => s.registry.projects.find((p) => p.id === id)?.hub ?? false);
  const rowKey = useSessions((s) => s.registry.keys[id] ?? idKey(id)); // its row's key, as orgIndex gives it
  return (
    <>
      {people && <PeopleItem rowKey={rowKey} />}
      {hub && (
        <Item onSelect={() => useLayout.getState().openTab({ kind: 'channel', project: id })}>
          {CHANNEL.menuItem}
        </Item>
      )}
    </>
  );
}

// The location a rename is sent to (§J.3): this Mac's when the project has one, else the first in order whose machine is
// up; only one you may act on. Null: none now.
function renameTarget(locations: readonly OrgProjectLocation[], machines: ReadonlyMap<MachineRef, { state: string }>): ProjectId | null {
  const acting = locations.filter((l) => l.acts);
  const chosen = acting.find((l) => l.machine === ipc.localMachine) ?? acting.find((l) => machines.get(l.machine)?.state === 'up');
  return chosen === undefined ? null : locationAddress(chosen);
}

// P5 O8 M5: the row's People toggle (its hover action's twin), checked while the row draws other people's sessions.
function PeopleItem({ rowKey }: { rowKey: RowKey }) {
  const on = usePeople((s) => s.on.has(rowKey));
  return (
    <ContextMenu.CheckboxItem checked={on} onCheckedChange={() => usePeople.getState().toggle(rowKey)} className={ITEM}>
      Show people’s sessions
      <ContextMenu.ItemIndicator className="ml-auto pl-3 text-accent">✓</ContextMenu.ItemIndicator>
    </ContextMenu.CheckboxItem>
  );
}

function ProjectItem({ id, projectId }: { id: ProjectActionId; projectId: ProjectId }) {
  const enabled = useProjectActionEnabled(id);
  return (
    <Item enabled={enabled} onSelect={() => runProjectAction(id, projectId)}>
      {PROJECT_ACTIONS[id]}
    </Item>
  );
}

// "Mark all read" (residue *Unread*): C4's `session.update` per unread session, with `lastSeen` now.
// P5 O7 M2: a lane B session on another machine is marked read in this app's memory (lane-b/read-marks.ts); P5 O8 M6a: and
// on a machine that keeps each member's own reading, there (lane-b/remote-reading.ts).
async function markAllRead(records: SessionRecord[]): Promise<void> {
  const at = new Date().toISOString();
  const [remote, local] = [records.filter((r) => isRemoteLaneB(r.appId)), records.filter((r) => !isRemoteLaneB(r.appId))];
  await Promise.all([
    ...remote.map(async (r) => {
      const words = await setRemoteReading(r.appId, { unread: false, lastSeen: { messageUuid: r.lastSeen.messageUuid, at } });
      if (words !== null) console.error('[sidebar] session.reader.update (mark read) failed', words);
    }),
    ...local.map(async (r) => {
      const result = await ipc.invoke('session.update', { appSessionId: r.appId, patch: { unread: false, lastSeen: { messageUuid: r.lastSeen.messageUuid, at } } });
      if (!result.ok) console.error('[sidebar] session.update (mark read) failed', result.error);
    }),
  ]);
}
