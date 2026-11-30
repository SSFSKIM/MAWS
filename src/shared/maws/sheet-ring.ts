// The question sheet's ring (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, §V; the composite's §5.4):
// the one frame MAWS writes for a delivery in a MAWS-run session. Its whole text is a constant sentence followed by the
// mark, one invisible character no trimming removes; the tool inside the session (sminos's sheet) fills it with the ready
// envelope or drops it, on exact equality of the text it is given with this constant. sminos holds the same bytes as
// `RING` and `RING_DROP` (`sminos/hooks/mods/sheet-model.tsx`); the two are held together through M2's recordings
// (`sheet-ring.test.ts`), never by reading the other repository. Pure: the engine host, the spine and the renderer read it.
import type { SendContent } from '../engine/session-state-store';

/** The mark: one invisible character no trimming removes (U+2060, WORD JOINER), written as an escape. */
export const SHEET_MARK = '\u2060';
/** The composite's sentence (§5.4). */
export const SHEET_SENTENCE = 'The human answered questions on your sheet.';
/** The ring's whole text; sminos's `RING` is the same bytes. */
export const SHEET_RING = SHEET_SENTENCE + SHEET_MARK;
/** The reason the tool gives the engine when it drops a ring; sminos's `RING_DROP` is the same bytes. */
export const SHEET_RING_DROP = 'nothing is ready on the sheet';
/** The wait after the first, second and third ring since `main` last changed. */
export const RING_STILL_MS = [2_000, 15_000, 120_000] as const;
/** The fourth ring since `main` last changed is the last until it changes; no wait follows it. */
export const RING_STILL_MAX = 4;
/** Rings of one process that ran the model and landed nothing; past them that process is rung no more. */
export const RING_BARE_MAX = 2;
/** The ringer's recheck while the predicate's readiness row fails: 2 s, doubling to a minute. */
export const RECHECK_MS = { first: 2_000, cap: 60_000 } as const;
/** The bound of `engine.sheetOwed`: sessions in a table, and keys in one of a session's lists. */
export const SHEET_OWED_MAX = 10_000;

/**
 * Whether an outcome the engine gives a prompt is the tool's drop of a ring (§Y): kind `dropped_by_hook` and the tool's
 * own reason, as the wire's `prompt_submit_outcome` and the transcript's `promptSubmitEnding.ending` both name it. Any
 * other outcome, a hook's drop of a person's prompt among them, is not.
 */
export function isRingDrop(outcome: unknown): boolean {
  const read = typeof outcome === 'object' && outcome !== null ? (outcome as { kind?: unknown; reason?: unknown }) : null;
  return read?.kind === 'dropped_by_hook' && read.reason === SHEET_RING_DROP;
}

/**
 * Whether a transcript record is the engine's warning for the tool's drop of a ring (§Y; the file names the outcome
 * `promptSubmitEnding.ending`). It is no activity of the session's: the last record's time, which the unread rule and the
 * session's recency read, passes over it (F39; M6's live run).
 */
export function isRingDropRecord(record: { type?: unknown; subtype?: unknown; promptSubmitEnding?: unknown }): boolean {
  return record.type === 'system' && record.subtype === 'informational' && isRingDrop((record.promptSubmitEnding as { ending?: unknown } | undefined)?.ending);
}

/**
 * A person's text as MAWS writes it (§V, "A person's frame is never a ring"): a text that holds the ring's own text (the
 * sentence with the mark right after it) has every mark taken out; any other text is returned as it is. One text at a
 * time, nothing joined or trimmed: the engine trims each block and joins blocks with a line break before the tool reads
 * them, so only a text that held the sentence and the mark together could reach the tool as the ring (M2's P9).
 */
export function personText(text: string): string {
  return text.includes(SHEET_RING) ? text.split(SHEET_MARK).join('') : text;
}

/** `personText` over a message's content: the string, or each text block by itself; every other block as it is. */
export function personContent(content: SendContent): SendContent {
  if (typeof content === 'string') return personText(content);
  let changed = false;
  const blocks = content.map((block) => {
    if (block.type !== 'text' || typeof block.text !== 'string') return block;
    const text = personText(block.text);
    if (text === block.text) return block;
    changed = true;
    return { ...block, text };
  });
  return changed ? blocks : content;
}
