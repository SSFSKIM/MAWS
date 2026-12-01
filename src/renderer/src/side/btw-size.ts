// The side chat card's size (the owner, 2026-12-01): dragged from the card's free edges, one size for every side chat, kept
// across launches under the layout key `btw.size`: read once at first use (an absent or invalid value is the default) and
// written 250 ms after the last change and at once when the page unloads, as `summary.sections` is; a change made before
// the read answered wins over what it reads for the sides it set (a reset sets both), and the read gives the others. Each side is null until dragged: the card's default, 320 px wide and as tall
// as its content up to 360 px. In its pane the card is held to `btwBounds`: at least 280 × 200, at most the pane less the
// insets the corner keeps, so it shrinks with the pane and never overflows it; what is stored stays as dragged.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import { BtwSizeSchema, type BtwSize } from '@shared/ipc/schema/layout';
import { ipc } from '../ipc/client';

export const BTW_SIZE_KEY = 'btw.size';
export const BTW_SIZE_WRITE_DELAY_MS = 250;
export const BTW_WIDTH_DEFAULT = 320;
export const BTW_HEIGHT_CAP = 360; // the default height's cap: the content's height up to this
export const BTW_MIN = { w: 280, h: 200 } as const; // the header, a few lines of the log and the field
// What the corner keeps of its pane (`CORNER` in BtwCard.tsx): 12 px at each side, and 56 px below (the jump-to-latest
// control) with 12 above.
export const BTW_INSET = { w: 24, h: 68 } as const;

export type Bounds = { min: number; max: number };

/** The card's sides' bounds in a pane of this size: a pane too small for the minimum and its insets holds the card smaller. */
export function btwBounds(pane: { width: number; height: number }): { w: Bounds; h: Bounds } {
  const w = Math.max(0, Math.floor(pane.width - BTW_INSET.w));
  const h = Math.max(0, Math.floor(pane.height - BTW_INSET.h));
  return { w: { min: Math.min(BTW_MIN.w, w), max: w }, h: { min: Math.min(BTW_MIN.h, h), max: h } };
}

export const clampTo = (value: number, bounds: Bounds): number => Math.min(bounds.max, Math.max(bounds.min, Math.round(value)));

export interface BtwSizeStore {
  w: number | null;
  h: number | null;
  loaded: boolean; // the stored value has been read (or found absent or invalid)
  load(): Promise<void>; // the first call reads; later calls share it
  resize(next: { w?: number; h?: number }): void; // a drag's or a key's new size, whole px
  reset(): void; // both sides back to the default (a double-click or Enter on a handle)
}

// Tests only: each store's way back to its first state (`resetBtwSize`).
const resets = new WeakMap<object, () => void>();

export function createBtwSizeStore(client: MawsBridge, options: { writeDelayMs?: number } = {}) {
  const delay = options.writeDelayMs ?? BTW_SIZE_WRITE_DELAY_MS;
  let reading: Promise<void> | null = null;
  let edited = { w: false, h: false }; // the sides changed before the read answered, which win over what it reads
  let timer: ReturnType<typeof setTimeout> | null = null;
  let unloadHooked = false;

  const store = create<BtwSizeStore>()((set, get) => {
    const write = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      const value: BtwSize = { version: 1, w: get().w, h: get().h };
      const failed = (error: unknown) => console.error(`[side] layout.set ${BTW_SIZE_KEY} failed`, error);
      void client.invoke('layout.set', { key: BTW_SIZE_KEY, value }).then((result) => void (!result.ok && failed(result.error)), failed);
    };
    const changes = (next: Pick<BtwSizeStore, 'w' | 'h'>, sides: { w: boolean; h: boolean }) => {
      set(next);
      if (get().loaded) return schedule();
      edited = { w: edited.w || sides.w, h: edited.h || sides.h };
      void get().load(); // written once the read answered, so it never races the read
    };
    const owed = () => edited.w || edited.h;
    const schedule = () => {
      if (!unloadHooked && typeof window !== 'undefined') {
        unloadHooked = true;
        window.addEventListener('beforeunload', () => timer !== null && write());
      }
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(write, delay);
    };

    return {
      w: null,
      h: null,
      loaded: false,

      load() {
        reading ??= client.invoke('layout.get', { key: BTW_SIZE_KEY }).then(
          (result) => {
            if (!result.ok) console.error(`[side] layout.get ${BTW_SIZE_KEY} failed; the side chat at its default size`, result.error);
            const stored = result.ok ? result.value.value : null;
            const parsed = stored === null ? null : BtwSizeSchema.safeParse(stored);
            if (parsed && !parsed.success) console.warn(`[side] ${BTW_SIZE_KEY} is not a valid value; the side chat at its default size`);
            const read = parsed?.success ? parsed.data : null;
            set({ loaded: true, ...(read && { w: edited.w ? get().w : read.w, h: edited.h ? get().h : read.h }) });
            if (owed()) schedule();
          },
          (error: unknown) => {
            console.error(`[side] layout.get ${BTW_SIZE_KEY} failed; the side chat at its default size`, error);
            set({ loaded: true });
            if (owed()) schedule();
          },
        );
        return reading;
      },

      resize(next) {
        const w = next.w === undefined ? get().w : Math.round(next.w);
        const h = next.h === undefined ? get().h : Math.round(next.h);
        if (w !== get().w || h !== get().h) changes({ w, h }, { w: next.w !== undefined, h: next.h !== undefined });
      },

      reset() {
        // before the read, the default is still an edit: what the read brings must not replace it
        if (!get().loaded || get().w !== null || get().h !== null) changes({ w: null, h: null }, { w: true, h: true });
      },
    };
  });
  resets.set(store, () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    reading = null;
    edited = { w: false, h: false };
    store.setState({ w: null, h: null, loaded: false });
  });
  return store;
}

export const useBtwSize = createBtwSizeStore(ipc);

/** Tests only: the window's side chat size as before its first read, its pending write dropped. */
export function resetBtwSize(): void {
  resets.get(useBtwSize)?.();
}
