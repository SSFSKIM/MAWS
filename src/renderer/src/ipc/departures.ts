// RW11 H3 (docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md, "Removal", "The Mac"): what this window keeps
// of the org's other machines is told here when one is removed or enrolled again. Main walks the org's chain
// (src/main/machines/departures.ts) and answers each store by its own mark, at the start and at every change of the org's
// state; a store clears and moves its mark in one write. A new store of a window's joins `STORES`, or is given to
// `followDepartures` once it can be read, as the layout is.
import type { MawsBridge } from '@shared/ipc/schema';
import { hasNews, type DepartureMark, type Departures } from '@shared/machine/departures';
import { owedEnds } from '../terminal/owed-ends';
import { layoutDepartures } from '../shell/removed-machine';
import { useLayout } from '../stores/layout';

export interface WindowStore {
  mark(): DepartureMark | null;
  tell(told: Departures, mark: DepartureMark): void;
}

/** Tells `store` from now on. */
export function followDepartures(client: Pick<MawsBridge, 'invoke' | 'on'>, store: WindowStore): () => void {
  let closed = false;
  let asked: Promise<void> = Promise.resolve();
  const ask = () => {
    asked = asked.then(async () => {
      for (;;) {
        const mark = store.mark();
        const result = await client.invoke('machines.departures', { mark });
        if (closed || !result?.ok || result.value === null) return; // signed out, or asked again at the next change
        if (JSON.stringify(store.mark()) !== JSON.stringify(mark)) continue; // told by another window meanwhile
        const told: Departures = new Map(Object.entries(result.value.told));
        if (hasNews(mark, told, result.value.mark)) store.tell(told, result.value.mark);
        return;
      }
    }).catch((error: unknown) => console.error('[departures] what became of the org’s machines could not be told', error));
  };
  const off = client.on('machines.departuresChanged', ask);
  ask();
  return () => {
    closed = true;
    off();
  };
}

/** The window's stores: the terminals owed an end, and the layout once it has been read. */
export function connectDepartures(client: Pick<MawsBridge, 'invoke' | 'on'>): () => void {
  const offs = [followDepartures(client, owedEnds)];
  const read = () => {
    if (!useLayout.getState().hydrated) return false;
    offs.push(followDepartures(client, layoutDepartures));
    return true;
  };
  if (!read()) {
    const off = useLayout.subscribe(() => read() && off());
    offs.push(off);
  }
  return () => offs.forEach((off) => off());
}
