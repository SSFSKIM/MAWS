// Older org states, an unenrollment and the wrong side of a recovery all go
// away. This one fact must not. It is not enrollment state (unenroll.ts).
import { join } from 'node:path';
import { certAuthentic, isMachineCert, isSigned, machineNameKey, verifyCertRetirement, type Certificates, type Owners, type SignedOrgState } from 'org-protocol';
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

type Claim = { machine: string; name: string; owners: Owners };

// A bundle is two arrays; even its signatures aren't known to exist. An
// unjudged item withholds a right on this reading, but must never permanently
// mark a machine shared. For history, authenticity matters even after expiry.
export async function ownerEvidence(org: OrgFile, enrollment: EnrollmentFile, seen = kept(org)) {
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

export function oneOwner(org: OrgFile, ref: string, seen: SignedOrgState[], claims: Claim[], enrollment?: EnrollmentFile): string | null | false {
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

/** Called in the same synchronous step, before writing a state that could lose evidence. */
export function rememberOwner(dir: string, enrollment: EnrollmentFile | null, org: OrgFile | null, states?: SignedOrgState[], claims: Claim[] = []): OwnerNote {
  const before = ownerNoteOnDisk(dir);
  if (before === 'shared' || !enrollment) return before;
  const owner = org?.head && org.org === enrollment.org ? oneOwner(org, enrollment.ref, states ?? kept(org), claims, enrollment) : null;
  if ((before && before.org !== enrollment.org) || owner === false || (owner && before && before.owner !== owner)) {
    writeAtomic(dir, FILE, '"shared"\n');
    return 'shared';
  }
  if (!owner || before) return before;
  const note = { org: enrollment.org, owner };
  writeAtomic(dir, FILE, JSON.stringify(note) + '\n');
  return note;
}
