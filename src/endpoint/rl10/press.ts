// `press?` on RL10 (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS13 and M5; the words set's README,
// "`press?`"): sminos asks it each time it is about to hand over a reply the words door took, and the endpoint answers
// `words`, `peer` or `refuse` from the proof and the org's state as they are at that moment, or not at all.
//
// This module reads the frame, held to the pinned set's `schema/ask.schema.json` (a frame out of shape is said once and
// not answered); decodes the proof (`pressOfProof`); and reads whether what it decoded is a reply press whose line names
// the ask's `key`, `session` and `text` (`replyPressError` and `inboxActOf`, which press-check.ts may not import). Whether the member may
// is press-check.ts's `judgeHeld`, the one judge, which uses that reading only after the press's org, machine and
// signature were judged. The answer is leave and nothing else: no store call, no record of answers, no fate.
import { isPress } from 'org-protocol';
import { inboxActOf } from '@shared/inbox-store/press';
import { pressOfProof, REPLY_PATTERNS, REPLY_TEXT_MAX, replyLineOf } from '@shared/message-store/reply';
import { judgeHeld, type HeldWord, type PressCheckContext } from '../press-check';

/** The set's `press?`, as sminos sends it. */
export type PressAsk = { t: 'press?'; id: string; project: string; session: string; reply: { key: string; text: string; at: string; proof: string } };

/** The ask schema's own bounds and patterns, beside the line's (`REPLY_PATTERNS`), which press.test.ts holds to it. */
export const ASK_PATTERN = /^[0-9a-f]{24}$/;
export const ASK_PROOF_MAX = 524_288;

/** Contexts that have said a `press?` out of shape: said once each. */
const said = new WeakSet<PressCheckContext>();

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const exactly = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
};
const matches = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value);
/** A string of `min` to `max` characters, counted as JSON Schema counts them (code points). */
const sized = (value: unknown, min: number, max: number): value is string => {
  if (typeof value !== 'string') return false;
  const length = [...value].length;
  return length >= min && length <= max;
};

/** Whether `frame` is the set's `press?`, exactly. */
export function isPressAsk(frame: Record<string, unknown>): frame is PressAsk {
  const { reply } = frame;
  return (
    exactly(frame, ['t', 'id', 'project', 'session', 'reply']) &&
    frame.t === 'press?' &&
    matches(frame.id, ASK_PATTERN) &&
    sized(frame.project, 1, Infinity) &&
    matches(frame.session, REPLY_PATTERNS.uuid) &&
    isObject(reply) &&
    exactly(reply, ['key', 'text', 'at', 'proof']) &&
    matches(reply.key, REPLY_PATTERNS.uuid) &&
    sized(reply.text, 1, REPLY_TEXT_MAX) &&
    matches(reply.at, REPLY_PATTERNS.time) &&
    sized(reply.proof, 1, ASK_PROOF_MAX) &&
    REPLY_PATTERNS.proof.test(reply.proof)
  );
}

/** Reads a `press?` frame by the set's schema and judges it: null for a frame out of shape and for no answer. */
export function decidePress(frame: Record<string, unknown>, check: PressCheckContext): Promise<(() => HeldWord | null) | null> {
  if (!isPressAsk(frame)) {
    if (!said.has(check)) {
      said.add(check);
      check.log('endpoint: sminos sent a `press?` out of its shape; not answered');
    }
    return Promise.resolve(null);
  }
  const { session, reply } = frame;
  const press = pressOfProof(reply.proof);
  const act = isPress(press) ? inboxActOf(press) : null; // the hosted Messages page's, whose replies are the machine's owners' alone
  const line = act?.act === 'reply' ? act.line : isPress(press) ? replyLineOf(press) : null;
  const fits = line !== null && line.key === reply.key && line.session === session && line.text === reply.text;
  return judgeHeld({ session, key: reply.key, text: reply.text, recorded: reply.at, press, fits, ...(act !== null && { machine: true }) }, check);
}
