// The run's two pure readings (board ticket 934, Add machine over SSH: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M5, A19 and §11; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7):
// A19's table on one verified head, and each listed step's mark from where the run stands.
//
// A19 decides from identities alone, before any pack is fetched or any code minted: the machine's own account
// (`keys --json`, through the probe) and the verified head. Keys not read (no mawsd there, or one not running) never
// make a new enrollment by themselves: the decision is `deferred` to the read after the install, and the run fails
// there when they still cannot be read. Every row that rests on the head not listing a known ref (a new enrollment,
// and the fifth row, a machine enrolled in this org) is decided only on a head read again (`reread`, which the run does
// before asking again with `reread: true`); the fifth row then looks at the signer's slot, also the run's (`fifth`).
import type { StepId } from '@shared/ipc/schema/ssh';
import type { EnrollHead } from '../org/enroll-port';
import type { MachineFacts } from './types';

export type Decision =
  | { kind: 'new' }
  | { kind: 'deferred' }
  | { kind: 'already'; name: string }
  | { kind: 'refused'; reason: string; values: Record<string, string>; canEnd?: string[] }; // `canEnd` (RW11 H3): what is in the way and can be ended by a press, by its id at the hub

/** A19's rows that `head` can answer; `reread` where the answer turns on the head not listing a known ref and it was not read again yet. */
export function decideA19(head: EnrollHead, facts: MachineFacts, options: { reread: boolean }): Decision | 'reread' | 'fifth' {
  const keys = facts.keys;
  const ref = keys?.ref ?? facts.ref;
  const listed = ref === null ? null : head.lists(ref);
  const enrolled = keys !== null && keys.enrollment !== 'none';
  if ((keys?.delegated === true && enrolled) || (ref !== null && head.certified(ref))) return { kind: 'refused', reason: 'certified', values: { name: listed?.name ?? keys?.name ?? '' } };
  if (enrolled && keys.org !== head.org) return { kind: 'refused', reason: 'other-org', values: { org: keys.org ?? '' } };
  if (keys === null) return { kind: 'deferred' };
  if (listed !== null) {
    if (enrolled && keys.keyId !== null && keys.keyId === listed.keyId) return { kind: 'already', name: listed.name };
    return { kind: 'refused', reason: 'listed-differs', values: { name: listed.name } };
  }
  if (ref !== null && !options.reread) return 'reread';
  return enrolled ? 'fifth' : { kind: 'new' };
}

/** Each listed step's mark: done before where the run stands, its own running or failed, the rest waiting. */
export function stepMarks(steps: readonly StepId[], step: StepId | 'ready' | 'failed', failed: StepId | null): Array<{ id: StepId; state: 'waiting' | 'running' | 'done' | 'failed' }> {
  const at = step === 'failed' ? steps.indexOf(failed!) : step === 'done' ? steps.length : step === 'ready' ? steps.indexOf('checking') + 1 : steps.indexOf(step);
  return steps.map((id, i) => ({ id, state: i < at ? 'done' : i > at ? 'waiting' : step === 'failed' ? 'failed' : step === 'ready' ? 'waiting' : 'running' }));
}
