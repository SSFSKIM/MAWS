// The rule of a file the transcript names (UX wave U6c, docs/doperpowers/plans/2026-11-12-ux-wave-U6c-linked-file.md,
// Interfaces §A). On this Mac a file outside a session's folders opens read-only when that session's transcript writes
// its path whole, in a form the window makes a file click from ("The click sources"): the destination of an inline
// Markdown link or image (the link form; an image's chip opens its source as a link's does), the whole value of a read's
// or an edit's chip (the value form), or the path of an anchored comment's tag (the anchor form). Each form's string is
// read as the click reads it and compared with the asked path whole, byte for byte. Pure, and shared: the daemon's search (`src/services/files/named.ts`) and the window's
// test (`src/renderer/src/tools/code/named-links.test.tsx`, which holds the window's readers to these copies) read the
// same functions. A bare mention, a path inside a longer name and a path after a scheme name nothing, but for one form
// (UX wave U6b-4b, docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, R1): an inline link's destination that is
// a `file:` URL with an empty host (`file:///work/x.md`) or `localhost` names exactly what its rest names written scheme-less, read by
// the reader the window shares (`./file-url.ts`). A `file:` URL with a host, without `//`, as an autolink or as a
// reference's destination names nothing.
// UX wave U6b-4c (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4c-markdown-links.md, Interfaces §A) reads two more
// sources with the same forms, for the daemon's follow of one link: the text of a Markdown file the session may read,
// whose inline links (`fileLinkSteps`) are each resolved against the file's own folder as the window's `MarkdownView`
// resolves a chip (`resolveRelative`, one copy for both sides); and the transcript of one of the session's subagents,
// read record by record as the session's own (`agentRowClaimSteps`), where only an `assistant` record counts.
import { relayedOfRow } from '../owner/relayed';
import { ANCHOR_TAG_OPENING, commentsMessageBeforeLastPass, readAnchoredMessage } from '../anchor/message';
import { neutralisePastedTags } from '../composer/pasted-framing';
import { framePasted } from '../composer/pasted-content';
import { readArrivals } from '../engine/arrival';
import { CLAIMED_FOR_SAVES } from '../engine/composed-forms';
import { GRANT_TEST_WORK_PER_CHAR, neutraliseGrant } from '../engine/grant';
import { fileUrlRest } from './file-url';

// `.`, `..` and repeated separators collapsed without touching the disk (ruled 2026-09-29, O1): a receipt's path comes
// from the model's input and may carry `..`, which `files.*` refuses as not normal; the boundary then judges the
// normalised path as any other. A relative path stays relative (and is refused by the service as such).
export function normalizeLexically(path: string): string {
  const absolute = path.startsWith('/');
  const out: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop();
      else if (!absolute) out.push('..');
      continue;
    }
    out.push(segment);
  }
  const joined = out.join('/');
  return absolute ? `/${joined}` : joined || '.';
}

/** `path` when it begins with `/` or names the home (`~`, `~/…`), or when `base` is not an absolute path; else `base`, `/` and `path`, lexically normal. Reads no disk. Moved here from tools/code/open-file.ts (U6b-4b), which exports it on. */
export function resolveRelative(base: string | null, path: string): string {
  return path.startsWith('/') || namesHome(path) || base === null || !base.startsWith('/') ? path : normalizeLexically(`${base}/${path}`);
}

// `~` and `~/…`, as a destination begins, name the home of the machine whose daemon reads the file, which only that
// machine's holder knows: the window expands them with the home its roster says for the session's machine
// (tools/code/open-file.ts), the daemon with its own (`rowClaimSteps`' `home`, and the follow), so a session of another
// machine uses that machine's home. Every home is the realpath of the account's (`machineHome`, and the follow's own).
const namesHome = (path: string): boolean => path === '~' || path.startsWith('~/');

/** `~` and `~/…` under `home`; any other path, or every path when no home is known, as it is. */
export function expandTilde(path: string, home: string | null): string {
  return home === null || !namesHome(path) ? path : `${home}${path.slice(1)}`;
}

/**
 * The path a click on `path` (a destination decoded, its line suffix off) asks for, in the one order the window, the rule
 * and the follow share: `~` and `~/…` expanded under `home` (as written while no home is known), any other path resolved
 * against `base`, then lexically normal. A path that only becomes `~/…` by its `.` and `..` (`./~/x`) names a folder called
 * `~`, never the home: left relative, it keeps a leading `./` that says so.
 */
export function clickTarget(path: string, base: string | null, home: string | null): string {
  if (namesHome(path)) return home === null ? path : normalizeLexically(expandTilde(path, home));
  const resolved = normalizeLexically(resolveRelative(base, path));
  return namesHome(resolved) ? `./${resolved}` : resolved;
}

/**
 * Whether a link's path (`linkPaths`' or a `fileLinkSteps` step's `path`, which leave a `~` destination as written) names
 * `path` (absolute, lexically normal) on the machine whose home is `home` (its realpath, `machineHome`; null: none known):
 * the one compare of a link with a path asked for, so `~/x` and its expansion name the same file for every reader.
 */
export function linkNamesPath(linked: string, path: string, home: string | null): boolean {
  return linked === path || (home !== null && namesHome(linked) && clickTarget(linked, null, home) === path);
}

// How a link writes `path` (absolute, lexically normal) under `home`, `~` and `~/…`; null where it is not under it.
function homeSpelling(path: string, home: string | null): string | null {
  if (home === null) return null;
  if (path === home) return '~';
  const prefix = home.endsWith('/') ? home : `${home}/`;
  return path.startsWith(prefix) ? `~/${path.slice(prefix.length)}` : null;
}

const asciiAlphanumeric = (code: number) => (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
const URI_SAFE = /[!#$&-;=?-Z_a-z~]/;

// remark's `href`: `normalizeUri` of micromark-util-sanitize-uri 2.0.1 (mdast-util-to-hast's link handler), mirrored
// line for line. A correct-looking escape (`%` and two ASCII alphanumerics) is kept, every other character outside the
// safe set is UTF-8 percent-encoded, and a lone surrogate becomes U+FFFD.
export function hrefOf(destination: string): string {
  const result: string[] = [];
  let index = -1;
  let start = 0;
  let skip = 0;
  while (++index < destination.length) {
    const code = destination.charCodeAt(index);
    let replace = '';
    if (code === 37 && asciiAlphanumeric(destination.charCodeAt(index + 1)) && asciiAlphanumeric(destination.charCodeAt(index + 2))) skip = 2;
    else if (code < 128) {
      if (!URI_SAFE.test(String.fromCharCode(code))) replace = String.fromCharCode(code);
    } else if (code > 55_295 && code < 57_344) {
      const next = destination.charCodeAt(index + 1);
      if (code < 56_320 && next > 56_319 && next < 57_344) {
        replace = String.fromCharCode(code, next);
        skip = 1;
      } else replace = '�';
    } else replace = String.fromCharCode(code);
    if (replace) {
      result.push(destination.slice(start, index), encodeURIComponent(replace));
      start = index + skip + 1;
    }
    if (skip) {
      index += skip;
      skip = 0;
    }
  }
  return result.join('') + destination.slice(start);
}

const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;
const BACKSLASH_ESCAPE = /\\([!-/:-@[-`{-~])/g;
const CHARACTER_REFERENCE = /&(?:#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);/;
const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/; // the window's `SCHEME` (markdown/sanitize.ts)
const PERCENT_ESCAPE = /%([0-9a-fA-F]{2})/g;
const LINE = /(?:#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?|:(\d+)(?::\d+)?(?:-\d+(?::\d+)?)?)$/; // the click's line suffix (markdown/Link.tsx)
const CHIP_SCHEME = 'maws-path:'; // the window's path chip (markdown/sanitize.ts, `remarkTranscriptSources`)

// The path a link with this destination asks for (click source 1): Markdown's backslash escapes resolved, a `file:` URL
// naming this machine read as its rest (`fileUrlRest`, U6b-4b), remark's href, `decodeURI`, the line suffix off once, `.`
// and `..` collapsed. Null for a destination that is no path chip (any other scheme in front, or empty) or that this
// reading does not recognise: a character reference (tested on the whole destination), a letter or digit written as `%XX`
// (which is what lets the search pass a line over by its bytes, `needlesOf`), or an href `decodeURI` cannot read.
// Step 7 (Decision Log 12): the window parses `maws-path:<href>` as a URL before the click reads it (rehype-harden's
// `transformUrl`), so the destination is named only when the same reading of that serialisation gives the same path.
// The parser can only take a name away: where it reads a host, a port, a user or a query or fragment boundary into the
// href, the click asks for another path than the transcript wrote, and the answer is null.
export function clickPath(destination: string): string | null {
  if (destination === '' || CHARACTER_REFERENCE.test(destination)) return null;
  const written = destination.replace(BACKSLASH_ESCAPE, '$1');
  const url = fileUrlRest(written) ?? written;
  if (SCHEME.test(url)) return null;
  const href = hrefOf(url);
  const path = pathOfHref(href);
  if (path === null) return null;
  let parsed: string;
  try {
    parsed = new URL(`${CHIP_SCHEME}${href}`).href.slice(CHIP_SCHEME.length);
  } catch {
    return null;
  }
  return pathOfHref(parsed) === path ? path : null;
}

// Steps 3 to 6 of §A on an href.
function pathOfHref(href: string): string | null {
  for (const [, hex] of href.matchAll(PERCENT_ESCAPE)) if (asciiAlphanumeric(parseInt(hex, 16))) return null;
  let decoded: string;
  try {
    decoded = decodeURI(href);
  } catch {
    return null;
  }
  const line = LINE.exec(decoded);
  return clickTarget(line ? decoded.slice(0, line.index) : decoded, null, null);
}

// A link's destination and title cannot run longer than this past its `(` (a path is at most 1,024 bytes on macOS, three
// times that percent-encoded): a longer one is not recognised, so each link costs a bounded scan of a hostile text.
const LINK_TAIL_MAX = 16 * 1024;
const PAREN_DEPTH_MAX = 32; // micromark's linkResourceDestinationBalanceMax
const LABEL_MAX = 999; // a reference label's length at most (CommonMark)
export const SCAN_STEP_CHARS = 64 * 1024; // the meter's work between two pauses of the scan

// The scan's work is bounded by construction (Decision Log 24). One meter per text: every loop of the block pass and the
// inline pass that advances over the text, its helpers' included, charges what it visits. The scan pauses (yields PAUSE,
// on which the daemon gives the event loop back) each time the meter has advanced SCAN_STEP_CHARS, and a text whose work
// would pass WORK_PER_CHAR times its length (with WORK_FLOOR more) names nothing more. Each helper call is bounded by a
// cap of its own, so the work between two pauses is at most STRETCH_MAX, whatever the text; what passes a cap is refused,
// as everything this rule cannot tell is.
export const WORK_PER_CHAR = 64;
export const WORK_FLOOR = 4096;
export const STRETCH_MAX = 16 * SCAN_STEP_CHARS;
export const PAUSE = Symbol('the scan pauses');
const LINE_TEST_MAX = 16 * 1024; // a block-level test reads at most this much of one line; one it cannot decide by then refuses the text
const BLOCK_MARKERS_MAX = 32; // container markers (`>`, a list item's, a footnote's) on one line at most
const OPENERS_MAX = 1024; // brackets open in one context at most

interface Meter {
  work: number;
  budget: number;
  pause: number; // the work at which the scan next pauses
}
// A text refused from where the scan stands: past its budget, or past a cap. Nothing more of it is named.
class ScanRefused extends Error {}
const meterFor = (text: string): Meter => ({ work: 0, budget: WORK_PER_CHAR * text.length + WORK_FLOOR, pause: SCAN_STEP_CHARS });
function charge(m: Meter, n: number): void {
  if (m.work + n > m.budget) throw new ScanRefused();
  m.work += n;
}
// Used as `if (m.work >= m.pause) yield pauseAt(m);` at the head of every loop of the two passes.
function pauseAt(m: Meter): typeof PAUSE {
  m.pause = m.work + SCAN_STEP_CHARS;
  return PAUSE;
}
// A cap passed: the work spent reaching it is counted (past the budget too), and the text is refused from here.
function refuseAfter(m: Meter, spent: number): never {
  m.work += spent;
  throw new ScanRefused();
}
// The end of a line-level test that read up to `limit`: when that was the cap and not the line's end, it could not decide.
function decided(i: number, limit: number, end: number): void {
  if (i >= limit && limit < end) throw new ScanRefused();
}
const lineLimit = (at: number, end: number) => Math.min(end, at + LINE_TEST_MAX);

const isSpaceOrTab = (code: number) => code === 32 || code === 9;
const isLineEnding = (code: number) => code === 10 || code === 13;
const isControl = (code: number) => code < 32 || code === 127;
const isDigit = (code: number) => code >= 48 && code <= 57;
const escapes = (text: string, at: number, limit: number) => text.charCodeAt(at) === 92 && at + 1 < limit && ASCII_PUNCTUATION.test(text[at + 1]!);

const LINE_ENDING = /[\n\r]/;
// The end of the line that starts at `start` (its line feed, or the text's end), found a pause's worth at a time. A
// carriage return not followed by a line feed refuses the text (UX wave U6b-4b, R1): the window's parser ends a line
// there, and this pass, which ends one at a line feed alone, would read a fence the window sees as prose. One search per
// stretch finds either character, so the meter's charge is the search's whole visit (M1's review, finding 2); a return
// at the stretch's end is checked against the character after it.
function* lineEndFrom(text: string, start: number, m: Meter): Generator<typeof PAUSE, number, void> {
  for (let at = start; ; ) {
    const limit = Math.min(text.length, at + SCAN_STEP_CHARS);
    const found = LINE_ENDING.exec(text.slice(at, limit))?.index ?? -1;
    charge(m, (found < 0 ? limit - at : found) + 2); // what was searched, and the character after a return
    if (found >= 0) {
      const ending = at + found;
      if (text.charCodeAt(ending) === 10) return ending;
      if (text.charCodeAt(ending + 1) !== 10) throw new ScanRefused(); // a return alone
      return ending + 1;
    }
    if (limit >= text.length) return text.length;
    at = limit;
    if (m.work >= m.pause) yield pauseAt(m);
  }
}
// From `at`, spaces, tabs and carriage returns up to `end`: the index after them.
function skipBlank(text: string, at: number, end: number, m: Meter): number {
  let i = at;
  while (i < end && (isSpaceOrTab(text.charCodeAt(i)) || text.charCodeAt(i) === 13)) i += 1;
  charge(m, i - at + 1);
  return i;
}
// Whether a line holds only spaces, tabs and carriage returns from `at` to its end.
function blankFrom(text: string, at: number, end: number, m: Meter): boolean {
  const limit = lineLimit(at, end);
  const i = skipBlank(text, at, limit, m);
  decided(i, limit, end);
  return i >= end;
}

// From `at`, spaces or tabs and at most one line ending, after which a continuation line's container prefix (a quote's
// `>` markers and indentation, which Markdown strips) is passed over too: the index after them, or -1 at a second line
// ending. A context holds no blank line, so this never crosses one. `end` is a bound of its caller's.
function skipWhitespace(text: string, at: number, end: number, m: Meter): number {
  let i = at;
  while (i < end && isSpaceOrTab(text.charCodeAt(i))) i += 1;
  if (i < end && isLineEnding(text.charCodeAt(i))) {
    i += text.charCodeAt(i) === 13 && text.charCodeAt(i + 1) === 10 ? 2 : 1;
    while (i < end && (isSpaceOrTab(text.charCodeAt(i)) || text.charCodeAt(i) === 62)) i += 1;
    charge(m, i - at + 1);
    if (i < end && isLineEnding(text.charCodeAt(i))) return -1;
    return i;
  }
  charge(m, i - at + 1);
  return i;
}

// A scan that reached `LINK_TAIL_MAX` before it could tell: whether a resource or a definition stands there, and where
// it ends, is not known, so nothing more of its context is read as a link.
const UNKNOWN = Symbol('past the bound');
type Scan<T> = T | null | typeof UNKNOWN;
const pastBound = (end: number, limit: number): null | typeof UNKNOWN => (limit < end ? UNKNOWN : null);

// A destination at `at`: `<…>` with no line ending and no unescaped `<` or `>` inside, or a run with no space and no
// control character whose unescaped parentheses balance (the context's end also ends a run). `next` is the index after.
function destinationAt(text: string, at: number, limit: number, end: number, m: Meter): Scan<{ destination: string; next: number }> {
  let i = at;
  if (text.charCodeAt(i) === 60) {
    for (i += 1; i < limit; i += 1) {
      const code = text.charCodeAt(i);
      if (escapes(text, i, limit)) i += 1;
      else if (code === 62) break;
      else if (code === 60 || isLineEnding(code)) {
        charge(m, i - at + 1);
        return null;
      }
    }
    charge(m, i - at + 1);
    return i >= limit ? pastBound(end, limit) : { destination: text.slice(at + 1, i), next: i + 1 };
  }
  let depth = 0;
  for (; i < limit; i += 1) {
    const code = text.charCodeAt(i);
    if (escapes(text, i, limit)) i += 1;
    else if (code === 40) {
      if (++depth > PAREN_DEPTH_MAX) {
        charge(m, i - at + 1);
        return null;
      }
    } else if (code === 41) {
      if (depth === 0) break;
      depth -= 1;
    } else if (code === 32 || isControl(code)) break;
  }
  charge(m, i - at + 1);
  if (i >= limit && limit < end) return UNKNOWN;
  return depth === 0 && i > at ? { destination: text.slice(at, i), next: i } : null;
}

// A title at `at` (its opening marker): `"…"`, `'…'` or `(…)`. The index after it.
function titleAt(text: string, at: number, limit: number, end: number, m: Meter): Scan<number> {
  const marker = text.charCodeAt(at);
  const close = marker === 40 ? 41 : marker;
  let i = at + 1;
  for (; i < limit; i += 1) {
    const code = text.charCodeAt(i);
    if (escapes(text, i, limit)) i += 1;
    else if (code === close) break;
    else if (marker === 40 && code === 40) {
      charge(m, i - at + 1);
      return null;
    }
  }
  charge(m, i - at + 1);
  return i >= limit ? pastBound(end, limit) : i + 1;
}
const isTitleMarker = (code: number) => code === 34 || code === 39 || code === 40;

// After the `(` of `](` at `open`: the inline resource its `)` closes, that is its destination and the index of the `)`.
function resourceAt(text: string, open: number, end: number, m: Meter): Scan<{ destination: string; end: number }> {
  const limit = Math.min(end, open + LINK_TAIL_MAX);
  let i = skipWhitespace(text, open, limit, m);
  if (i < 0) return null;
  if (i >= limit) return pastBound(end, limit);
  let destination = ''; // an empty destination: `[r]()`, a link to nothing
  if (text.charCodeAt(i) !== 41) {
    const angle = text.charCodeAt(i) === 60;
    const found = destinationAt(text, i, limit, end, m);
    if (found === null || found === UNKNOWN) return found;
    destination = found.destination;
    i = found.next;
    const after = text.charCodeAt(i);
    if (angle && i < limit && !isSpaceOrTab(after) && !isLineEnding(after) && after !== 41) return null;
    // an optional title, after whitespace; then whitespace and `)`
    const beforeTitle = i;
    i = skipWhitespace(text, i, limit, m);
    if (i < 0) return null;
    if (i >= limit) return pastBound(end, limit);
    if (i > beforeTitle && isTitleMarker(text.charCodeAt(i))) {
      const title = titleAt(text, i, limit, end, m);
      if (title === null || title === UNKNOWN) return title;
      i = skipWhitespace(text, title, limit, m);
      if (i < 0) return null;
      if (i >= limit) return pastBound(end, limit);
    }
  }
  return text.charCodeAt(i) === 41 ? { destination, end: i } : null;
}

// A link label from the `[` at `at`: no unescaped bracket inside, at most LABEL_MAX characters, not only whitespace.
// The index of its `]`, or -1.
function labelEnd(text: string, at: number, end: number, m: Meter): number {
  const limit = Math.min(end, at + 1 + LABEL_MAX + 1);
  let blank = true;
  let i = at + 1;
  let close = -1;
  for (; i < limit; i += 1) {
    const code = text.charCodeAt(i);
    if (escapes(text, i, limit)) {
      i += 1;
      blank = false;
    } else if (code === 93) {
      close = blank ? -1 : i;
      break;
    } else if (code === 91) break;
    else if (!isSpaceOrTab(code) && !isLineEnding(code)) blank = false;
  }
  charge(m, i - at + 1);
  return close;
}
// A label as references match it: whitespace collapsed, case folded. Its callers pass at most LABEL_MAX characters.
function labelKey(label: string, m: Meter): string {
  charge(m, 4 * label.length + 1);
  return label.trim().replace(/\s+/g, ' ').toLowerCase().toUpperCase();
}
// The click path of a link's destination (`clickPath`), its passes over the destination charged.
function pathOf(destination: string, m: Meter): string | null {
  charge(m, 16 * destination.length + 64);
  return clickPath(destination);
}

// A reference definition at `at` (a paragraph's `[`), CommonMark's: `[label]:`, whitespace with at most one line ending,
// a destination, and either a title after whitespace or nothing, with only spaces or tabs after it to its line's end.
// Its label and the index of the line ending (or the context's end) that ends it; null when none stands there. A
// definition whose destination, title or trailing whitespace runs past the bound is taken as one to the context's end:
// nothing in it is read.
function definitionAt(text: string, at: number, end: number, m: Meter): { label: string; end: number } | null {
  if (text.charCodeAt(at + 1) === 94) return null; // `[^…]:` is a footnote's definition, whose text is Markdown
  const close = labelEnd(text, at, end, m);
  if (close < 0 || text.charCodeAt(close + 1) !== 58) return null;
  const label = text.slice(at + 1, close);
  const limit = Math.min(end, close + 2 + LINK_TAIL_MAX);
  const i = skipWhitespace(text, close + 2, limit, m);
  if (i < 0 || i >= end) return null;
  if (i >= limit) return { label, end };
  const found = destinationAt(text, i, limit, end, m);
  if (found === UNKNOWN) return { label, end };
  if (found === null) return null;
  // the line ending after `from` when only spaces or tabs stand before it, -1 when something else does
  const lineEnded = (from: number): number | typeof UNKNOWN => {
    const e = skipBlank(text, from, limit, m);
    if (e >= limit && limit < end) return UNKNOWN;
    return e >= end || text.charCodeAt(e) === 10 ? e : -1;
  };
  const t = skipWhitespace(text, found.next, limit, m);
  if (t > found.next && t < limit && isTitleMarker(text.charCodeAt(t))) {
    const title = titleAt(text, t, limit, end, m);
    if (title === UNKNOWN) return { label, end };
    if (title !== null) {
      const after = lineEnded(title);
      if (after === UNKNOWN) return { label, end };
      if (after >= 0) return { label, end: after };
    }
  }
  const plain = lineEnded(found.next);
  if (plain === UNKNOWN) return { label, end };
  return plain >= 0 ? { label, end: plain } : null;
}

// One line's container prefix, as far as it decides a block: the quote's depth (`>` markers), whether the line opens a
// container (a list item's marker, a footnote's definition), and where its content begins after the prefix, with the
// columns of indentation before it (a tab counted as four), and whether that content is a thematic break.
interface Line {
  start: number;
  end: number;
  quote: number;
  opens: boolean;
  footnote: boolean; // the line opens a footnote's definition (`[^label]:`)
  content: number; // the first character after the prefix and the indentation
  indent: number;
  thematic: boolean; // the content, indented less than four columns, is a thematic break
  // The line's first list item could not interrupt a paragraph (micromark's list start under `interrupt`): an ordered
  // marker other than `1` alone, or a `*`, a `+` or an ordered marker with nothing after it. A `-` with nothing after it
  // is not counted: under a paragraph it is a setext underline, which this pass already reads as the paragraph's end.
  weak: boolean;
  // A quote marker stands after a list item's marker on the line (`2. > x`, `- > x`): the quote's depth changes across the
  // item, which the pass does not follow (the branch review's first; the rule of "Containers the pass does not follow")
  quoteInItem: boolean;
  // Columns, where the line has no quote marker and no tab before its content (else -1): `lead`, where its first list
  // marker stands (-1 when it opens none); `column`, where the content of its innermost item begins when it opens one,
  // else where its content begins
  lead: number;
  column: number;
}

// The longest tail of a line made of one thematic-break marker (`-`, `*`, `_`) and spaces, tabs or carriage returns:
// its marker (0 when it holds none), where it starts, and how many markers it holds. Read once per line, from its end;
// a thematic break at `j` is exactly a marker at `j`, in this tail, with three or more of them from `j` on.
function tailOf(text: string, start: number, end: number, m: Meter): { marker: number; from: number; count: number } {
  let marker = 0;
  let count = 0;
  let i = end;
  for (; i > start; i -= 1) {
    if (end - i >= LINE_TEST_MAX) refuseAfter(m, end - i);
    const code = text.charCodeAt(i - 1);
    if (isSpaceOrTab(code) || code === 13) continue;
    if (code !== marker && (marker !== 0 || (code !== 45 && code !== 42 && code !== 95))) break;
    marker = code;
    count += 1;
  }
  charge(m, end - i + 1);
  return { marker, from: i, count };
}

function lineAt(text: string, start: number, end: number, m: Meter): Line {
  let i = start;
  let quote = 0;
  let opens = false;
  let footnote = false;
  let weak = false;
  let quoteInItem = false;
  let lead = -1;
  let markers = 0;
  // the thematic-break test, against the line's tail read once; the markers before `j` counted as `j` moves on
  let tail: { marker: number; from: number; count: number } | null = null;
  let seenTo = 0;
  let seen = 0;
  const breakAt = (j: number): boolean => {
    tail ??= tailOf(text, start, end, m);
    if (text.charCodeAt(j) !== tail.marker || j < tail.from) return false;
    if (seenTo < tail.from) seenTo = tail.from;
    const from = seenTo;
    for (; seenTo < j; seenTo += 1) if (text.charCodeAt(seenTo) === tail.marker) seen += 1;
    charge(m, seenTo - from + 1);
    return tail.count - seen >= 3;
  };
  for (;;) {
    let j = i;
    let columns = 0;
    while (j < end && columns < 4 && isSpaceOrTab(text.charCodeAt(j))) {
      columns += text.charCodeAt(j) === 9 ? 4 : 1;
      j += 1;
    }
    if (columns >= 4) break;
    const code = text.charCodeAt(j);
    if (code === 62) {
      if (++markers > BLOCK_MARKERS_MAX) refuseAfter(m, j - start + 16);
      quote += 1;
      if (opens) quoteInItem = true;
      i = j + 1;
      if (isSpaceOrTab(text.charCodeAt(i))) i += 1;
      continue;
    }
    let marker = -1; // the index after a list item's marker
    if (code === 43 || ((code === 45 || code === 42) && !breakAt(j))) marker = j + 1;
    else if (isDigit(code)) {
      let k = j;
      while (k < end && k - j < 9 && isDigit(text.charCodeAt(k))) k += 1;
      if (text.charCodeAt(k) === 46 || text.charCodeAt(k) === 41) marker = k + 1;
    } else if (code === 91 && text.charCodeAt(j + 1) === 94) {
      const close = labelEnd(text, j, end, m);
      if (close > 0 && text.charCodeAt(close + 1) === 58) marker = close + 2;
    }
    if (marker < 0 || (marker < end && !isSpaceOrTab(text.charCodeAt(marker)) && text.charCodeAt(marker) !== 13)) break;
    if (++markers > BLOCK_MARKERS_MAX) refuseAfter(m, marker - start + 16);
    if (!opens && code !== 91) {
      lead = j - start;
      const ordered = isDigit(code);
      weak = (ordered && (marker - j !== 2 || code !== 49)) || ((ordered || code === 42 || code === 43) && blankFrom(text, marker, end, m));
    }
    opens = true;
    if (code === 91) footnote = true;
    // one to four spaces after the marker belong to it; past four, one does, and the rest is the content's indentation
    let spaces = 0;
    while (marker + spaces < end && spaces < 5 && isSpaceOrTab(text.charCodeAt(marker + spaces))) spaces += 1;
    i = marker + (spaces >= 5 ? 1 : spaces);
  }
  charge(m, i - start + 16); // the prefix, and what its last try read past it (at most an indentation, nine digits and a marker)
  const limit = lineLimit(i, end);
  let content = i;
  let indent = 0;
  while (content < limit && isSpaceOrTab(text.charCodeAt(content))) {
    indent += text.charCodeAt(content) === 9 ? 4 : 1;
    content += 1;
  }
  charge(m, content - i + 1);
  decided(content, limit, end);
  const first = text.charCodeAt(content);
  const thematic = indent < 4 && content < end && (first === 45 || first === 42 || first === 95) && breakAt(content);
  // the columns are characters when no tab stands before the content
  let tab = false;
  for (let k = start; k < content && !tab; k += 1) tab = text.charCodeAt(k) === 9;
  charge(m, content - start + 1);
  const plain = quote === 0 && !tab;
  return { start, end, quote, opens, footnote, content, indent, thematic, weak, quoteInItem, lead: plain && opens ? lead : -1, column: plain ? (opens ? i : content) - start : -1 };
}

// After at most `max` of a quote's `>` markers at the start of a line: how many stood there, and the index after them.
function quoteMarkers(text: string, start: number, end: number, max: number, m: Meter): { count: number; at: number } {
  let at = start;
  let count = 0;
  while (count < max) {
    let j = at;
    while (j < end && j - at < 3 && text.charCodeAt(j) === 32) j += 1;
    if (text.charCodeAt(j) !== 62) break;
    count += 1;
    at = j + 1;
    if (isSpaceOrTab(text.charCodeAt(at))) at += 1;
  }
  charge(m, at - start + 4); // the markers, and the spaces the last try read past them
  return { count, at };
}
function columnsBetween(text: string, from: number, to: number, m: Meter): number {
  let columns = 0;
  for (let i = from; i < to; i += 1) columns += text.charCodeAt(i) === 9 ? 4 : 1;
  charge(m, to - from + 1);
  return columns;
}

// A fence's opening at `at`: three or more backticks (whose info has none) or tildes, or two or more dollars (math).
function fenceAt(text: string, at: number, end: number, m: Meter): { marker: number; length: number } | null {
  const marker = text.charCodeAt(at);
  if (marker !== 96 && marker !== 126 && marker !== 36) return null;
  const limit = lineLimit(at, end);
  let i = at;
  while (i < limit && text.charCodeAt(i) === marker) i += 1;
  charge(m, i - at + 1);
  decided(i, limit, end);
  const length = i - at;
  if (length < (marker === 36 ? 2 : 3)) return null;
  if (marker !== 126) {
    let j = i;
    while (j < limit && text.charCodeAt(j) !== marker) j += 1;
    charge(m, j - i + 1);
    if (j < limit) return null;
    decided(j, limit, end);
  }
  return { marker, length };
}
function closesFence(text: string, at: number, end: number, fence: { marker: number; length: number }, m: Meter): boolean {
  const limit = lineLimit(at, end);
  let i = at;
  while (i < limit && text.charCodeAt(i) === fence.marker) i += 1;
  charge(m, i - at + 1);
  decided(i, limit, end);
  return i - at >= fence.length && blankFrom(text, i, end, m);
}
function headingAt(text: string, at: number, end: number, m: Meter): number {
  let i = at;
  while (i < end && i - at < 7 && text.charCodeAt(i) === 35) i += 1;
  charge(m, i - at + 1);
  const level = i - at;
  return level >= 1 && level <= 6 && (i >= end || isSpaceOrTab(text.charCodeAt(i)) || text.charCodeAt(i) === 13) ? i : -1;
}
function isSetextUnderline(text: string, at: number, end: number, m: Meter): boolean {
  const marker = text.charCodeAt(at);
  if (marker !== 61 && marker !== 45) return false;
  const limit = lineLimit(at, end);
  let i = at;
  while (i < limit && text.charCodeAt(i) === marker) i += 1;
  charge(m, i - at + 1);
  decided(i, limit, end);
  return blankFrom(text, i, end, m);
}
// The cells of a table row, [start, end) each: split at every unescaped `|`, the row's outer pipes dropped. A row longer
// than LINE_TEST_MAX refuses the text.
function cellsOf(text: string, at: number, end: number, m: Meter): [number, number][] {
  if (end - at > LINE_TEST_MAX) throw new ScanRefused();
  charge(m, 2 * (end - at) + 1);
  const cells: [number, number][] = [];
  let start = at;
  for (let i = at; i < end; i += 1) {
    if (escapes(text, i, end)) i += 1;
    else if (text.charCodeAt(i) === 124) {
      cells.push([start, i]);
      start = i + 1;
    }
  }
  cells.push([start, end]);
  const blank = ([from, to]: [number, number]) => skipBlank(text, from, to, m) >= to;
  if (cells.length > 1 && blank(cells[0]!)) cells.shift();
  if (cells.length > 1 && blank(cells[cells.length - 1]!)) cells.pop();
  return cells;
}
// GFM's delimiter row, read in one pass (it was a regular expression whose whitespace runs overlapped): cells of
// `:?-+:?` between spaces or tabs, split by `|`, a leading and a trailing `|` optional, at least one `|` or `:` in the
// row (the tokenizer's `seen`, micromark-extension-gfm-table: `:---` alone is a delimiter row, `---` alone is not), and
// only spaces, tabs or carriage returns after its last cell.
function isDelimiterRow(text: string, at: number, end: number, m: Meter): boolean {
  const limit = lineLimit(at, end);
  let i = at;
  let seen = false; // a `|` or a `:` stands in the row
  let valid = false;
  const code = () => (i < limit ? text.charCodeAt(i) : -1);
  if (code() === 124) {
    i += 1;
    seen = true;
  }
  for (let first = true; ; first = false) {
    while (isSpaceOrTab(code())) i += 1;
    const cell = i;
    if (code() === 58) {
      i += 1;
      seen = true;
    }
    const dashes = i;
    while (code() === 45) i += 1;
    if (i === dashes) {
      // no cell: the row ended at its trailing pipe, unless this was its first cell or a colon stands alone
      if (!first && i === cell) {
        while (isSpaceOrTab(code()) || code() === 13) i += 1;
        valid = i >= end;
      }
      break;
    }
    if (code() === 58) {
      i += 1;
      seen = true;
    }
    while (isSpaceOrTab(code())) i += 1;
    if (code() === 124) {
      i += 1;
      seen = true;
      continue;
    }
    while (isSpaceOrTab(code()) || code() === 13) i += 1;
    valid = i >= end;
    break;
  }
  charge(m, i - at + 1);
  decided(i, limit, end);
  return valid && seen;
}
// A row that is one pipe alone, between spaces, tabs or a carriage return: the tokenizer takes no head of it (its
// `headRowBreak` needs more than one divider or run of data).
function onePipe(text: string, line: Line, m: Meter): boolean {
  return text.charCodeAt(line.content) === 124 && blankFrom(text, line.content + 1, line.end, m);
}
// A table's head: a row whose next line, in the same quote, is a delimiter row of as many cells, and that is not one pipe
// alone. How many cells the head has, or 0 when the row is no head. `anyIndent`: the delimiter row at any indentation, as
// a list item's lines are measured from the line's start and not from the item's content (a candidate the pass does not
// place, the branch review's third).
function tableHeadCells(text: string, line: Line, below: Line, m: Meter, anyIndent = false): number {
  if (below.quote !== line.quote || below.opens || (below.indent >= 4 && !anyIndent) || onePipe(text, line, m) || !isDelimiterRow(text, below.content, below.end, m)) return 0;
  const cells = cellsOf(text, line.content, line.end, m).length;
  return cellsOf(text, below.content, below.end, m).length === cells ? cells : 0;
}

// Where inline links can stand: a paragraph after its leading reference definitions, a heading's text, a table's cell.
interface Context {
  start: number;
  end: number;
}

// The block pass: the text's contexts, in order, and the labels of the reference definitions it holds. A code fence
// (backticks, tildes, or math's dollars), an indented code block, a thematic break or a heading's underline holds no
// link; a blank line, or a line of a quote's markers alone, ends a paragraph; a list item or a deeper quote starts a new
// one; a line that only continues a paragraph (a lazy one too) stays in it. Raw HTML is no block here, as in the window
// (its parser has HTML switched off). Where the pass cannot tell (a list item's own indentation, an ordered item that
// cannot interrupt a paragraph, a table under a paragraph, a table in a list item), it takes the side that reads fewer
// links. Containers the pass does not follow (UX wave U6b-4b, the branch review; ux-wave's ruling: the scanner is not
// brought nearer to GFM case by case, board ticket 776 is the structural fix): where a line meets one, a quote marker
// after a list marker, a table candidate in a list item (its delimiter row at any indentation) or under a deeper quote's
// paragraph, or an indented line that opens a deeper quote under a paragraph, nothing is read from the paragraph that
// line meets or opens to the next blank line (`doubtful`), and a fence such a line could open refuses the text. Such a
// discard never resets what the window's parse keeps (fix wave 2): only a blank line ends `doubtful`, or a block start read
// from a line's own prefix with no marker stripped that might not interrupt; and where any line was not read, a text that
// holds `]:` (a reference definition may be among the lines not read) names nothing (fix wave 3).
// A refusal here (a cap, the budget) refuses the whole text: its definitions, which every context reads, are not all
// known.
function* blocksOf(text: string, contexts: Context[], defined: Set<string>, m: Meter): Generator<typeof PAUSE, void, void> {
  let fence: { marker: number; length: number; quote: number; column: number } | null = null;
  // `column`: its first line's (`Line.column`); `opened`: whether that line opened the item that holds the paragraph
  let paragraph: { lines: number[]; quote: number; end: number; dropped: boolean; column: number; opened: boolean } | null = null;
  // `cells`: the head's, as many as the window draws in a row. `dropped`: a table in a container, of which nothing is read
  let table: { quote: number; cells: number; dropped: boolean } | null = null;
  // Whether a list item may be open (UX wave U6b-4b, the review's finding 1). The pass does not follow a list item's
  // extent, so this is the side that reads fewer links: set by a line that opens one, and cleared only by a line that
  // stands at the very start of its line (no quote marker, no indentation) after a blank one, which no list item holds.
  let listOpen = false;
  // Set where the pass cannot tell whether a paragraph goes on (a list item that could not interrupt one, inside a list
  // item; a container the pass does not follow): every paragraph and table is dropped until a blank line or a block start
  // ends what the window may read as one
  let doubtful = false;
  // Whether `doubtful` was ever set, so some line was not read: see the guard at the pass's end (fix wave 3)
  let discarded = false;
  const doubt = () => {
    doubtful = true;
    discarded = true;
  };
  // A footnote's definition, from its line to a line indented less than four columns after a blank one: the window
  // draws it only where a call names it, so nothing in it is read as a link.
  let footnote = false;
  let afterBlank = false;
  let ahead: Line | null = null; // the next line, when the table test has read it
  function* lineFrom(start: number): Generator<typeof PAUSE, Line, void> {
    const end = yield* lineEndFrom(text, start, m);
    return lineAt(text, start, end, m);
  }
  function* closeParagraph(): Generator<typeof PAUSE, void, void> {
    if (paragraph === null) return;
    const { lines, end, dropped } = paragraph;
    paragraph = null;
    let at = lines[0]!;
    let k = 0;
    for (;;) {
      if (m.work >= m.pause) yield pauseAt(m);
      const definition = text.charCodeAt(at) === 91 ? definitionAt(text, at, end, m) : null;
      if (definition === null) break;
      defined.add(labelKey(definition.label, m));
      if (definition.end >= end) return; // to the context's end
      const from = k;
      while (k < lines.length && lines[k]! <= definition.end) k += 1;
      charge(m, k - from + 1);
      if (k >= lines.length) return;
      at = lines[k]!;
    }
    if (!dropped) contexts.push({ start: at, end });
  }
  // A table's row: a context for each of its first `cells` cells and for no other. The window draws as many cells as the
  // head has (mdast-util-to-hast's `tableRow` renders `align.length` of them), so a link in a cell past them is never
  // drawn, and names nothing (UX wave U6b-4b, R1).
  const row = (line: Line, cells: number, dropped: boolean) => {
    if (!footnote && !dropped) for (const [start, end] of cellsOf(text, line.content, line.end, m).slice(0, cells)) contexts.push({ start, end });
  };
  // A leading byte order mark is passed over, as the window's parser drops it (micromark's `preprocess`)
  for (let start = text.charCodeAt(0) === 0xfeff ? 1 : 0; start < text.length; ) {
    if (m.work >= m.pause) yield pauseAt(m);
    const line: Line = ahead !== null && ahead.start === start ? ahead : yield* lineFrom(start);
    ahead = null;
    const next: number = line.end + 1;
    const blank = blankFrom(text, line.content, line.end, m);
    if (line.footnote) footnote = true;
    else if (footnote && !blank && afterBlank && line.indent < 4) footnote = false;
    const listWasOpen = listOpen; // before this line, which may open one
    if (line.opens) listOpen = true;
    else if (listOpen && !blank && afterBlank && fence === null && line.content === line.start) listOpen = false;
    afterBlank = blank;
    if (fence !== null) {
      // Inside a fence a line is read for the fence's own quote markers and nothing else (a list marker there is code).
      // A quote that ends closes the fence. A closing fence stands at the opening's column, up to three more: one less
      // indented, in a list item, closes the item and opens a fence of its own, which this reads as the same code.
      const quoted = quoteMarkers(text, start, line.end, fence.quote, m);
      if (quoted.count < fence.quote) fence = null;
      else {
        const limit = lineLimit(quoted.at, line.end);
        let content = quoted.at;
        let indent = 0;
        while (content < limit && isSpaceOrTab(text.charCodeAt(content))) {
          indent += text.charCodeAt(content) === 9 ? 4 : 1;
          content += 1;
        }
        charge(m, content - quoted.at + 1);
        decided(content, limit, line.end);
        if (indent >= fence.column && indent <= fence.column + 3 && closesFence(text, content, line.end, fence, m)) fence = null;
        start = next;
        continue;
      }
    }
    // A list item that could not interrupt the open paragraph of its quote (the review's finding 1, its neighbour). Where
    // no list item may be open, the line is that paragraph's text. In a list it is text when it stands inside the item
    // that holds the paragraph (as indented as that item's content, or as the paragraph's own first line); one less
    // indented than the item whose first line the paragraph is closes that item and starts one, a sibling or another
    // list's (micromark closes the paragraph before it tries the item), and is read as any opening line. Where the pass
    // cannot place it (a quote marker, a tab, a paragraph that did not open its item and a line less indented than its
    // text), the paragraph and what follows it up to a blank line or a block start are not read.
    // M1's re-review: a line the pass cannot place is read for nothing past its marker, since in one reading all of it is
    // the paragraph's text. It joins the paragraph, now not read, and `doubtful` stays until a blank line or a line whose
    // own reading needs no such marker. A fence it may open would run past any blank line: the text is refused. While a
    // line is doubtful, no later weak line is placed either.
    // Fix wave 2 (the delta review's first): a fail-closed discard keeps what the window's parse keeps. While nothing is
    // read, a weak line starts no block of its own, also where the pass holds no paragraph for it (a table candidate it
    // did not read closed one the window may still hold): it is that paragraph's text, not read, and `doubtful` stays; a
    // fence it may open refuses the text, as below
    if (line.weak && doubtful && (paragraph === null || line.quote < paragraph.quote)) {
      if (fenceAt(text, line.content, line.end, m) !== null) throw new ScanRefused();
      if (paragraph === null) paragraph = { lines: [line.content], quote: line.quote, end: line.end, dropped: true, column: line.column, opened: line.opens };
      else {
        paragraph.dropped = true;
        paragraph.lines.push(line.content);
        paragraph.end = line.end;
      }
      afterBlank = false;
      start = next;
      continue;
    }
    if (line.weak && paragraph !== null && line.quote >= paragraph.quote) {
      // a weak line over a delimiter row may be a table's head to the window, read from the line's first character: the
      // pass does not place it either
      if (m.work >= m.pause) yield pauseAt(m);
      ahead = next < text.length ? yield* lineFrom(next) : null;
      const overDelimiter = ahead !== null && ahead.quote === line.quote && !ahead.opens && ahead.indent < 4 && isDelimiterRow(text, ahead.content, ahead.end, m);
      // a quote after the line's marker is not the paragraph's quote continued: the pass does not place it (the review's first)
      const known = !doubtful && !overDelimiter && !line.quoteInItem && line.quote === paragraph.quote && (!listWasOpen || (paragraph.column >= 0 && line.lead >= 0));
      const inside = known && (!listWasOpen || line.lead >= paragraph.column);
      if (!inside && (!known || !paragraph.opened)) {
        if (fenceAt(text, line.content, line.end, m) !== null) throw new ScanRefused();
        paragraph.dropped = true;
        doubt();
      }
      if (inside || doubtful) {
        if (inside && !listWasOpen) listOpen = false; // no list item: the line is the paragraph's text
        paragraph.lines.push(line.content);
        paragraph.end = line.end;
        afterBlank = false;
        start = next;
        continue;
      }
    }
    if (blank) {
      yield* closeParagraph();
      table = null;
      if (!line.weak) doubtful = false;
      start = next;
      continue;
    }
    const opened = line.indent < 4 ? fenceAt(text, line.content, line.end, m) : null;
    const heading = line.indent < 4 ? headingAt(text, line.content, line.end, m) : -1;
    const blockStarts = opened !== null || heading >= 0 || line.thematic;
    // A quote after a list marker: the quote's paragraph, and what the next lines continue of it, is not read (a container
    // the pass does not follow); a fence it opens may run past any blank line, and refuses the text
    if (line.quoteInItem) {
      if (opened !== null) throw new ScanRefused();
      doubt();
    }
    if (blockStarts) doubtful = false;
    // A line of another quote's depth ends the table: a shallower one is no body row (never a lazy line), and a deeper one
    // opens a quote whose paragraph the next lines may continue lazily
    if (table !== null && (line.quote !== table.quote || line.opens || blockStarts)) table = null;
    if (table !== null) {
      row(line, table.cells, table.dropped);
      start = next;
      continue;
    }
    if (line.indent >= 4) {
      if (paragraph !== null && !line.opens) {
        // A container the pass does not follow: a deeper quote under the paragraph, whose content four columns in is
        // indented code to the window (the review's fourth); or, in a list item, a head over a delimiter row, a table the
        // item's own indentation may make (the review's third)
        let unplaced = line.quote > paragraph.quote;
        if (!unplaced && listOpen) {
          if (m.work >= m.pause) yield pauseAt(m);
          ahead = next < text.length ? yield* lineFrom(next) : null;
          unplaced = ahead !== null && tableHeadCells(text, line, ahead, m, true) > 0;
        }
        if (unplaced) {
          paragraph.dropped = true;
          doubt();
        }
        paragraph.lines.push(line.content);
        paragraph.end = line.end;
      } else yield* closeParagraph(); // indented code
      start = next;
      continue;
    }
    if (opened !== null) {
      yield* closeParagraph();
      fence = { ...opened, quote: line.quote, column: columnsBetween(text, quoteMarkers(text, start, line.end, BLOCK_MARKERS_MAX, m).at, line.content, m) };
    } else if (heading >= 0) {
      yield* closeParagraph();
      if (!footnote) contexts.push({ start: heading, end: line.end });
    } else if (blockStarts || (paragraph !== null && !line.opens && isSetextUnderline(text, line.content, line.end, m))) {
      yield* closeParagraph();
    } else {
      if (m.work >= m.pause) yield pauseAt(m);
      ahead = next < text.length ? yield* lineFrom(next) : null;
      const cells = ahead !== null ? tableHeadCells(text, line, ahead, m, listOpen) : 0;
      if (ahead !== null && cells > 0) {
        // A table in a list item, or under a quote's paragraph whose next line this head would continue lazily: the window
        // reads its delimiter row as a lazy line (no table), or ends the table at a line the item does not hold, and either
        // way reads the lines round it as this pass cannot tell. Nothing of it is read, nor of the paragraph it interrupts;
        // the next blank line, block or quote ends it (the review's finding 1). The branch review's second: nor is anything
        // up to the next blank line, since the window's paragraph may run on past the table's end lazily (`doubtful`); a
        // table met where nothing is read is not read either.
        const dropped: boolean = doubtful || listOpen || (paragraph !== null && line.quote < paragraph.quote);
        if (dropped) {
          if (paragraph !== null) paragraph.dropped = true;
          doubt();
        }
        yield* closeParagraph();
        table = { quote: line.quote, cells, dropped };
        row(line, cells, dropped);
        start = ahead.end + 1; // the delimiter row holds no link
        ahead = null;
        continue;
      }
      if (paragraph === null || line.opens || line.quote > paragraph.quote) {
        yield* closeParagraph();
        paragraph = { lines: [line.content], quote: line.quote, end: line.end, dropped: footnote || doubtful, column: line.column, opened: line.opens };
      } else {
        paragraph.lines.push(line.content);
        paragraph.end = line.end;
      }
    }
    start = next;
  }
  yield* closeParagraph();
  // Fix wave 3 (the delta review's ruling): a line a discard took may have been part of a reference definition, which the
  // window registers and every context reads (a link around its label is no link). Where any line was not read and the
  // text holds `]:` anywhere, under any prefix, the text names nothing: one guard for every discard path, read in the
  // meter's stretches.
  if (discarded) {
    for (let at = 0; at < text.length; at += SCAN_STEP_CHARS) {
      if (m.work >= m.pause) yield pauseAt(m);
      const stretch = Math.min(text.length, at + SCAN_STEP_CHARS + 1); // one more, so a `]:` across two stretches is seen
      charge(m, stretch - at);
      if (text.slice(at, stretch).includes(']:')) throw new ScanRefused();
    }
  }
}

// A context's runs of backticks and of dollars, indexed in one pass from the first one met (a code span's or inline
// math's closing run is looked up, not searched for): per marker, each run's start and end in order, and per marker and
// length the starts of the runs of exactly that length.
interface Runs {
  starts: Map<number, number[]>;
  ends: Map<number, number[]>;
  byLength: Map<number, Map<number, number[]>>;
}
function* runsOf(text: string, from: number, end: number, m: Meter): Generator<typeof PAUSE, Runs, void> {
  const runs: Runs = { starts: new Map([[96, []], [36, []]]), ends: new Map([[96, []], [36, []]]), byLength: new Map([[96, new Map()], [36, new Map()]]) };
  let run = -1; // the start of the run being read
  for (let i = from; ; i += 1) {
    const code = i < end ? text.charCodeAt(i) : -1;
    if (run >= 0 && code !== text.charCodeAt(run)) {
      const marker = text.charCodeAt(run);
      runs.starts.get(marker)!.push(run);
      runs.ends.get(marker)!.push(i);
      const lengths = runs.byLength.get(marker)!;
      const list = lengths.get(i - run);
      if (list === undefined) lengths.set(i - run, [run]);
      else list.push(run);
      run = -1;
    }
    if (i >= end) break;
    if (run < 0 && (code === 96 || code === 36)) run = i;
    charge(m, 1);
    if (m.work >= m.pause) yield pauseAt(m);
  }
  return runs;
}
// The index of the first of `sorted` at or after `at` (its length when none is), by bisection.
function firstFrom(sorted: readonly number[], at: number, m: Meter): number {
  let low = 0;
  let high = sorted.length;
  let steps = 1;
  for (; low < high; steps += 1) {
    const middle = (low + high) >>> 1;
    if (sorted[middle]! < at) low = middle + 1;
    else high = middle;
  }
  charge(m, steps);
  return low;
}

// After the `<` at `at`: the index after an autolink's `>` (CommonMark's URI or email autolink), null when none stands
// there, UNKNOWN when its candidate runs past LINK_TAIL_MAX. Every character of either form is above U+0020 and not `<`
// or `>`, so the one candidate ends at the first `>`, and the pattern is run on it alone.
// eslint-disable-next-line no-control-regex -- an autolink's URI holds no control character, as CommonMark's
const AUTOLINK = /^<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\x00-\x20<>]*|[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>$/;
function autolinkEnd(text: string, at: number, end: number, m: Meter): Scan<number> {
  const limit = Math.min(end, at + LINK_TAIL_MAX);
  let i = at + 1;
  for (; i < limit; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 62 || code === 60 || code <= 32) break;
  }
  charge(m, 2 * (i - at) + 1);
  if (i >= limit) return pastBound(end, limit);
  return text.charCodeAt(i) === 62 && AUTOLINK.test(text.slice(at, i + 1)) ? i + 1 : null;
}
// GFM's literal autolinks start `http://`, `https://` or `www.` (any case).
function literalUrlAt(text: string, at: number, m: Meter): boolean {
  charge(m, 8);
  const head = text.slice(at, at + 8).toLowerCase();
  return head.startsWith('http://') || head.startsWith('https://') || head.startsWith('www.');
}
const isAlphanumeric = (code: number) => asciiAlphanumeric(code);

// The click path of every inline link or image the window draws as a chip that opens a file in `text`, in order (the
// link form; Interfaces §A). The text is read as the window's Markdown reads it, as far as a link's standing goes: by blocks first
// (`blocksOf`), then each context left to right, a code span, inline math, an autolink or a literal URL holding no
// link, and links as CommonMark pairs them (an opener closed by a link no longer opens one around it; a link inside an
// image's text is no chip). A link's or an image's resource, and a reference definition, are read once. Where the scan
// cannot tell how the window reads a span (a literal URL's extent, a resource past 16 KiB), it reads no link there:
// every path it names is one the window draws (the differential in `named-links.test.tsx` holds it), and a chip it does
// not name fails towards the refusal.
export function linkPaths(text: string): string[] {
  const out: string[] = [];
  for (const path of linkSteps(text)) if (typeof path === 'string') out.push(path);
  return out;
}

// The scan's work on `text` as its meter counts it (Decision Log 24's tests): the whole, and the most of it between two
// pauses, the start and the end counted as pauses.
export function linkWork(text: string): { work: number; longest: number } {
  const m = meterFor(text);
  let longest = 0;
  let last = 0;
  for (const step of linkSteps(text, m)) {
    if (step !== PAUSE) continue;
    longest = Math.max(longest, m.work - last);
    last = m.work;
  }
  return { work: m.work, longest: Math.max(longest, m.work - last) };
}

// What `linkPaths` reads, one bounded step at a time (the branch review's finding 2; Decision Log 24): each link met
// yields its click path, or null when it names none, and the scan yields PAUSE each time its meter has advanced
// SCAN_STEP_CHARS, so a caller can stop at the first path it wants and give the event loop back at every pause. A text
// refused (a cap, the budget) yields nothing more.
function* linkSteps(text: string, m: Meter = meterFor(text)): Generator<string | null | typeof PAUSE, void, void> {
  const contexts: Context[] = [];
  const defined = new Set<string>();
  try {
    yield* blocksOf(text, contexts, defined, m);
    for (const { start, end } of contexts) {
      // each context is a dispatch, an empty one too (a table's empty cells): charged, and a point to pause at
      charge(m, 1);
      if (m.work >= m.pause) yield pauseAt(m);
      yield* contextLinks(text, start, end, defined, m);
    }
  } catch (error) {
    if (!(error instanceof ScanRefused)) throw error;
  }
}

// UX wave U6b-4c (Interfaces §A, R3's first test): one inline link of a Markdown file, the path as the link writes it
// (`clickPath`'s answer, which the daemon resolves again against the folder it confirmed) and as the window's click asks
// for it in a file standing in the folder `base`.
export interface FileLink {
  written: string;
  path: string;
}

// The links of a Markdown file's text when the file stands in the folder `base` (absolute): every path `linkSteps` names,
// as written and resolved by `resolveRelative`, a link that names none passed over. The scan is `linkSteps`' own, one
// bounded step at a time with its pauses and its meter, and nothing is added to it.
export function* fileLinkSteps(text: string, base: string): Generator<FileLink | typeof PAUSE, void, void> {
  for (const step of linkSteps(text)) {
    if (step === PAUSE) yield PAUSE;
    else if (step !== null) yield { written: step, path: resolveRelative(base, step) };
  }
}

// Every `path` of `fileLinkSteps`, run at once (tests, the differential).
export function fileLinkTargets(text: string, base: string): string[] {
  const out: string[] = [];
  for (const step of fileLinkSteps(text, base)) if (step !== PAUSE) out.push(step.path);
  return out;
}

// The inline pass over one context. The bracket openers are a stack walked by no link: the link openers below
// `inactiveBelow` are the ones a link closed after them made inactive, and `images` counts the image openers open.
function* contextLinks(text: string, start: number, end: number, defined: ReadonlySet<string>, m: Meter): Generator<string | null | typeof PAUSE, void, void> {
  const opens: { at: number; image: boolean }[] = [];
  let inactiveBelow = 0;
  let images = 0;
  let runs: Runs | null = null;
  let url = false; // inside a literal URL, to the next whitespace or `<`: no link in it, and none around it
  const open = (at: number, image: boolean) => {
    if (opens.length >= OPENERS_MAX) throw new ScanRefused();
    opens.push({ at, image });
    if (image) images += 1;
  };
  for (let i = start; i < end; ) {
    charge(m, 1);
    if (m.work >= m.pause) yield pauseAt(m);
    const code = text.charCodeAt(i);
    if (url) {
      if (!isSpaceOrTab(code) && !isLineEnding(code) && code !== 60) {
        // GFM may end the URL before this skip does (at a non-breaking space), so a bracket, a backtick or a dollar the skip
        // passes may open what the window draws there: nothing more of the context is named
        if (code === 91 || code === 96 || code === 36) {
          yield null;
          break;
        }
        i += 1;
        continue;
      }
      url = false;
    }
    if (escapes(text, i, end)) {
      i += 2;
      continue;
    }
    if (code === 96 || code === 36) {
      // a code span, or inline math (two dollars or more): its run closed by the next run of the same length
      if (runs === null) runs = yield* runsOf(text, i, end, m);
      const k = runs.ends.get(code)![firstFrom(runs.starts.get(code)!, i + 1, m) - 1]!; // the end of the run that holds `i`
      const length = k - i; // after an escaped first marker, less than its run's
      let close = -1;
      const sameLength = code !== 36 || length >= 2 ? runs.byLength.get(code)!.get(length) : undefined;
      if (sameLength !== undefined) {
        const at = firstFrom(sameLength, k, m);
        if (at < sameLength.length) close = sameLength[at]!;
      }
      i = close >= 0 ? close + length : k;
      continue;
    }
    if (code === 60) {
      const autolink = autolinkEnd(text, i, end, m);
      if (autolink === UNKNOWN) {
        yield null; // past the bound: nothing more of this context is read
        break;
      }
      i = autolink ?? i + 1;
      continue;
    }
    if ((code === 104 || code === 72 || code === 119 || code === 87) && (i === start || !isAlphanumeric(text.charCodeAt(i - 1))) && literalUrlAt(text, i, m)) {
      // Inside an image's text the window keeps the image open across the URL and draws an image or a link there as alt
      // text; where the URL ends is this scan's guess, so where the image's text ends is not known: nothing more of the
      // context is named (the medium review's finding 2).
      if (images > 0) {
        yield null;
        break;
      }
      opens.length = 0;
      inactiveBelow = 0;
      images = 0;
      url = true;
      i += 1;
      continue;
    }
    if (code === 33 && text.charCodeAt(i + 1) === 91) {
      open(i + 1, true);
      i += 2;
      continue;
    }
    if (code === 91) {
      open(i, false);
      i += 1;
      continue;
    }
    if (code !== 93) {
      i += 1;
      continue;
    }
    const opener = opens.pop();
    if (opener === undefined) {
      i += 1; // a literal `]`
      continue;
    }
    if (opener.image) images -= 1;
    const active = opener.image || opens.length >= inactiveBelow;
    inactiveBelow = Math.min(inactiveBelow, opens.length);
    if (!active) {
      i += 1;
      continue;
    }
    if (text.charCodeAt(i + 1) === 40) {
      const resource = resourceAt(text, i + 2, end, m);
      if (resource === UNKNOWN) {
        yield null; // past the bound: nothing more of this context is read
        break;
      }
      if (resource !== null) {
        // an image's chip opens its source as a link's does (Link.tsx); inside an image's text either is alt text
        yield images > 0 ? null : pathOf(resource.destination, m);
        if (!opener.image) inactiveBelow = opens.length;
        i = resource.end + 1;
        continue;
      }
    }
    // a reference link: full (`[text][label]`), collapsed (`[text][]`) or shortcut (`[text]`), when its label is defined
    let after = i + 1;
    // a shortcut's key, unless a label follows; null when the text is too long to be a label
    let key = i - opener.at - 1 <= LABEL_MAX ? labelKey(text.slice(opener.at + 1, i), m) : null;
    if (text.charCodeAt(i + 1) === 91) {
      const close = text.charCodeAt(i + 2) === 93 ? i + 2 : labelEnd(text, i + 1, end, m);
      if (close > i + 2) key = labelKey(text.slice(i + 2, close), m);
      if (close > 0) after = close + 1;
    }
    // A text too long to read as a label is taken as a defined one whenever any label is: the window's parser matches a
    // reference's text whitespace-collapsed, at any length, and taking it as a link only names less.
    if (key === null ? defined.size > 0 : defined.has(key)) {
      yield null; // the window draws no path chip for a reference link
      if (!opener.image) inactiveBelow = opens.length;
      i = after;
      continue;
    }
    i += 1; // no link: a literal `]`, and its opener gone
  }
}

export const READ_TOOLS: ReadonlySet<string> = new Set(['Read', 'NotebookRead', 'LS']); // click source 2 (cells/ReadDetail.tsx)
export const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']); // click source 3 (cells/EditDetail.tsx)

const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);

// The value a read's or an edit's chip shows for this call's input: the window's `filePathOf` (model/cells.ts), the first
// of `file_path`, `notebook_path`, `path` that is a string, else ''. Null for a tool that draws no file chip.
export function chipPath(toolName: string, input: unknown): string | null {
  if (!READ_TOOLS.has(toolName) && !EDIT_TOOLS.has(toolName)) return null;
  const fields = record(input);
  return str(fields.file_path, str(fields.notebook_path, str(fields.path)));
}

const MCP_TOOL = /^mcp__([^_].*?)__(.+)$/; // the window's `MCP_TOOL` (model/classify.ts)
// A name longer than this is taken as no MCP tool's (the pattern backtracks over a long one; an MCP tool's name is far
// shorter), so a result waiting for an MCP call of such a name names nothing: the refusal's side.
const TOOL_NAME_MAX = 1024;
export const isMcpTool = (toolName: string): boolean => toolName.length <= TOOL_NAME_MAX && MCP_TOOL.test(toolName);

// The paths of the anchored comments' tags in `text` (click source 4), as the window parses it (`userTextOf`,
// model/user-text.ts): the one comment's, or, for a message of several comments (UX wave U5a, whose bubble draws a chip
// for each), every comment's that has a path, in the order made.
export const anchorPaths = (text: string): string[] =>
  (readAnchoredMessage(text)?.comments ?? []).flatMap(({ anchor }) => (anchor.path === undefined ? [] : [anchor.path]));

export interface PendingCall {
  toolUseId: string;
  when: 'mcp' | 'edit';
}
// `other`: a `user` row or a queued prompt whose text names the path, in text that is not the person's own (UX wave U6e,
// Decision Log 8; ticket 675: `ownTexts`): a result form already resolved, which names the path for a read and admits no
// save. The anchor form is such a text (ruling B): it names the path for a read only.
export type RowClaim = { names: true } | { names: false; pending: PendingCall[]; other?: true };

const NOTHING: RowClaim = { names: false, pending: [] };
const NAMES: RowClaim = { names: true };
const OTHER: RowClaim = { names: false, pending: [], other: true };
// UX wave U6e (Decision Log 8, amended by 22: the person's own text fails closed): a carrier of a person's message (a
// `user` row, a queued prompt) holds the person's own text only when it is positively the person's: its origin is the
// person's (`human`, what the engine writes on a typed prompt) and U3a's reader of arrivals reads no other arrival off
// its marks. A row of any other origin (a plugin's, with `asUser` or without, a peer's, a notification's, every kind that
// is no person) or of none is never the person's text, whatever the reader returns; nor is MAWS's answer or consent text
// in a person's row. Such text is the class of a tool's result. The one test, both carriers'.
const originKindOf = (row: unknown): unknown => {
  const fields = record(row);
  return record(fields.type === 'attachment' ? record(fields.attachment).origin : fields.origin).kind;
};
const personsOwn = (row: unknown): boolean => originKindOf(row) === 'human' && readArrivals(row).every((arrival) => arrival.class === 'own');
const isThePath = (value: unknown, path: string) => typeof value === 'string' && normalizeLexically(value) === path;
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

// The rule's work on one record, as steps: one per value visited (a block, a container or a string of a tool's input:
// fix round 1, item 5) and one per step of `linkSteps`, each bounded, and the answer at the end; a step that is PAUSE
// is the scan's meter (Decision Log 24). `rowClaim` runs them at once; the daemon's search gives the event loop back
// at every PAUSE and every NAMED_CLAIM_STEPS steps.
type Steps<T> = Generator<typeof PAUSE | undefined, T, void>;

// A content's texts: the content when a string, else the `text` of each block of type `text`, a step per block.
function* textsOf(content: unknown): Steps<string[]> {
  if (typeof content === 'string') return [content];
  const texts: string[] = [];
  for (const value of listOf(content)) {
    yield;
    const block = record(value);
    if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text);
  }
  return texts;
}

// Whether one of the texts links the path, as written or, under `home`, as `~/…`; it stops at the first that does.
function* linksTo(texts: readonly string[], path: string, home: string | null): Steps<boolean> {
  for (const text of texts) {
    yield;
    if (!text.includes('](')) continue;
    for (const found of linkSteps(text)) {
      if (typeof found === 'string' && linkNamesPath(found, path, home)) return true;
      yield found === PAUSE ? PAUSE : undefined;
    }
  }
  return false;
}

// Whether any string of a value, at any depth (a tool's input), links the path; walked without recursion, a step per
// value visited, containers included, and an array's items read in place.
function* anyStringLinks(value: unknown, path: string, home: string | null): Steps<boolean> {
  const stack: { items: readonly unknown[]; at: number }[] = [{ items: [value], at: 0 }];
  while (stack.length > 0) {
    const top = stack[stack.length - 1]!;
    if (top.at >= top.items.length) {
      stack.pop();
      continue;
    }
    const next = top.items[top.at++];
    yield;
    if (typeof next === 'string') {
      if (yield* linksTo([next], path, home)) return true;
    } else if (next !== null && typeof next === 'object') stack.push({ items: Array.isArray(next) ? next : Object.values(next), at: 0 });
  }
  return false;
}

// Some text of a person's message names the path, for a read: a link in any of its texts, or its anchored comment's
// tag; the window joins the text blocks this way before it reads the tag (`userTextOf`, model/user-text.ts).
function* personNames(content: unknown, path: string, home: string | null): Steps<boolean> {
  const texts = yield* textsOf(content);
  return (yield* linksTo(texts, path, home)) || (yield* anchorNames(texts.join('\n\n'), path));
}

// UX wave U6e, board ticket 675 (the write rule's line 1; the architect's ruling D, with A, B and C): which texts of a
// person's message are the person's own, the only texts that name a path for a save. Both carriers ask it, the `user`
// row and the queued prompt, after `personsOwn` has placed the row as the person's.
//
// The rule is an allowlist by position and an exclusion list by content; content assembled at run time is outside what
// the guard can see.
// - By position: at most one text is the person's, the content when it is a string, else its first text block. The
//   window's composer writes one text block, after its images and documents (composer/editor/serialize.ts); every block
//   after it is read only, whatever its kind: the engine host's attached artifact reads (engine-host/linked-reads.ts),
//   a second message the engine joined into the row, and any kind added later, with nobody touching this function.
// - By content: that text counts only when no reader of a form MAWS writes as the person's claims any part of it,
//   anywhere in the text: `CLAIMED` below, each reader sharing its one constant with its writer. A text one of them
//   claims is read only whole, the person's words beside the form included (a joined message fails closed: no reader
//   can tell where the form ends within one text).
// - Inside a text no reader claims: a paste's frame and body are read only and the typed words around them count
//   (ruling A); an anchored comment's own words count, its lead, passage and tag are read only (ruling B); a typed slash
//   command's arguments are read only (ruling C, in `CLAIMED`).
// Every site that hands content to a send, a steer or the queue as the person's message is listed, with the reader
// of its form, by the guard test/support/person-sends.test.ts, which fails on a site it does not list.
// Each reader charges its work to `work`: a constant's search one native pass over the text, the grant's test what it
// counts itself, the answer lines' match two (a line's opening, then its words). The list is shared with the grant
// reading (rule R's step 1b, src/shared/engine/composed-forms.ts), each form flagged for what it counts for.
type Work = { steps: number };
const holds = (needle: string) => (text: string, work: Work) => {
  work.steps += text.length + 1;
  return text.includes(needle);
};
const CLAIMED = CLAIMED_FOR_SAVES;

// Decision Log 24's meter on the person's own text (the closing wave's item 3). Every reader is linear by construction
// and runs as one call, charged the work it did; before a call the reading pauses when that call's bound would carry
// the work past the next pause, so a pause falls between the readers of a long text and no stretch passes STRETCH_MAX.
// The costliest call is the anchored message's read, bounded by ANCHOR_READ_WORK_PER_CHAR units a character (its passes
// over the lines, then the tags it accepts, each re-written once: Decision Log 54's count), so a text counts only up
// to the length whose read fits one stretch: OWN_TEXT_MAX_CHARS (65,536 characters, a scan step; far past what a
// person types, and a longer message still names its paths for a read; kept by ticket 733a, below). Past the
// length, or past OWN_WORK_PER_CHAR units a character in all (the readers' counts sum to 49), the text does not count:
// it fails closed. The grant's
// test reads the text after compatibility folding, which can make one character up to 18 (U+FDFA), so the bound holds
// for the folded text too, decided by one fold before any reader runs; the budget follows the longer of the two, and
// the grant's test on a counted text stays within one stretch. Ticket 733a widened the grant's test (a second reading,
// each character folded by itself in two case images): its count is at most GRANT_TEST_WORK_PER_CHAR (11) units a
// character of the longer of the text and its fold (4 on ASCII text; 11 on U+0130, which lower-casing lengthens), where
// it was 3, so the readers' counts sum to 49 where they summed to 41, and each call of the forms' list is planned for at
// the grant's bound, the costliest of them. The costliest text counted, an anchored comment at the length bound in
// U+0130, took 51.97 units a character; the budget rose from 48 to 56, about the margin it had.
// Ticket 733a's M3: the anchored message's writer now slots each anchor's fields (`nameSlot`, the grant's test on each)
// and passes the whole through `neutraliseGrant`, and is charged what it counts (the writer's meter) where it was charged
// a fixed 8 units a character. Written as one call it would be the costliest, about 24 a character counted (comments
// on a page whose selector and accessible path are U+1FB7), so one call reached 1,526,916 units at 65,536 characters,
// past STRETCH_MAX. So it runs as two calls (the architect's ruling): the assembly, the fields' tests and the joins
// (`commentsMessageBeforeLastPass`: at most 12.025 a character of the fields, U+0130's `nameSlot`, and 2 for the
// assembly), then the last pass with the compare and the search for a tag (at most 11 on U+00DF's two case images, 1
// more where it puts a joiner in, and 2). Each is planned at ANCHOR_WRITE_WORK_PER_CHAR (16) a character of the longer
// of text and fold, the read's own charge, so the length a text counts up to stays 65,536 characters. The costliest text
// counted, those comments in U+0130, takes about 64.1 units a character in all; the budget rose from 56 to 70, about the
// margin it had.
const ANCHOR_READ_WORK_PER_CHAR = 16;
const ANCHOR_WRITE_WORK_PER_CHAR = 16; // each of the write-back's two calls (charged what it counts): the assembly; the last pass, the compare and the tag search
const CLAIM_WORK_PER_CHAR = GRANT_TEST_WORK_PER_CHAR; // the costliest reader of the forms' list, the grant's test, by the longer of text and fold
export const OWN_TEXT_MAX_CHARS = STRETCH_MAX / Math.max(ANCHOR_READ_WORK_PER_CHAR, ANCHOR_WRITE_WORK_PER_CHAR);
export const OWN_WORK_PER_CHAR = 70;
const OWN_WORK_FLOOR_CHARS = 128; // the readers' constant work on a short text, in characters' worth
const PASTE_OPENING = '<pasted_content id="'; // the head of the opener `framePasted` writes (composer/pasted-content.ts)

// One reader's call, metered as above.
function* inOneCall<T>(m: Meter, bound: number, read: (work: Work) => T): Steps<T> {
  if (m.work + bound > m.pause && m.work > m.pause - SCAN_STEP_CHARS) yield pauseAt(m);
  const work = { steps: 0 };
  const value = read(work);
  charge(m, work.steps);
  if (m.work >= m.pause) yield pauseAt(m);
  return value;
}

// A part of the person's text with each paste's frame and body out (ruling A), a blank line in its place so no link
// spans it, as the engine's own parser cuts them (`PASTED_BLOCK`, up to two newlines on each side); found by a plain
// scan, each opener up to the first closer of its own id. Null when an opener is not the composer's or has no closer,
// or a tag of the form is left that is not the composer's neutralised one: such a part does not count.
function* withoutPastes(part: string, m: Meter): Steps<string | null> {
  let out = '';
  for (let from = 0; ; ) {
    const at = yield* inOneCall(m, part.length - from + 1, (work) => {
      const found = part.indexOf(PASTE_OPENING, from);
      work.steps += (found < 0 ? part.length : found) - from + 1;
      return found;
    });
    if (at < 0) {
      out += part.slice(from);
      break;
    }
    const id = part.slice(at + PASTE_OPENING.length, at + PASTE_OPENING.length + 4);
    const [opener, closer] = framePasted(id, '\u0000').split('\u0000') as [string, string]; // the writer's own frame, either side of a body
    if (!/^[0-9a-f]{4}$/.test(id) || !part.startsWith(opener, at)) return null;
    const body = at + opener.length;
    const close = yield* inOneCall(m, part.length - body + 1, (work) => {
      const found = part.indexOf(closer, body);
      work.steps += (found < 0 ? part.length : found + closer.length) - body + 1;
      return found;
    });
    if (close < 0) return null;
    let lead = at;
    while (lead > from && at - lead < 2 && part.charCodeAt(lead - 1) === 10) lead -= 1;
    let after = close + closer.length;
    for (let n = 0; n < 2 && part.charCodeAt(after) === 10; n += 1) after += 1;
    out += `${part.slice(from, lead)}\n\n`;
    from = after;
  }
  const kept = out;
  return (yield* inOneCall(m, 2 * kept.length + 1, (work) => {
    work.steps += 2 * kept.length + 1;
    return neutralisePastedTags(kept) === kept;
  })) ? kept : null;
}

/** What the reading of the person's own text found, and why it counted nothing when it was refused. */
export interface OwnRead {
  texts: string[];
  refused: 'length' | 'budget' | null;
}

function* ownTexts(content: unknown, workPerChar = OWN_WORK_PER_CHAR, seen?: { meter?: Meter }): Steps<OwnRead> {
  const none: OwnRead = { texts: [], refused: null };
  const first = yield* firstTextOf(content);
  if (first === null) return none;
  if (first.length > OWN_TEXT_MAX_CHARS) return { texts: [], refused: 'length' };
  // the bound holds for the text as the grant's test reads it, after compatibility folding (the architect's ruling):
  // one native call over at most OWN_TEXT_MAX_CHARS characters, decided before any reader runs
  const folded = first.normalize('NFKC').length;
  if (folded > OWN_TEXT_MAX_CHARS) return { texts: [], refused: 'length' };
  const n = first.length;
  const m: Meter = { work: 0, budget: workPerChar * (Math.max(n, folded) + OWN_WORK_FLOOR_CHARS), pause: SCAN_STEP_CHARS };
  if (seen) seen.meter = m;
  try {
    charge(m, n + folded + 1); // the fold
    for (const claims of CLAIMED) if (yield* inOneCall(m, CLAIM_WORK_PER_CHAR * Math.max(n, folded) + 2, (work) => claims(first, work))) return none;
    let parts = [first];
    if (yield* inOneCall(m, n + 1, (work) => holds(ANCHOR_TAG_OPENING)(first, work))) {
      // an anchored message counts only when read whole: its read comments, written back by the same writer, are the
      // text to the byte, and no comment's words hold a tag (the same anchor's message twice reads as led and writes back
      // whole, the first's tag and the second's lead then inside the comment); ruling B
      const read = yield* inOneCall(m, ANCHOR_READ_WORK_PER_CHAR * n, (work) => {
        work.steps += ANCHOR_READ_WORK_PER_CHAR * n;
        return readAnchoredMessage(first);
      });
      if (read === null || read.destination === null) return none; // a tag the reader does not take: MAWS's form
      const { comments, destination } = read;
      // ticket 733a: the writer slots each anchor's fields and neutralises the whole, charged what it does, as two calls
      // (the architect's ruling): its assembly, then its last pass. Between them the reading may pause; it answers only
      // once both have run, and no sender sees the assembly, which only this reading imports.
      const assembled = yield* inOneCall(m, ANCHOR_WRITE_WORK_PER_CHAR * Math.max(n, folded) + 1, (work) => commentsMessageBeforeLastPass(comments, destination, work));
      const whole = yield* inOneCall(m, ANCHOR_WRITE_WORK_PER_CHAR * Math.max(n, folded) + 1, (work) => {
        const written = neutraliseGrant(assembled, work);
        work.steps += 2 * (n + 1); // the compare, and the search of the comments' words for a tag
        return written === first && comments.every((comment) => !comment.text.includes(ANCHOR_TAG_OPENING));
      });
      if (!whole) return none;
      parts = comments.map((comment) => comment.text);
    }
    const texts: string[] = [];
    for (const part of parts) {
      const kept = yield* withoutPastes(part, m);
      if (kept !== null) texts.push(kept);
    }
    return { texts, refused: null };
  } catch (error) {
    if (error instanceof ScanRefused) return { texts: [], refused: 'budget' };
    throw error;
  }
}

// The reading of the person's own text with its meter's count (the closing wave's item 3; named-own.test.ts): the
// work, the most of it between two pauses (the start and the end counted as pauses) and the pauses; `workPerChar`
// lowers the budget so a test can run the refusal.
export function ownTextWork(content: unknown, workPerChar = OWN_WORK_PER_CHAR): OwnRead & { work: number; longest: number; pauses: number } {
  const seen: { meter?: Meter } = {};
  const steps = ownTexts(content, workPerChar, seen);
  let longest = 0;
  let last = 0;
  let pauses = 0;
  for (;;) {
    const step = steps.next();
    const work = seen.meter?.work ?? 0;
    if (step.done) return { ...step.value, work, longest: Math.max(longest, work - last), pauses };
    if (step.value !== PAUSE) continue;
    pauses += 1;
    longest = Math.max(longest, work - last);
    last = work;
  }
}

// The content's string, or its first text block's text; a step per block passed.
function* firstTextOf(content: unknown): Steps<string | null> {
  if (typeof content === 'string') return content;
  for (const value of listOf(content)) {
    yield;
    const block = record(value);
    if (block.type === 'text') return typeof block.text === 'string' ? block.text : null;
  }
  return null;
}

// What a person's message, in a row `personsOwn` may place, answers for the path: null when no text of it names the
// path; else NAMES when the person's own text links it, and OTHER (a read only) for any other text that names it.
function* personClaim(row: unknown, content: unknown, path: string, home: string | null): Steps<RowClaim | null> {
  if (!(yield* personNames(content, path, home))) return null;
  if (!personsOwn(row)) return OTHER;
  return (yield* linksTo((yield* ownTexts(content)).texts, path, home)) ? NAMES : OTHER;
}

// The anchor form's read of a person's message (UX wave U5a, docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md,
// Decision Log 54): the window reads it only when it holds a tag; the meter is charged for the reader's one pass over the
// text, as the link pass's loops are, and then a step and the path's compare for each comment read, at most
// MESSAGE_COMMENTS_MAX, since the reader reads no more.
function* anchorNames(text: string, path: string): Steps<boolean> {
  if (!text.includes(ANCHOR_TAG_OPENING)) return false;
  const m = meterFor(text);
  try {
    charge(m, text.length + 1);
    for (const { anchor } of readAnchoredMessage(text)?.comments ?? []) {
      yield;
      charge(m, (anchor.path?.length ?? 0) + 1);
      if (isThePath(anchor.path, path)) return true;
    }
  } catch (error) {
    if (error instanceof ScanRefused) return false;
    throw error;
  }
  return false;
}

// Whether a record names `path` (Interfaces §A, the table of `rowClaim`), or which calls a result form of it waits for.
// `home`: the home of the machine that reads the file, under which a link's `~/…` is the path (null: none known).
export function rowClaim(row: unknown, path: string, home: string | null = null): RowClaim {
  const steps = rowClaimSteps(row, path, home);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

// `rowClaim` one bounded step at a time, stopping at the first string that names the path (the branch review's
// finding 2: one row under the row bound can hold a great many links).
export function* rowClaimSteps(row: unknown, path: string, home: string | null = null): Steps<RowClaim> {
  const fields = record(row);
  switch (fields.type) {
    case 'assistant': {
      for (const value of listOf(record(fields.message).content)) {
        yield;
        const block = record(value);
        if (block.type === 'text' && (yield* linksTo([str(block.text)], path, home))) return NAMES;
        if (block.type === 'tool_use' && (isThePath(chipPath(str(block.name), block.input), path) || (yield* anyStringLinks(block.input, path, home)))) return NAMES;
      }
      return NOTHING;
    }
    case 'user': {
      if (fields.isMeta === true || fields.isCompactSummary === true) return NOTHING; // the window draws no bubble for these
      const content = record(fields.message).content;
      // UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, Decision Log 8; ticket 675):
      // the person's own text names the path; any other text names it for a read only (`personClaim`)
      const claim = yield* personClaim(row, content, path, home);
      if (claim !== null) return claim;
      const edited = isThePath(record(fields.toolUseResult).filePath, path);
      const pending: PendingCall[] = [];
      for (const value of listOf(content)) {
        yield;
        const block = record(value);
        if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue;
        if (yield* linksTo(yield* textsOf(block.content), path, home)) pending.push({ toolUseId: block.tool_use_id, when: 'mcp' });
        if (edited) pending.push({ toolUseId: block.tool_use_id, when: 'edit' });
      }
      return pending.length > 0 ? { names: false, pending } : NOTHING;
    }
    case 'attachment': {
      // a person's message the engine took into a running turn (`humanQueuedPrompt`, src/engine-host/fs/backfill.ts)
      const attachment = record(fields.attachment);
      const human = attachment.type === 'queued_command' && record(attachment.origin).kind === 'human' && attachment.commandMode === 'prompt' && attachment.isMeta !== true;
      if (!human || typeof attachment.source_uuid !== 'string' || attachment.source_uuid === '') return NOTHING;
      // U6e (the panel's finding 2; ticket 675): as the `user` row's text, the one rule of the person's own text
      return (yield* personClaim(row, attachment.prompt, path, home)) ?? NOTHING;
    }
    case 'system': {
      // a subagent's message to the person, which the to-human plugin keeps here and the window draws as the session's: it
      // names a path as another writer's text does, for a read alone
      const relayed = relayedOfRow(row);
      return relayed?.direction === 'from_child' && (yield* linksTo([relayed.text], path, home)) ? OTHER : NOTHING;
    }
    default:
      return NOTHING;
  }
}

// UX wave U6b-4c (Interfaces §A, R4's second point): a record of a subagent's transcript, read as `rowClaimSteps` reads
// one, except that only an `assistant` record names a path by a counted form. A `user` record or an attachment there is
// never the person's own text, whatever its fields say (its first `user` record is the prompt the parent wrote), so a
// counted answer from one is the result form already resolved; the guard is its own and does not rest on the engine
// leaving `origin` out of such a record.
export function* agentRowClaimSteps(row: unknown, path: string, home: string | null = null): Steps<RowClaim> {
  const claim = yield* rowClaimSteps(row, path, home);
  return claim.names && record(row).type !== 'assistant' ? OTHER : claim;
}

// The class of the call `toolUseId` names, read from its own `tool_use` block in an `assistant` record; null for any
// other record. A waiting claim becomes a name exactly when the class is the one it waits for.
export function callClass(row: unknown, toolUseId: string): 'mcp' | 'edit' | 'other' | null {
  const fields = record(row);
  if (fields.type !== 'assistant') return null;
  const block = listOf(record(fields.message).content).map(record).find((candidate) => candidate.type === 'tool_use' && candidate.id === toolUseId);
  if (!block) return null;
  const name = str(block.name);
  return isMcpTool(name) ? 'mcp' : EDIT_TOOLS.has(name) ? 'edit' : 'other';
}

// What every record that names `path` holds in its bytes as written: the runs of ASCII letters and digits three
// characters or longer, longest first; when there is none, the longest run. JSON escapes no letter or digit, Markdown's
// backslash applies to punctuation, the tag's attribute escapes are punctuation, `normalizeLexically` removes whole
// segments and joins none, and a letter or digit written as `%XX` is refused by `clickPath`; so a line that lacks one of
// them need not be parsed. Under `home` they are the runs of the path's `~/…` spelling, which a record of either holds.
export function needlesOf(path: string, home: string | null = null): string[] {
  const runs = ((homeSpelling(path, home) ?? path).match(/[A-Za-z0-9]+/g) ?? []).sort((a, b) => b.length - a.length);
  const long = runs.filter((run) => run.length >= 3);
  return long.length > 0 ? long : runs.slice(0, 1);
}
