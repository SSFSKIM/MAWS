// P2-D (2026-10-09; the P2 spec docs/doperpowers/plans/2026-10-08-p2-daily-driver.md, child P2-D, G4; the P2 interface
// ledger §1 row `session.recentTurns`): the resume chooser's preview of a session's last turns. Main reads the tail of
// the engine's own transcript (the JSONL the engine writes for a session MAWS runs and one a terminal runs alike), keeps
// the current chain (a rewound branch drops out), maps the records through the engine host's backfill so turn
// boundaries, steers, task notifications and local commands follow the transcript's own rules, and folds the events into
// turns. One bounded read through a read-only handle: no host call, no follow, no engine, no index or unread change.
import type { ContentBlock, SessionEvent } from '@shared/graph/events';
import type { SessionId } from '@shared/graph/ids';
import { RECENT_TURN_ANSWER_MAX, RECENT_TURN_PROMPT_MAX, type RecentTurn, type RecentTurns } from '@shared/ipc/schema/session';
import { isMessageTool, messageCallText } from '@shared/owner/message-call'; // P4-R7
import { relayedMessageOf } from '@shared/owner/relayed';
import { messageLine, previewLine } from '@shared/owner/preview';
import { withoutLinkedReads } from '@shared/maws/linked-read'; // P4-A3
import { formTextInPlace } from '@shared/engine/form-in-place'; // ticket 733a
import { slashCommandLine } from '@shared/wire/local-command';
import { currentChain, LastPromptAnchorSchema, TranscriptRecordSchema, withResponseGroups, type Delivery, type TranscriptRecord } from '@shared/wire/transcript';
import { answerEnvelopeOf, answerOutsideTranscript } from '@shared/engine/persons-message'; // ticket 704
import { createBackfillContext, isHumanPrompt, isTaskNotification, localCommandKind, recordToEvents } from '../../engine-host/fs/backfill';
import { jsonLines, readTailSized, type OpenFile } from '@shared/fs/read-tail';

// How much of the transcript's end is read: enough for a handful of turns with their tool rounds (a long tool result can
// fill it, in which case fewer turns come back and `earlier` says more exist).
export const RECENT_TURNS_TAIL_BYTES = 256 * 1024;

export const NO_TURNS: RecentTurns = { turns: [], earlier: false, source: 'none' };

// P4-A3: a linked read sent with a prompt is not the prompt's words. Ticket 733a (Design 4): one of MAWS's forms reads
// with its segments in place
const inPlace = (text: string): string => formTextInPlace(text) ?? text;
const textOf = (content: string | ContentBlock[]): string =>
  typeof content === 'string' ? inPlace(content) : withoutLinkedReads(content).map((block) => (block.type === 'text' && typeof block.text === 'string' ? inPlace(block.text) : block.type === 'image' ? '[Image]' : '')).filter(Boolean).join('\n');

// What a human prompt reads as in the preview: a slash command as typed, `!` before a bash command, MAWS's answer
// envelope as an answer reads outside the transcript (ticket 704, ruling A: nothing, so the turn it opened has no
// prompt), else its text. The backfill has already told a joined message as the person's message and its envelopes'.
function promptText(event: Extract<SessionEvent, { kind: 'user.message' }>): string {
  if (event.bash?.part === 'input') return `! ${event.bash.command}`;
  const text = textOf(event.content);
  if (answerEnvelopeOf(event.content) !== null) return answerOutsideTranscript(text);
  return (slashCommandLine(text) ?? text).trim();
}

// The uuid of the record the current chain ends at, by the engine host's follower rules (chain-follower.ts) in one pass:
// the last record with a uuid not written before (a uuid is written once) that is not `progress` (never a leaf; a child
// naming one walks through it), unless a rewind anchor after it (`last-prompt`, `rewound: true`) names the record the
// conversation went back to; a record written after the anchor is the leaf again. The anchor's target may lie before
// the window.
function leafUuidOf(records: readonly TranscriptRecord[]): string | null {
  const seen = new Set<string>();
  let leaf: string | null = null;
  for (const record of records) {
    if (typeof record.uuid === 'string') {
      if (seen.has(record.uuid)) continue;
      seen.add(record.uuid);
      if (record.type !== 'progress') leaf = record.uuid;
    } else {
      const anchor = LastPromptAnchorSchema.safeParse(record);
      if (anchor.success && anchor.data.rewound === true && anchor.data.leafUuid !== undefined) leaf = anchor.data.leafUuid;
    }
  }
  return leaf;
}

// The chain follower's delivery classing of a record (chain-follower.ts, `dispatchLine`, `Skeleton.delivery`), which
// withResponseGroups reads to tell a hook's attachment beside a parallel response from a prompt that branches off it.
export function deliveryOf(record: TranscriptRecord): Delivery {
  if (isHumanPrompt(record) || record.isCompactSummary === true || (record.type === 'system' && record.subtype === 'compact_boundary')) return null;
  if (record.type === 'attachment' || record.type === 'system' || isTaskNotification(record)) return 'interleave';
  return (record.type === 'user' && record.isMeta === true) || (record.type === 'assistant' && record.isApiErrorMessage === true) ? 'tail' : null;
}

interface Building {
  turn: RecentTurn;
}

// The turns the transcript text's records stand for, oldest first, the last `limit` of them. `cut` says the text starts
// mid-file (its first line was dropped), so a chain that does not reach its root has earlier turns.
export function recentTurnsOf(text: string, limit: number, cut: boolean): RecentTurns {
  const records: TranscriptRecord[] = [];
  for (const line of jsonLines(text)) {
    const parsed = TranscriptRecordSchema.safeParse(line);
    if (parsed.success && parsed.data.isSidechain !== true) records.push(parsed.data);
  }
  const leafUuid = leafUuidOf(records);
  // no whole record in the window (one larger than it was cut): the conversation exists, its turns lie before the window
  if (leafUuid === null) return { turns: [], earlier: cut, source: 'transcript' };
  const leaf = records.find((record) => record.uuid === leafUuid);
  // a rewind to a record before the window: the kept chain is not in it, and the discarded branch is no fallback
  if (leaf === undefined) return { turns: [], earlier: cut, source: 'transcript' };
  // the walk from the leaf: currentChain starts at the last record with a uuid, so the leaf goes last; then a parallel
  // response's blocks and results the walk passed by rejoin, as the chain follower keeps them
  const chain = withResponseGroups(currentChain([...records, leaf]).chain, records, deliveryOf);
  const sessionId = (chain.find((r) => typeof r.sessionId === 'string')?.sessionId ?? 'unknown') as SessionId;
  const ctx = createBackfillContext({ sessionId, agent: null });
  const turns: RecentTurn[] = [];
  // P4-R7: message calls awaiting their results, each with its own turn. One still pending when that turn closes sent
  // nothing: it is a tool call of the turn, as the transcript draws it (the engine's cell, which its divider counts). A
  // turn closes at the next turn's start or at its end, and every pending call is in the turn that closes then; one
  // still pending when the walk ends stays uncounted, since its turn may still be running.
  const messages = new Map<string, { line: string | null; at: string; turn: RecentTurn }>();
  const closeMessages = () => {
    for (const message of messages.values()) message.turn.toolCalls += 1;
    messages.clear();
  };
  let open: Building | null = null;
  const current = (): Building => {
    if (open === null) {
      open = { turn: { prompt: null, answer: null, toolCalls: 0 } };
      turns.push(open.turn);
    }
    return open;
  };
  for (const record of chain) {
    // a slash command's caveat and output are the engine's, and fold into the command's turn
    const commandOutput = localCommandKind(record) === 'caveat' || localCommandKind(record) === 'output';
    for (const event of recordToEvents(record, ctx)) {
      if (event.kind === 'turn.started') {
        closeMessages();
        open = { turn: { prompt: null, answer: null, toolCalls: 0 } };
        turns.push(open.turn);
      } else if (event.kind === 'user.message') {
        // the prompt that opened the turn: a human's, never a synthetic, a peer's, a task notification's, a marker, a
        // command's output or a bash command's output (the turn it opens shows nothing)
        if (event.isSynthetic || (event.origin !== null && event.origin !== 'human') || commandOutput || event.bash?.part === 'output') continue;
        const building = current();
        const text = promptText(event);
        if (building.turn.prompt === null && text !== '') building.turn.prompt = { text: text.slice(0, RECENT_TURN_PROMPT_MAX), at: event.at };
      } else if (event.kind === 'assistant.block.complete') {
        if (event.block.type !== 'text' || typeof event.block.text !== 'string' || event.isApiErrorMessage === true) continue;
        const line = previewLine(event.block.text, RECENT_TURN_ANSWER_MAX);
        if (line !== null) current().turn.answer = { text: line, at: event.at };
      } else if (event.kind === 'tool.use') {
        // P4-R7: a message tool's call is the turn's message, not one of its tool calls; it counts once accepted
        const message = isMessageTool(event.toolName) ? messageCallText(event.input) : null;
        if (message !== null) messages.set(event.toolUseId, { line: messageLine(message, RECENT_TURN_ANSWER_MAX), at: event.at, turn: current().turn });
        else current().turn.toolCalls += 1;
      } else if (event.kind === 'tool.result') {
        const message = messages.get(event.toolUseId);
        if (message === undefined) continue;
        messages.delete(event.toolUseId);
        if (event.isError) message.turn.toolCalls += 1; // refused: the engine's tool row, as the transcript draws it
        else if (message.line !== null) message.turn.answer = { text: message.line, at: message.at };
      } else if (event.kind === 'subagent.message') {
        const relayed = relayedMessageOf(event);
        const line = relayed === null ? null : messageLine(relayed.text, RECENT_TURN_ANSWER_MAX);
        if (line !== null) current().turn.answer = { text: line, at: event.at };
      } else if (event.kind === 'turn.ended') {
        closeMessages();
      }
    }
  }
  const shown = turns.filter((turn) => turn.prompt !== null || turn.answer !== null || turn.toolCalls > 0);
  const first = chain[0];
  // the chain reached a root (a first record or a compaction's boundary) inside the window, or there is more to read
  const rooted = first.parentUuid === null || first.parentUuid === undefined;
  const earlier = shown.length > limit || (cut && !rooted) || (rooted && first.type === 'system' && first.subtype === 'compact_boundary');
  return { turns: shown.slice(-limit), earlier, source: 'transcript' };
}

// The read: the transcript at `path` (null: the session has none known), its last RECENT_TURNS_TAIL_BYTES.
export async function readRecentTurns(path: string | null, limit: number, open?: OpenFile, tailBytes = RECENT_TURNS_TAIL_BYTES): Promise<RecentTurns> {
  if (path === null) return NO_TURNS;
  const tail = await readTailSized(path, tailBytes, open);
  if (tail === null) return NO_TURNS;
  return recentTurnsOf(tail.text, limit, tail.size > tailBytes);
}

