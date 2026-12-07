// A web link's host, drawn beside the link on a card (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md
// P14; the composite's D8: a card "shows a link's host plainly"). The host is the URL parser's own `host`, its ASCII
// form: a name with letters outside ASCII is given in its punycode, so a look-alike reads as what it is, and a
// `user@` prefix is never taken for the host. A link the parser refuses, and any scheme but `http` and `https`, has
// none: the card draws such a link as its text.
import type { BoardLink } from './model';

export function linkHost(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.host !== '' ? parsed.host : null;
}

// The Task Board's B9 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §52, N21): a link's copy is found
// by its path, exactly. The path is what the window's click reads of a path link's or an image chip's href (the
// transcript's `pathOf`, Link.tsx): percent-decoded by `decodeURI`, the href as written where that throws, and a line
// suffix (`#L42`, `:42`, with a range or a column) taken off once. Nothing is normalized: `alias/../report.md` and
// `report.md` name different files where `alias` is a link, and the writer, which follows links, may hold a copy of each.
// A plain destination comes through the card's own conversions unchanged (N2), so the record's `path`, the link's path as
// the writer read it, is what this gives for the same link.

// The window's line suffix (Link.tsx's LINE, @shared/files/named's)
const LINE = /(?:#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?|:(\d+)(?::\d+)?(?:-\d+(?::\d+)?)?)$/;
const CHIP = /^maws-(?:path|image):/;

/** The path a path link's or an image chip's href names (with its chip scheme or without), as the window's click reads it. */
export function linkedPath(href: string): string {
  const written = href.replace(CHIP, '');
  let path = written;
  try {
    path = decodeURI(written);
  } catch {
    // an undecodable href is used as written
  }
  const line = LINE.exec(path);
  return line === null ? path : path.slice(0, line.index);
}

/** N21: the record whose `path` is `path`, character for character; null where none is. */
export function linkOf(path: string, links: readonly BoardLink[]): BoardLink | null {
  return links.find((link) => link.path === path) ?? null;
}
