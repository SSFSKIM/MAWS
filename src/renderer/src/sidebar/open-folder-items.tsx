// "Open folder" in the sidebar's menus (RW9 F2; ../sessions/open-folder.ts): one row for a folder in one place, a submenu
// of its machines for a project in several. One that can't be opened now keeps the menu's keyboard and says why.
import { ContextMenu } from 'radix-ui';
import { machineOf } from '@shared/machine/address';
import type { ProjectRecord } from '@shared/ipc/schema';
import { ipc } from '../ipc/client';
import { fromHome } from '../sessions/place-state';
import { PLACE } from '../sessions/folder-words';
import { openFolder, useWhyNotOpen, type FolderAt } from '../sessions/open-folder';
import { machineName } from '../stores/org-projects';
import { locationAddress, type OrgProjectLocation, type RegistryProject } from '../stores/registry';
import { useMachines } from '../stores/machines';
import { RefusedMenuItem } from '../ui/refused-menu-item';

const ITEM = 'flex h-7 cursor-default items-center gap-2 rounded-sm px-2 outline-none select-none data-disabled:text-fg-faint aria-disabled:text-fg-faint data-highlighted:bg-bg-hover';
const THIS_MAC = 'This Mac';

/** A registry project's location as a folder to open. */
export const folderOf = (location: OrgProjectLocation, { id, name }: Pick<RegistryProject, 'id' | 'name'>): FolderAt => ({
  machine: location.machine,
  path: location.path,
  label: name,
  ...(location.machine === ipc.localMachine ? { projectId: locationAddress(location) } : { registry: id }),
});

/** The folders a project's row stands for, this Mac's first: the registry's locations on machines you own, else the project's own. */
export function foldersOf(project: ProjectRecord, registered: RegistryProject | undefined): FolderAt[] {
  const own: FolderAt = { machine: machineOf(project.id), path: project.directory, label: project.name, ...(machineOf(project.id) === ipc.localMachine && { projectId: project.id }) };
  if (registered === undefined) return [own];
  const there = registered.locations.filter((l) => l.acts && l.state === undefined && l.machine !== ipc.localMachine).map((l) => folderOf(l, registered));
  return own.machine === ipc.localMachine ? [own, ...there] : there;
}

export function OpenFolderItems({ folders }: { folders: readonly FolderAt[] }) {
  if (folders.length === 0) return null;
  if (folders.length === 1) return <OpenItem folder={folders[0]!} alone />;
  return (
    <ContextMenu.Sub>
      <ContextMenu.SubTrigger className={`${ITEM} data-[state=open]:bg-bg-hover`}>
        {PLACE.openFolder}
        <span aria-hidden className="ml-auto pl-4 text-fg-faint">›</span>
      </ContextMenu.SubTrigger>
      <ContextMenu.Portal>
        <ContextMenu.SubContent className="z-50 max-w-[24rem] min-w-48 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg">
          {folders.map((folder) => <OpenItem key={`${folder.machine}\n${folder.path}`} folder={folder} />)}
        </ContextMenu.SubContent>
      </ContextMenu.Portal>
    </ContextMenu.Sub>
  );
}

function OpenItem({ folder, alone = false }: { folder: FolderAt; alone?: boolean }) {
  const why = useWhyNotOpen(folder);
  const name = useMachines((s) => (folder.machine === ipc.localMachine ? THIS_MAC : machineName(s.machines, folder.machine, ipc.localMachine)));
  const label = !alone ? name : folder.machine === ipc.localMachine ? PLACE.openFolder : PLACE.openOn(name);
  if (why !== null) return <RefusedMenuItem kit={ContextMenu} label={label} reason={why} className={ITEM} />;
  return (
    <ContextMenu.Item textValue={label} onSelect={() => void openFolder(folder)} className={ITEM}>
      <span className="shrink-0">{label}</span>
      {!alone && <span className="ml-auto min-w-0 truncate pl-3 text-ui-sm text-fg-muted">{fromHome(folder.path)}</span>}
    </ContextMenu.Item>
  );
}
