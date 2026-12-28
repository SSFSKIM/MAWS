// The text the agent receives for an anchored comment, and its parse (X10's serialisation; E3 execution document,
// Design §2 and Interfaces "The agent-facing text"). One text block in three parts: a lead line naming what the comment
// is about in words, the comment as typed, and for a side thread a preamble paragraph; then a blank line and one
// self-closing `<maws_anchor …/>` tag carrying the anchor's fields. The parse recovers the anchor from the tag alone and
// strips the lead and the preamble only on an exact match, so the transcript draws the same row from the live prompt,
// the queued steer and the engine's JSONL, and nothing a human typed in that shape is taken for MAWS's framing.
import { AnchorSchema, type Anchor, type AnchorBox /* E4d */ } from './anchor';
import type { ArtifactKind } from '../artifacts/entity'; // P3-C
import { wrapPasted } from '../composer/pasted-framing'; // ticket 733a
import { leaveOutGrant, segmentsInPlace, takeSegment, type Range } from '../engine/composed-content'; // ticket 733a
import { nameSlot, neutraliseGrant } from '../engine/grant'; // ticket 733a

export type Destination = 'thread' | 'main';

export const SIDE_THREAD_PREAMBLE = 'You are in a side thread forked from the main conversation to handle this one comment. Address it here; the main conversation continues separately and is not waiting on you.';
// UX wave U5a (§A): a thread opened from several comments, in their last block; its own constant, a persisted text the
// reader matches exactly, as the one above
export const SIDE_THREAD_PREAMBLE_MANY = 'You are in a side thread forked from the main conversation to handle these comments. Address them here; the main conversation continues separately and is not waiting on you.';

const SCREENSHOT_SENTENCE = '. A screenshot of it is attached:';
// UX wave U6e: the reader of the person's own text (src/shared/files/named.ts) claims a text that holds the promotion's
// head or a tag's opening anywhere, so the forms keep these one copies.
export const PROMOTION_HEAD = 'This side thread continues side questions the user asked beside the main conversation. The exchange so far:';
export const ANCHOR_TAG_OPENING = '<maws_anchor';
const PROMOTION_CONTINUE = 'Continue from here.';
export const PROMOTION_ANCHOR: Anchor = { kind: 'none', label: 'Side question', locator: 'btw' }; // ticket 733a: an edit asks it of a row

// The parenthetical's parts per kind, each present only when its fields are (the schema leaves them optional; a
// producer that gives them all gets exactly Interfaces' table).
function leadParts(anchor: Anchor): string[] {
  const { path, line, pageUrl } = anchor;
  const present = (...parts: (string | false | undefined)[]): string[] => parts.filter((part): part is string => typeof part === 'string' && part !== '');
  switch (anchor.kind) {
    case 'file-line': // UX wave U5b-2 (§A): a commit's line adds its side and the commit, the old side as its first parent's
      return present(
        path !== undefined && `file ${path}`,
        line !== undefined && `line ${line}`,
        anchor.commit !== undefined && anchor.side !== undefined && `${anchor.side} side`,
        anchor.commit !== undefined && (anchor.side === 'old' ? `the first parent of commit ${anchor.commit}` : `commit ${anchor.commit}`),
      );
    case 'pr-line': {
      const where = path !== undefined && line !== undefined ? `${path} line ${line}` : path ?? (line !== undefined ? `line ${line}` : undefined);
      return present(anchor.prNumber !== undefined && `PR #${anchor.prNumber}`, where, anchor.side !== undefined && `${anchor.side} side`, pageUrl);
    }
    case 'browser-element':
      return [`element ${anchor.locator}${pageUrl !== undefined ? ` on ${pageUrl}` : ''}`];
    case 'artifact-element':
      return present(`element ${anchor.locator} in the artifact`, pageUrl);
    case 'artifact-comment': // P3-B: the passage, then the ids the agent's document tools take; P3-C: by the artifact's kind
      return present((ARTIFACT_COMMENT_LEADS[anchor.artifactKind ?? 'document'] ?? ARTIFACT_COMMENT_LEADS.document)(anchor), anchor.threadId !== undefined && `thread ${anchor.threadId}`);
    case 'none':
      return [];
  }
}

// P3-C start (docs/doperpowers/plans/2026-10-12-p3-c-presentations.md, M7 fix wave 1; Decision Log 33, 35, 36): what an
// artifact comment is on, by the commented artifact's kind (`artifactKind`; absent, a document's, as before). B's
// document entry is its wording to the byte; a deck's names the element and the presentation, no slide number (the
// lead is a function of the anchor alone and the anchor carries none: the architect's ruling, Decision Log 36). A kind
// with no entry reads as a document's.
type CommentLead = (anchor: Anchor) => string;
const ARTIFACT_COMMENT_LEADS: { document: CommentLead } & Partial<Record<ArtifactKind, CommentLead>> = {
  document: (anchor) => `passage "${anchor.locator}"${anchor.artifactId !== undefined ? ` in document ${anchor.artifactId}` : ''}`,
  presentation: (anchor) => `element "${anchor.locator}"${anchor.artifactId !== undefined ? ` in presentation ${anchor.artifactId}` : ''}`,
  // P3-E (E2 M4; E's Decision Log 28 (5)): prose and chart blocks alike; a block's locator is `<view>: <caption or dataset id>`
  dashboard: (anchor) => `content "${anchor.locator}"${anchor.artifactId !== undefined ? ` in dashboard ${anchor.artifactId}` : ''}`,
  // P3-E (E1 M4; the P3-E spec's Decision Log 12): a design's board or element, by the anchor's target (absent, an element)
  design: (anchor) => `${anchor.artifactTarget === 'board' ? 'board' : 'element'} "${anchor.locator}"${anchor.artifactId !== undefined ? ` in design ${anchor.artifactId}` : ''}`,
};
// P3-C end

// `Comment on "<label>" (<parts>):`, or `Comment:` for the anchorless kind; with a screenshot the final colon becomes
// `. A screenshot of it is attached:`. The label is always quoted, so it is never read as part of the sentence.
// A persisted-format contract: the engine's transcripts keep these leads, and `readOneComment` strips one only when it
// equals the lead this function writes now, so a change of wording leaves every older transcript's lead as text.
export function anchorLead(anchor: Anchor, screenshot: boolean): string {
  const parts = leadParts(anchor);
  const lead = anchor.kind === 'none' ? 'Comment:' : `Comment on "${anchor.label}"${parts.length > 0 ? ` (${parts.join(', ')})` : ''}:`;
  return screenshot ? `${lead.slice(0, -1)}${SCREENSHOT_SENTENCE}` : lead;
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' };
const escapeAttribute = (value: string) => value.replace(/[&"<>]/g, (c) => ESCAPES[c]!);
const unescapeAttribute = (value: string) => value.replace(/&(amp|quot|lt|gt);/g, (_, name: string) => ({ amp: '&', quot: '"', lt: '<', gt: '>' })[name]!);

// The tag's attributes, in the order they are written (Interfaces): the tag is byte-stable, and the parse accepts it
// only when re-writing the anchor it read gives the same bytes.
const TAG_FIELDS = ['kind', 'label', 'locator', 'pageUrl', 'path', 'line', 'side', 'prNumber', 'css', 'role', 'name', 'a11y', 'box' /* E4d */, 'artifactId', 'threadId' /* P3-B */, 'artifactKind' /* P3-C */, 'artifactTarget' /* P3-E */, 'commit' /* UX wave U5b-2 */] as const;
const NUMERIC_FIELDS: ReadonlySet<string> = new Set(['line', 'prNumber']);

// E4d start: the browser-element box (E4d execution document, Design §6) is one attribute, `x,y,width,height`; any other
// form is handed to the schema as the string it is, which refuses it, so such a tag stays text
const tagValue = (value: string | number | AnchorBox) => (typeof value === 'object' ? `${value.x},${value.y},${value.width},${value.height}` : String(value));
function parseBox(value: string): AnchorBox | string {
  const match = /^(-?\d+),(-?\d+),(\d+),(\d+)$/.exec(value);
  return match ? { x: Number(match[1]), y: Number(match[2]), width: Number(match[3]), height: Number(match[4]) } : value;
}
// E4d end

export function anchorTag(anchor: Anchor): string {
  const attributes = TAG_FIELDS.flatMap((field) => {
    const value = anchor[field];
    return value === undefined ? [] : [` ${field}="${escapeAttribute(tagValue(value) /* E4d: was String(value) */)}"`];
  });
  return `${ANCHOR_TAG_OPENING}${attributes.join('')}/>`;
}

/**
 * Ticket 733a (its document, Design 3): an anchor's fields are a page's or a file's words, so each string field goes by
 * the name's rule (`nameSlot`), once, here, and the lead and the tag are both written from what it gives: the readers
 * regenerate the lead from the tag's anchor, so they strip it as before, and a field already slotted comes back as it
 * is, so writing back what was read gives the same bytes. `work`, when given, is charged each field's test.
 */
export function slottedAnchor(anchor: Anchor, work?: { steps: number }): Anchor {
  const out: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(anchor)) out[field] = typeof value === 'string' ? nameSlot(value, work) : value;
  return out as Anchor;
}

/**
 * One comment's message: its lead, its words, the preamble for a thread, and its tag. Ticket 733a: the anchor by
 * `slottedAnchor`, and the whole text through `neutraliseGrant`, as any text sent as the person's; `work`, when given,
 * is charged what it does (the fields' tests, the text's assembly, the last pass), for the own-text rule's meter.
 */
export function anchoredMessage(input: { anchor: Anchor; text: string; destination: Destination; screenshot: boolean }, work?: { steps: number }): string {
  return neutraliseGrant(anchoredBeforeLastPass(input, work), work);
}

function anchoredBeforeLastPass(input: { anchor: Anchor; text: string; destination: Destination; screenshot: boolean }, work?: { steps: number }): string {
  const { text, destination, screenshot } = input;
  const anchor = slottedAnchor(input.anchor, work);
  const message = `${anchorLead(anchor, screenshot)}\n${commentWords(text)}${destination === 'thread' ? `\n\n${SIDE_THREAD_PREAMBLE}` : ''}\n\n${anchorTag(anchor)}`;
  if (work) work.steps += 2 * message.length + 1; // its parts written, then joined
  return message;
}

// Ticket 733a (its document, Designs 3 and 4): a comment's words as a message carries them, trimmed; words that begin
// with a pasted segment (a quoted line, `quotedComment`, or words a resend framed whole) keep the segment's two line
// breaks before it, which the trim would take and which the segment's own reader (`takeSegment`) reads. A segment that
// ends the words loses the line break after its closing tag to the trim; the message's next line break stands for it.
// The readers trim the words again (`readOneComment`, as build F reads), so writing back what was read gives the same
// bytes.
export function commentWords(text: string): string {
  const words = text.trim();
  return opensWithSegment(words) ? `\n\n${words}` : words;
}

// Whether trimmed words begin with a pasted segment, the frame's line breaks around it being the ones the trim took
const opensWithSegment = (words: string) => takeSegment(`\n\n${words}\n`, 0) !== null;

/**
 * A comment's words read in place (Design 4): every pasted segment in them, the one at their start and the one at their
 * end included (whose line breaks a reader's trim took off), drawn as its body where it stood, and each body's range in
 * the text it gives. Called only on the words of a message `readAnchoredMessage` read.
 */
export function commentInPlace(words: string): { text: string; composed: Range[] } {
  const read = segmentsInPlace(`${opensWithSegment(words) ? '\n\n' : ''}${words}\n`);
  // the line break put after the words is the closing tag's own when a segment ends them (its reading took it), else no
  // part of the words
  return read.composed.at(-1)?.[1] === read.text.length ? read : { text: read.text.slice(0, -1), composed: read.composed };
}

// A `/btw` exchange promoted to a side thread: its first prompt lists the answered exchanges, then the text the human
// typed (else a line asking to continue), then the anchorless tag, so the thread's first row reads as a side question.
// Ticket 733a (Design 3; the architect's rulings of 2026-11-17): each answer is the model's, so its lines that quote the
// grant's opening are left out, and the exchanges, `Q:` and `A:` pairs as before, stand inside one pasted segment after
// the head (a question is the person's own and is not rewritten); the typed words after it. Read in place, it is the
// text it was before.
export function promotionMessage(exchanges: { question: string; response: string }[], text: string | null, tagId: string): string {
  const pairs = exchanges.map(({ question, response }) => `Q: ${question}\nA: ${leaveOutGrant(response)}`);
  const exchange = pairs.length === 0 ? [] : [wrapPasted(tagId, pairs.join('\n\n'))];
  const typed = text?.trim() || PROMOTION_CONTINUE;
  return neutraliseGrant([PROMOTION_HEAD, ...exchange, typed, anchorTag(PROMOTION_ANCHOR)].join('\n\n'));
}

/**
 * A promoted side question's text, read in place as the transcript's row holds it with its segments' ranges (§D, Design
 * 5): null unless it begins with the head and a blank line; `body`, the range of the segment's body that stands directly
 * after them with the typed words after it, a blank line between (this build's shape), else null (the earlier writer's,
 * or the head's paragraph edited).
 */
export function readPromotion(text: string, composed: readonly Range[]): { body: Range | null } | null {
  const head = `${PROMOTION_HEAD}\n\n`;
  if (!text.startsWith(head)) return null;
  const first = composed[0];
  // the body is the text's one segment, whole: with another segment beside it, none (no reading picks a part of the
  // segments or leaves one among the typed words)
  const shaped = composed.length === 1 && first![0] === head.length && text.startsWith('\n\n', first![1]);
  return { body: shaped ? first! : null };
}

// E4d (2026-10-06): attribute names widened from `[A-Za-z]+` to `[A-Za-z][A-Za-z0-9]*` so X10's `a11y` parses (E4d
// execution document, Decision Log 21; a §6 exception); every older tag still matches.
const TAG_LINE = /^<maws_anchor((?: [A-Za-z][A-Za-z0-9]*="[^"]*")+)\/>$/;
const TAG_ATTRIBUTE = / ([A-Za-z][A-Za-z0-9]*)="([^"]*)"/g;

/** The anchor of a line that is the exact tag of one, else null. */
export function parseTag(line: string): Anchor | null {
  const match = TAG_LINE.exec(line);
  if (!match) return null;
  const fields: Record<string, string | number | AnchorBox /* E4d */> = {};
  for (const [, name, raw] of match[1]!.matchAll(TAG_ATTRIBUTE)) {
    const value = unescapeAttribute(raw!);
    if (Object.hasOwn(fields, name!)) return null;
    fields[name!] = name === 'box' ? parseBox(value) /* E4d */ : NUMERIC_FIELDS.has(name!) ? (/^[1-9][0-9]*$/.test(value) ? Number(value) : Number.NaN) : value;
  }
  const parsed = AnchorSchema.omit({ screenshot: true }).safeParse(fields);
  if (!parsed.success) return null;
  return anchorTag(parsed.data) === line ? parsed.data : null;
}

const isBlank = (line: string) => line.trim() === '';

// The anchor of a message MAWS wrote, else null. The last non-empty line must be the exact tag; the first line is
// stripped only when it equals the lead regenerated from that anchor (with or without the screenshot sentence), and,
// independently, the paragraph before the tag only when it is the preamble, which is what says the destination was a
// side thread. A lead that does not match stays in the text; without the preamble the destination is then unknown
// (null): a `/btw` promotion.
// UX wave U5a (decision 15): the one-comment rule, renamed in M8 and unchanged in behaviour. A caller
// reads a message by `readAnchoredMessage`, which takes this rule for every message that is not framed; it stays exported
// because it is also build F's reader to the byte (§J), which the tests pin against framed messages.
export function readOneComment(text: string): { anchor: Anchor; text: string; destination: Destination | null } | null {
  const lines = text.split('\n');
  while (lines.length > 0 && isBlank(lines.at(-1)!)) lines.pop();
  const tagLine = lines.pop();
  if (tagLine === undefined) return null;
  const anchor = parseTag(tagLine);
  if (anchor === null) return null;
  const leads = [anchorLead(anchor, false), anchorLead(anchor, true)];
  const led = lines.length > 0 && leads.includes(lines[0]!);
  if (led) lines.shift();
  while (lines.length > 0 && isBlank(lines.at(-1)!)) lines.pop();
  const thread = lines.at(-1) === SIDE_THREAD_PREAMBLE && (lines.length === 1 || isBlank(lines.at(-2)!));
  if (thread) lines.pop();
  return { anchor, text: lines.join('\n').trim(), destination: thread ? 'thread' : led ? 'main' : null };
}

// UX wave U5a start (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, Interfaces §A; M1): a message of
// several comments. One comment is `anchoredMessage`'s text to the byte. Two to twenty open with a framing line no
// single-comment writer ever opened a message with (`anchoredMessage` opens with a lead, which begins `Comment`; a
// promotion with its own head), then one block a comment (lead, comment, blank line, tag), a blank line between blocks,
// the plural preamble once, in the last block, for a thread. Inside such a message every line of a comment that begins
// with `<maws_anchor` after zero or more backslashes takes one more backslash, so the only lines beginning with a bare
// `<maws_anchor` are the blocks' own tags and no words of a person's can end a block. The framing is plain words: the
// agent reads the line as what it says.
export interface MessageComment {
  anchor: Anchor;
  text: string;
  screenshot: boolean;
}

export const MESSAGE_COMMENTS_MAX = 20;
export const FRAMING_LINE = /^([1-9][0-9]*) comments, in the order made:$/;
const framingLine = (count: number) => `${count} comments, in the order made:`;
const ESCAPED_OR_NOT = /^\\*<maws_anchor/; // a line the escape takes one more backslash in front of
const ESCAPED = /^\\+<maws_anchor/; // a line the reader takes one backslash off
const escapeLine = (line: string) => (ESCAPED_OR_NOT.test(line) ? `\\${line}` : line);
const unescapeLine = (line: string) => (ESCAPED.test(line) ? line.slice(1) : line);

/**
 * The text of one message carrying `comments` (1 to 20), oldest first. Ticket 733a: each anchor by `slottedAnchor`, the
 * whole through `neutraliseGrant`; `work`, when given, is charged what it does (the fields' tests, the blocks' assembly
 * and their join, the last pass), the count the own-text rule's meter takes for its reconstruction.
 */
export function commentsMessage(comments: readonly MessageComment[], destination: Destination, work?: { steps: number }): string {
  return neutraliseGrant(commentsMessageBeforeLastPass(comments, destination, work), work);
}

/**
 * Ticket 733a (the architect's ruling on M3's numbers): `commentsMessage` before its last pass, `neutraliseGrant`, so
 * that the own-text rule's meter (src/shared/files/named.ts, its only importer) runs the two as two calls, each inside
 * one stretch at the length bound. What it returns is no message: it has not had the pass every text sent as the
 * person's has, so no sender imports it.
 */
export function commentsMessageBeforeLastPass(comments: readonly MessageComment[], destination: Destination, work?: { steps: number }): string {
  if (comments.length < 1 || comments.length > MESSAGE_COMMENTS_MAX) throw new RangeError(`a message carries 1 to ${MESSAGE_COMMENTS_MAX} comments, not ${comments.length}`);
  if (comments.length === 1) return anchoredBeforeLastPass({ ...comments[0]!, destination }, work);
  const blocks = comments.map(({ anchor: given, text, screenshot }, index) => {
    const anchor = slottedAnchor(given, work);
    const preamble = destination === 'thread' && index === comments.length - 1 ? `\n\n${SIDE_THREAD_PREAMBLE_MANY}` : '';
    return `${anchorLead(anchor, screenshot)}\n${commentWords(text).split('\n').map(escapeLine).join('\n')}${preamble}\n\n${anchorTag(anchor)}`;
  });
  const message = [framingLine(comments.length), ...blocks].join('\n\n');
  if (work) work.steps += 2 * message.length + 1; // the blocks written, then joined
  return message;
}

/**
 * Ticket 733a (Design 4, narrowed by the architect's ruling of 2026-11-17): whether a message `readAnchoredMessage` read
 * is one of MAWS's own anchored forms, whose segments are drawn in place: a comment with a destination (its lead or its
 * framing is MAWS's), or a text under the promotion's own anchor. A text under any other anchor with no destination is
 * no writer's of MAWS, so it is drawn, given back at an edit and sent again as at the pin, its pasted blocks chips.
 */
export function isComposedAnchored(read: { comments: readonly MessageComment[]; destination: Destination | null }): boolean {
  return read.destination !== null || (read.comments.length === 1 && anchorTag(read.comments[0]!.anchor) === anchorTag(PROMOTION_ANCHOR));
}

/** Every comment of a message MAWS wrote, else null. */
export function readAnchoredMessage(text: string): { comments: MessageComment[]; destination: Destination | null } | null {
  return readFramed(text) ?? readOne(text);
}

// A message of one comment, by `readOneComment`'s rule exactly; its lead carried the screenshot sentence when the
// message's first line is that lead (the line `readOneComment` strips, the tag being the last)
function readOne(text: string): { comments: MessageComment[]; destination: Destination | null } | null {
  const read = readOneComment(text);
  if (read === null) return null;
  const screenshot = text.split('\n')[0] === anchorLead(read.anchor, true);
  return { comments: [{ anchor: read.anchor, text: read.text, screenshot }], destination: read.destination };
}

// The framed reading, taken only when the whole structure checks: the framing line first, with N from 2 to 20; then
// exactly N blocks, each ending at the next line that is an exact tag; each block's first non-blank line its own tag's
// lead; no line of a comment a bare `<maws_anchor` (the writer escapes every such line); nothing but blank lines after the
// last tag. Anything else is no framed message, and the one-comment rule reads it.
// Its work, bounded by count (Decision Log 54): one pass over the lines, and the schema consulted at most once for each
// tag it accepts and once for the line that ends the reading, at most 21 times a message (MESSAGE_COMMENTS_MAX tags,
// and one more past them or one that fails); the one-comment rule's fallback then reads the last line's tag once.
function readFramed(text: string): { comments: MessageComment[]; destination: Destination } | null {
  const lines = text.split('\n');
  const framing = FRAMING_LINE.exec(lines[0]!);
  const count = framing === null ? 0 : Number(framing[1]);
  if (count < 2 || count > MESSAGE_COMMENTS_MAX) return null;
  while (lines.length > 1 && isBlank(lines.at(-1)!)) lines.pop();
  const blocks: { anchor: Anchor; body: string[] }[] = [];
  let body: string[] = [];
  for (const line of lines.slice(1)) {
    const anchor = parseTag(line);
    if (anchor === null) {
      // a bare `<maws_anchor` line that is no exact tag is refused below whatever follows (a block's lead it is not, a
      // comment's words never hold one, nothing may follow the last tag), so the reading ends here
      if (line.startsWith('<maws_anchor')) return null;
      body.push(line);
      continue;
    }
    blocks.push({ anchor, body });
    body = [];
    if (blocks.length > count) return null; // more tags than the framing names: not a message MAWS wrote, read no further
  }
  if (body.length > 0 || blocks.length !== count) return null;
  let destination: Destination = 'main';
  const comments: MessageComment[] = [];
  for (const [index, { anchor, body: block }] of blocks.entries()) {
    const start = block.findIndex((line) => !isBlank(line));
    const lead = block[start];
    const screenshot = lead === anchorLead(anchor, true);
    if (lead === undefined || (!screenshot && lead !== anchorLead(anchor, false))) return null;
    const words = block.slice(start + 1);
    if (words.some((line) => line.startsWith('<maws_anchor'))) return null;
    if (index === blocks.length - 1) {
      while (words.length > 0 && isBlank(words.at(-1)!)) words.pop();
      if (words.at(-1) === SIDE_THREAD_PREAMBLE_MANY && (words.length === 1 || isBlank(words.at(-2)!))) {
        words.pop();
        destination = 'thread';
      }
    }
    comments.push({ anchor, text: words.map(unescapeLine).join('\n').trim(), screenshot });
  }
  return { comments, destination };
}
// UX wave U5a end

// UX wave U5b start (docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, §A and decision 3; M1): a
// comment made on a line of a diff carries that line's text inside its words, so no command, schema or reader changes
// and an older daemon cannot drop it. The quote is one inline code span on a line of its own above the words (a fence
// is a tall block in the transcript's bubble): a run of backticks one longer than the line's longest, with one space
// inside each end where the line begins or ends with a backtick or a space, which a CommonMark reader strips again. Its
// backticks begin the line, so no quoted text can begin a line of the message as a tag does. A removed line is said in
// the words, under "Before the change:", and never in the lead, so the lead and the tag stay what both older builds
// regenerate (R6).
export const QUOTE_MAX = 400; // UTF-16 units; a longer line is cut and ends with "…"
export const BEFORE_THE_CHANGE = 'Before the change:';

// eslint-disable-next-line no-control-regex -- matching control characters is the point
const QUOTE_CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/g; // every control character but the tab
const BLANK_LINE = /^[ \t]*$/;

// The line as one line of at most QUOTE_MAX units, or null when it is blank, which is read before the cut (a cut line
// of spaces would hold "…"): the CR of a CRLF line's ending is no part of its text; any other line break or control
// character is U+FFFD; a cut never halves a surrogate pair.
function quoteLine(line: string): string | null {
  const one = line.replace(/\r$/, '').replace(QUOTE_CONTROL, '\uFFFD');
  if (BLANK_LINE.test(one)) return null;
  if (one.length <= QUOTE_MAX) return one;
  let end = QUOTE_MAX - 1;
  const last = one.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${one.slice(0, end)}…`;
}

function codeSpan(line: string): string {
  const longest = Math.max(0, ...(line.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = '`'.repeat(longest + 1);
  const pad = /^[` ]|[` ]$/.test(line) ? ' ' : '';
  return `${ticks}${pad}${line}${pad}${ticks}`;
}

/**
 * A comment's words as they are sent: the quoted line above them (under BEFORE_THE_CHANGE for a removed line outside a
 * commit's diff); unchanged when `quote` is null and the line is not such a removed one. Ticket 733a (Design 3): the
 * line is a file's text, so it is left out when it quotes the grant's opening, and its code span stands inside a pasted
 * segment on lines of its own, which MAWS's readers draw in place: read so, the words are what they were before.
 */
export function quotedComment(anchor: Anchor, quote: string | null, text: string, tagId: string): string {
  if (text.trim() === '') return text; // a comment with no words is not sent
  const line = quote === null ? null : quoteLine(quote);
  // UX wave U5b-2: a commit's old side says so in its lead ("the first parent of commit"), so its words take no caption
  const caption = anchor.kind === 'file-line' && anchor.side === 'old' && anchor.commit === undefined;
  if (line === null) return [...(caption ? [BEFORE_THE_CHANGE] : []), text].join('\n');
  return `${caption ? `${BEFORE_THE_CHANGE}\n` : ''}${wrapPasted(tagId, codeSpan(leaveOutGrant(line)))}\n${text}`;
}

/**
 * The quoted line of an anchored comment's words, read by its own form at an edit (§D, Design 5): this build's segment
 * of one line at the words' start, after the caption line when they have one (its range among the row's `composed`); or,
 * from the earlier writer, a first line (after the caption) that is one whole code span, under an anchor on a file's
 * line, in words that hold no segment. Null when the words hold none.
 */
export function readQuote(anchor: Anchor, words: string, composed: readonly Range[]): Range | null {
  const at = words.startsWith(`${BEFORE_THE_CHANGE}\n`) ? BEFORE_THE_CHANGE.length + 1 : 0;
  const first = composed[0];
  if (first !== undefined && first[0] === at && !/[\n\r]/.test(words.slice(first[0], first[1]))) return first;
  // the earlier writer's line only where no segment stands: a line inside one is a frame's, never a quote of its own
  if (anchor.kind !== 'file-line' || composed.length > 0) return null;
  const end = words.indexOf('\n', at);
  const line = words.slice(at, end < 0 ? words.length : end);
  return isCodeSpan(line) ? [at, at + line.length] : null;
}

// One whole inline code span, as `codeSpan` writes one: a run of backticks, the line, the same run, and no run of that
// length inside
function isCodeSpan(line: string): boolean {
  const ticks = /^`+/.exec(line)?.[0];
  if (ticks === undefined || line.length < 2 * ticks.length + 1 || !line.endsWith(ticks) || line.charAt(line.length - ticks.length - 1) === '`') return false;
  const inner = line.slice(ticks.length, line.length - ticks.length);
  return (inner.match(/`+/g) ?? []).every((run) => run.length !== ticks.length);
}
// UX wave U5b end
