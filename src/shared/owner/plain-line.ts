import { stripAnsi } from '../wire/ansi';

// A preview's one line (`preview.ts`) as words: the marks Markdown draws with are taken out where a line is shown as plain
// text, on a card or under a session's name. Only what a message tool's or an assistant's line commonly holds is read:
// a heading's, list's or quote's opening mark, emphasis, inline code and links, one cut short by the line's bound included.
// What stands inside inline code keeps its own characters.
const OPENING = /^(?:#{1,6}\s+|>\s?|[-*+]\s+|\d{1,3}[.)]\s+)+/;
const LINK = /!?\[([^\]]*)\]\([^)\s]*(?:\s+"[^"]*")?(?:\)|$)/g;
// a star beside a path's slash is a glob's, and so is a single one that a word runs into
const PAIR = /(?<!\/)(\*\*\*|\*\*|~~|(?<!\w)\*)(?=[^\s/])(.*?\S)\1(?!\/|(?<=[^*]\*)\.?\w)/g;
const CUT = /(?<!\/)\*\*(?=[^\s/])(?!.*\*\*)/; // an opening whose end the bound cut off

const HELD = '\uE000'; // a private character, which stands for the code taken out while the rest is read

export interface PlainPiece { text: string; code: boolean }
/** The line's words in runs, those that stood inside inline code told apart. */
export function plainPieces(line: string): PlainPiece[] {
  const codes: string[] = [];
  const held = line.replaceAll(HELD, '').replace(OPENING, '').replace(/(`+)(.+?)\1(?!`)/g, (_, _run: string, code: string) => `${HELD}${codes.push(code.trim()) - 1}${HELD}`);
  const drawn = held.replace(LINK, '$1').replace(PAIR, '$2').replace(PAIR, '$2').replace(CUT, '').replaceAll('`', '');
  return drawn.trim().split(/\uE000(\d+)\uE000/).map((part, i) => (i % 2 === 1 ? { text: codes[Number(part)]!, code: true } : { text: part, code: false })).filter((piece) => piece.text !== '');
}
export const plainLine = (line: string): string => plainPieces(line).map((piece) => piece.text).join('').trim();

export const SAID_MAX = 600;
// Several lines as one run of words, the marks Markdown draws with taken out; a fence and a table's rule say nothing here.
export function plainWords(text: string): string | null {
  const words: string[] = [];
  let length = 0;
  for (const raw of stripAnsi(text).split('\n')) {
    const line = raw.trim();
    if (line === '' || /^(```|~~~|[-|:\s]+$)/.test(line)) continue;
    const plain = plainLine(line);
    if (plain === '') continue;
    words.push(plain);
    length += plain.length + 1;
    if (length >= SAID_MAX) break;
  }
  return words.length === 0 ? null : words.join(' ').slice(0, SAID_MAX);
}
