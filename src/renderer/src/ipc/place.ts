// Where a chat's tools work: the machine, and what stands for the folder there (RW9 F1, contract X7;
// docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md, "How the app says this folder on that machine").
//
// A session's tools work in its session, on its machine. A New chat set to start on another machine has no session yet:
// its tools work in the folder that machine opened for it (`intent.elsewhere.folder`), and until there is one, nowhere,
// with why. It is one module so that no tool works it out for itself: a chat's id names this Mac until the chat starts,
// so a tool that read the machine from the id would read this Mac's file of the same path.
//
// A tool takes the place once, as it starts something, and ends that on the same one (`filesAt` answers calls bound to the
// place it was taken at): a watch is never given back to the machine chosen since. `followPlaces` says when a chat's
// place changed, on which a tool lets go of what it held and asks again.
import { useMemo, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { ipcError } from '@shared/ipc/errors';
import { FOLDERS_CAPABILITY, FOLDER_WRITES_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { CommandInput, CommandName, CommandOutput, CommandResult, IpcError, MawsBridge } from '@shared/ipc/schema';
import type { FolderRefused } from '@shared/ipc/schema/folder';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import { isAddress, machineOf } from '@shared/machine/address';
import { isFolderReason, type ChosenFolder, type FolderReason } from '@shared/machine/folder-binding';
import type { MachineRef } from '@shared/machine/ref';
import { useRemoteSpawn, type SpawnTarget } from '../sessions/spawn-target';
import { useSetup } from '../sessions/store';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { ipc } from './client';

/** Why a chat that is to start on another machine has no folder there to work in now. */
export type NoFolder =
  | 'choose' // no place there is chosen
  | 'home' // it is to start in that machine's home
  | 'older' // the machine's MAWS opens no folder before a chat
  | 'opening' // asked, or about to be
  | 'refused' // the machine said no: `useFolderStanding` has the reason
  | 'unreached'; // asked, and no answer came

export type Place = { machine: MachineRef } & (
  | { at: 'session' }
  | { at: 'folder'; name: string; folder: ChosenFolder }
  | { at: 'none'; name: string; why: NoFolder }
);

// ---- what the machine last said of a chat's folder -------------------------------------------------------------

export type FolderStanding = { at: 'opening'; answer: Promise<CommandResult<'folder.open'> | null> } | { at: 'refused'; reason: FolderReason; path?: string } | { at: 'unreached' };
type Standings = { said: ReadonlyMap<AppSessionId, { of: string; standing: FolderStanding }> };

/** Of the choice it was asked for: chosen again elsewhere, it says nothing any more. */
const choiceOf = (target: SpawnTarget): string => `${target.machine}\n${target.checkout ?? ''}`;
const useStandings = create<Standings>()(() => ({ said: new Map() }));

/** What a machine said of the folder a chat is set to, or that it is being asked; null: nothing against it. */
export function sayFolder(tab: AppSessionId, target: SpawnTarget, standing: FolderStanding | null): void {
  const { said } = useStandings.getState();
  const of = choiceOf(target);
  if (standing === null ? !said.has(tab) : standing.at !== 'opening' && same(said.get(tab), { of, standing })) return;
  const next = new Map(said);
  if (standing === null) next.delete(tab);
  else next.set(tab, { of, standing });
  useStandings.setState({ said: next });
}
/** Forgets what was said of every folder (the page lets go of the machines). */
export const forgetFolders = (): void => useStandings.setState({ said: new Map() });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const reasonOf = (reason: string): FolderReason => (isFolderReason(reason) ? reason : 'unreadable'); // a later host's own word

const standingFor = (tab: AppSessionId, target: SpawnTarget): FolderStanding | null => {
  const held = useStandings.getState().said.get(tab);
  return held !== undefined && held.of === choiceOf(target) ? held.standing : null;
};

/** What stands against the folder a chat is set to on another machine; null for none, and for every session. */
export function folderStandingOf(tab: AppSessionId | null): FolderStanding | null {
  const target = tab === null ? null : elsewhereFor(tab);
  return target === null ? null : standingFor(tab!, target);
}

// ---- the place -------------------------------------------------------------------------------------------------

/** Where the chat is to start when that is another machine; null: on this Mac, or it has started. */
export function elsewhereFor(tab: AppSessionId): SpawnTarget | null {
  const target = useRemoteSpawn.getState().chosen.get(tab);
  if (target === undefined || useSessions.getState().records.has(tab)) return null;
  // chosen for the chat's own project on this Mac, and that is another one now: this Mac again (../sessions/spawn-target.ts)
  if (target.key !== null) {
    const intent = useSetup.getState().intents.get(tab);
    const project = intent?.projectId == null ? undefined : useSessions.getState().projects.get(intent.projectId);
    const other = intent !== undefined && (intent.projectId === null || (project !== undefined && (project.org?.key ?? null) !== target.key));
    if (other) return null;
  }
  return target;
}

export function placeOf(appSessionId: AppSessionId | null): Place {
  if (appSessionId === null) return { machine: ipc.localMachine, at: 'session' };
  const target = elsewhereFor(appSessionId);
  if (target === null) return { machine: isAddress(appSessionId) ? machineOf(appSessionId) : ipc.localMachine, at: 'session' };
  const { machine, name, folder } = target;
  if (folder !== undefined) return { machine, at: 'folder', name, folder };
  return { machine, at: 'none', name, why: noFolder(appSessionId, target) };
}

function noFolder(tab: AppSessionId, target: SpawnTarget): NoFolder {
  if (target.checkout === null) return 'choose';
  if (target.checkout === HOME_CHECKOUT) return 'home';
  if (opensFolders(target.machine) === false) return 'older';
  return standingFor(tab, target)?.at ?? 'opening';
}

/** Whether the machine's MAWS opens a folder before a chat; null while its link hasn't said. */
export function opensFolders(machine: MachineRef): boolean | null {
  const capabilities = useMachines.getState().machines.get(machine)?.capabilities;
  return capabilities === undefined ? null : capabilities.includes(FOLDERS_CAPABILITY);
}

/** Whether a file in a folder there can be saved before a chat starts (RW9 F3); null while the machine's link hasn't said. */
export function savesInFolders(machine: MachineRef): boolean | null {
  const capabilities = useMachines.getState().machines.get(machine)?.capabilities;
  return capabilities === undefined ? null : capabilities.includes(FOLDER_WRITES_CAPABILITY);
}

/** Stands for the place: another after anything about it changed. */
export function placeKey(place: Place): string {
  return [place.machine, place.at, place.at === 'folder' ? place.folder.binding : place.at === 'none' ? place.why : ''].join('\n');
}

const SOURCES = [useRemoteSpawn, useStandings, useSetup, useSessions, useMachines] as const;
const onChange = (listener: () => void): (() => void) => {
  const offs = SOURCES.map((store) => store.subscribe(listener));
  return () => offs.forEach((off) => off());
};

/** The chat's place, followed in a render. */
export function usePlace(appSessionId: AppSessionId | null): Place {
  const key = useSyncExternalStore(onChange, () => placeKey(placeOf(appSessionId)));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for all the place is made of
  return useMemo(() => placeOf(appSessionId), [appSessionId, key]);
}

export function useFolderStanding(appSessionId: AppSessionId | null): FolderStanding | null {
  const place = usePlace(appSessionId);
  const said = useStandings((s) => (appSessionId === null ? undefined : s.said.get(appSessionId)));
  return place.at === 'session' || said === undefined ? null : folderStandingOf(appSessionId);
}

/** Tells `moved` of every chat whose place changed, as it changes; a chat that started is told of too. */
export function followPlaces(moved: (tab: AppSessionId, place: Place) => void): () => void {
  const last = new Map<AppSessionId, string>();
  const read = (first: boolean) => {
    for (const tab of new Set([...last.keys(), ...useRemoteSpawn.getState().chosen.keys()])) {
      const place = placeOf(tab);
      const key = placeKey(place);
      if (last.get(tab) === key) continue;
      if (place.at === 'session') last.delete(tab);
      else last.set(tab, key);
      if (!first) moved(tab, place);
    }
  };
  read(true);
  return onChange(() => read(false));
}

/** The chats whose tools work in the folder a machine names `id` in an event. */
export function tabsOfFolder(machine: MachineRef, id: string): AppSessionId[] {
  return [...useRemoteSpawn.getState().chosen.keys()].filter((tab) => {
    const place = placeOf(tab);
    return place.at === 'folder' && place.machine === machine && place.folder.id === id;
  });
}

// ---- its files -------------------------------------------------------------------------------------------------

type ReadInput = Omit<CommandInput<'files.read'>, 'appSessionId'>;
type WriteInput = Omit<CommandInput<'files.write'>, 'appSessionId'>;
type Listing = CommandOutput<'files.list'> & { ignoredUnknown?: true /* its machine didn't ask Git which entries it ignores */ };
/** The files of one place: the calls of a session's files, asked where the place is. */
export interface PlaceFiles {
  readonly place: Place;
  /** null: the roots, a folder's being the folder itself. */
  list(path: string | null): Promise<{ ok: true; value: Listing } | { ok: false; error: IpcError }>;
  read(input: ReadInput): Promise<CommandResult<'files.read'>>;
  /** RW9 F3: its answer may name the save main is still asking about, as a session's does (../lane-b/late-outcome.ts); `saveEnd` reads that end. */
  write(input: WriteInput): Promise<CommandResult<'files.write'>>;
  saveEnd(result: CommandResult<CommandName>): CommandResult<'files.write'>;
  watch(path: string): Promise<CommandResult<'files.watch'>>;
  unwatch(path: string): Promise<CommandResult<'files.unwatch'>>;
}

/** What a tool says of a refusal of its folder, or of a chat with none, in `issues.folder`; the words are ../sessions/folder-words.ts's. */
export const refusal = (folder: FolderReason | NoFolder) => ({ ok: false as const, error: { ...ipcError('internal', `the chat's folder: ${folder}`), issues: { folder } } });

/**
 * A machine's answer about the folder a chat is set to: a refusal of the folder is the folder's and not this file's, so
 * every tool of the chat hears of it. One for a folder the chat is no longer set to is nobody's.
 */
export function hearFolder(tab: AppSessionId, binding: string, answer: { status: string } | FolderRefused): boolean {
  const place = placeOf(tab);
  const current = place.at === 'folder' && place.folder.binding === binding;
  if (answer.status !== 'refused') {
    if (current) sayFolder(tab, elsewhereFor(tab)!, null);
    return true;
  }
  const { reason, path } = answer as FolderRefused;
  if (current) sayFolder(tab, elsewhereFor(tab)!, { at: 'refused', reason: reasonOf(reason), ...(path !== undefined && { path }) });
  return false;
}

export function filesAt(appSessionId: AppSessionId, client: MawsBridge = ipc): PlaceFiles {
  const place = placeOf(appSessionId);
  if (place.at === 'session')
    return {
      place,
      list: (path) => client.invoke('files.list', path === null ? { appSessionId } : { appSessionId, path }),
      read: (input) => client.invoke('files.read', { appSessionId, ...input }),
      write: (input) => client.invoke('files.write', { appSessionId, ...input }),
      saveEnd: (result) => result as CommandResult<'files.write'>,
      watch: (path) => client.invoke('files.watch', { appSessionId, path }),
      unwatch: (path) => client.invoke('files.unwatch', { appSessionId, path }),
    };
  if (place.at === 'none') {
    const refusedHere = () => refusal(place.why);
    const none = () => Promise.resolve(refusedHere());
    return { place, list: none, read: none, write: none, saveEnd: refusedHere, watch: none, unwatch: none };
  }
  const { machine, folder } = place;
  const { binding } = folder;
  const against = folderStandingOf(appSessionId);
  if (against?.at === 'refused' && against.reason === 'out-of-reach') {
    const refusedHere = () => refusal('out-of-reach'); // a folder whose files its machine said it doesn't give
    const none = () => Promise.resolve(refusedHere());
    return { place, list: none, read: none, write: none, saveEnd: refusedHere, watch: none, unwatch: none };
  }
  const heard = <T extends { status: string }>(answer: T | FolderRefused): answer is T => hearFolder(appSessionId, binding, answer);
  const reason = (answer: unknown) => refusal(reasonOf((answer as { reason: string }).reason));
  const saveEnd = (result: CommandResult<CommandName>): CommandResult<'files.write'> => {
    const said = result as CommandResult<'folder.write'>;
    if (!said.ok) return said;
    return heard<Extract<typeof said.value, { hash: string }>>(said.value) ? { ok: true, value: said.value } : reason(said.value);
  };
  return {
    place,
    async list(path) {
      if (path === null) return { ok: true, value: { root: null, path: '', entries: [{ name: basename(folder.path), path: folder.path, kind: 'dir', size: 0, mtimeMs: 0, target: null }], truncated: false } };
      const result = await client.invoke('folder.list', { binding, path }, { machine });
      if (!result.ok) return result;
      const { value } = result;
      if (!heard<Extract<typeof value, { status: 'listed' }>>(value)) return reason(value);
      const { status: _status, ...listing } = value;
      void _status;
      return { ok: true, value: listing };
    },
    async read({ path, offset, length, hash }) {
      const result = await client.invoke('folder.read', { binding, path, ...(offset !== undefined && { offset }), ...(length !== undefined && { length }), ...(hash !== undefined && { hash }) }, { machine });
      if (!result.ok) return result;
      const { value } = result;
      if (!heard<Extract<typeof value, { status: 'read' }>>(value)) return reason(value);
      const { status: _status, ...read } = value;
      void _status;
      return { ok: true, value: read };
    },
    async write(input) {
      return saveEnd(await client.invoke('folder.write', { binding, ...input }, { machine }));
    },
    saveEnd,
    async watch(path) {
      const result = await client.invoke('folder.watch', { binding, path }, { machine });
      if (!result.ok) return result;
      return heard<Extract<typeof result.value, { status: 'watching' }>>(result.value) ? { ok: true, value: undefined } : reason(result.value);
    },
    unwatch: (path) => client.invoke('folder.unwatch', { binding, path }, { machine }),
  };
}

const basename = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path;
/** The chat's folder reason a failed file call carries, if it is the folder's and not the file's. */
export const folderIssue = (error: { issues?: unknown }): FolderReason | NoFolder | null => (error.issues as { folder?: FolderReason | NoFolder } | null | undefined)?.folder ?? null;
