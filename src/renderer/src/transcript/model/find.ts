// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 27 and
// Interfaces §J): find's pure model, imported only by the find chunk. The minimum a query needs; the one fold (case and
// Unicode form, nothing else) with each folded character's place in the words it folds; the matches of a folded query
// in a part's words; and the searched parts of a row, kind by kind. A part's words are given here only where a pure
// function the row's component also draws from gives them (a message's whole text, a notice's sentence, a pasted block,
// a terminal's output, a call's line); every other part's words are read from the row's own drawing
// (`view/find/words.ts`), so a counted match is always one the walk over the drawing can mark.
import { noticeLine } from './copy';
import { messageWhole, type Cell, type CellId, type Row, type RowId } from './rows';
import { bubbleSegmentsOf } from './user-text';

// Desktop's minimum (`FIP:5187-5189`): more than two characters, or one of the four scripts a word may be one character in
const ONE_CHARACTER_WORDS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** Longer than two characters, or holds a Han, Hiragana, Katakana or Hangul character. */
export function searchable(query: string): boolean {
  return [...query].length > 2 || ONE_CHARACTER_WORDS.test(query);
}

/** The break the walk over a drawing puts between its blocks and where chrome stood: a noncharacter, which no text the
 *  transcript draws holds, so no query matches it and no match runs through it, while a text's own line end matches. */
export const BREAK = '\uffff';

// Text whose case folds one unit for one: printable ASCII, the white space a text holds, and the walk's break
function foldsByUnit(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code > 0x7e ? code !== 0xffff : code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) return false;
  }
  return true;
}
// Unicode's full case folding, by way of the case mappings JavaScript has: lowered, raised and lowered again, a final
// sigma folds as a sigma, ß and ẞ as ss, a ligature as its letters. A dotless ı folds to itself: only the Turkic rules
// fold it, and find, which knows no language, applies none.
const foldCase = (segment: string) => {
  const lower = segment.toLowerCase();
  return lower.includes('ı') ? lower : lower.toUpperCase().toLowerCase();
};
let graphemes: Intl.Segmenter | null = null;
/** Case and NFC folded, by whole characters (a base and its marks, a Hangul syllable's jamo); `at[i]` is the offset in
 *  `text` of the character folded character i came from. Accents and width are kept: é is not e. */
export function fold(text: string): { folded: string; at: Uint32Array } {
  if (foldsByUnit(text)) return { folded: text.toLowerCase(), at: Uint32Array.from({ length: text.length }, (_, i) => i) };
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let folded = '';
  const at: number[] = [];
  for (const { segment, index } of graphemes.segment(text)) {
    // normalised before the case mapping, so canonically equal spellings map alike (a mark's order changes what the
    // mapping makes of it: α with ypogegrammeni before oxia raises to a capital iota that takes the accent), then again
    const one = foldCase(segment.normalize('NFC')).normalize('NFC');
    folded += one;
    for (let i = 0; i < one.length; i += 1) at.push(index);
  }
  return { folded, at: Uint32Array.from(at) };
}

/** The matches of a folded query in `words`, as offsets in `words`, left to right and not overlapping. A match starts
 *  and ends on a whole character of `words`: a query that is only part of one folded character finds nothing there. A
 *  query that holds the walk's break finds nothing. */
export function matchesIn(words: string, foldedQuery: string): { start: number; end: number }[] {
  if (foldedQuery === '' || words === '' || foldedQuery.includes(BREAK)) return [];
  const { folded, at } = fold(words);
  const whole = (i: number) => i === 0 || i === folded.length || at[i] !== at[i - 1];
  const found: { start: number; end: number }[] = [];
  for (let i = folded.indexOf(foldedQuery); i !== -1; ) {
    const end = i + foldedQuery.length;
    if (whole(i) && whole(end)) {
      found.push({ start: at[i], end: end === folded.length ? words.length : at[end] });
      i = folded.indexOf(foldedQuery, end);
    } else i = folded.indexOf(foldedQuery, i + 1);
  }
  return found;
}

export interface FindPart {
  target: RowId | CellId; // what jumpTo is given
  scope: string; // the part's name within its row: the value of `data-find-part` on the element that draws it
  words: string | null; // the drawn words, where a pure function gives them; null where they are read from the row's drawing
  opens: string | null; // a disclosure this part is wholly under, opened before the jump
}

/** A call's drawn line, as `cellLineWords` words it with what `CellLine` resolves (its blocked state, whether it waits,
 *  a run of one's words): given by the find chunk (`callLineOf`, `view/find/words.ts`), so this model reads no store. */
export type CallLineOf = (cell: Cell, peers: readonly string[], standalone: boolean) => string;

const read = (target: RowId | CellId, scope: string): FindPart => ({ target, scope, words: null, opens: null });
const callLine = (cell: Cell, peers: readonly string[], standalone: boolean, lineOf: CallLineOf): FindPart[] =>
  cell.detail.kind === 'thinking' ? [] : [{ target: cell.id, scope: `line:${cell.id}`, words: lineOf(cell, peers, standalone), opens: null }];

/** The searched parts of a row, in the order the row draws them. A case for every Row kind, no default. A run's calls
 *  are worded with the run's file paths, the value the view gives them. */
export function findPartsOf(row: Row, lineOf: CallLineOf): FindPart[] {
  switch (row.kind) {
    case 'user': {
      if (row.consent) return []; // cut with an ellipsis, and opens onto nothing
      if (row.comments) return row.comments.flatMap((comment, i) => (comment.text.trim().length > 0 ? [read(row.id, `comment:${i}`)] : []));
      let texts = 0;
      return bubbleSegmentsOf(row).map((segment) => {
        if (segment.kind === 'pasted') return { target: row.id, scope: `pasted:${segment.n}`, words: segment.attachment.text ?? '', opens: `pasted:${row.id}:${segment.n}` };
        const scope = `text:${texts}`;
        texts += 1;
        return read(row.id, scope);
      });
    }
    case 'assistant_text': return row.live ? [] : [read(row.id, 'text')]; // searched when it completes
    case 'to_human': return row.pending ? [] : [read(row.id, 'text')];
    case 'agent_message': return [{ target: row.id, scope: 'body', words: messageWhole(row), opens: `line:${row.id}` }];
    case 'notice': return [
      { target: row.id, scope: 'sentence', words: noticeLine(row), opens: `line:${row.id}` },
      ...(row.detail === null ? [] : [{ target: row.id, scope: 'detail', words: row.detail, opens: `line:${row.id}` }]),
    ];
    case 'local_command': return [{ target: row.id, scope: 'output', words: row.plain ? row.text : null, opens: null }]; // its clamp is a clip (§K)
    case 'cell': return callLine(row, [], true, lineOf);
    case 'group': {
      const peers = row.cells.flatMap((cell) => cell.paths);
      return row.cells.flatMap((cell) => callLine(cell, peers, false, lineOf));
    }
    // thinking and tool output are not searched; a request, a turn line, a run's caption, a separator, a boundary, an
    // error and a row the view places are MAWS's own lines, not what was said
    case 'time': case 'divider': case 'thinking': case 'plan': case 'question': case 'sheet': case 'request_slot': case 'ask': case 'error': case 'gap':
    case 'boundary': case 'bash': case 'receipt': case 'subagent': case 'delivery': case 'side_thread': case 'agent_list': case 'artifact':
    case 'browser_action': case 'browser_activity': case 'activity': case 'record_fold':
      return [];
  }
}
