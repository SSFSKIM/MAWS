// Older org states, an unenrollment and the wrong side of a recovery all go
// away. This one fact must not. It is not enrollment state (unenroll.ts).
import { join } from 'node:path';
import { machineNameKey, type Owners, type SignedOrgState } from 'org-protocol';
import * as z from 'zod';
import type { EnrollmentFile, OrgFile } from './store';
import { readPrivateText, writeAtomic } from './files';

const FILE = 'owner-note.json';
const Shape = z.union([z.literal('shared'), z.strictObject({ org: z.string().min(1), owner: z.string().min(1) })]);
export type OwnerNote = z.infer<typeof Shape> | null;

export function ownerNoteOnDisk(dir: string): OwnerNote {
  try {
    const text = readPrivateText(join(dir, FILE));
    return text === null ? null : Shape.parse(JSON.parse(text));
  } catch {
    return 'shared';
  }
}

export function kept(org: OrgFile): SignedOrgState[] {
  return org.chain.flatMap(e => 'state' in e ? [e.state] : []);
}

// Evidence can only narrow here. A positive right requires a current verified
// machine key as well (theirsAlone); a certificate claim alone never grants it.
export function oneOwner(org: OrgFile, ref: string, seen: SignedOrgState[], enrollment?: EnrollmentFile): string | null | false {
  let owner: string | null = null;
  const take = (owners: Owners) => {
    if (owners === 'org' || owners.length !== 1 || (owner !== null && owner !== owners[0])) return false;
    owner = owners[0]!;
    return true;
  };
  const certs = [...org.certificates.certs, ...(enrollment?.cert ? [enrollment.cert] : [])].filter(({ body }) =>
    body.machine === ref || (enrollment && machineNameKey(body.name) === machineNameKey(enrollment.name)));
  for (const { state } of seen) {
    if (state.org !== org.org) return false;
    for (const machine of state.machines) if (machine.ref === ref && !take(machine.owners)) return false;
    for (const { body } of certs) {
      const delegation = state.delegations.find(d => d.id === body.delegation);
      if (body.org !== state.org || (delegation && !take(delegation.owners))) return false;
    }
  }
  return owner;
}

/** Called in the same synchronous step, before writing a state that could lose evidence. */
export function rememberOwner(dir: string, enrollment: EnrollmentFile | null, org: OrgFile | null, states?: SignedOrgState[]): OwnerNote {
  const before = ownerNoteOnDisk(dir);
  if (before === 'shared' || !enrollment) return before;
  const owner = org?.head && org.org === enrollment.org ? oneOwner(org, enrollment.ref, states ?? kept(org), enrollment) : null;
  if ((before && before.org !== enrollment.org) || owner === false || (owner && before && before.owner !== owner)) {
    writeAtomic(dir, FILE, '"shared"\n');
    return 'shared';
  }
  if (!owner || before) return before;
  const note = { org: enrollment.org, owner };
  writeAtomic(dir, FILE, JSON.stringify(note) + '\n');
  return note;
}
