// Where the reader was in the conversations of other machines, across a restart (RW5): the copy this Mac kept of one is drawn
// there (./saved-copy.ts), and the session's own transcript after it. The id of a row and a distance, nothing of what the row
// says; of the sessions left last. One who was at the end is brought there anyway.
import type { AppSessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import { ipc } from '../ipc/client';
import { keepPlaces, type TranscriptScroll } from '../transcript/view/scroll-carry';

const STORED = 'maws.places';
const MOST = 50;
type Place = [key: string, anchor: string, within: number];

function read(): Place[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(STORED) ?? '[]');
    return Array.isArray(kept) ? kept.filter((one): one is Place => Array.isArray(one) && typeof one[0] === 'string' && typeof one[1] === 'string' && Number.isFinite(one[2])) : [];
  } catch {
    return [];
  }
}
function write(places: Place[]): void {
  try {
    localStorage.setItem(STORED, JSON.stringify(places.slice(-MOST)));
  } catch {
    // a place that is not remembered is the end
  }
}
const elsewhere = (key: string): boolean => !key.includes(':') && isAddress(key) && machineOf(key) !== ipc.localMachine;

export const rememberPlaces = (): (() => void) =>
  keepPlaces({
    read(key): TranscriptScroll | null {
      const place = elsewhere(key) ? read().find((one) => one[0] === key) : undefined;
      return place === undefined ? null : { following: false, anchor: place[1], within: place[2] };
    },
    write(key, { following, anchor, within }) {
      if (!elsewhere(key)) return;
      const others = read().filter((one) => one[0] !== key);
      write(following || anchor === null ? others : [...others, [key, anchor, within]]);
    },
  });

/** The places in what may not be shown any more. */
export const forgetPlaces = (of: (appSessionId: AppSessionId) => boolean): void => {
  const places = read();
  const left = places.filter(([key]) => !of(key as AppSessionId));
  if (left.length < places.length) write(left);
};
