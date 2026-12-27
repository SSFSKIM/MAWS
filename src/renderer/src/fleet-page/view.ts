// How the person left the Fleet page and the teams (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "The page"):
// where its blocks stand, which are folded and which of their lists are open, and which teams are open, in the sidebar and
// on the page each for itself. Read once at the start from the layout key `fleet.view` and written whole after the last
// change, as ../sidebar/view.ts keeps the sidebar's; a change made before the read answered is made again over it.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import { FLEET_VIEW_DEFAULT, FleetViewSchema, type FleetView } from '@shared/ipc/schema/layout';
import { ipc } from '../ipc/client';

export const FLEET_VIEW_KEY = 'fleet.view';
const WRITE_DELAY_MS = 250;

export interface FleetViewStore {
  state: FleetView;
  load(): Promise<void>; // the first call reads; later calls share it
  change(make: (state: FleetView) => FleetView): void;
}

export function createFleetViewStore(client: MawsBridge, delay = WRITE_DELAY_MS) {
  let reading: Promise<void> | null = null;
  let loaded = false;
  let early: ((state: FleetView) => FleetView)[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let hooked = false;
  return create<FleetViewStore>()((set, get) => {
    const write = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      const failed = (error: unknown) => console.error(`[fleet] layout.set ${FLEET_VIEW_KEY} failed`, error);
      void client.invoke('layout.set', { key: FLEET_VIEW_KEY, value: get().state }).then((result) => void (!result.ok && failed(result.error)), failed);
    };
    const schedule = () => {
      if (!hooked) {
        hooked = true;
        window.addEventListener('beforeunload', () => timer !== null && write());
      }
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(write, delay);
    };
    const answered = (stored: unknown) => {
      const parsed = stored === null ? null : FleetViewSchema.safeParse(stored);
      loaded = true;
      set({ state: early.reduce((at, change) => change(at), parsed?.success ? parsed.data : FLEET_VIEW_DEFAULT) });
      if (early.length > 0) schedule();
      early = [];
    };
    return {
      state: FLEET_VIEW_DEFAULT,
      load() {
        const refused = (error: unknown) => {
          console.error(`[fleet] layout.get ${FLEET_VIEW_KEY} failed; the default shows`, error);
          answered(null);
        };
        reading ??= client.invoke('layout.get', { key: FLEET_VIEW_KEY }).then((result) => (result.ok ? answered(result.value.value) : refused(result.error)), refused);
        return reading;
      },
      change(make) {
        const next = make(get().state);
        if (next === get().state) return;
        set({ state: next });
        if (loaded) return schedule();
        early.push(make);
        void get().load();
      },
    };
  });
}
export const useFleetView = createFleetViewStore(ipc);

type Teams = 'sidebarTeams' | 'pageTeams';
export const foldTeam = (where: Teams, lead: string, open: boolean): void =>
  useFleetView.getState().change((at) => (at[where].includes(lead) === open ? at : { ...at, [where]: [...at[where].filter((id) => id !== lead), ...(open ? [lead] : [])].slice(-500) }));
