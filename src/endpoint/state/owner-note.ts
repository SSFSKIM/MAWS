// Older org states, an unenrollment and the wrong side of a recovery all go
// away. This one fact must not. It is not enrollment state (unenroll.ts).
import { join } from 'node:path';
import { certAuthentic, isMachineCert, isSigned, machineNameKey, verifyCertRetirement, type Certificates, type Owners, type SignedOrgState } from 'org-protocol';
import * as z from 'zod';
import type { EnrollmentFile, OrgFile } from './store';
import { readPrivateText, writeAtomic } from './files';

const FILE = 'owner-note.json';
export const OwnerNoteSchema = z.union([z.literal('shared'), z.strictObject({ org: z.string().min(1), owner: z.string().min(1) })]);
export type OwnerNote = z.infer<typeof OwnerNoteSchema> | null;

export function ownerNoteOnDisk(dir: string): OwnerNote {
  try {
    const text = readPrivateText(join(dir, FILE));
    return text === null ? null : OwnerNoteSchema.parse(JSON.parse(text));
  } catch {
    return 'shared';
  }
}

export function kept(org: OrgFile): SignedOrgState[] {
  return org.chain.flatMap(e => 'state' in e ? [e.state] : []);
}

type Claim = { machine: string; name: string; owners: Owners };

// A bundle is two arrays; even its signatures aren't known to exist. An
// unjudged item withholds a right on this reading, but must never permanently
// mark a machine shared. For history, authenticity matters even after expiry.
export async function ownerEvidence(org: OrgFile, enrollment: Pick<EnrollmentFile, 'cert'>, seen = kept(org)) {
  const claims: Claim[] = [];
  const certificates: Certificates = { certs: [], retirements: org.certificates.retirements };
  let complete = true;
  const supplied = [...org.certificates.certs];
  if (enrollment.cert) supplied.push(enrollment.cert);
  for (const cert of supplied) {
    if (!isSigned(cert, isMachineCert)) {
      complete = false;
      continue;
    }
    let known = false;
    for (const { state } of seen) {
      const delegation = state.delegations.find(d => d.id === cert.body.delegation);
      if (!delegation) continue;
      const { body } = await certAuthentic(state, cert);
      if (!body) continue;
      known = true;
      claims.push({ machine: body.machine, name: body.name, owners: delegation.owners });
    }
    if (!known) complete = false;
    else certificates.certs.push(cert);
  }
  for (const record of certificates.retirements) {
    if (!org.head || !(await verifyCertRetirement(org.head.state, record, certificates.certs)).ok) complete = false;
  }
  return { claims, certificates, complete };
}

export function oneOwner(org: OrgFile, ref: string, seen: SignedOrgState[], claims: Claim[], enrollment?: Pick<EnrollmentFile, 'name'>): string | null | false {
  let owner: string | null = null;
  const take = (owners: Owners) => {
    if (owners === 'org' || owners.length !== 1 || (owner !== null && owner !== owners[0])) return false;
    owner = owners[0]!;
    return true;
  };
  for (const { state } of seen) {
    if (state.org !== org.org) return false;
    for (const machine of state.machines) if (machine.ref === ref && !take(machine.owners)) return false;
  }
  for (const claim of claims) {
    if ((claim.machine === ref || (enrollment && machineNameKey(claim.name) === machineNameKey(enrollment.name))) && !take(claim.owners)) return false;
  }
  return owner;
}

/** What is known of the machine's owner once these states and claims are read beside what was known `before`. */
export function judgedOwner(before: OwnerNote, enrollment: Pick<EnrollmentFile, 'org' | 'ref' | 'name'>, org: OrgFile | null, states?: SignedOrgState[], claims: Claim[] = []): OwnerNote {
  if (before === 'shared') return before;
  const owner = org?.head && org.org === enrollment.org ? oneOwner(org, enrollment.ref, states ?? kept(org), claims, enrollment) : null;
  if ((before && before.org !== enrollment.org) || owner === false || (owner && before && before.owner !== owner)) return 'shared';
  return !owner || before ? before : { org: enrollment.org, owner };
}

function write(dir: string, before: OwnerNote, note: OwnerNote): OwnerNote {
  if (note !== before) writeAtomic(dir, FILE, JSON.stringify(note) + '\n');
  return note;
}

/** Called in the same synchronous step, before writing a state that could lose evidence. */
export function rememberOwner(dir: string, enrollment: EnrollmentFile | null, org: OrgFile | null, states?: SignedOrgState[], claims: Claim[] = []): OwnerNote {
  const before = ownerNoteOnDisk(dir);
  return enrollment ? write(dir, before, judgedOwner(before, enrollment, org, states, claims)) : before;
}

/** What an attempt's own chain said of the owner (attempt.ts) is known of the machine from here. */
export function joinOwner(dir: string, said: OwnerNote): OwnerNote {
  const before = ownerNoteOnDisk(dir);
  if (before === 'shared' || said === null) return before;
  return write(dir, before, said === 'shared' || (before && (before.org !== said.org || before.owner !== said.owner)) ? 'shared' : (before ?? said));
}
