// A preview's one line (`preview.ts`) as words: the marks Markdown draws with are taken out where a line is shown as plain
// text, on a card or under a session's name. Only what a message tool's or an assistant's line commonly holds is read:
// a heading's, list's or quote's opening mark, emphasis, inline code and links, one cut short by the line's bound included.
// What stands inside inline code keeps its own characters.
const OPENING = /^(?:#{1,6}\s+|>\s?|[-*+]\s+|\d{1,3}[.)]\s+)+/;
const LINK = /!?\[([^\]]*)\]\([^)\s]*(?:\s+"[^"]*")?(?:\)|$)/g;
const PAIR = /(\*\*\*|\*\*|~~|\*)(?=\S)(.*?\S)\1/g;
const CUT = /\*\*(?=\S)(?!.*\*\*)/; // an opening whose end the bound cut off

const HELD = '\u0000';

export function plainLine(line: string): string {
  const codes: string[] = [];
  const held = line.replaceAll(HELD, '').replace(OPENING, '').replace(/(`+)(.+?)\1(?!`)/g, (_, _run: string, code: string) => `${HELD}${codes.push(code.trim()) - 1}${HELD}`);
  const drawn = held.replace(LINK, '$1').replace(PAIR, '$2').replace(PAIR, '$2').replace(CUT, '').replaceAll('`', '');
  return drawn.replace(/\u0000(\d+)\u0000/g, (_, index: string) => codes[Number(index)]!).trim();
}
