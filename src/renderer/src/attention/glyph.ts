// The session status glyph (C5 execution document, Derivations, glyph table; residue *Glyphs*): one derivation for
// sidebar row, tab and card (§5.7). First matching row wins. Tones name X7 tokens; labels are the `aria-label`, and the
// text equivalent also keys the drawing (AttentionSymbol); Working and Idle, unread share a dot but not a shape.
// P5 O9 M6 (the owner's Q1): a session a terminal or a
// background job holds reads like any MAWS session while MAWS drives it through its sminos bridge (its digest then reads
// the bridge's live phase, never `foreign`), its open items first; the holder glyph stays for one with no live bridge.
import { ATTENTION_HEADINGS } from '@shared/attention/headings';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionRecord } from '@shared/graph/session';
import type { SessionDigest } from '@shared/ipc/schema';
import { isInBackground, isWorking, KNOWN_AT_REST, listedStateOf, saysItWaits } from '../sessions/listed-state'; // P5 O7 M10
import type { ListedSession } from '../stores/sessions';
import { isActionable, waits } from '@shared/attention/kinds';
import { isSheetItem } from '@shared/attention/sheet-item';
import { BOARD_HEADING, isBoardItem } from '@shared/attention/board-item'; // the Task Board's B3 M3

export type Glyph = { char: string; tone: 'accent' | 'warning' | 'info' | 'danger' | 'faint'; label: string; pulse: boolean };

const glyph = (char: string, tone: Glyph['tone'], label: string, pulse = false): Glyph => ({ char, tone, label, pulse });

/** A session whose turn is over while commands or agents of its own go on, as its mark and its lines say it. */
export const IN_BACKGROUND = 'Working in the background';

/** RW6: a session one of whose messages came back unsent and waits for the person (`useMessageBack`), its mark in the look of what needs them. */
export const MESSAGE_BACK: Glyph = glyph('◐', 'warning', 'Message not sent');
/** The mark, unless it says already that something in the session waits or went wrong. */
export const withBack = (shown: Glyph, back: boolean): Glyph => (back && ['●', '○', '◌', '✓', '⌁'].includes(shown.char) ? MESSAGE_BACK : shown);

/** What is said of a session's work is of when its machine was last heard, while it is out of reach (RW5). */
export const LAST_HEARD = 'when last heard';
/** The mark as it is drawn then: still, and what says only that it works, muted. */
export const outOfReach = (shown: Glyph): Glyph => (!shown.pulse ? shown : { ...shown, pulse: false, ...(shown.tone === 'accent' && { tone: 'faint' as const, label: `${shown.label} ${LAST_HEARD}` }) });

const TROUBLE: Partial<Record<AttentionItem['kind'], string>> = {
  error: 'Needs you: error',
  interrupted: 'Needs you: interrupted',
  auto_mode_unavailable: 'Needs you: auto mode unavailable',
};

// The owner's ruling (2026-10-30; it withdraws E11 F2b's "Ended with an error"): an error seen or dismissed leaves no
// glyph of its own; the transcript shows what happened, and the session reads as what it is now. P5 O7 M10: another
// machine's lane B record, which has no digest, reads its listing's word as its listed row did (`listedStateOf`), its
// open items first and an unread idle one "Idle, unread"; `listed` is the listing the sessions store holds at its address.
export function glyphFor(record: SessionRecord, digest: SessionDigest | null, pending: AttentionItem[], listed?: ListedSession): Glyph {
  const { holder } = record;
  const open = pending.filter((i) => waits(i) && isActionable(i));
  const unbridged = open.length === 0 && (digest === null || digest.phase === 'foreign'); // P5 O9 M6
  if (holder.kind === 'terminal' && unbridged) return glyph('⌁', 'info', 'Live in terminal');
  if (holder.kind === 'background_job' && unbridged) return glyph('⌁', 'info', 'Live as background job');
  // W7: MAWS runs it and a foreign process resumed it too (contested); MAWS yields once that process writes
  if (holder.kind === 'self' && holder.contestedBy !== undefined) return glyph('⇄', 'warning', holder.contestedBy.kind === 'terminal' ? 'Contested: also live in terminal' : 'Contested: also live as background job');

  const waiting = openGlyph(open, isWorking(digest, listed)); // the Task Board's B3: a task's mark pulses mid-turn
  if (waiting !== null) return waiting;
  const word = listedStateOf(digest, listed); // P5 O7 M10
  if (word !== null) return byWord(word, record.unread);
  return saysItWaits(digest, listed) ? byWord('waiting', record.unread) : byDigest(digest, record.unread);
}

function byDigest(digest: SessionDigest | null, unread: boolean): Glyph {
  switch (digest?.phase) {
    case 'working':
    case 'starting':
      return glyph('●', 'accent', 'Working', true);
    case 'failed':
      return glyph('✕', 'danger', 'Failed');
  }
  if (digest?.phase === 'exited') return glyph('✓', 'faint', 'Done');
  if (isInBackground(digest)) return glyph('●', 'accent', IN_BACKGROUND, true); // its turn is over, and it is not
  return idleGlyph(unread);
}

const idleGlyph = (unread: boolean): Glyph => (unread ? glyph('●', 'faint', 'Idle, unread') : glyph('○', 'faint', 'Idle'));
/** RW10 G3: a listing's word that nobody here knows says nothing of whether the session runs, which is not that it rests. */
export const NOT_KNOWN: Glyph = glyph('◌', 'faint', 'State not known');
const byWord = (word: string, unread: boolean): Glyph => wordGlyph(word) ?? (KNOWN_AT_REST.has(word) ? idleGlyph(unread) : NOT_KNOWN);

// What the open actionable items give, in order: the items that are neither a sheet question nor a board item first; then
// a board item's mark, the task's (the Task Board's B3, Q11 and N4 to N6: "Task for you" in the warning tone, pulsing
// while the session works); then sheet questions standing alone, calm (L5, the composite's writer, 2026-11-27). A sheet
// question beside a task gives the task's mark, and beside anything else that other item's glyph. Null with none open.
function openGlyph(open: AttentionItem[], working: boolean): Glyph | null {
  const others = waitingGlyph(open.filter((item) => !isSheetItem(item.id) && !isBoardItem(item.id)));
  if (others !== null) return others;
  if (open.some((item) => isBoardItem(item.id))) return glyph(BOARD_HEADING.char, BOARD_HEADING.tone, BOARD_HEADING.text, working);
  return waitingGlyph(open.filter((item) => isSheetItem(item.id)));
}

// What the open actionable items ask for, the first matching row of the table; null with none.
function waitingGlyph(open: AttentionItem[]): Glyph | null {
  if (open.some((i) => i.kind === 'question')) return glyph('?', 'warning', 'Question');
  // P2-C start (2026-10-10; the P2-C document, M6): the owner channel's question an agent can wait on, then its must-read
  if (open.some((i) => i.kind === 'async_input')) return glyph(ATTENTION_HEADINGS.async_input.char, 'info', ATTENTION_HEADINGS.async_input.text);
  if (open.some((i) => i.kind === 'essential_unread')) return glyph(ATTENTION_HEADINGS.essential_unread.char, 'accent', ATTENTION_HEADINGS.essential_unread.text);
  // P2-C end
  if (open.some((i) => i.kind === 'plan')) return glyph('◇', 'info', 'Plan review');
  const trouble = open.find((i) => TROUBLE[i.kind] !== undefined);
  if (trouble) return glyph('!', 'danger', TROUBLE[trouble.kind]!);
  if (open.length > 0) return glyph('◐', 'warning', 'Needs approval');
  return null;
}

// P5 O8 M2 ("Drawing", the state table): another machine's listed session, by its listing's state word (sminos's), drawn
// with the glyphs above. O9's Q1 (how a terminal session's glyph reads) governs lane A rows too; until it is answered they
// read these live glyphs. P5 O7 M6: its machine's attention feed, when it holds open items for it, says what it waits for
// (the record's rows above), whatever the listing's word.
// RW10 G3: with what its machine told of it (`digest`, sessions/told.ts), it has the glyph a session here has; the listing's
// word stands where nothing was told, and for a terminal's.
export function listedGlyph(listed: Pick<ListedSession, 'state'>, pending: AttentionItem[] = [], digest: SessionDigest | null = null, unread = false): Glyph {
  const open = pending.filter((i) => waits(i) && isActionable(i));
  const told = digest !== null && digest.phase !== 'foreign';
  return openGlyph(open, told ? isWorking(digest) : listed.state === 'busy') ?? (told && !(digest.phase === 'waiting' && listed.state === 'waiting') ? byDigest(digest, unread) : byWord(listed.state, unread));
}

const STOPPED = 'Stopped';
// The word cut (N155): a glyph whose word a line keeps at rest beside where the glyph stands, since the glyph alone does
// not tell it from another state's: Stopped draws Done's ✓. Null for every other glyph, whose word is its name.
export const wordAtRest = (shown: Glyph): string | null => (shown.label === STOPPED ? shown.label : null);

// A listing's word as the glyph table draws it; null for idle and any word it doesn't know (`byWord`).
export function wordGlyph(state: string): Glyph | null {
  switch (state) {
    case 'busy':
      return glyph('●', 'accent', 'Working', true);
    case 'waiting':
      return glyph('◐', 'warning', 'Needs you');
    case 'failed':
      return glyph('✕', 'danger', 'Failed');
    case 'done':
    case 'retired':
      return glyph('✓', 'faint', 'Done');
    case 'stopped': // the owner's decision (2026-11-19): kept listed after its process ended, reopenable; only the word differs
      return glyph('✓', 'faint', STOPPED);
    default:
      return null;
  }
}
