// User-message text handling: the one place the reducer turns a `user.message`'s content into the user row's text
// and attachments, before anything markdown-shaped sees the text (C6 execution document, *Pasted content* under
// Derivation, C7's contract verbatim: extraction before the markdown stage, which shows raw tags as written since W1).
// The engine's record of a slash command folds to the one line the human typed here too. E3: an anchored comment
// (X10's framing, `@shared/anchor/message`) is recognised here, so the live prompt, the engine's queued steer on disk and
// a held entry draw its anchor chip from the text alone, and the row's text is the comment as typed. UX wave U5a (M5;
// Interfaces §H): a message of several comments is read whole by `readAnchoredMessage`, each comment with its anchor and
// text, and each screenshot paired with the comment that announced it (decision 13).
import { slashCommandLine } from '@shared/wire/local-command';
import { LOCAL_COMMAND_TAG } from '@shared/engine/engine-markers';
export { slashCommandLine } from '@shared/wire/local-command';
import { PASTED_PLACEHOLDER, pastedPlaceholder, pastedSegments } from '@shared/composer/pasted-content';
import type { Anchor } from '@shared/anchor/anchor';
import { anchoredMessage, anchorLead, anchorTag, commentInPlace, commentWords, isComposedAnchored, readAnchoredMessage, type MessageComment } from '@shared/anchor/message';
import type { Range } from '@shared/engine/composed-content'; // ticket 733a
import { readPlanPrompt } from '@shared/engine/host-prompts'; // ticket 733a
import type { ContentBlock } from '@shared/graph/events';
import { linkedReadOf } from '@shared/maws/linked-read'; // P4-A3
import type { Destination } from '@shared/anchor/message';

// E11 (scale-review C scalpel-2#1): the framing X10's parse took off an anchored prompt besides its anchor: where the
// comment went (null for a `/btw` promotion, which has no lead) and whether its lead announced a screenshot.
export interface AnchorFrame {
  destination: Destination | null;
  screenshot: boolean;
}

// UX wave U5a (Interfaces §H, decision 13): one comment of a message that carried several, in the order made; `attachment`
// is the index in the row's `attachments` of the screenshot its lead announced, when every announced one can be paired
export interface UserComment {
  anchor: Anchor;
  text: string;
  attachment?: number;
}

export interface Attachment {
  kind: 'image' | 'file' | 'text';
  name: string;
  bytes: number | null;
  dataUrl: string | null;
  mediaType: string | null;
  text: string | null; // the content of a `text` attachment (pasted content, *Pasted content* under Derivation), null otherwise
}

const utf8Length = (text: string) => new TextEncoder().encode(text).length;

export interface UserText {
  text: string;
  attachments: Attachment[];
  placeholders: number[]; // where each pasted block's placeholder was put in `text`, the n-th block's at [n - 1]
  lines: number;
  anchor: Anchor | null; // E3: what an anchored comment is about; null for every other message
  frame: AnchorFrame | null; // E11: the framing taken off with it, null exactly when `anchor` is
  comments: UserComment[] | null; // UX wave U5a: a message of two or more comments (then `anchor` is null), else null
  commentsTo: 'thread' | null; // UX wave U5a: such a message framed for a side thread (its plural preamble), else null
  composed: Range[]; // ticket 733a: where each pasted segment of one of MAWS's forms was drawn in place in `text`, in order
}

// The n-th match becomes a `text` attachment; its place in the text is `[Pasted text #n +L lines]`, keeping one
// newline on each side when the match consumed any. Where each placeholder went is recorded, so text the human typed
// in the same shape is never taken for one (copy, export and the bubble split only at the recorded places).
export function splitPastedSegments(text: string): { text: string; attachments: Attachment[]; placeholders: number[] } {
  const attachments: Attachment[] = [];
  const placeholders: number[] = [];
  let out = '';
  let from = 0;
  for (const { index, match: whole, body } of pastedSegments(text)) {
    out += text.slice(from, index);
    if (whole.startsWith('\n')) out += '\n';
    attachments.push({ kind: 'text', name: `Pasted text #${attachments.length + 1}`, bytes: utf8Length(body), dataUrl: null, mediaType: 'text/plain', text: body });
    placeholders.push(out.length);
    out += pastedPlaceholder(attachments.length, body.split('\n').length);
    if (whole.endsWith('\n')) out += '\n';
    from = index + whole.length;
  }
  return { text: out + text.slice(from), attachments, placeholders };
}

// What a bubble draws, in order (UX wave U3b, landing 2, decision 27: the one reading the bubble and find share): its text
// split at the placeholders the model put in place of pasted blocks (the places it recorded), blank text left out, and
// each pasted block. A placeholder-shaped string the human typed stays text.
export type BubbleSegment = { kind: 'text'; text: string } | { kind: 'pasted'; n: number; lines: number; attachment: Attachment };
export function bubbleSegmentsOf(row: { text: string; attachments: Attachment[]; placeholders: number[] }): BubbleSegment[] {
  const segments: BubbleSegment[] = [];
  let from = 0;
  for (const placeholder of placeholdersOf(row.text, row.attachments, row.placeholders)) {
    segments.push({ kind: 'text', text: row.text.slice(from, placeholder.from) });
    segments.push({ kind: 'pasted', n: placeholder.n, lines: placeholder.lines, attachment: placeholder.attachment });
    from = placeholder.to;
  }
  segments.push({ kind: 'text', text: row.text.slice(from) });
  return segments.filter((segment) => segment.kind === 'pasted' || segment.text.trim().length > 0);
}

// The recorded placeholders of a user row, in text order: each one's range and its pasted attachment.
export function placeholdersOf(text: string, attachments: Attachment[], placeholders: number[]): { from: number; to: number; n: number; lines: number; attachment: Attachment }[] {
  const pasted = attachments.filter((attachment) => attachment.kind === 'text');
  return placeholders.flatMap((at, i) => {
    const match = new RegExp(PASTED_PLACEHOLDER.source, 'y');
    match.lastIndex = at;
    const found = match.exec(text);
    const attachment = pasted[i];
    return found && attachment && Number(found[1]) === i + 1 ? [{ from: at, to: at + found[0].length, n: i + 1, lines: Number(/\+(\d+) lines/.exec(found[0])![1]), attachment }] : [];
  });
}

// A user row as Copy and the markdown export give it (scale-review C scalpel-2#2): its text untagged, after the anchor
// in words when it is an anchored comment (the lead X10 writes; for an anchorless `/btw` promotion its label), so what
// the chip names is not lost. UX wave U5a: a message of several comments gives each comment's lead and text, a blank line
// between.
export function copiedUserText(row: { text: string; attachments: Attachment[]; placeholders: number[]; anchor?: Anchor; comments?: UserComment[] }): string {
  if (row.comments !== undefined) return row.comments.map((comment) => `${leadOf(comment.anchor)}\n${comment.text}`).join('\n\n');
  const text = untaggedUserText(row.text, row.attachments, row.placeholders);
  if (row.anchor === undefined) return text;
  return `${leadOf(row.anchor)}\n${text}`;
}

const leadOf = (anchor: Anchor) => (anchor.kind === 'none' ? `${anchor.label}:` : anchorLead(anchor, false));

// Copy and export: each recorded placeholder replaced by its body, untagged (the engine's own behaviour); text typed
// in the placeholder's shape stays as typed.
export function untaggedUserText(text: string, attachments: Attachment[], placeholders: number[]): string {
  let out = '';
  let from = 0;
  for (const placeholder of placeholdersOf(text, attachments, placeholders)) {
    out += text.slice(from, placeholder.from) + (placeholder.attachment.text ?? '');
    from = placeholder.to;
  }
  return out + text.slice(from);
}

const base64Bytes = (data: string) => Math.floor((data.length * 3) / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);

// Content blocks that are not text become attachments: base64 images render inline from a data URL (nothing is
// loaded by path, §4.1), documents and unknown media become file chips.
function attachmentOf(block: ContentBlock, index: number): Attachment | null {
  const source = block.source as { type?: string; media_type?: string; data?: string } | undefined;
  if (block.type === 'image') {
    const data = source?.type === 'base64' && typeof source.data === 'string' ? source.data : null;
    const mediaType = source?.media_type ?? 'image/*';
    return { kind: 'image', name: `Image ${index + 1}`, bytes: data === null ? null : base64Bytes(data), dataUrl: data === null ? null : `data:${mediaType};base64,${data}`, mediaType, text: null };
  }
  if (block.type === 'document') {
    const data = typeof source?.data === 'string' ? source.data : null;
    return { kind: 'file', name: typeof block.title === 'string' ? block.title : `Document ${index + 1}`, bytes: data === null ? null : base64Bytes(data), dataUrl: null, mediaType: source?.media_type ?? null, text: null };
  }
  return null;
}

export function userTextOf(content: string | ContentBlock[]): UserText {
  const texts: string[] = [];
  const attachments: Attachment[] = [];
  if (typeof content === 'string') texts.push(content);
  else {
    content.forEach((block, index) => {
      // P4-A3: the read of an artifact the message linked, sent with it, is shown as what went, never as the human's words
      const linked = block.type === 'text' && typeof block.text === 'string' ? linkedReadOf(block.text) : null;
      if (linked) attachments.push({ kind: 'file', name: `${linked.title} · rev ${linked.revision}` /* the word cut (T45) */, bytes: null, dataUrl: null, mediaType: `sent with the message: the ${linked.kind} as artifact_read returned it`, text: null });
      else if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text);
      else {
        const attachment = attachmentOf(block, index);
        if (attachment) attachments.push(attachment);
      }
    });
  }
  const joined = texts.join('\n\n');
  const read = joined.includes('<maws_anchor') ? readAnchoredMessage(joined) : null; // E3: the framing is MAWS's, not the human's words
  // UX wave U5a: several comments are their texts, a blank line between (what find and the fold measure), as typed in the card
  // Ticket 733a (Design 4): in one of MAWS's own anchored forms (`isComposedAnchored`), every segment in a comment's words
  // or a promotion's text is drawn in place, and so is the one segment of a plan prompt in exactly its writer's shape;
  // every other message's pasted blocks are chips, as before, a text under another anchor with no destination among them
  const ours = read !== null && isComposedAnchored(read);
  const several = read !== null && read.comments.length > 1 ? read.comments.map((comment) => ({ ...comment, ...commentInPlace(comment.text) })) : null;
  const anchored = read !== null && several === null ? { ...read.comments[0]!, ...(ours ? commentInPlace(read.comments[0]!.text) : { composed: [] }) } : null;
  const plan = read === null ? readPlanPrompt(joined) : null;
  const split = several
    ? { text: several.map((comment) => comment.text).join('\n\n'), attachments: [], placeholders: [], composed: joinedRanges(several) }
    : anchored
      ? ours
        ? { text: anchored.text, attachments: [], placeholders: [], composed: anchored.composed }
        : { ...splitPastedSegments(slashCommandLine(anchored.text) ?? anchored.text), composed: [] }
      : plan
        ? { ...plan, attachments: [], placeholders: [] }
        : { ...splitPastedSegments(slashCommandLine(joined) ?? joined), composed: [] };
  const text = split.text;
  const frame = anchored ? { destination: read!.destination, screenshot: anchored.screenshot } : null;
  const all = [...split.attachments, ...attachments];
  return { text, attachments: all, placeholders: split.placeholders, lines: text.length === 0 ? 0 : text.split('\n').length, anchor: anchored?.anchor ?? null, frame, comments: several && commentsOf(several, all), commentsTo: several && read!.destination === 'thread' ? 'thread' : null, composed: split.composed };
}

// Ticket 733a: the ranges of several comments' texts, read in place, in the text they make joined by a blank line.
function joinedRanges(comments: readonly { text: string; composed: Range[] }[]): Range[] {
  let at = 0;
  return comments.flatMap(({ text, composed }) => {
    const shifted = composed.map(([from, to]): Range => [at + from, at + to]);
    at += text.length + 2;
    return shifted;
  });
}

// UX wave U5a (decision 13): the k-th image of the message is the k-th comment's whose lead announced a screenshot, when
// the images are exactly as many as those comments; otherwise (a terminal session's files travel apart from its words, a
// route left screenshots out) no comment claims one, and the bubble draws the images after the comments.
function commentsOf(comments: MessageComment[], attachments: Attachment[]): UserComment[] {
  const images = attachments.flatMap((attachment, index) => (attachment.kind === 'image' ? [index] : []));
  const announcing = comments.flatMap((comment, index) => (comment.screenshot ? [index] : []));
  const paired = images.length === announcing.length;
  return comments.map(({ anchor, text }, index) => {
    const k = paired ? announcing.indexOf(index) : -1;
    return k < 0 ? { anchor, text } : { anchor, text, attachment: images[k]! };
  });
}

// E11 (scale-review C scalpel-2#1): `userTextOf`'s parse inverted, a comment put back in the framing it was sent in, so
// an anchored bubble edited and resent keeps its anchor for the agent and its chip in the transcript. A `/btw`
// promotion (no destination) had no lead or preamble to restore: its text is followed by the tag alone.
// Ticket 733a: the words keep a leading segment's two line breaks (`commentWords`), as the anchored writer's do; a text
// under another anchor with no destination is no form of MAWS's, and goes back as the pin wrote it (`isComposedAnchored`).
export function anchoredTextOf(framed: { anchor: Anchor } & AnchorFrame, text: string): string {
  const { anchor, destination, screenshot } = framed;
  if (destination !== null) return anchoredMessage({ anchor, text, destination, screenshot });
  const ours = isComposedAnchored({ comments: [{ anchor, text, screenshot }], destination });
  return `${ours ? commentWords(text) : text.trim()}\n\n${anchorTag(anchor)}`;
}

// The engine's local-command echo (`/model`, `/status` and the like arrive as replayed user frames wrapped in these
// tags; C3 tags the event `origin: 'local-command'`): a `local_command` row, never a bubble and never a turn. The
// wrapper is recognised too, so an untagged replay (disk backfill) reads the same way. The tags' pattern is shared with
// the arrivals reader (`@shared/engine/engine-markers`).

export function localCommandOutput(content: string | ContentBlock[]): string | null {
  if (typeof content !== 'string') return null;
  const matches = [...content.matchAll(LOCAL_COMMAND_TAG)];
  if (matches.length === 0 || content.replace(LOCAL_COMMAND_TAG, '').trim() !== '') return null;
  return matches.filter((match) => match[1] !== 'caveat').map((match) => match[2].trim()).filter(Boolean).join('\n');
}

export const isLocalCommand = (origin: string | null, content: string | ContentBlock[]) => origin === 'local-command' || localCommandOutput(content) !== null;

// UX wave U3b (decisions 3 and 5): a bubble's text read as a slash command's line, `/<command> <args>`, as the person
// typed it on the live wire (`/cost`) or as `userTextOf` writes the engine's record of one from a file (`/usage`). Null
// for any other text. What says a command's output has a bubble of its command (`lone`), and what names the command for
// an output whose event names no run (the mod's site, `commandInput`).
export function commandLineOf(text: string): { command: string; args: string } | null {
  const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(text);
  return match === null ? null : { command: match[1]!, args: match[2] ?? '' };
}

// E11's sitting (owner-notes 00-consolidated-plan §2.3; narrows W1): a local-command echo that only confirms a setting
// change draws nothing, since its chip already shows the change. Matched on whole lines in the engine's own words
// (2.1.293's `/model`, `/fast`, `/effort`, `/output-style`, `/plan`, `/theme` and `/color` messages, as the binary
// writes them, and the `Set model to` echoes recorded on 2.1.283), so a confirmation carrying anything more (a save that
// failed, an override still in force, a note about new sessions) keeps its card; informative outputs (`/cost`,
// `/status`, `/context`, `/help`) never match. The text is the echo with its tags and colours stripped; each of its
// lines is tested on its own, and the echo is hidden only when every line is a confirmation (F2a review 2: a warning
// joined to one keeps the card).
const SCOPE = String.raw`(?: for this session only| and saved as your default for new sessions)?`;
const FAST = String.raw`(?: · (?:Fast mode ON|Fast mode OFF|Draws from usage credits))*`;
const SETTING_CONFIRMATIONS: readonly RegExp[] = [
  new RegExp(String.raw`^(?:Set model to|Kept model as) \`[^\`]+\`${SCOPE}(?: with \S+ effort)?${FAST}$`),
  /^Fast mode (?:ON|OFF)(?: · Draws from usage credits)?$/,
  /^(?:\S+ )?Kept Fast mode (?:ON|OFF)$/u, // led by the fast-mode glyph
  /^Set effort level to \S+(?: \((?:this session only|saved as your default for new sessions)\))?: [^·(]+(?: \(on supported models\))?(?: · Ultracode off)?$/, // the level's description: xhigh's ends "(on supported models)"
  /^Effort level set to auto(?: \((?:this session only|saved as your default for new sessions)\))?(?: · Ultracode off)?$/,
  /^Output style set to [^\n]+$/,
  /^Enabled plan mode$/,
  /^Theme set to \S+$/,
  /^Session color (?:set to: \S+|reset to default)$/,
];

export function confirmsSettingChange(text: string): boolean {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.length > 0 && lines.every((line) => SETTING_CONFIRMATIONS.some((pattern) => pattern.test(line)));
}

// The engine's own marker for an interrupted request (C3 tags it `origin: 'interrupt-marker'`): no row and no turn; the
// divider's stopped state already says it.
export const INTERRUPT_MARKER = '[Request interrupted by user]';
export const INTERRUPT_MARKERS: readonly string[] = [INTERRUPT_MARKER, '[Request interrupted by user for tool use]']; // the engine's two (M6: the second, untagged, in `pass2/per-task-stop-off` seq 71)

export function isInterruptionMarker(origin: string | null, content: string | ContentBlock[]): boolean {
  if (origin === 'human') return false; // a typed prompt or human steer is not engine evidence, whatever its words
  if (origin === 'interrupt-marker') return true;
  const text = typeof content === 'string' ? content : content.length === 1 && content[0].type === 'text' ? String(content[0].text ?? '') : '';
  return INTERRUPT_MARKERS.includes(text.trim()); // a complete marker only: a prompt that begins with one and continues is a bubble
}
