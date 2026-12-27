// What this window knows of the teams (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Contracts"): sminos's word
// of who started whom, the channels and what each session last said of itself, as main tells what the person may see; and
// from this machine's service, where they put sessions by hand and what was written for them. ../triage/places.ts places
// every session by it, so it is kept for the window and not for the page.
//
// It is asked while the window is on screen (`fleet.watch`), and read again when main says that it differs. Until a
// listing was read there are no teams; a read that fails after a good one leaves the last, which main keeps too.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import type { FleetRead, FleetSession, Stand, StandEntry, Written } from '@shared/teams/model';
import { ipc } from '../ipc/client';
import { askUntilAnswered } from '../ipc/until-answered';
import { sameJson } from '../stores/side-scopes';
import { idOf, keyOf } from '../triage/store';
import type { GroupKey } from '../triage/places';
import type { Kin } from '../triage/teams';

export interface HandStand { lead: AppSessionId | null; block: GroupKey; revision: number }
export interface FleetState {
  revision: number;
  known: boolean;
  sessions: ReadonlyMap<AppSessionId, FleetSession>;
  heirs: ReadonlyMap<AppSessionId, AppSessionId>; // a session that was handed off, to the one that took it over
  channels: ReadonlyMap<string, string>; // the names, by id
  stands: ReadonlyMap<AppSessionId, HandStand | { lead?: undefined; block: null; revision: number }>; // a null block: none stands, and the revision that took it away
  written: ReadonlyMap<AppSessionId, Written>;
}
const NOTHING = { revision: 0, known: false, sessions: new Map(), heirs: new Map(), channels: new Map() } as const;

export const useFleet = create<FleetState>(() => ({ ...NOTHING, stands: new Map(), written: new Map() }));

// The revision an answer must be of at least: one asked before main said that its person may see less is not taken
let floor = 0;
function told(read: FleetRead): void {
  const was = useFleet.getState();
  if (read.revision < Math.max(floor, was.revision)) return;
  let same = read.sessions.length === was.sessions.size;
  const sessions = new Map<AppSessionId, FleetSession>();
  const heirs = new Map<AppSessionId, AppSessionId>();
  for (const next of read.sessions) {
    const before = was.sessions.get(next.session);
    const kept = before !== undefined && sameJson(before, next);
    same &&= kept;
    sessions.set(next.session, kept ? before : next);
    for (const former of next.former) heirs.set(former, next.session);
  }
  const channels = new Map(read.channels.map(({ id, name }) => [id, name]));
  const known = [...channels].every(([id, name]) => was.channels.get(id) === name) && channels.size === was.channels.size;
  useFleet.setState({ revision: read.revision, known: read.known, ...(!same && { sessions, heirs }), ...(!known && { channels }) });
}

type Held = FleetState['stands'] extends ReadonlyMap<AppSessionId, infer H> ? H : never;
const heldOf = ({ stand, revision }: StandEntry, local: MachineRef): Held =>
  stand === null ? { block: null, revision } : { lead: stand.lead === null ? null : idOf(stand.lead, local), block: stand.block as GroupKey, revision };
export function applyStand({ session, stand, revision }: StandEntry, local = ipc.localMachine): void {
  const { stands } = useFleet.getState();
  const id = idOf(session, local);
  if ((stands.get(id)?.revision ?? 0) < revision) useFleet.setState({ stands: new Map(stands).set(id, heldOf({ session, stand, revision }, local)) });
}
export function applyWritten(written: Written, local = ipc.localMachine): void {
  const id = idOf(written.session, local);
  const was = useFleet.getState().written;
  if ((was.get(id)?.at ?? '') < written.at) useFleet.setState({ written: new Map(was).set(id, written) });
}

type Known = Pick<FleetState, 'sessions' | 'heirs' | 'stands'>;
/** The session that has the work of `id` now: its successor's, however often it was handed off. */
export function heirOf({ heirs }: Pick<Known, 'heirs'>, id: AppSessionId): AppSessionId {
  let at = id;
  for (let n = 0; n < 32; n += 1) {
    const next = heirs.get(at);
    if (next === undefined || next === id) break;
    at = next;
  }
  return at;
}
/** Where the person put it, or the session it took over from. */
export function standOf({ sessions, stands }: Pick<Known, 'sessions' | 'stands'>, id: AppSessionId): HandStand | null {
  for (const each of [id, ...(sessions.get(id)?.former ?? [])]) {
    const stand = stands.get(each);
    if (stand !== undefined && stand.block !== null) return stand;
  }
  return null;
}
// With no listing ever read there are no teams, those made by hand included
export const kinOf = (state: Known & Pick<FleetState, 'known'>): Pick<Kin, 'spawnerOf' | 'standOf'> => ({
  spawnerOf: (id) => {
    const spawner = state.sessions.get(id)?.spawner ?? null;
    return spawner === null ? null : heirOf(state, spawner);
  },
  standOf: (id) => {
    const stand = standOf(state, id);
    return stand === null || stand.lead === null ? stand : { lead: state.known ? heirOf(state, stand.lead) : null, block: stand.block };
  },
});
/** As the index keeps it. */
export const storedStand = ({ lead, block }: { lead: AppSessionId | null; block: GroupKey }): Stand => ({ lead: lead === null ? null : keyOf(lead, ipc.localMachine), block });

export function connectFleet(client: MawsBridge): () => void {
  let live = true;
  floor = 0;
  const local = client.localMachine;
  let watching = false;
  let reading = false;
  let again = false;
  const read = async (): Promise<void> => {
    if (reading) return void (again = true);
    reading = true;
    do {
      again = false;
      const result = await client.invoke('fleet.read', undefined).catch(() => null);
      if (!live) return;
      if (result?.ok === true && watching) told(result.value);
      else if (watching && useFleet.getState().revision < floor) useFleet.setState({ sessions: new Map(), heirs: new Map(), channels: new Map() });
    } while (again);
    reading = false;
  };
  const shown = () => {
    const on = document.visibilityState === 'visible';
    if (on === watching) return;
    watching = on;
    void client.invoke('fleet.watch', { on }).then(() => (live && on ? read() : undefined), () => {});
  };
  // A successor keeps the place once the session it took over is archived, which drops that one's
  const adopted = new Set<AppSessionId>();
  let hydrated = false;
  const adopt = ({ sessions, stands }: FleetState) => {
    if (!hydrated) return; // what it has of its own may not have come yet
    for (const { session, former } of sessions.values()) {
      if (former.length === 0 || adopted.has(session) || stands.has(session)) continue;
      const stand = standOf({ sessions, stands }, session);
      if (stand === null) continue;
      adopted.add(session);
      void client.invoke('fleet.stand', { session: keyOf(session, local), stand: storedStand(stand), heir: true }).then((result) => {
        if (live && result.ok && result.value.entry !== null) applyStand(result.value.entry, local);
      }, () => {});
    }
  };
  const kept = async (): Promise<boolean> => {
    const result = await client.invoke('fleet.kept', undefined);
    if (!live) return true;
    if (!result.ok) return false;
    const { stands: told, through } = result.value;
    const stands = new Map([...useFleet.getState().stands].filter(([, { revision }]) => revision > through)); // what was told since
    for (const entry of told) {
      const id = idOf(entry.session, local);
      if (!stands.has(id)) stands.set(id, heldOf(entry, local));
    }
    hydrated = true;
    useFleet.setState({ stands });
    adopt(useFleet.getState());
    for (const written of result.value.written) applyWritten(written, local);
    return true;
  };
  let stopAsking = askUntilAnswered(client, kept);
  const offs = [
    client.on('fleet.changed', ({ revision, reader }) => {
      if (reader && revision > floor) {
        floor = revision;
        // What the person may no longer see goes at once, whatever becomes of the read: every word and channel; and of a
        // window nobody looks at, who started whom too, which a lead still listed here may be asked of a moment longer
        const { sessions } = useFleet.getState();
        useFleet.setState(watching ? { sessions: new Map([...sessions].map(([id, each]) => [id, { ...each, channels: [], words: null }])), channels: new Map() } : { sessions: new Map(), heirs: new Map(), channels: new Map() });
      }
      if (watching) void read();
    }),
    client.on('fleet.keptChanged', ({ stand, written }) => {
      if (stand !== undefined) applyStand(stand, local);
      if (written !== undefined) applyWritten(written, local);
    }),
    client.on('host.status', (_status, { machine }) => {
      if (machine !== local) return;
      stopAsking();
      stopAsking = askUntilAnswered(client, kept);
    }),
    useFleet.subscribe((state, was) => (state.sessions !== was.sessions || state.stands !== was.stands) && adopt(state)),
  ];
  document.addEventListener('visibilitychange', shown);
  shown();
  return () => {
    live = false;
    stopAsking();
    document.removeEventListener('visibilitychange', shown);
    if (watching) void client.invoke('fleet.watch', { on: false }).catch(() => {});
    for (const off of offs) off();
  };
}
