// The message box as one string, and back (U4 of the mod client repair): a mod's `prompt.edit` sees and answers plain
// text with a caret, the box is a ProseMirror document whose chips are atoms. A chip reads as the words it stands for in
// the prompt as shown, a line break of either kind as `\n`. What a mod rewrote is found as the few places that differ,
// each chip anchoring the text around it, so a rewrite beside a chip leaves the chip whole.
import type { Node as ProseNode } from '@tiptap/pm/model';
import { MENTION, PASTED, type MentionAttrs, type PastedAttrs } from '../editor/doc';
import { mentionText } from '../editor/mention-text';
import { atomPlaceholder } from '../editor/schema';

interface Run {
  offset: number;
  length: number;
  pos: number; // where it starts in the document
  size: number; // in document positions
  chip: 'mention' | 'pasted' | null;
}
export interface Flat {
  text: string;
  runs: Run[];
  end: number; // the document's last text position
}

export function flatten(doc: ProseNode): Flat {
  const runs: Run[] = [];
  let text = '';
  let pasted = 0;
  const put = (words: string, pos: number, size: number, chip: Run['chip'] = null) => {
    if (words === '') return;
    runs.push({ offset: text.length, length: words.length, pos, size, chip });
    text += words;
  };
  doc.forEach((paragraph, offset, index) => {
    if (index > 0) put('\n', offset - 1, 2);
    paragraph.forEach((node, inner) => {
      const pos = offset + 1 + inner;
      if (node.isText) put(node.text!, pos, node.nodeSize);
      else if (node.type.name === MENTION) put(mentionText(node.attrs as MentionAttrs), pos, node.nodeSize, 'mention');
      else if (node.type.name === PASTED) put(atomPlaceholder(node.attrs as PastedAttrs, (pasted += 1)), pos, node.nodeSize, 'pasted');
      else put('\n', pos, node.nodeSize);
    });
  });
  return { text, runs, end: Math.max(1, doc.content.size - 1) };
}

/** The document position of an offset; one inside a chip's words is its end. */
export function posAt(flat: Flat, offset: number): number {
  for (const run of flat.runs) {
    if (offset > run.offset + run.length - 1) continue;
    if (offset <= run.offset) return run.pos;
    return run.chip === null ? run.pos + (offset - run.offset) : run.pos + run.size;
  }
  return flat.end;
}

/** The offset of a document position. */
export function offsetAt(flat: Flat, pos: number): number {
  for (const run of flat.runs) {
    if (pos >= run.pos + run.size) continue;
    return run.chip === null && run.length > 1 ? run.offset + Math.max(0, pos - run.pos) : run.offset;
  }
  return flat.text.length;
}

/** `start` to `end` of the text becomes `insert`. */
export interface Splice {
  start: number;
  end: number;
  insert: string;
}

const splitsPair = (text: string, at: number): boolean => at > 0 && at < text.length && /[\uD800-\uDBFF]/.test(text[at - 1]!) && /[\uDC00-\uDFFF]/.test(text[at]!);

function differ(before: string, after: string, at: number): Splice | null {
  if (before === after) return null;
  const shorter = Math.min(before.length, after.length);
  let head = 0;
  while (head < shorter && before[head] === after[head]) head += 1;
  if (splitsPair(before, head) || splitsPair(after, head)) head -= 1;
  let tail = 0;
  while (tail < shorter - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  if (splitsPair(before, before.length - tail) || splitsPair(after, after.length - tail)) tail -= 1;
  return { start: at + head, end: at + before.length - tail, insert: after.slice(head, after.length - tail) };
}

/** What changes the box's text into `next`, in order; null when it would leave part of a paste's words, whose body is not in them. */
export function splicesTo(flat: Flat, next: string): Splice[] | null {
  const found: Splice[] = [];
  const note = (from: number, to: number, words: string) => {
    const splice = differ(flat.text.slice(from, to), words, from);
    if (splice) found.push(splice);
  };
  let from = 0;
  let read = 0;
  for (const run of flat.runs) {
    if (run.chip === null) continue;
    const words = flat.text.slice(run.offset, run.offset + run.length);
    const at = next.indexOf(words, read);
    if (at < 0) continue; // it goes, with the text around it
    note(from, run.offset, next.slice(read, at));
    from = run.offset + run.length;
    read = at + words.length;
  }
  note(from, flat.text.length, next.slice(read));
  for (const splice of found) {
    for (const run of flat.runs) {
      if (run.chip === null) continue;
      const end = run.offset + run.length;
      const [cutsHead, cutsTail] = [splice.start > run.offset && splice.start < end, splice.end > run.offset && splice.end < end];
      if (!cutsHead && !cutsTail) continue;
      if (run.chip === 'pasted') return null;
      // a mention changed in part becomes the words it now reads
      if (cutsHead) [splice.insert, splice.start] = [flat.text.slice(run.offset, splice.start) + splice.insert, run.offset];
      if (cutsTail) [splice.insert, splice.end] = [splice.insert + flat.text.slice(splice.end, end), end];
    }
  }
  return found;
}
