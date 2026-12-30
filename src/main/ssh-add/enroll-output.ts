// What the machine printed after the code was written, reduced (board ticket 934, Add machine over SSH:
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5, A28 and §12; the root spec docs/charter.md, parent pin
// 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// The machine controls what `mawsd enroll` writes to its stdout and stderr, and can echo the code it was just given into
// either. So nothing it printed is kept: each command's exit and streams go through one function here, which answers a
// few bounded fields, and nothing downstream ever holds the streams. A refusal is its exit, an HTTP status of three
// digits and the hub's error word, read by patterns anchored to a whole line of what the endpoint's own command prints
// (`src/endpoint/enroll.ts`, `src/endpoint/hub-http.ts`, and `runCli`'s catch in `src/endpoint/cli.ts`). A grammar is
// no secrecy check: a fragment of the code can fit any word's grammar, so the error word is kept only when it is one of
// the hub's own (`HUB_ERRORS`, the words `apps/desk-hub` answers on these routes and the endpoint's `refusalOf` stands
// in), and otherwise dropped. `enroll`'s JSON answer is read for its enrollment state alone. `keys --json` and
// `endpoint sync --json` after the code was written go through the same reduction; their fields stay in main (the
// comparison of A29) and none is ever shown. `technical` composes the details from the fixed words alone.
import { isMachineName } from '../../../apps/org-protocol/src/index.ts';

const REF = /^[A-Za-z0-9_-]{16,64}$/; // MachineRefSchema's shape (src/shared/machine/ref.ts)
const KEY_ID = /^[A-Za-z0-9_-]{22}$/; // a key id: base64url of 16 bytes (org-protocol's KID_BYTES)
const WORD = '([a-z0-9-]{1,40})';
/** The error words the hub answers on the redemption's and the key post's routes, and the endpoint's own stand-ins. */
export const HUB_ERRORS: ReadonlySet<string> = new Set([
  'name-taken', 'expired', 'busy', 'mint-failed', 'unknown-token', 'token-used', 'confirmed', 'not-active', 'bad-name', 'bad-shape', 'prefix-mismatch',
  'key-exhausted', 'key-expired', 'key-revoked', 'fence-failed', 'malformed', 'not-yours', 'conflict', 'contested', 'key-held', 'key-posted', 'ref-taken',
  'refused', 'access',
  'attempt-ended', 'attempt-open', 'name-retired', // RW11 H3
]);
const STATES = ['none', 'hub-confirmed', 'org-listed'] as const;
export type EnrollmentState = (typeof STATES)[number];

export type EnrollFailureReason = 'hub-unreachable' | 'hub-name-taken' | 'hub-refused' | 'enroll';

/**
 * `mawsd enroll --json` read by A28's rule: `enrolled` (exit 0 or 4 with an answer the schema admits), `refused` (a
 * refusal of the endpoint's own that is recognised), or `unknown` (anything else, a timeout of an older command line
 * included), which the run reconciles against the machine's own `keys --json`.
 */
export type EnrollReading =
  | { kind: 'enrolled'; exit: number; enrollment: Exclude<EnrollmentState, 'none'> }
  | { kind: 'refused'; exit: number; reason: EnrollFailureReason; status: string | null; error: string | null } // `error`: one of HUB_ERRORS, or null
  | { kind: 'unknown'; exit: number };

/** The endpoint's refusals, each anchored to a whole line: the hub's status and word, where the line names them. */
const REFUSALS: Array<{ pattern: RegExp; reason: (error: string | null) => EnrollFailureReason }> = [
  { pattern: new RegExp(`^the hub refused the enrollment: (\\d{3}) ${WORD}$`), reason: (error) => (error === 'name-taken' || error === 'name-retired' ? 'hub-name-taken' : 'hub-refused') },
  { pattern: new RegExp(`^the hub refused the machine's key: (\\d{3}) ${WORD}$`), reason: () => 'hub-refused' },
  // undici's network failure, and the endpoint's own request deadline (hub-http.ts's HubError of status 0)
  { pattern: /^enroll failed: fetch failed$/, reason: () => 'hub-unreachable' },
  { pattern: /^enroll failed: the hub did not answer \/[a-z/-]{1,60} in time$/, reason: () => 'hub-unreachable' },
  // the endpoint answered, and refused another way: an error it caught (`runCli`), or an EnrollError's own line
  { pattern: /^enroll failed: /, reason: () => 'enroll' },
  { pattern: /^(already enrolled as |not an enrollment code: |the code names no machine|the hub answered no enrollment id|the hub answered the org |the endpoint's state directory is refused|unenrolled: |the enrollment code is read from stdin|the enrollment as .+ ended before |the enrollment begun before |the hub could not be asked about )/, reason: () => 'enroll' },
];

function lastJson(stdout: string): Record<string, unknown> | null {
  const line = stdout.trim().split('\n').pop() ?? '';
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const nameOf = (value: unknown): string | null => (typeof value === 'string' && isMachineName(value) ? value : null);
const keyIdOf = (value: unknown): string | null => (typeof value === 'string' && KEY_ID.test(value) ? value : null);
const refOf = (value: unknown): string | null => (typeof value === 'string' && REF.test(value) ? value : null);
const stateOf = (value: unknown): EnrollmentState | null => (STATES as readonly unknown[]).includes(value) ? (value as EnrollmentState) : null;

export function readEnroll(ran: { code: number; stdout: string; stderr: string }): EnrollReading {
  if (ran.code === 0 || ran.code === 4) {
    const answer = lastJson(ran.stdout);
    const enrollment = stateOf(answer?.enrollment);
    if (answer === null || enrollment === null || enrollment === 'none') return { kind: 'unknown', exit: ran.code };
    return { kind: 'enrolled', exit: ran.code, enrollment };
  }
  if (ran.code === 1) {
    for (const line of ran.stderr.split('\n')) {
      const text = line.trim();
      for (const { pattern, reason } of REFUSALS) {
        const match = pattern.exec(text);
        if (match === null) continue;
        const word = match[2] ?? null;
        const error = word !== null && HUB_ERRORS.has(word) ? word : null;
        return { kind: 'refused', exit: ran.code, reason: reason(error), status: match[1] ?? null, error };
      }
    }
  }
  return { kind: 'unknown', exit: ran.code };
}

/**
 * `keys --json` after the code was written: only the fields the schema admits, each to its grammar; null for no answer.
 * `attempt` (RW11 H3): the key that waits to be approved beside an enrollment that stands until then, which the rest names.
 */
export type KeysReading = { enrollment: EnrollmentState; name: string | null; ref: string; keyId: string | null; delegated: boolean; attempt: { name: string | null; keyId: string | null } | null };

export function readKeysReduced(ran: { code: number; stdout: string }): KeysReading | null {
  if (ran.code !== 0) return null;
  const answer = lastJson(ran.stdout);
  const enrollment = stateOf(answer?.enrollment);
  const ref = refOf(answer?.ref);
  if (answer === null || enrollment === null || ref === null || typeof answer.delegated !== 'boolean') return null;
  const attempt = typeof answer.attempt === 'object' && answer.attempt !== null ? (answer.attempt as Record<string, unknown>) : null;
  return { enrollment, name: nameOf(answer.name), ref, keyId: keyIdOf(answer.keyId), delegated: answer.delegated, attempt: attempt === null ? null : { name: nameOf(attempt.name), keyId: keyIdOf(attempt.keyId) } };
}

/** `endpoint sync --json`: listed now (exit 0), or not; nothing it printed is read. */
export const readSync = (ran: { code: number }): boolean => ran.code === 0;

/** The details of an enroll step's failure, composed from the reduced fields alone (§12). */
export function enrollTechnical(reading: EnrollReading): string {
  const exited = `mawsd enroll exited ${reading.exit}`;
  if (reading.kind !== 'refused') return exited;
  if (reading.reason === 'hub-unreachable') return `${exited} · the hub was not reached`;
  if (reading.status !== null) return `${exited} · the hub answered ${reading.status}${reading.error === null ? '' : ` ${reading.error}`}`;
  return exited;
}
