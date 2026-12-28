// A reply to one message, as the session is given it (docs/doperpowers/specs/2026-12-24-messages-page-design.md,
// "Replying"): which message is answered, by its time and its first words, then the person's own. The first line is also
// how a transcript's reader knows such a prompt from one typed in the session, so both sides of it stand here.
import { plainLine } from '../owner/plain-line';
import { previewLine } from '../owner/preview';
import { relayedParts } from '../owner/relayed';

const QUOTE_MAX = 240;
const two = (n: number) => String(n).padStart(2, '0');

export function replyWords(said: { at: number; kind: string; text: string }, words: string): string {
  const at = new Date(said.at);
  const { from, text } = relayedParts(said.text); // the session learns from this line alone which of its subagents is answered
  const line = [from, previewLine(text, QUOTE_MAX + 1) ?? ''].join(' ').trim();
  const quote = plainLine(line.length > QUOTE_MAX ? `${line.slice(0, QUOTE_MAX)}…` : line);
  return `Reply to your ${said.kind === 'question' ? 'question' : 'message'} of ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}:\n> ${quote}\n\n${words.trim()}`;
}

// sminos's own lines may stand before it: a receipt's marker and the frame, where the row's reader left them
const REPLY = /^(?:\[sminos [^\n]*\]\n){0,2}Reply to your (?:message|question) of \d{4}-\d\d-\d\d \d\d:\d\d:\n> /;
export const isReplyWords = (text: string): boolean => REPLY.test(text);
/** The person's own words out of such a prompt; the text as it stands where it is none. */
export const ownWords = (text: string): string => {
  const quoted = REPLY.exec(text);
  const end = quoted === null ? -1 : text.indexOf('\n\n', quoted[0].length); // the quote is one line
  return end < 0 ? text : text.slice(end + 2);
};
