// The name a chosen file is attached under (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-
// html.md §37, Y5): a picked file's own name held to the store's rule, a pasted one `pasted-<n>.<ext>`, each made
// distinct among the names its list already holds. A name is how a body places a file and how a line names it, so two in
// one list never share one. Neutral: it imports nothing of the board or the question sheet.
import { extensionOf, type AttachedKind } from './kinds';

/** The most code points a name holds (Y5). */
export const NAME_MAX = 100;

// eslint-disable-next-line no-control-regex -- the control characters are what is taken out
const CONTROL = /[\x00-\x1f\x7f-\x9f]/g;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const EXTENSION = /\.[A-Za-z0-9]{1,10}$/;

const points = (text: string): string[] => [...text];

// A stem and its extension cut to NAME_MAX together, the extension kept whole
function within(stem: string, extension: string): string {
  const room = NAME_MAX - points(extension).length;
  return points(stem).slice(0, Math.max(room, 1)).join('') + extension;
}

/** A given name's last part with what Y5 refuses taken out, cut to NAME_MAX, or null where nothing usable is left. */
export function heldName(given: string): string | null {
  const last = given.split(/[/\\]/).pop() ?? '';
  const clean = last.replace(CONTROL, '').replace(LONE_SURROGATE, '�');
  if (clean === '' || clean === '.' || clean === '..') return null;
  const extension = EXTENSION.exec(clean)?.[0] ?? '';
  return within(clean.slice(0, clean.length - extension.length), extension);
}

/**
 * The name a file is attached under: `given`, a picked file's own name, held to Y5 (its last part; no control
 * character, a lone surrogate replaced; 1 to NAME_MAX code points, its extension kept), or, where none is given (a
 * paste) or none is usable, `pasted-<n>.<ext>` (`file-<n>` for a picked one), the first n not taken. A name already
 * taken gains `-2`, `-3`, … before its extension.
 */
export function nameFor(given: string | null, kind: AttachedKind | null, taken: readonly string[]): string {
  const used = new Set(taken);
  const extension = kind === null ? '' : `.${extensionOf(kind)}`;
  const name = given === null ? null : heldName(given);
  if (name === null) {
    const stem = given === null ? 'pasted' : 'file';
    for (let n = 1; ; n += 1) if (!used.has(`${stem}-${n}${extension}`)) return `${stem}-${n}${extension}`;
  }
  if (!used.has(name)) return name;
  const own = EXTENSION.exec(name)?.[0] ?? '';
  const stem = name.slice(0, name.length - own.length);
  for (let n = 2; ; n += 1) {
    const next = within(stem, `-${n}${own}`);
    if (!used.has(next)) return next;
  }
}
