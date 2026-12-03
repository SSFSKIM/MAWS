// The hosted store's answer (Z3; docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md, Interfaces): what
// became of a press, which a machine sends its hub in parts, and the two calls of a press's road.
//
// The road, for each press a machine is handed. Before anything, the org's state read afresh on the present link:
// until then no press is checked and none is answered, since a state of before could refuse for good a press by a
// device paired since. Then who (`checkPress`, then the member's standing, the read-only setting and the kind's
// switch). Then the key: a press whose key the machine or the door knows, the same press by its fingerprint
// (`pressFingerprint`), is answered as it first was, before anything
// of the record is read, since an act that was applied has itself changed its record. Then the record: the files
// fetched and staged, standing once more, the door.
//
// A press is answered by its first `refusal` or `receipt`, and neither changes. A `refusal` is the machine's, before
// the door, and every one that is sent ends its press: a machine sends one only for what will not come right for that
// press. What may pass is never sent, and the press stays handed and is tried again until the hub expires it: the
// org's state not yet read afresh, a door that is busy or timed out, the spine yielded, a file's fetch that failed for
// the network, a clock the press was signed ahead of. A `receipt` is the JSON object the door printed on its standard
// output, never its error line, word for
// word but for one thing: where it names another session (a sheet's "moved" and "fell back") and the member who
// pressed may not see that session, the machine takes the name out, since the hub knows no kind and cannot. A
// `verdict` is one line's, read later from the record by the line's key (a sheet's step can judge a line days after
// its door appended it); a machine sends one only after its press's receipt was confirmed.
//
// The presses call is a sweep: the hub hands presses in the order `(recorded, key)`, as many as fit a call, and says
// whether more remain; the machine asks for the next page with the last key it was given and starts again from null.
// The answers call's answer disposes of every part sent, each once: `confirmed` is held by the hub, as the first or as
// the same again, and the machine keeps it a week more; `gone` will never be held (the hub no longer knows the press,
// or closed it itself before the answer came, or the part differs from the first, or is a verdict for a press no
// receipt answered), and the machine may forget it at once. A part named in neither is not disposed of, and is sent
// again; a call whose answer was lost is sent again whole.
import { isIsoMillis } from './names.ts';
import { isStoreKey, STORE_ANSWER_MAX_BYTES, STORE_RECORDS_MAX } from './store.ts';
import { canonicalBytes, exactly, isJsonObject, isListOf, isStoreText } from './store-shape.ts';

/**
 * Why a machine refused a press before the door.
 *   malformed      the press is not in its shape
 *   not-here       it names another org or machine
 *   not-proven     no listed device of the member signed it (`detail`: the check's verdict code)
 *   not-theirs     the member has not the standing the act needs
 *   read-only      the machine is set read-only
 *   switched-off   the kind is off at the machine, or the machine has no such kind
 *   old-door       the kind's door is older than the version of its set the press needs
 *   file-missing   a file the press names is not at the hub
 *   too-old        signed more than `STORE_PRESS_MAX_AGE_MS` ago
 * A press signed ahead of the machine's clock (`checkPress`'s `too-new`) is not among them: the clock catches up, so
 * the machine leaves the press handed and tries it again. The hub refuses one at its intake.
 */
export const PRESS_REFUSALS = ['malformed', 'not-here', 'not-proven', 'not-theirs', 'read-only', 'switched-off', 'old-door', 'file-missing', 'too-old'] as const;
export type PressRefusal = (typeof PRESS_REFUSALS)[number];
/** How the hub itself closes a press: the owner's cancel while it waits, 30 days from its signing, its machine removed
 * or silent past its bound. */
export const PRESS_ENDS = ['cancelled', 'expired', 'machine-gone'] as const;
export type PressEnd = (typeof PRESS_ENDS)[number];

type AnswerHead = { v: 1; key: string; at: string };
export type PressAnswer =
  | (AnswerHead & { part: 'refusal'; refusal: PressRefusal; detail?: string })
  | (AnswerHead & { part: 'receipt'; receipt: Record<string, unknown> })
  | (AnswerHead & { part: 'verdict'; line: string; verdict: Record<string, unknown> });
/** One part of an answer by name: its press, its part and, for a verdict and for nothing else, its line. */
export type PressAnswerRef = { key: string; part: 'refusal' | 'receipt' | 'verdict'; line?: string };
/** A press as a page hands it, before the machine has checked it: its key, to answer it by, and the hub's clock. The
 * page's guard holds this much and no more, so one press out of shape is refused `malformed` by itself and does not
 * hold back the presses beside it. A press that passes `checkPress` makes it a `StoredPress` (store-press.ts). */
export type HandedPress = { press: { key: string; [field: string]: unknown }; recorded: string };
/** `after`: null for the oldest presses; else the place of the last press of the page before, which the hub finds its
 * way from whether or not it still holds that press. */
export type StorePressesCall = { v: 1; after: { recorded: string; key: string } | null };
export type StorePressesAnswer = { v: 1; presses: HandedPress[]; more: boolean };
export type StoreAnswersCall = { v: 1; answers: PressAnswer[] };
export type StoreAnswersAnswer = { v: 1; confirmed: PressAnswerRef[]; gone: PressAnswerRef[] };

type FateHead = { key: string; state: 'answered'; at: string };
/** What the hub holds of a press and a page reads: waiting, handed, or answered by the hub's own end, by a machine's
 * refusal, or by a door's receipt with each line's verdict as it comes. */
export type PressFate =
  | { key: string; state: 'waiting' | 'handed' }
  | (FateHead & { end: PressEnd })
  | (FateHead & { refusal: PressRefusal; detail?: string })
  | (FateHead & { receipt: Record<string, unknown>; verdicts: Record<string, Record<string, unknown>> });

const isRefusal = (value: unknown): value is PressRefusal => typeof value === 'string' && (PRESS_REFUSALS as readonly string[]).includes(value);
const isDetail = (value: unknown): boolean => value === undefined || isStoreText(value, 64);
/** A door's word: a JSON object within `STORE_ANSWER_MAX_BYTES`. */
const isDoorWord = (value: unknown): value is Record<string, unknown> => isJsonObject(value) && canonicalBytes(value) <= STORE_ANSWER_MAX_BYTES;

export function isPressAnswer(value: unknown): value is PressAnswer {
  const head = ['v', 'key', 'at', 'part'];
  const headed = (v: Record<string, unknown>) => v.v === 1 && isStoreKey(v.key) && isIsoMillis(v.at);
  if (exactly(value, [...head, 'refusal'], ['detail'])) return value.part === 'refusal' && headed(value) && isRefusal(value.refusal) && isDetail(value.detail);
  if (exactly(value, [...head, 'receipt'])) return value.part === 'receipt' && headed(value) && isDoorWord(value.receipt);
  return exactly(value, [...head, 'line', 'verdict']) && value.part === 'verdict' && headed(value) && isStoreKey(value.line) && isDoorWord(value.verdict);
}

export function isPressAnswerRef(value: unknown): value is PressAnswerRef {
  if (exactly(value, ['key', 'part', 'line'])) return value.part === 'verdict' && isStoreKey(value.key) && isStoreKey(value.line);
  return exactly(value, ['key', 'part']) && (value.part === 'refusal' || value.part === 'receipt') && isStoreKey(value.key);
}

export function isStorePressesCall(value: unknown): value is StorePressesCall {
  if (!exactly(value, ['v', 'after']) || value.v !== 1) return false;
  const { after } = value;
  return after === null || (exactly(after, ['recorded', 'key']) && isIsoMillis(after.recorded) && isStoreKey(after.key));
}

export function isHandedPress(value: unknown): value is HandedPress {
  if (!exactly(value, ['press', 'recorded'])) return false;
  const { press } = value;
  return isJsonObject(press) && isStoreKey(press.key) && isIsoMillis(value.recorded);
}

/** The name of an answer's part: what a confirmation disposes of. */
export function answerRef(answer: PressAnswer): PressAnswerRef {
  return answer.part === 'verdict' ? { key: answer.key, part: answer.part, line: answer.line } : { key: answer.key, part: answer.part };
}
const refName = (ref: PressAnswerRef): string => `${ref.key}\n${ref.part}\n${ref.line ?? ''}`;

/** One page: at most `STORE_RECORDS_MAX` presses, no key twice, and none that promises more with nothing to go on from. */
export function isStorePressesAnswer(value: unknown): value is StorePressesAnswer {
  if (!exactly(value, ['v', 'presses', 'more']) || value.v !== 1 || typeof value.more !== 'boolean') return false;
  const { presses } = value;
  return isListOf(presses, STORE_RECORDS_MAX, isHandedPress, (handed) => handed.press.key) && !(value.more && presses.length === 0);
}

export function isStoreAnswersCall(value: unknown): value is StoreAnswersCall {
  if (!exactly(value, ['v', 'answers'])) return false;
  const { answers } = value;
  return value.v === 1 && isListOf(answers, STORE_RECORDS_MAX, isPressAnswer, (answer) => refName(answerRef(answer))) && answers.length > 0;
}

export function isStoreAnswersAnswer(value: unknown): value is StoreAnswersAnswer {
  if (!exactly(value, ['v', 'confirmed', 'gone']) || value.v !== 1) return false;
  const { confirmed, gone } = value;
  // each part once, in one of the two
  return Array.isArray(confirmed) && Array.isArray(gone) && isListOf([...confirmed, ...gone], STORE_RECORDS_MAX, isPressAnswerRef, refName);
}

function isVerdicts(value: unknown): boolean {
  return isJsonObject(value) && Object.entries(value).every(([line, verdict]) => isStoreKey(line) && isDoorWord(verdict));
}

export function isPressFate(value: unknown): value is PressFate {
  if (exactly(value, ['key', 'state'])) return (value.state === 'waiting' || value.state === 'handed') && isStoreKey(value.key);
  const head = ['key', 'state', 'at'];
  const headed = (v: Record<string, unknown>) => v.state === 'answered' && isStoreKey(v.key) && isIsoMillis(v.at);
  if (exactly(value, [...head, 'end'])) return headed(value) && typeof value.end === 'string' && (PRESS_ENDS as readonly string[]).includes(value.end);
  if (exactly(value, [...head, 'refusal'], ['detail'])) return headed(value) && isRefusal(value.refusal) && isDetail(value.detail);
  return exactly(value, [...head, 'receipt', 'verdicts']) && headed(value) && isDoorWord(value.receipt) && isVerdicts(value.verdicts);
}
