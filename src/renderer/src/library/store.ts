// The renderer's library (docs/doperpowers/plans/2026-10-12-p3-l-library.md, M3; Decision Log 9): one vanilla zustand
// store for the window over main's reads of its derived index, `library.list`, `library.get` and `library.spaces`. Main
// announces each committed change of the index once per tick (`library.changed`), and this store answers it by reading
// again everything a surface is watching: a list per filter (the library's views, the panel tool's session list), a row
// per artifact (a main tab's body and its label), the Spaces.
//
// - A read is watched while a surface shows it (`watchLibrary*`, or the `useLibrary*` hooks), read at its first watch
//   and again at every change. A failed read keeps the last good answer beside the refusal's message, so a list does not
//   empty while the index is briefly unavailable; the next change, or `refreshLibrary` (a Retry), reads again.
// - A read the machine was too busy to answer goes again by itself while a surface watches it, after a pause that grows,
//   and says nothing meanwhile: the failure stands until an answer comes.
// - Each read takes a ticket: an answer lands only when no newer read of the same key started after it.
// - A read nobody watches keeps its last answer, shown at once (and read again) when a surface watches it again, so
//   switching back to a view does not flash empty; past UNWATCHED_KEPT such reads the oldest is forgotten.
// - P5 O7 M5a (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M5, "Which machine an artifact is on"; it lifts
//   O6 M4's refusal of another machine's list): each read is one machine's. A list is read on the machine its filter's
//   session or project names, else the machine asked (the library's machine menu, a remote session's All), else this
//   Mac; the Spaces of the machine asked; a row on its view's machine. A machine's `library.changed`, and the `artifacts.resync` its artifacts feed says at each opening (a
//   re-read of what the feed may have missed), read again that machine's reads alone.
import { useEffect } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { MawsBridge } from '@shared/ipc/schema';
import type { LibraryCounts, LibraryFilter, LibraryRow, LibrarySpace } from '@shared/ipc/schema/library';
import { isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { artifactKey } from '../artifacts/machines';
import { ipc } from '../ipc/client';
import { useMachines } from '../stores/machines';
import { ownsSpaces, useOwnsSpaces } from './space-place';
import { busyPause } from '../ipc/busy';

const UNWATCHED_KEPT = 16;

export interface LibraryRead<T> {
  status: 'idle' | 'reading' | 'ready' | 'error';
  value: T | undefined; // the last good answer; undefined before the first
  error: string | null; // the last read's refusal, until a read succeeds
}

export interface LibraryList {
  rows: LibraryRow[];
  counts: LibraryCounts;
}

export interface LibraryState {
  reads: ReadonlyMap<string, LibraryRead<unknown>>;
}

const IDLE: LibraryRead<never> = { status: 'idle', value: undefined, error: null };

export const library = createStore<LibraryState>()(() => ({ reads: new Map() }));
export const useLibrary = <T>(selector: (state: LibraryState) => T): T => useStore(library, selector);

// ---- keys --------------------------------------------------------------------------------------------------------------

// A filter as main is asked it: absent fields and a blank query left out, the fields in one order, so two filters that
// ask the same thing share one read.
function normalize(filter: LibraryFilter | undefined): LibraryFilter {
  const entries = Object.entries(filter ?? {}).filter(([key, value]) => value !== undefined && !(key === 'query' && typeof value === 'string' && value.trim() === ''));
  return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b))) as LibraryFilter;
}

// The machine a list is read on: the one its filter's session or project names, else the one asked, else this Mac.
function listMachine(filter: LibraryFilter, asked: MachineRef | undefined): MachineRef {
  const named = [filter.appSessionId, filter.projectId].find((id) => id !== undefined && isAddress(id));
  return named !== undefined ? machineOf(named) : (asked ?? ipc.localMachine);
}

export const listKey = (filter?: LibraryFilter, machine?: MachineRef): string => {
  const normalized = normalize(filter);
  return `list:${listMachine(normalized, machine)}:${JSON.stringify(normalized)}`;
};
export const rowKey = (artifactId: string, machine: MachineRef): string => `row:${artifactKey(artifactId, machine)}`;
export const spacesKey = (machine: MachineRef = ipc.localMachine): string => `spaces:${machine}`;
// Each library has its own instructions, even where two machines have the same Space id.
export const instructionsKey = (machine: MachineRef = ipc.localMachine): string => `instructions:${machine}`;

// ---- reads -------------------------------------------------------------------------------------------------------------

type Reader = (client: MawsBridge) => Promise<{ ok: true; value: unknown } | { ok: false; error: { message: string; code?: string } }>;

const readers = new Map<string, Reader>(); // every key read, how to read it again
const machineOfKey = new Map<string, MachineRef>();
const watchers = new Map<string, number>();
const unwatched: string[] = []; // keys nobody watches, oldest first
const tickets = new Map<string, number>();
const tries = new Map<string, { failures: number; timer: ReturnType<typeof setTimeout> | null }>(); // reads the machine was too busy to answer
let lastTicket = 0;

function setRead(key: string, next: (read: LibraryRead<unknown>) => LibraryRead<unknown>): void {
  library.setState((s) => ({ reads: new Map(s.reads).set(key, next(s.reads.get(key) ?? IDLE)) }));
}

function rest(key: string): void {
  const held = tries.get(key);
  if (held?.timer != null) clearTimeout(held.timer);
  tries.delete(key);
}
function againLater(key: string, client: MawsBridge): void {
  const failures = (tries.get(key)?.failures ?? 0) + 1;
  rest(key);
  if (!watchers.has(key)) return;
  const wait = () => setTimeout(() => {
    const held = tries.get(key);
    if (held === undefined) return;
    if (document.visibilityState === 'hidden') held.timer = wait(); // nobody looks: not asked, and looked at again after the same pause
    else {
      held.timer = null;
      read(key, client, true);
    }
  }, busyPause(failures));
  tries.set(key, { failures, timer: wait() });
}

// `quiet`: a try of its own, which the surface is not told of
function read(key: string, client: MawsBridge, quiet = false): void {
  const reader = readers.get(key);
  if (!reader) return;
  if (!quiet) rest(key);
  const ticket = ++lastTicket;
  tickets.set(key, ticket);
  if (!quiet) setRead(key, (r) => ({ ...r, status: 'reading' }));
  void reader(client).then((result) => {
    if (tickets.get(key) !== ticket || !readers.has(key)) return;
    const privateRead = machineOfKey.get(key) !== client.localMachine && (key.startsWith('instructions:') || key.startsWith('spaces:'));
    setRead(key, (r) => (result.ok ? { status: 'ready', value: result.value, error: null } : { ...(privateRead ? IDLE : r), status: 'error', error: result.error.message }));
    if (!result.ok && result.error.code === 'timeout') againLater(key, client);
    else rest(key);
  });
}

function forget(key: string): void {
  readers.delete(key);
  machineOfKey.delete(key);
  tickets.delete(key);
  library.setState((s) => {
    const reads = new Map(s.reads);
    reads.delete(key);
    return { reads };
  });
}

// Watches `key` until the returned function is called: read now when no one else watches it, then at every change.
function watch(key: string, reader: Reader, on: MachineRef, client: MawsBridge): () => void {
  const count = watchers.get(key) ?? 0;
  watchers.set(key, count + 1);
  const kept = unwatched.indexOf(key);
  if (kept !== -1) unwatched.splice(kept, 1);
  if (count === 0) {
    readers.set(key, reader);
    machineOfKey.set(key, on);
    read(key, client);
  }
  let watching = true;
  return () => {
    if (!watching) return;
    watching = false;
    const left = (watchers.get(key) ?? 1) - 1;
    if (left > 0) {
      watchers.set(key, left);
      return;
    }
    watchers.delete(key);
    rest(key);
    if (on !== client.localMachine && (key === instructionsKey(on) || key === spacesKey(on))) return forget(key);
    unwatched.push(key);
    while (unwatched.length > UNWATCHED_KEPT) forget(unwatched.shift() as string);
  };
}

// Older endpoints sent Space fields on shared artifacts. Cut those answers here too.
function withoutSpace(row: LibraryRow): LibraryRow {
  const clean = { ...row };
  delete clean.space;
  delete clean.spaceId;
  return clean;
}

// `machine`: the machine asked, when the filter names none (the library's machine menu, a remote session's All).
export const watchLibraryList = (filter?: LibraryFilter, client: MawsBridge = ipc, machine?: MachineRef): (() => void) => {
  const normalized = normalize(filter);
  const on = listMachine(normalized, machine);
  return watch(listKey(normalized, machine), async (c) => {
    const result = await c.invoke('library.list', { filter: normalized }, { machine: on });
    if (!result.ok || ownsSpaces(on, useMachines.getState(), c.localMachine)) return result;
    return { ok: true, value: { ...result.value, rows: result.value.rows.map(withoutSpace) } };
  }, on, client);
};
export const watchLibraryRow = (artifactId: string, machine: MachineRef, client: MawsBridge = ipc): (() => void) =>
  watch(rowKey(artifactId, machine), async (c) => {
    const result = await c.invoke('library.get', { artifactId }, { machine });
    if (!result.ok) return result;
    const { row } = result.value;
    return { ok: true, value: row && !ownsSpaces(machine, useMachines.getState(), c.localMachine) ? withoutSpace(row) : row };
  }, machine, client);
export const watchLibrarySpaces = (client: MawsBridge = ipc, machine: MachineRef = client.localMachine): (() => void) =>
  watch(spacesKey(machine), async (c) => {
    const result = await c.invoke('library.spaces', undefined, { machine });
    return result.ok ? { ok: true, value: result.value.spaces } : result;
  }, machine, client);
// The Spaces read again alone (a failed read's Try again).
export const refreshLibrarySpaces = (client: MawsBridge = ipc, machine: MachineRef = client.localMachine): void => read(spacesKey(machine), client);

// The engine host's own read, refreshed after a write and whenever its library changes.
export const watchSpaceInstructions = (client: MawsBridge = ipc, machine: MachineRef = client.localMachine): (() => void) =>
  watch(instructionsKey(machine), async (c) => {
    const result = await c.invoke('spaces.instructions', {}, { machine });
    return result.ok ? { ok: true, value: result.value.instructions } : result;
  }, machine, client);
export const refreshSpaceInstructions = (client: MawsBridge = ipc, machine: MachineRef = client.localMachine): void => read(instructionsKey(machine), client);

// Every watched read, or (`machine`) every one of that machine, read again (a change in its index, or a Retry).
export function refreshLibrary(client: MawsBridge = ipc, machine?: MachineRef): void {
  for (const key of watchers.keys()) if (machine === undefined || machineOfKey.get(key) === machine) read(key, client);
}

// App.tsx's P3-L block: a machine's announcements of a committed index change, and (P5 O7 M5a) the re-read its artifacts
// feed asks at each opening; each reads again that machine's reads.
export function connectLibrary(client: MawsBridge = ipc): () => void {
  // A cached answer (even a filter's counts) may name a Space. Invalidate pending answers too,
  // then ask again for the shared rows that are still on screen.
  const offOwners = useMachines.subscribe((next, previous) => {
    for (const machine of new Set(machineOfKey.values())) {
      if (machine === client.localMachine) continue;
      const owns = ownsSpaces(machine, next, client.localMachine);
      if (ownsSpaces(machine, previous, client.localMachine) === owns) {
        const before = previous.machines.get(machine);
        const now = next.machines.get(machine);
        const key = instructionsKey(machine);
        // Save needs a reading from this connection, even when the old request answers late.
        if (owns && watchers.has(key) && (before?.state !== now?.state || before?.generation !== now?.generation)) {
          tickets.delete(key);
          rest(key);
          setRead(key, () => IDLE);
          if (now?.state === 'up') read(key, client);
        }
        continue;
      }
      const reads = new Map(library.getState().reads);
      for (const [key, on] of machineOfKey) {
        if (on !== machine) continue;
        tickets.delete(key);
        rest(key);
        reads.delete(key);
      }
      library.setState({ reads });
      for (const key of watchers.keys()) {
        if (machineOfKey.get(key) === machine && (key.startsWith('row:') || key.startsWith('list:'))) read(key, client);
      }
    }
  });
  const offChanged = client.on('library.changed', (_change, from) => refreshLibrary(client, from.machine));
  const offResync = client.on('artifacts.resync', (_resync, from) => refreshLibrary(client, from.machine));
  const offSpaces = client.on('spaces.changed', (_change, from) => refreshSpaceInstructions(client, from.machine));
  return () => {
    offOwners();
    offChanged();
    offResync();
    offSpaces();
  };
}

// ---- selectors and hooks -----------------------------------------------------------------------------------------------

export const libraryList = (s: LibraryState, filter?: LibraryFilter, machine?: MachineRef) => (s.reads.get(listKey(filter, machine)) ?? IDLE) as LibraryRead<LibraryList>;
export const libraryRow = (s: LibraryState, artifactId: string, machine: MachineRef) => (s.reads.get(rowKey(artifactId, machine)) ?? IDLE) as LibraryRead<LibraryRow | null>; // null: not in the library
export const librarySpaces = (s: LibraryState, machine?: MachineRef) => (s.reads.get(spacesKey(machine)) ?? IDLE) as LibraryRead<LibrarySpace[]>;
// One library's instructions by Space; empty until read, and when the engine host has never answered (an older one
// knows no such command). One map per answer, so a selector over it is stable.
const NO_INSTRUCTIONS: ReadonlyMap<string, string> = new Map();
const instructionMaps = new WeakMap<object, ReadonlyMap<string, string>>();
function instructionsMapOf(answer: { spaceId: string; text: string }[]): ReadonlyMap<string, string> {
  let map = instructionMaps.get(answer);
  if (!map) instructionMaps.set(answer, (map = new Map(answer.map(({ spaceId, text }) => [spaceId, text]))));
  return map;
}
export function spaceInstructionsOf(s: LibraryState, machine?: MachineRef): ReadonlyMap<string, string> {
  const answer = s.reads.get(instructionsKey(machine))?.value as { spaceId: string; text: string }[] | undefined;
  return answer === undefined ? NO_INSTRUCTIONS : instructionsMapOf(answer);
}

// The same read as a writer needs it (the branch review of U10b-4): not read yet, failed (the last read was refused,
// before or after a good answer, until a read succeeds; its message kept while it is read again), or read. A field that
// would overwrite the stored text is held until it is read: a refused refresh may hide text written since, so it is
// failed here, while `spaceInstructionsOf` keeps the last good map for the marks and the cards' chip. One value per
// read, so a selector over it is stable.
export type SpaceInstructionsRead = { status: 'unread' } | { status: 'failed'; error: string } | { status: 'read'; instructions: ReadonlyMap<string, string> };
const UNREAD: SpaceInstructionsRead = { status: 'unread' };
const readsOfInstructions = new WeakMap<LibraryRead<unknown>, SpaceInstructionsRead>();
export function spaceInstructionsReadOf(s: LibraryState, machine?: MachineRef): SpaceInstructionsRead {
  const read = s.reads.get(instructionsKey(machine));
  if (read === undefined || (read.value === undefined && read.error === null)) return UNREAD;
  let known = readsOfInstructions.get(read);
  if (!known) {
    const answer = read.value as { spaceId: string; text: string }[] | undefined;
    known = read.error !== null || answer === undefined ? { status: 'failed', error: read.error! } : { status: 'read', instructions: instructionsMapOf(answer) };
    readsOfInstructions.set(read, known);
  }
  return known;
}

export function useLibraryList(filter?: LibraryFilter, machine?: MachineRef): LibraryRead<LibraryList> {
  const key = listKey(filter, machine);
  const asked = JSON.stringify(normalize(filter));
  useEffect(() => watchLibraryList(JSON.parse(asked) as LibraryFilter, ipc, machine), [asked, machine]);
  return useLibrary((s) => (s.reads.get(key) ?? IDLE) as LibraryRead<LibraryList>);
}

export function useLibraryRow(artifactId: string | null, machine: MachineRef): LibraryRead<LibraryRow | null> {
  useEffect(() => (artifactId === null ? undefined : watchLibraryRow(artifactId, machine)), [artifactId, machine]);
  return useLibrary((s) => (artifactId === null ? IDLE : libraryRow(s, artifactId, machine)));
}

export function useLibrarySpaces(machine: MachineRef = ipc.localMachine): LibraryRead<LibrarySpace[]> {
  // The list includes private folder paths and whole-library counts. Stop showing a previous owner's copy immediately.
  const allowed = useOwnsSpaces(machine);
  useEffect(() => allowed ? watchLibrarySpaces(ipc, machine) : undefined, [allowed, machine]);
  return useLibrary((s) => allowed ? librarySpaces(s, machine) : IDLE);
}

export function useSpaceInstructions(machine: MachineRef | null = ipc.localMachine): ReadonlyMap<string, string> {
  useEffect(() => machine === null ? undefined : watchSpaceInstructions(ipc, machine), [machine]);
  return useLibrary(s => machine === null ? NO_INSTRUCTIONS : spaceInstructionsOf(s, machine));
}

export function useSpaceInstructionsRead(machine: MachineRef = ipc.localMachine): SpaceInstructionsRead {
  useEffect(() => watchSpaceInstructions(ipc, machine), [machine]);
  return useLibrary(s => spaceInstructionsReadOf(s, machine));
}

// An `artifact` tab's title for the strip and the toolbar: its row's, null until known (or when it is not in the library).
export const useArtifactTitle = (artifactId: string | null, machine: MachineRef): string | null => useLibraryRow(artifactId, machine).value?.title ?? null;

// Tests.
export function resetLibrary(): void {
  readers.clear();
  machineOfKey.clear();
  watchers.clear();
  unwatched.length = 0;
  tickets.clear();
  for (const key of [...tries.keys()]) rest(key);
  library.setState({ reads: new Map() });
}
