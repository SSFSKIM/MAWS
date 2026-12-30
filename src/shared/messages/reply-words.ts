// Older pages and Macs put a time and quote before a reply. Keep reading those in signed presses and transcripts;
// a new reply carries just the person's words. The transcript reader knows it by sminos's frame (person-facts.ts).
// sminos's own lines may stand before it: a receipt's marker and the frame, where the row's reader left them
const REPLY = /^(?:\[sminos [^\n]*\]\n){0,2}Reply to your (?:message|question) of \d{4}-\d\d-\d\d \d\d:\d\d:\n> /;
export const isReplyWords = (text: string): boolean => REPLY.test(text);
/** The person's own words out of such a prompt; the text as it stands where it is none. */
export const ownWords = (text: string): string => {
  const quoted = REPLY.exec(text);
  const end = quoted === null ? -1 : text.indexOf('\n\n', quoted[0].length); // the quote is one line
  return end < 0 ? text : text.slice(end + 2);
};
