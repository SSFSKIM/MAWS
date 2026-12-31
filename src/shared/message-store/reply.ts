// A reply as a press of the hosted store, and the words door it reaches (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md,
// MS10 and MS12; Interfaces, "The kind"): the owner's reply to a session is a press of kind `message` whose one line is
// the line of sminos's words door less `press`, which the machine adds. Written by hand to the subset of the pinned
// set's schemas (`words/set/`, whose provenance is `words/PROVENANCE.md`), which `reply.test.ts` holds these guards to.
// The `message` kind (src/endpoint/message/press.ts) and the endpoint's answer to `press?` (M5) read a press through
// `replyPressError` and nothing else, and the kind reads the door's printed verdict through `isWordsVerdict`.
//
// What the schema does not say and a parsed line cannot show: `v` written `1.0`. A press arrives parsed, so the line
// written to the door is the signed line serialised again (`doorLine`), whose `v` reads `1`.
//
// The proof is the press itself, as the press check proved it, in the protocol's canonical form (`canonicalize`), UTF-8,
// base64url with no padding: sminos carries it whole and reads nothing in it, and the endpoint reads it back alone when
// sminos asks `press?` (`pressOfProof`). A press is at most `STORE_PRESS_MAX_BYTES`, so a proof is within the set's bound.
//
// Pure: no Node builtin and no DOM, so a page can hold a reply it writes to the same table.
import { base64urlDecode, base64urlEncode, canonicalize, isStoreId, type Press } from 'org-protocol';
import { MESSAGE_KIND } from './records';

/** The words door's set a reply needs: version 1's line, with `press`. */
export const WORDS_DOOR_SET = 1;
/** The one act of the words door. */
export const REPLY_ACT = 'reply';

/** One line of a reply press as it is signed: the words set's line less `press`. */
export type ReplyLine = { v: 1; key: string; act: 'reply'; session: string; text: string };
/** The line's fields, exactly, in the set's order. */
export const REPLY_FIELDS = ['v', 'key', 'act', 'session', 'text'] as const;
/** The set's bound on a reply's text, in characters as the schema counts them. */
export const REPLY_TEXT_MAX = 20_000;

/** The schemas' patterns, by their `$defs` names. */
export const REPLY_PATTERNS = {
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  time: /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$/,
  proof: /^[A-Za-z0-9+/=_.-]+$/,
} as const;

/** Set 2 adds app sessions waiting for a reopen. Only `lane` is a memory release that mail itself reverses. */
export const WORDS_HOLDS = ['config', 'transcript', 'cwd', 'protected', 'mode', 'failed', 'lane', 'app-stop', 'app-fault', 'app'] as const;

/** One verdict the door prints for a line, in one of the set's shapes (its `--set` line is none). */
export type WordsVerdict =
  | { v: 1; key: string; act: 'reply'; verdict: 'applied'; delivery: 'running' | 'waking'; words: string }
  | { v: 1; key: string; act: 'reply'; verdict: 'applied'; delivery: 'held'; hold: (typeof WORDS_HOLDS)[number]; words: string }
  | { v: 1; key: string; act: 'reply'; verdict: 'refused'; reason?: 'key-reused'; words: string };

/** What the kind asks of mawsd for a reply (src/mawsd/message-seam.ts). No call throws; each loads the spine as an event. */
export interface WordsDoor {
  /** `sminos words act --set`. `token` names the installed sminos; an answer is kept for it. */
  doorSet(): Promise<{ is: 'set'; set: number; acts: string[]; token: string } | { is: 'none'; token: string } | { is: 'unknown' }>;
  /**
   * One line to `sminos words act`, run only where the installed sminos is the one `token` names and `stands`, asked
   * synchronously once the command is found and before it is spawned, is true; else not started.
   */
  act(line: string, token: string, stands: () => boolean): Promise<{ started: false } | { started: true; timedOut: boolean; code: number | null; stdout: string }>;
}

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** Exactly these own keys, no more and no fewer. */
const exactly = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
};
const matches = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value);
/** 1 to `REPLY_TEXT_MAX` characters, counted as the schema counts them, with no lone surrogate. */
const isText = (value: unknown): value is string => {
  if (typeof value !== 'string' || LONE_SURROGATE.test(value)) return false;
  const length = [...value].length;
  return length >= 1 && length <= REPLY_TEXT_MAX;
};

/** Whether `value` is the set's line less `press`, in its exact shape. */
export function isReplyLine(value: unknown): value is ReplyLine {
  return (
    isObject(value) &&
    exactly(value, REPLY_FIELDS) &&
    value.v === 1 &&
    matches(value.key, REPLY_PATTERNS.uuid) &&
    value.act === REPLY_ACT &&
    matches(value.session, REPLY_PATTERNS.uuid) &&
    isText(value.text)
  );
}

/**
 * Why a press is not a reply press in shape, or null: `admit`'s whole reading of it (MS10). A reply press is of kind
 * `message`, names no bound and no file, carries exactly one line, which is the set's line less `press`, and names as its
 * record nothing or a store id, which no machine reads further.
 */
export function replyPressError(press: Press): string | null {
  if (press.kind !== MESSAGE_KIND) return 'kind';
  if (press.record !== null && !isStoreId(press.record)) return 'record';
  if (press.bound !== null) return 'bound';
  if (!Array.isArray(press.bytes) || press.bytes.length !== 0) return 'bytes';
  if (!Array.isArray(press.lines) || press.lines.length !== 1) return 'lines';
  return isReplyLine(press.lines[0]) ? null : 'line';
}

/** The press's one line, where the press is a reply press; else null. */
export function replyLineOf(press: Press): ReplyLine | null {
  return replyPressError(press) === null ? (press.lines[0] as ReplyLine) : null;
}

/** MS10: the press as proved, canonical, UTF-8, base64url with no padding. */
export function proofOf(press: Press): string {
  return base64urlEncode(new TextEncoder().encode(canonicalize(press)));
}

/**
 * MS10, read back: the value a proof encodes; null for what is no such encoding (not base64url's one spelling, not UTF-8,
 * not JSON, or JSON that is not the canonical form of what it holds). What it answers is not yet a press: its reader
 * holds it to one.
 */
export function pressOfProof(proof: string): unknown | null {
  if (proof === '') return null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(base64urlDecode(proof));
    const value = JSON.parse(text) as unknown;
    return canonicalize(value) === text ? value : null;
  } catch {
    return null;
  }
}

/**
 * The bytes written to the door for a signed line: that line serialised again, so its `v` reads `1`, with `press` added
 * (`at` the time the hub recorded the press, `proof` the press as proved) and nothing else changed (MS10).
 */
export function doorLine(line: ReplyLine, press: { at: string; proof: string }): string {
  return JSON.stringify({ v: 1, key: line.key, act: REPLY_ACT, session: line.session, text: line.text, press: { at: press.at, proof: press.proof } });
}

/** One verdict the door prints, in one of the set's shapes. */
export function isWordsVerdict(value: unknown): value is WordsVerdict {
  if (!isObject(value) || value.v !== 1 || !matches(value.key, REPLY_PATTERNS.uuid) || value.act !== REPLY_ACT || typeof value.words !== 'string') return false;
  const keys = (...more: string[]) => exactly(value, ['v', 'key', 'act', 'verdict', ...more, 'words']);
  switch (value.verdict) {
    case 'applied':
      if (value.delivery === 'running' || value.delivery === 'waking') return keys('delivery');
      return value.delivery === 'held' && keys('delivery', 'hold') && (WORDS_HOLDS as readonly unknown[]).includes(value.hold);
    case 'refused':
      return keys() || (keys('reason') && value.reason === 'key-reused');
    default:
      return false;
  }
}
