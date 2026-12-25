// What the attached-file component says (the Task Board's B7, §35, K29 to K34): every string a prop, so each surface brings
// its own copy and this directory holds none.
export interface AttachedFileWords {
  loading: string; // K31: a video read after its press, on its tile
  cannotPlay: string; // K31: a video the engine cannot play
  cannotShow: string; // K34: a file whose bytes cannot be had, or a surface with no way to read them
  again: string; // the press that asks again for a file that could not be had just now, or a video that did not play
  close: string; // K30: the full size's close button, its accessible name
  play(name: string): string; // K31: a video's tile, its accessible name
  size(bytes: number): string; // K30, K31: a file's size
}

const NAME_SHOWN = 28; // characters of a name a tile shows whole (K32)

/** A name cut in the middle where it is long (K32), keeping its end, the extension among it. */
export function middleCut(name: string, max = NAME_SHOWN): string {
  const points = [...name];
  if (points.length <= max) return name;
  const tail = Math.floor((max - 1) / 2);
  return `${points.slice(0, max - 1 - tail).join('')}…${points.slice(points.length - tail).join('')}`;
}
