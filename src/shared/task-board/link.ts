// A web link's host, drawn beside the link on a card (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md
// P14; the composite's D8: a card "shows a link's host plainly"). The host is the URL parser's own `host`, its ASCII
// form: a name with letters outside ASCII is given in its punycode, so a look-alike reads as what it is, and a
// `user@` prefix is never taken for the host. A link the parser refuses, and any scheme but `http` and `https`, has
// none: the card draws such a link as its text.

export function linkHost(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.host !== '' ? parsed.host : null;
}
