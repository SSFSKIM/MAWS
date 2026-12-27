// RW6: a message's words back in the plain field of the surface that sent it.
/** Before what was typed since. */
export const beforeTyped = (words: string, typed: string): string => (typed === '' ? words : `${words}\n${typed}`);
/** The field once `sent` has gone out of it: what came back before it meanwhile stays, and anything else that is there. */
export function lessSent(now: string, sent: string): string {
  if (now === sent) return '';
  return now.endsWith(`\n${sent}`) ? now.slice(0, -sent.length - 1) : now;
}
