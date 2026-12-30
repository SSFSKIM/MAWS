// Only on this machine: machine.sock's daemon.endpoint and the Mac's own window. A closed vocabulary both
// ways: neither a parser's error (possibly quoting input) nor a hub's arbitrary text belongs on either screen.
import * as z from 'zod';

export const enrollmentRefusals = {
  invalid: 'That’s not an enrollment code. Copy the whole code from the other Mac.',
  unnamed: 'The code has no machine name. Ask for a code with a name.',
  already: 'This machine is already enrolled. To replace its key, run mawsd enroll --replace in a terminal.',
  changed: 'The enrollment changed. Check which key is waiting before trying again.',
  approved: 'The earlier enrollment was approved. The new code wasn’t used.',
  writing: 'The new key couldn’t be saved. Check the space on this machine and try again.',
  earlier: 'The hub didn’t answer about the earlier enrollment. Try again when it’s back.',
  ended: 'This enrollment ended. Ask for a new code.',
  storage: 'MAWS can’t read its files. Check the permissions on this machine and try again.',
  older: 'The hub is too old to enroll this machine. Ask an admin to update it.',
  mismatch: 'The hub named a different org. Check the org with an admin before trying again.',
  expired: 'The code expired. Ask for a new one.',
  used: 'The code was already used. Ask for a new one.',
  unknown: 'The hub didn’t recognize this code. Check that you copied the latest one.',
  taken: 'That name is taken. Ask for a code with another name.',
  retired: 'That name belongs to a different computer. Ask for a code with another name.',
  copied: 'Another machine has this identity. Check for a copy of its MAWS folder.',
  open: 'Another enrollment is in progress. Check it on the Mac that made the code.',
  inactive: 'This machine is no longer listed. Ask to add it as a new machine.',
  busy: 'The hub is busy. Try the same code again in a moment.',
  denied: 'The hub refused this enrollment. Ask an admin to check the code.',
  key: 'The hub refused this key. Ask an admin to check the machine and its name.',
  unreachable: 'MAWS couldn’t reach the hub. Check the connection and try again.',
  unavailable: 'MAWS couldn’t check this machine. Make sure it’s up to date and try again.',
  unconfirmed: 'The hub hasn’t confirmed the end. Check the connection and try again.',
} as const;
export type LocalRefusal = keyof typeof enrollmentRefusals;
export const enrollmentProblems = {
  writing: 'The key was approved, but MAWS couldn’t save it. Check the space on this machine. MAWS will keep trying.',
  posting: 'MAWS is still trying to send the key. Check the connection if the other Mac doesn’t show it.',
  verification: 'MAWS couldn’t verify the org’s approval. Check the org and the code with an admin.',
} as const;
const reason = z.enum(Object.keys(enrollmentRefusals) as LocalRefusal[]);
const identity = { name: z.string(), ref: z.string(), keyId: z.string(), org: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).optional() };
export const LocalEnrollmentSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('empty'), refusal: reason.optional() }),
  z.strictObject({ state: z.literal('waiting'), ...identity, canEnd: z.boolean(), problem: z.enum(['posting', 'verification', 'writing']).optional() }),
  z.strictObject({ state: z.literal('approved'), ...identity, refusal: reason.optional() }),
  z.strictObject({ state: z.literal('refused'), reason }),
]);
export type LocalEnrollment = z.infer<typeof LocalEnrollmentSchema>;

export function readLocalEnrollment(answer: { code: number; out: string }): LocalEnrollment {
  if (answer.code === 0) {
    try {
      return LocalEnrollmentSchema.parse(JSON.parse(answer.out));
    } catch {
      // An older service cannot answer this question.
    }
  }
  return { state: 'refused', reason: 'unavailable' };
}
