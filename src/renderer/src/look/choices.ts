// What the person chose about mods' looks (mod client repair, U6): the mods whose look is turned off, for every session
// and every launch, and whether a look's sound is heard. Kept under the layout key `mods.looks`, read once: until the read
// has answered no look is worn at all, so one turned off never shows for a moment at launch. A choice made before that is
// applied over what the read brings, and written 250 ms after the last (at once as the page unloads), as
// `stores/people.ts` does. A read that failed is asked again and nothing is written meanwhile.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import { ModLooksSchema, type LookVolume } from '@shared/ipc/schema/layout';
import { ipc } from '../ipc/client';

const KEY = 'mods.looks';
const RETRY_MS = 2_000;

export interface LookSound {
  on: boolean;
  ambience: boolean;
  volume: LookVolume;
}
export const SILENT: LookSound = { on: false, ambience: true, volume: 'medium' };

export interface LookChoices {
  known: boolean; // the read answered
  off: ReadonlySet<string>; // by mod name
  sound: LookSound;
  load(): void; // the first call reads
  setOff(mod: string, off: boolean): void;
  setSound(change: Partial<LookSound>): void;
}

type Kept = Pick<LookChoices, 'off' | 'sound'>;

export function createLookChoices(client: MawsBridge, { writeDelayMs = 250 } = {}) {
  let reading = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let hooked = false;
  const early: ((kept: Kept) => Kept)[] = [];

  return create<LookChoices>()((set, get) => {
    const write = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      const { off, sound } = get();
      void client.invoke('layout.set', { key: KEY, value: { version: 1, off: [...off], sound } }).then((result) => {
        if (!result.ok) console.error(`[look] layout.set ${KEY} failed`, result.error);
      });
    };
    const schedule = () => {
      if (!hooked) {
        hooked = true;
        window.addEventListener('beforeunload', () => timer !== null && write());
      }
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(write, writeDelayMs);
    };
    const change = (next: (kept: Kept) => Kept) => {
      set(next);
      if (get().known) return schedule();
      early.push(next);
      get().load();
    };
    const read = async () => {
      const result = await client.invoke('layout.get', { key: KEY });
      if (!result.ok) {
        console.warn(`[look] layout.get ${KEY} failed`, result.error);
        setTimeout(ask, RETRY_MS);
        return;
      }
      const stored = result.value.value;
      const parsed = stored === null ? null : ModLooksSchema.safeParse(stored);
      if (parsed && !parsed.success) console.warn(`[look] ${KEY} is not a valid value; every look draws, silent`);
      const kept: Kept = parsed?.success ? { off: new Set(parsed.data.off), sound: parsed.data.sound } : { off: new Set(), sound: SILENT };
      set({ ...early.reduce((held, next) => next(held), kept), known: true });
      if (early.length > 0) schedule();
    };

    // a throw is a page with no bridge left: it is going away
    const ask = () => void read().catch((error: unknown) => console.warn('[look] the choices were not read', error));

    return {
      known: false,
      off: new Set(),
      sound: SILENT,
      load() {
        if (reading) return;
        reading = true;
        ask();
      },
      setOff: (mod, off) =>
        change((kept) => ({ ...kept, off: off ? new Set([...kept.off, mod]) : new Set([...kept.off].filter((name) => name !== mod)) })),
      setSound: (sound) => change((kept) => ({ ...kept, sound: { ...kept.sound, ...sound } })),
    };
  });
}

export const useLookChoices = createLookChoices(ipc);
