// The phone's binding (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q1,
// V6 to V8; the composite's §6, "What it writes"; Y4): a phone's put names, beside each answer and each dismissal, the
// question it was shown, by id, revision and a digest of the question's own fields, and the machine side admits a line
// only where the record holds that question open now. The page computes the digests itself, so this keeps an act from
// landing on something other than what was pending when the person confirmed; it cannot make untrusted code honest.
//
// One function for both sides: desk-web and the daemon's Node both have WebCrypto, and the canonical form is
// org-protocol's (RFC 8785, as src/shared/host/request-digest.ts). Pure but for the digest's `crypto.subtle`: no Node
// builtin, no DOM. The components import neither this file nor ./cards.ts.
import { canonicalize, utf8 } from 'org-protocol';
import type { SheetLine, SheetModel, SheetQuestion, StoredQuestion } from './model';
import type { SheetBound } from './bound';

export { SHEET_BOUND_MAX, SheetBoundSchema, type SheetBound } from './bound';

/**
 * The value a question's digest is taken over: the fields the person reads and, of each reference, what its viewer shows
 * and reads it by. Never what moves without the question changing: `queued`, `handle`, a reference's `changed`, its
 * `abs`, size and time. Every absent optional field is null, so an absent description and an empty one differ. The
 * record's question gives the same value as the model's (H4: the reader judges a press's bound on the record's).
 */
export function boundQuestion(question: StoredQuestion): unknown {
  const { asker } = question;
  return {
    id: question.id,
    revision: question.revision,
    asker: asker === 'main' ? 'main' : { agentId: asker.agentId, name: asker.name },
    question: question.question,
    header: question.header ?? null,
    options: question.options.map((option) => ({ label: option.label, description: option.description ?? null, preview: option.preview ?? null, recommended: option.recommended === true })),
    multiSelect: question.multiSelect,
    context: question.context ?? null,
    askedAt: question.askedAt,
    callId: question.callId,
    references: question.references.map((reference) => ({
      sha256: reference.sha256,
      path: reference.path,
      kind: reference.kind,
      lines: reference.lines ?? null,
      startLine: reference.startLine ?? null,
      numLines: reference.numLines ?? null,
      mediaType: reference.mediaType ?? null,
    })),
  };
}

const hex = (digest: ArrayBuffer): string => Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Lowercase hex SHA-256 of the UTF-8 bytes of canonicalize(boundQuestion(question)). */
export async function questionDigest(question: SheetQuestion): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', utf8(canonicalize(boundQuestion(question)))));
}

/** The one sentence a phone's put is refused with when a line does not match the record; it says not which line. */
export const BOUND_REFUSED = 'The sheet changed since this was shown. Nothing was sent.';

/**
 * The machine side's check of a phone's put (V8), on a model verified by the read made for this act: null where every
 * line is admitted, else BOUND_REFUSED. A line whose key the record already knows passes (the step answers it with
 * what became of it); any other line names no image; an answer or a dismissal needs exactly one bound entry, its
 * question open now at that revision with that digest; a retraction needs its target queued in the record as an answer
 * or a dismissal. A
 * bound entry that names no answer or dismissal line of the act refuses it too: a put says nothing it does not use.
 */
export async function checkBound(model: SheetModel | null, lines: readonly SheetLine[], bound: readonly SheetBound[]): Promise<string | null> {
  if (model === null) return BOUND_REFUSED;
  const bindable = new Set(lines.filter((line) => line.kind !== 'retract').map((line) => line.key));
  const entries = new Map<string, SheetBound>();
  for (const entry of bound) {
    if (!bindable.has(entry.key) || entries.has(entry.key)) return BOUND_REFUSED;
    entries.set(entry.key, entry);
  }
  const sent = new Map(model.sent.map((entry) => [entry.key, entry]));
  for (const line of lines) {
    if (sent.has(line.key)) continue;
    if ((line.images?.length ?? 0) > 0) return BOUND_REFUSED; // the phone cannot paste: an image names another surface's upload
    if (line.kind === 'retract') {
      const target = line.target === undefined ? undefined : sent.get(line.target);
      if (target === undefined || target.state !== 'queued' || (target.kind !== 'answer' && target.kind !== 'dismiss')) return BOUND_REFUSED;
      continue;
    }
    const entry = entries.get(line.key);
    if (entry === undefined || entry.id !== line.id) return BOUND_REFUSED;
    if (line.kind === 'answer' && entry.revision !== line.revision) return BOUND_REFUSED;
    const question = model.open.find((open) => open.id === entry.id);
    if (question === undefined || question.revision !== entry.revision) return BOUND_REFUSED;
    const digest = await questionDigest(question).catch(() => null); // a string canonicalize refuses matches no digest
    if (digest !== entry.digest) return BOUND_REFUSED;
  }
  return null;
}
