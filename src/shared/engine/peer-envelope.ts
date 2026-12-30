// The engine's envelope for a message from another session (SPEC 38 §38.23; E7 execution document, Design §4 and
// Decision Log 22), shared by both emission sites (the live normaliser and the disk backfill) and the transcript's
// derive, so a message is recognised the same way live, from disk and in the row that draws it. Pure.
//
// Three texts carry one: the idle form (a header, the envelope, a trailer), the bare envelope (the live mid-turn frame,
// and the `queued_command` attachment's `prompt` on disk) and the disk attachment's `rendered` form (the idle-form
// pieces inside `<system-reminder>`, with the "while you were working" header and a reply suffix) (E7 M0,
// `pass3/e7-peer-a` seq 73 and 258, `e7-peer-transcripts/db45d92e…` line 74). The envelope is `<cross-session-message
// …>` from another session or `<agent-message from="<agentId>">` from an in-process agent's SendMessage to the main
// conversation (C8b, `test/fixtures/engine/handback-pointer.jsonl` seq 207), or `<teammate-message teammate_id="<name>"
// …>` from a teammate to the lead of a team an interactive terminal formed (E11 S2(d), 2.1.293: `pass3/e7-team-terminal`,
// the lead's transcript line 35), which names its sender by name and no address.
//
// A message sminos sends through the engine's messaging socket opens its body with sminos's frame line, naming the
// event, and ends it with a reply line; both are for the model. From sminos's wake release (T2), the first text sminos
// pushes to a session it woke carries one line of its own after the words, its note (`SMINOS_NOTE`), before the reply
// line. The body drawn cuts all three (the agent_message row already names the sender), `frame` keeps the frame line,
// by which the desk knows a delivery of its own sends, and `note` keeps the note's words.
import type { ContentBlock, EventPayload } from '../graph/events';
import type { AgentId, MessageUuid } from '../graph/ids';

export interface PeerEnvelope {
  kind: 'cross-session' | 'teammate';
  from: string; // '' when the envelope names no address
  fromSession: string | null;
  fromName: string | null;
  fromMode: string | null;
  fromPlugin: string | null;
  hopChain: string[];
  body: string; // what lies inside the tags, as drawn: sminos's frame line, note and reply line, when it carries them, dropped
  frame: string | null; // sminos's frame line the body opened with, naming the event it delivers; null for any other
  note: string | null; // the words of sminos's own note after the sender's (`sminosParts`); null when it carries none
  midTurn: boolean; // the header says "while you were working", or there is none (the bare envelope)
  lineage: 'peer' | 'descendant'; // descendant: the trailer says the sender is an agent inside this same session
  replyable: boolean; // false when the suffix says SendMessage cannot reach the sender (the host-injected lane)
}

export interface AgentMessage {
  kind: 'agent';
  fromAgentId: string;
  body: string;
  handback: boolean; // the body is a `[Subagent hand-back]` frame (handbackReport reads its report)
  note: null; // an agent's message carries no sminos frame, so no note
}

type PeerMessagePayload = Extract<EventPayload, { kind: 'peer.message' }>;
type SubagentMessagePayload = Extract<EventPayload, { kind: 'subagent.message' }>;

// §38.23.2: the two headers assembled from "Another Claude session sent a message" and the standalone peer literal.
const HEADER = /^(Another Claude session sent a message( while you were working)?:|A peer session sent a message while you were working:)\n/;
const SYSTEM_REMINDER = /^<system-reminder>\n([\s\S]*)\n<\/system-reminder>$/;
const OPENING = /^<(cross-session-message|agent-message|teammate-message)((?: [a-z_-]+="[^"]*")*)>\n/;
const ATTRIBUTE = / ([a-z_-]+)="([^"]*)"/g;
const DESCENDANT_TRAILER = 'That "other Claude session" is an agent working inside this same session';
const HOST_INJECTED = 'is a host session id that SendMessage cannot reach';
const HANDBACK_FRAME = /^\[Subagent hand-back\][^\n]*The report follows:\n/;
const UNKNOWN_SENDER = 'unknown';
// sminos's reply line, the fixed last line of the body of a message it sends through the engine's messaging socket:
// either the legacy Bash form `[To reply, run in Bash: <absolute path to sminos> say "@<project id>/<sender short> <your reply>"]`
// or the Phase 3 mod-tool form `[To reply, use MessageAgent with to: "@<address>"]`. It tells a model how to answer;
// no reader is shown it, so the body drawn ends before it. Matched whole, as the body's last line only.
const SMINOS_REPLY_LINE = /(?:^|\n)\[(?:To reply, run in Bash: \/[^\n"]*\/sminos say "@[^\s"/]+\/[^\s"/]+ <your reply>"|To reply, use MessageAgent with to: "@[^\s"/]+(?:\/[^\s"/]+)?")\]$/;
// sminos's note, from its wake release (T2): one line of sminos's own that it appends to the first text it pushes to a
// session it woke, saying so (today `A note from sminos on this machine, not from the sender above: …`). It is the
// text's last paragraph, after exactly one blank line, before the inbox's reply line; it opens at a line's start with
// the literal `[sminos] `, and its words after that may change. sminos writes a sender's line that opens with the
// literal with a space before it, so a line that opens so at its start is sminos's alone.
const SMINOS_NOTE = /\n\n\[sminos\] ([^\n]*)$/;
// sminos's frame line, the first line of every event it pushes, followed by the event's text (doperpowers `sminos.py`:
// `compose_chat_frame`, `compose_frame`): `[sminos chat <project> <writer_short>:<seq> from <from> → <target>[ |
// unread N]]`, or `[sminos message from <via or from> id=<msg_id>]` for an event that carries a `msg_id`. The target is
// `@you`, or a broadcast's: `@all`, or from sminos 1.2.0 its scope's label (`scope_label`: `@org`, `@org (<states>)`,
// or `@all in <projects>`, `@all on <machines>` or both, then perhaps ` (<states>)`).
const SMINOS_CHAT_HEAD = /^\[sminos chat .+? \S+:\d+ from /;
// Board ticket 850: sminos's receipt marker (O12 M4b, `sminos_holder_deliveries.py`, `MARKER_RE`): to a session whose
// process takes receipts, the delivery's text opens with `[sminos receipt <24 hex>.<16 hex> attempt <n>]`, ` wake` before
// the bracket for a wake (a retry that points at the body the conversation already holds), and the frame line follows
// it. The marker is for sminos's own bridge mod; the text is read as without it. A wake's frame ends its target with
// `, again` (`holder_wake`).
const SMINOS_RECEIPT_LINE = /^\[sminos receipt [0-9a-f]{24}\.[0-9a-f]{16} attempt [1-9][0-9]{0,8}(?: wake)?\]$/;
const AGAIN = ', again';
const SMINOS_UNREAD = / \| unread [1-9][0-9]*$/;
// sminos's `STATES`, the words `--state` takes.
const SMINOS_STATE = '(?:busy|idle|waiting|stopped|gone|vacant|retired)';
const SMINOS_ORG_TARGET = new RegExp(`@org(?: \\(${SMINOS_STATE}(?:,${SMINOS_STATE})*\\))?$`, 'y');
const SMINOS_MESSAGE_FRAME = /^\[sminos message from (.+) id=\S+\]$/;
// P5 O15 M2b (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, §J): after the alias, sminos writes whose session
// sent the event (`sender_labels`): `, owned by <name>[, <name>…]`, a name an owner's email or its member id, or another
// label in parentheses, or none.
const OWNED_BY = ', owned by ';
const OWNER_NAME = /^[^\s,()]+$/;
const BARE_ALIAS_END = /,| \(/;

/**
 * The JSON string literal `text` opens with, decoded, and its length; null when the literal does not parse. sminos
 * writes an alias that could be mistaken (one holding `,` `(` `)` `"` `→` `[` `]` or a newline) as one, so the label
 * and the chat frame's arrow are always outside it.
 */
function quotedAlias(text: string): { alias: string; length: number } | null {
  for (let at = 1; at < text.length; at += 1) {
    if (text[at] === '\\') at += 1;
    else if (text[at] === '"') {
      try {
        return { alias: JSON.parse(text.slice(0, at + 1)) as string, length: at + 1 };
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Whether a chat frame's target starts at `at` and runs to the end of `rest` (the frame between its sender and its
 * unread count). sminos leaves the names in a scope open (a project's name may hold ` → ` or ` on `), so past `@all in `
 * or `@all on ` a target is any text without a `]`; `@org`'s states are sminos's state words, so a project named
 * `ops → @org (later)` opens no second reading.
 */
function chatTargetAt(rest: string, at: number, lastBracket: number): boolean {
  const length = rest.length - at;
  if (length === 4 && (rest.startsWith('@you', at) || rest.startsWith('@all', at))) return true;
  if (length === 4 + AGAIN.length && rest.startsWith(`@you${AGAIN}`, at)) return true; // a wake's (board ticket 850)
  if (rest.startsWith('@all in ', at) || rest.startsWith('@all on ', at)) return length > 8 && lastBracket < at;
  if (!rest.startsWith('@org', at)) return false;
  SMINOS_ORG_TARGET.lastIndex = at;
  return SMINOS_ORG_TARGET.test(rest);
}

/**
 * Who a chat frame line names as its sender, read in one pass. The header is taken at its first place, as a pattern
 * would; the sender then runs to a ` → ` that opens a whole target. A sender's alias and a scope's project names are
 * both open, so a line may split there more than one way (an alias `a → @all in b` saying `→ @you`, a project named
 * `ops → @all`): such a line names no one sender, and is read as no frame rather than credited to a guess. A sender that
 * opens with `"` is a quoted alias, and the arrow is looked for after its literal (P5 O15 M2b); a literal that does not
 * parse makes the line no frame.
 */
function chatFrameSender(line: string): string | null {
  const head = SMINOS_CHAT_HEAD.exec(line);
  if (head === null || !line.endsWith(']') || line.includes('\n')) return null;
  const rest = line.slice(head[0].length, -1).replace(SMINOS_UNREAD, '');
  const lastBracket = rest.lastIndexOf(']');
  const quoted = rest.startsWith('"') ? quotedAlias(rest) : null;
  if (rest.startsWith('"') && quoted === null) return null;
  let sender: string | null = null;
  for (let at = rest.indexOf(' → ', quoted?.length ?? 1); at >= 0; at = rest.indexOf(' → ', at + 1)) {
    if (!chatTargetAt(rest, at + 3, lastBracket)) continue;
    if (sender !== null) return null;
    sender = rest.slice(0, at);
  }
  return sender;
}

/** Who a sminos frame line says sent the event, or null when the line is not a whole frame. */
export function sminosFrameSender(line: string): string | null {
  return chatFrameSender(line) ?? SMINOS_MESSAGE_FRAME.exec(line)?.[1] ?? null;
}

/**
 * The owners a sminos frame line attests for its sender; null for a frame with any other label or none (P5 O15 M2b,
 * §J). The alias is a quoted one's literal, decoded, or a bare one up to its first `,` or ` (`; the label after it
 * answers only as `, owned by ` and then names, each one token. This is a display of sminos's frame, not a verification:
 * while sminos writes an alias as its writer wrote it, a bare alias can imitate the label.
 */
export function sminosFrameOwners(frame: string): { alias: string; owners: string[] } | null {
  const parts = senderParts(frame);
  if (parts === null || !parts.label.startsWith(OWNED_BY)) return null;
  const owners = parts.label.slice(OWNED_BY.length).split(', ');
  return owners.every((name) => OWNER_NAME.test(name)) ? { alias: parts.alias, owners } : null;
}

/** The alias a sminos frame line names its sender by, without the label after it; null when the line is no whole frame. */
export function sminosFrameAlias(frame: string): string | null {
  return senderParts(frame)?.alias ?? null;
}

/** A frame line's sender split into its alias (a quoted one's literal, decoded) and the label after it. */
function senderParts(frame: string): { alias: string; label: string } | null {
  const sender = sminosFrameSender(frame);
  if (sender === null) return null;
  if (sender.startsWith('"')) {
    const quoted = quotedAlias(sender);
    return quoted === null ? null : { alias: quoted.alias, label: sender.slice(quoted.length) };
  }
  const end = sender.search(BARE_ALIAS_END);
  return end < 0 ? { alias: sender, label: '' } : { alias: sender.slice(0, end), label: sender.slice(end) };
}

/**
 * The text after sminos's receipt marker where it opens with one and a whole frame line follows; else the text. Read only
 * inside the engine's inbox envelope (`parsePeerMessage`) or to recognise a delivery whose frame survives in the
 * transcript. Any other text, a person's own prompt among them, keeps such a line as its words.
 */
function withoutReceipt(text: string): string {
  const end = text.indexOf('\n');
  if (end < 0 || !SMINOS_RECEIPT_LINE.test(text.slice(0, end))) return text;
  const rest = text.slice(end + 1);
  const next = rest.indexOf('\n');
  return next >= 0 && sminosFrameSender(rest.slice(0, next)) !== null ? rest : text;
}

/** A human delivery's whole opening line, where the supervisor or a hook kept the framed prompt as text. */
export function hasHumanFrame(text: string): boolean {
  const body = withoutReceipt(text);
  const end = body.indexOf('\n');
  return end > 0 && sminosFrameSender(body.slice(0, end)) === 'human';
}

/**
 * A sminos message's text as drawn: its frame line (whole, the first, with the text after it), its reply line and its
 * note cut. The note is read only in a text that opens with a frame line: after the reply line is cut, the last
 * paragraph when it is one line opening with `[sminos] ` (`SMINOS_NOTE`), with the sender's words before its blank line;
 * `note` is its words after the marker. One text may hold several frames, each a paragraph: the first is the frame, the
 * rest stay in the words, and the note, written once at the end, is cut the same.
 */
export function sminosParts(body: string): { frame: string | null; body: string; note: string | null } {
  const first = body.split('\n', 1)[0]!;
  const frame = body.includes('\n') && sminosFrameSender(first) !== null ? first : null;
  const words = (frame === null ? body : body.slice(frame.length + 1)).replace(SMINOS_REPLY_LINE, '');
  const note = frame === null ? null : SMINOS_NOTE.exec(words);
  return note === null || note.index === 0 ? { frame, body: words, note: null } : { frame, body: words.slice(0, note.index), note: note[1]! };
}

export function parsePeerMessage(text: string): PeerEnvelope | AgentMessage | null {
  let rest = text.trim();
  rest = SYSTEM_REMINDER.exec(rest)?.[1] ?? rest;
  const header = HEADER.exec(rest);
  if (header) rest = rest.slice(header[0].length);
  const opening = OPENING.exec(rest);
  if (!opening) return null;
  const tag = opening[1]!;
  // The body is what lies inside the tags: up to the last closing tag, so a lookalike in the body (the engine escapes
  // them, §38.23.1) never cuts it short; what follows is the trailer, read only for its lineage and reply suffix.
  const closing = rest.lastIndexOf(`\n</${tag}>`);
  if (closing < opening[0].length - 1) return null;
  const body = rest.slice(opening[0].length, Math.max(closing, opening[0].length));
  const trailer = rest.slice(closing + tag.length + 4);
  const attributes = new Map([...opening[2]!.matchAll(ATTRIBUTE)].map((match) => [match[1]!, match[2]!] as const));
  if (tag === 'agent-message') {
    const from = attributes.get('from');
    return from ? { kind: 'agent', fromAgentId: from, body, handback: HANDBACK_FRAME.test(body), note: null } : null;
  }
  const delivery = {
    midTurn: header === null || header[0].includes('while you were working'),
    lineage: trailer.includes(DESCENDANT_TRAILER) ? 'descendant' : 'peer',
    replyable: !trailer.includes(HOST_INJECTED),
  } as const;
  if (tag === 'teammate-message') {
    return { kind: 'teammate', from: '', fromSession: null, fromName: attributes.get('teammate_id') ?? null, fromMode: null, fromPlugin: null, hopChain: [], body, frame: null, note: null, ...delivery };
  }
  return {
    kind: 'cross-session', from: attributes.get('from') ?? '', fromSession: attributes.get('from-session') ?? null, fromName: attributes.get('from-name') ?? null,
    fromMode: attributes.get('from-mode') ?? null, fromPlugin: attributes.get('from-plugin') ?? null,
    hopChain: attributes.get('hop-chain')?.split(',').filter((hop) => hop.length > 0) ?? [], ...sminosParts(withoutReceipt(body)), ...delivery,
  };
}

// A hand-back's report as the parent received it (C8b): the frame line dropped and each line's two-space indent
// removed (the engine indents every line, so a frame-like line at column zero would be forged). Null for any other body.
export function handbackReport(body: string): string | null {
  const frame = HANDBACK_FRAME.exec(body);
  if (!frame) return null;
  return body.slice(frame[0].length).split('\n').map((line) => line.replace(/^ {2}/, '')).join('\n');
}

// Where the words stand in a text from another session or an agent: inside the engine's envelope, and after a hand-back's
// own line or sminos's (its receipt and its frame line, which names the sender and whose it is). What stands before and
// after them is what the readers above take facts from, so a text cut to its head keeps both (`graph/light-event.ts`).
// Null for a text that opens with none of these, and for one whose frame is itself long.
const FRAME_MAX = 4096;
export function framedWords(text: string): { from: number; to: number } | null {
  const tag = parsePeerMessage(text) === null ? undefined : new RegExp(OPENING.source.replace(/^\^/, '')).exec(text);
  let from = 0;
  let to = text.length;
  if (tag != null) {
    from = tag.index + tag[0].length;
    to = Math.max(from, text.lastIndexOf(`\n</${tag[1]!}>`));
  }
  const words = text.slice(from, Math.min(to, from + FRAME_MAX));
  const drawn = withoutReceipt(words).trimStart(); // the line is read past what stands before a text's first word
  const line = drawn.split('\n', 1)[0]!;
  const lead = HANDBACK_FRAME.exec(words)?.[0].length ?? (drawn.length > line.length && sminosFrameSender(line) !== null ? words.length - drawn.length + line.length + 1 : 0);
  if (from > FRAME_MAX || text.length - to > FRAME_MAX || (tag == null && lead === 0)) return null;
  return { from: from + lead, to };
}

// The speaker label the TUI derives (§38.23.5): the envelope's name, else from the address: a `uds:` socket's basename
// without `.sock`, `(untitled)` for `bridge:`, the raw address for any other scheme; `peer` when both are empty.
export function peerLabel(from: string, fromName: string | null): string {
  if (fromName) return fromName;
  if (from.startsWith('uds:')) return from.slice(from.lastIndexOf('/') + 1).replace(/\.sock$/, '');
  if (from.startsWith('bridge:')) return '(untitled)';
  return from || 'peer';
}

// A message's text as both emission sites read it: the string, or its text blocks joined.
export function messageText(content: string | ContentBlock[]): string {
  return typeof content === 'string' ? content : content.filter((block) => block.type === 'text' && typeof block.text === 'string').map((block) => block.text as string).join('\n');
}

// The X1 event a peer `user` frame or record stands for beside its `user.message` (Design §4): `peer.message` for a
// cross-session or teammate envelope, `subagent.message` for an in-process agent's. `origin` is the frame's or record's own
// `origin` object, which fills what the text never carries (the hop chain) or lacks (Decision Log 22). Null when the
// text is no envelope: the message then stays a plain bubble. A message with no address to answer is not replyable:
// `unknown` is the engine's stand-in for a sender whose envelope gave none (sminos's delivery, `origin.from`), no address.
export function peerEventsOf(text: string, messageUuid: MessageUuid | null, origin?: unknown): PeerMessagePayload | SubagentMessagePayload | null {
  const parsed = parsePeerMessage(text);
  if (parsed === null) return null;
  if (parsed.kind === 'agent') return { kind: 'subagent.message', direction: 'from_child', fromAgentId: parsed.fromAgentId as AgentId, toAgentId: null, text: parsed.body };
  const o = typeof origin === 'object' && origin !== null ? (origin as Record<string, unknown>) : {};
  const string = (value: unknown) => (typeof value === 'string' && value.length > 0 ? value : null);
  const address = (value: unknown) => (string(value) === UNKNOWN_SENDER ? null : string(value));
  const from = address(parsed.from) ?? address(o.from) ?? '';
  const hopChain = Array.isArray(o.hopChain) && o.hopChain.every((hop) => typeof hop === 'string') ? (o.hopChain as string[]) : parsed.hopChain;
  return {
    kind: 'peer.message', messageUuid, from, fromSession: parsed.fromSession, fromName: parsed.fromName ?? string(o.name), fromMode: parsed.fromMode ?? string(o.fromMode),
    fromPlugin: parsed.fromPlugin ?? string(o.plugin), hopChain, text: parsed.body, midTurn: parsed.midTurn, lineage: parsed.lineage,
    replyable: parsed.replyable && from !== '',
  };
}

// E7 M2: what a SendMessage result says about the send, for the transcript's outbound row and the Reply's relay alike.
// The engine reports a send it could not make as data, `{ success: false, message }`, not as an error result (SPEC 38
// §38.24.6; e7-peer-a seq 311); the structured result carries it on both paths, and the JSON text when it is absent. An
// error result (an input the engine refused) is failed with its text, the `<tool_use_error>` tags dropped.
export function sendMessageOutcome(result: { isError: boolean; content: string | ContentBlock[]; structured: unknown }): { ok: true } | { ok: false; message: string } {
  const text = messageText(result.content);
  if (result.isError) return { ok: false, message: text.replace(/<\/?tool_use_error>/g, '').trim() };
  const data = typeof result.structured === 'object' && result.structured !== null ? (result.structured as Record<string, unknown>) : jsonObject(text);
  if (data?.success !== false) return { ok: true };
  return { ok: false, message: typeof data.message === 'string' ? data.message : text };
}

function jsonObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
