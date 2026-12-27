// The person's acts on their sessions, as this window holds them
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Stored state"). The process that owns the index is
// the only writer (src/services/triage/service.ts): an act is drawn at once and gives way to what is answered or told,
// whichever has the higher revision. An entry names its session as the index keeps it, this machine's by its bare id;
// here every session goes by its address, as everywhere in the renderer.
//
// Beside them, which projects have lost their folder (`gone`): asked at the start, when the projects change and when the
// window is looked at again, so a folder that comes back brings its project back.
import { create } from 'zustand';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { CommandResult, MawsBridge } from '@shared/ipc/schema';
import type { TriageEntry } from '@shared/ipc/schema/triage';
import { addressOf, bareOf, isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { Triage } from '@shared/triage/state';
import { askUntilAnswered } from '../ipc/until-answered';
import { useSessions } from '../stores/sessions';

export interface Kept extends Triage {
  revision: number;
  undoable: boolean;
}

export interface TriageState {
  loaded: boolean; // the machine's acts are known
  unavailable: boolean; // the background service is of a build that keeps none
  entries: ReadonlyMap<AppSessionId, Kept>;
  acting: ReadonlyMap<AppSessionId, Triage>; // acts on their way, drawn as if made
  gone: ReadonlySet<ProjectId>;
  apply(entries: readonly { id: AppSessionId; kept: Kept }[]): void;
  begin(id: AppSessionId, triage: Triage): () => void; // the returned function ends it, unless a later act took its place
}

export const useTriage = create<TriageState>((set, get) => ({
  loaded: false,
  unavailable: false,
  entries: new Map(),
  acting: new Map(),
  gone: new Set(),
  apply: (told) => {
    const newer = told.filter(({ id, kept }) => kept.revision > (get().entries.get(id)?.revision ?? 0));
    if (newer.length === 0) return;
    const entries = new Map(get().entries);
    for (const { id, kept } of newer) entries.set(id, kept);
    set({ entries });
  },
  begin: (id, triage) => {
    set({ acting: new Map(get().acting).set(id, triage) });
    return () => {
      if (get().acting.get(id) !== triage) return;
      const acting = new Map(get().acting);
      acting.delete(id);
      set({ acting });
    };
  },
}));

/** What stands of the person's acts on a session, one on its way included. */
export const triageOf = (state: Pick<TriageState, 'entries' | 'acting'>, id: AppSessionId): Triage | null => state.acting.get(id) ?? state.entries.get(id) ?? null;

/** A session as the index names it, and back. */
export const keyOf = (id: AppSessionId, local: MachineRef): string => (isAddress(id) && machineOf(id) === local ? bareOf(id) : id);
export const idOf = (key: string, local: MachineRef): AppSessionId => (isAddress(key) ? key : addressOf(local, key)) as AppSessionId;

export function keptOf({ session, ...kept }: TriageEntry, local: MachineRef): { id: AppSessionId; kept: Kept } {
  return { id: idOf(session, local), kept };
}

export const applyEntries = (entries: readonly TriageEntry[], client: Pick<MawsBridge, 'localMachine'>): void => useTriage.getState().apply(entries.map((entry) => keptOf(entry, client.localMachine)));
export const applyEntry = (entry: TriageEntry, client: Pick<MawsBridge, 'localMachine'>): void => applyEntries([entry], client);

const isOlder = (result: CommandResult<'triage.list'>): boolean => !result.ok && result.error.code === 'unknown_command';

export function connectTriage(client: MawsBridge): () => void {
  let live = true;
  const local = client.localMachine;
  const list = async (): Promise<boolean> => {
    const result = await client.invoke('triage.list', undefined);
    if (!live) return true;
    if (result.ok) {
      useTriage.getState().apply(result.value.entries.map((entry) => keptOf(entry, local)));
      useTriage.setState({ loaded: true, unavailable: false });
      return true;
    }
    if (isOlder(result)) useTriage.setState({ unavailable: true });
    return false; // an older service gives way to this build's own, which says so as any that returns does
  };
  let stopAsking = askUntilAnswered(client, list);

  let asking = false;
  let again = false;
  const folders = async (): Promise<void> => {
    if (asking) return void (again = true);
    asking = true;
    do {
      again = false;
      const result = await client.invoke('triage.folders', undefined);
      if (!live) return;
      if (!result.ok) continue; // no answer: what was last known holds
      const gone = new Set(result.value.gone);
      const known = useTriage.getState().gone;
      if (gone.size !== known.size || [...gone].some((id) => !known.has(id))) useTriage.setState({ gone });
    } while (again);
    asking = false;
  };
  void folders();

  const offs = [
    client.on('triage.changed', ({ entry }) => applyEntry(entry, client)),
    client.on('host.status', (_status, { machine }) => {
      if (machine !== local || !useTriage.getState().loaded) return;
      stopAsking();
      stopAsking = askUntilAnswered(client, list); // the service may have restarted: whatever was done meanwhile
    }),
    useSessions.subscribe((state, before) => state.projects !== before.projects && void folders()),
  ];
  const looked = () => void folders();
  window.addEventListener('focus', looked);
  return () => {
    live = false;
    stopAsking();
    window.removeEventListener('focus', looked);
    for (const off of offs) off();
  };
}
