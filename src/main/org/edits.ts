// The Org page's changes (P5 O8 M4a, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M4a's "Changes" and
// "Pairing"; Interfaces §M): each `OrgChange`, and a pairing's approval, composed as the signer's `Edit` on a draft of
// the held head. The words are composed from the state the sheet was shown on; `apply` composes them again on the draft
// the signer signs, and signs only if they are the same, so what is signed is what was shown.
//
// What a composer refuses is what no state makes right (`RefusedEdit`, by `ChangeCode`): changing or removing yourself,
// removing this Mac's own device or its member, a change that changes nothing, an email outside the hub's grammar, a
// root of a device that can't sign org states. What the state decides (an email another member has, an owner of a
// machine removed, the last root gone, a non-admin's root, a later device unendorsed) is left to the checks, which run
// the package's `successorProblems` on the composed successor before Touch ID. A target gone from the draft, or words
// that changed, is `StaleEdit`: the head moved under the sheet.
//
// M4b adds the machines (M4b's "Owners and drop" and "The enrollment"): `machine.add` and `machine.replace`, which an
// enrollment's approval composes (enroll.ts) as `deployment admin enroll [--replace]` signs them; `machine.owners`; and
// `machine.drop`, as `machine drop [--revoke]` signs it, its key retired, or revoked. A certified machine (a devcloud VM)
// is none of these: its owners are its delegation's, and it retires through `mawsd endpoint retire` on it or by
// dropping its delegation (`certified-machine`). This Mac's own machine leaves through `mawsd endpoint unenroll` on it
// (`this-machine`). The rest is the package's: a name taken (`machine-name-taken`) or bound to another ref for the life
// of the org (`machine-names`), a name under a delegation's prefix (`prefix-names-machine`), owners that are no members
// (`owners-unknown`) or no list at all (`shape`). A member who owns a machine is removed only once its owners changed.
//
// M4c adds the delegations (M4c's "The create transaction", "Renew" and "Drop"): `delegation.add`, which only the create
// transaction composes, from the key it minted and the key pair it made, as `deployment admin delegation create` signs
// it; `delegation.renew`, which moves its `expires` alone; and `delegation.drop`, as `delegation drop` signs it: its key
// revoked by its id and prefix, which stay reserved for the life of the org, and its certificates' `retired` entries
// moved to `revoked`. What a renewal may reach (live, forward, within the hub's cap) and a prefix's collisions are the
// checks'.
//
// Lines name members by email, devices by their first 8 characters with their class, as `deployment admin show` does,
// machines by name, their keys by key id, delegations by id and prefix, and an expiry by its ISO date. Electron-free:
// vitest's node project runs it.
import {
  isMemberEmail,
  keyId,
  machineNameKey,
  NEVER_OFFLINE,
  NO_USE_CAP,
  pairingFingerprint,
  type Certificates,
  type Delegation,
  type Device,
  type MachineEntry,
  type Member,
  type OrgState,
  type Owners,
  type RevokedKey,
} from '../../../apps/org-protocol/src/index.ts';
import type { OrgChange } from '@shared/ipc/schema/org';
import { describeHolder, type ChangeCode } from './checks';
import { RefusedEdit, StaleEdit, type Edit } from './signer';

/**
 * A change the Org page asks for (§M; the shared schema's `OrgChangeSchema`, which `org.preview` and `org.change` take).
 * `member.add`'s `id` is set by `normalizeChange`, so the id signed is the id shown.
 */
export type { OrgChange };

/** This Mac in the org: the registration's member and this profile's device; M4b: this Mac's own machine ref, when known. */
export type EditSelf = { member: string; device: string; machine?: string };

/** No certificates: what a composer is given when the held view has none. */
const NO_CERTIFICATES: Certificates = { certs: [], retirements: [] };

/**
 * `replacedKeyS`: how long after the signing a replaced key still counts for what its machine wrote (RW11 H3): the machine
 * goes on under it until it reads the state that replaces it. 0, as ever, where it was destroyed before the signing.
 */
export type ChangeOptions = {
  replacedKeyS?: number;
  /** Whether a machine about to be dropped ends the rights on it once it reads so (RW11 H3): an older MAWS keeps them. null: it can't be asked now. */
  endsRights?: boolean | null;
};

const RIGHTS_AFTER_DROP = (ends: boolean | null): string => {
  const gone = 'Other people lose their rights on it, and don’t get them back if it is added again';
  if (ends === null) return `${gone}. MAWS can’t reach it to check its version. If it runs an older one, other people have their rights on it again when it is added again`;
  return ends ? gone : 'It runs an older MAWS: if it is added again, other people have their rights on it again. Update MAWS there first to end them';
};

/** An `Edit` composed from a change, with the change as it was composed (normalized). */
export type ChangeEdit = Edit & { change: OrgChange };

/**
 * A change as it is previewed and then signed: emails trimmed and lower-cased, and `member.add` given its member id, 16
 * random bytes in hex (`isMemberId`'s 32 characters), unless it already carries one.
 */
export function normalizeChange(change: OrgChange): OrgChange {
  switch (change.kind) {
    case 'member.add':
      return { kind: 'member.add', email: change.email.trim().toLowerCase(), role: change.role, id: change.id ?? randomMemberId() };
    case 'member.email':
      return { ...change, email: change.email.trim().toLowerCase() };
    default:
      return { ...change };
  }
}

/**
 * The change as an edit of a successor of `state` (the held head's, or a draft of it). Throws `RefusedEdit` for what no
 * state makes right and `StaleEdit` for a target `state` doesn't hold; `apply` throws the same on the draft it is
 * given, and `StaleEdit` when the words composed there differ from these. `certificates`, the held view's, say which refs
 * are certified machines (M4b), which no change here touches.
 */
export async function composeChange(state: OrgState, change: OrgChange, self: EditSelf, certificates: Certificates = NO_CERTIFICATES, options: ChangeOptions = {}): Promise<ChangeEdit> {
  const shown = await planChange(state, change, self, certificates, options);
  return {
    change,
    summary: shown.summary,
    lines: shown.lines,
    async apply(draft) {
      const now = await planChange(draft, change, self, certificates, options);
      sameWords(shown, now);
      await now.edit();
    },
  };
}

/**
 * A pairing's approval (M4a's "Pairing"): `device`, the candidate the person compared, appended to `member`. Frozen here,
 * its endorsement left out: the device signed is the one shown, whatever the caller's copy does after. For this Mac's
 * own member it is named in `endorse`, so the device module endorses it with this Mac's step-up key inside the same
 * Touch ID; another member's first device goes unendorsed, as the protocol allows (P5 Decision Log 34), and a later
 * one meets the checks' `endorsement-missing`. `live`, the pairing's guard (this generation, neither cancelled nor
 * expired), is checked first at `apply` (`StaleEdit`) and passed on, so the signer reads it again after Touch ID.
 */
export async function deviceApproveEdit(state: OrgState, input: { member: string; device: Omit<Device, 'endorsement'>; self: EditSelf; live(): boolean }): Promise<Edit> {
  const frozen = structuredClone(input.device) as Device;
  delete frozen.endorsement;
  const own = input.member === input.self.member;
  const plan = async (s: OrgState): Promise<Plan> => {
    const member = memberOf(s, input.member);
    if (s.members.some((m) => m.devices.some((d) => d.id === frozen.id))) gone(`device ${frozen.id} is listed already`);
    const fingerprint = await pairingFingerprint(s.org, member.id, frozen);
    const endorsement = own
      ? 'Endorsed by this Mac, in the same Touch ID'
      : member.devices.length === 0
        ? 'Their first device: an admin approves it, and no device of theirs needs to endorse it'
        : 'Not endorsed: a later device of theirs is endorsed by one of their own devices';
    return {
      summary: `pair device ${short(frozen)} to ${member.email}`,
      lines: [`Pair ${describe(frozen)} to ${member.email} (fingerprint ${fingerprint})`, endorsement],
      edit: () => void member.devices.push(structuredClone(frozen)),
    };
  };
  const shown = await plan(state);
  return {
    summary: shown.summary,
    lines: shown.lines,
    ...(own ? { endorse: [{ member: input.member, device: frozen.id }] } : {}),
    live: () => input.live(),
    async apply(draft) {
      if (!input.live()) throw new StaleEdit('the pairing ended (cancelled or expired): nothing was signed');
      const now = await plan(draft);
      sameWords(shown, now);
      await now.edit();
    },
  };
}

// --- Composing -------------------------------------------------------------------------------------------------------

/** A change's words on one state, and the edit that makes them true of that same state. */
type Plan = { summary: string; lines: string[]; edit(): void | Promise<void> };

const refused = (code: ChangeCode, detail: string): never => {
  throw new RefusedEdit([{ level: 'refuse', code, detail }]);
};

function sameWords(shown: Pick<Plan, 'summary' | 'lines'>, now: Pick<Plan, 'summary' | 'lines'>): void {
  if (shown.summary !== now.summary || shown.lines.length !== now.lines.length || shown.lines.some((line, i) => line !== now.lines[i])) {
    throw new StaleEdit('the org state changed since this change was shown: nothing was signed');
  }
}

function randomMemberId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

const short = (d: Pick<Device, 'id'>) => d.id.slice(0, 8);
const describe = (d: Pick<Device, 'id' | 'class'>) => `${short(d)} (${d.class})`;
const article = (role: 'admin' | 'member') => (role === 'admin' ? 'an admin' : 'a member');

const gone = (what: string): never => {
  throw new StaleEdit(`${what}: nothing was signed`);
};
const memberOf = (state: OrgState, id: string): Member => state.members.find((m) => m.id === id) ?? gone(`member ${id} is no longer in the org state`);
const deviceOf = (member: Member, id: string): Device => member.devices.find((d) => d.id === id) ?? gone(`${member.email} no longer has device ${id.slice(0, 8)}`);

function validEmail(email: string): void {
  if (!isMemberEmail(email)) refused('bad-email', `${JSON.stringify(email)} is not an email address the hub can name`);
}

/** A device's keys as `revoked` lists them, under the holder the head holds them by (`keysAccounted`). */
async function revocations(member: Member, device: Device): Promise<RevokedKey[]> {
  const holder = (key: 'channel' | 'step-up') => ({ member: member.id, device: device.id, class: device.class, key });
  return [
    { keyId: await keyId(device.channelPub), holder: holder('channel') },
    ...(device.stepUpPub === undefined ? [] : [{ keyId: await keyId(device.stepUpPub), holder: holder('step-up') }]),
  ];
}

/** The root kids among `devices`' step-up keys, each with its device. */
async function rootsOf(state: OrgState, devices: readonly Device[]): Promise<Array<{ kid: string; device: Device }>> {
  const out: Array<{ kid: string; device: Device }> = [];
  for (const device of devices) {
    if (device.stepUpPub === undefined) continue;
    const kid = await keyId(device.stepUpPub);
    if (state.root.keys.includes(kid)) out.push({ kid, device });
  }
  return out;
}

const leavesRoots = (state: OrgState, kids: readonly string[]) => () => void (state.root.keys = state.root.keys.filter((k) => !kids.includes(k)));

// --- Machines ---------------------------------------------------------------------------------------------------------

/** The owners in words: each member by email (an id the state doesn't list, as it stands), or the org's admins. */
function ownersText(state: OrgState, owners: Owners): string {
  if (owners === 'org') return 'the org (its admins)';
  return owners.map((id) => state.members.find((m) => m.id === id)?.email ?? `member ${id}`).join(', ');
}

const sameOwners = (a: Owners, b: Owners) => (a === 'org' || b === 'org' ? a === b : a.length === b.length && a.every((id, i) => id === b[i]));

/**
 * The listed machine `ref` names. A certified machine's ref (a served certificate's, with no entry) is refused
 * `certified-machine` with `why`; any other ref the state doesn't list is gone (`StaleEdit`).
 */
function machineOf(state: OrgState, ref: string, certificates: Certificates, why: string): MachineEntry {
  const entry = state.machines.find((m) => m.ref === ref);
  if (entry !== undefined) return entry;
  const cert = certificates.certs.find((c) => c.body.machine === ref);
  if (cert !== undefined) refused('certified-machine', `${cert.body.name} is a certified machine of delegation ${cert.body.delegation}: ${why}`);
  return gone(`machine ${ref} is no longer in the org state`);
}

// --- Delegations ------------------------------------------------------------------------------------------------------

/** An expiry in words: its ISO date. */
const day = (expires: string) => expires.slice(0, 10);

/** The live delegation `id` names; one the state dropped, or never held, is gone (`StaleEdit`). */
function delegationOf(state: OrgState, id: string): Delegation {
  const live = state.delegations.find((d) => d.id === id);
  if (live !== undefined) return live;
  const dropped = state.revoked.some((r) => 'delegation' in r.holder && r.holder.delegation === id);
  return gone(dropped ? `delegation ${id} was dropped already` : `delegation ${id} is no longer in the org state`);
}

/**
 * The names of the machines `delegation` certified, from the certificate set, each once: those whose key `state`
 * already revokes are left out, since no drop of theirs is this one's.
 */
async function certifiedBy(state: OrgState, delegation: Delegation, certificates: Certificates): Promise<string[]> {
  const revoked = new Set(state.revoked.map((r) => r.keyId));
  const names: string[] = [];
  for (const cert of certificates.certs) {
    if (cert.body.delegation !== delegation.id || revoked.has(await keyId(cert.body.pub))) continue;
    if (!names.includes(cert.body.name)) names.push(cert.body.name);
  }
  return names;
}

/** A retired entry's holder in words: a certified machine by its certificate's name, else as the checks name it. */
function retiredHolder(state: OrgState, holder: RevokedKey['holder'], certificates: Certificates): string {
  const cert = 'machine' in holder ? certificates.certs.find((c) => c.body.machine === holder.machine) : undefined;
  return cert === undefined ? describeHolder(state, holder) : `machine ${cert.body.name} (${cert.body.machine})`;
}

async function planChange(state: OrgState, change: OrgChange, self: EditSelf, certificates: Certificates, options: ChangeOptions = {}): Promise<Plan> {
  switch (change.kind) {
    case 'member.add': {
      const { email, role, id } = change;
      if (id === undefined) throw new Error('member.add is composed only once normalized, with its member id');
      validEmail(email);
      return {
        summary: `add ${email} to the org`,
        lines: [
          `Add ${email} as ${article(role)}, with no devices yet: their first device is paired next`,
          "They sign in through the hub's Access. On production their email must be admitted there too: an Access change, the owner's.",
        ],
        edit: () => void state.members.push({ id, email, role, devices: [] }),
      };
    }

    case 'member.remove': {
      const member = memberOf(state, change.member);
      if (member.id === self.member) refused('self', 'you are not removed from here: another admin removes you');
      if (member.devices.some((d) => d.id === self.device)) refused('this-mac', `${member.email} holds this Mac's device, which leaves only through New keys`);
      const owned = state.machines.filter((m) => m.owners !== 'org' && m.owners.includes(member.id));
      if (owned.length > 0) {
        throw new RefusedEdit(owned.map((m) => ({ level: 'refuse', code: 'owners-unknown', detail: `${member.email} owns ${m.name}: Change the machine's owners first` })));
      }
      const keys = await Promise.all(member.devices.map((d) => revocations(member, d)));
      const roots = await rootsOf(state, member.devices);
      return {
        summary: `remove ${member.email} from the org`,
        lines: [
          `Remove ${member.email} (${member.role}) from the org`,
          ...member.devices.map((d) => `Revoke the keys of their device ${describe(d)}`),
          ...roots.map((r) => `Their device ${describe(r.device)} leaves the root set`),
        ],
        edit() {
          state.members = state.members.filter((m) => m.id !== member.id);
          state.revoked.push(...keys.flat());
          leavesRoots(state, roots.map((r) => r.kid))();
        },
      };
    }

    case 'member.role': {
      const member = memberOf(state, change.member);
      if (member.id === self.member) refused('self', 'your role is not changed from here: another admin changes your role');
      if (member.role === change.role) refused('no-change', `${member.email} is ${article(change.role)} already`);
      const roots = change.role === 'member' ? await rootsOf(state, member.devices) : [];
      return {
        summary: `make ${member.email} ${article(change.role)}`,
        lines: [
          `${member.email} becomes ${article(change.role)}`,
          ...roots.map((r) => `Their device ${describe(r.device)} leaves the root set: only an admin's device signs org states`),
        ],
        edit() {
          member.role = change.role;
          leavesRoots(state, roots.map((r) => r.kid))();
        },
      };
    }

    case 'member.email': {
      const member = memberOf(state, change.member);
      validEmail(change.email);
      if (member.email.toLowerCase() === change.email) refused('no-change', `${member.email} is their email already`);
      return {
        summary: `change ${member.email}'s email to ${change.email}`,
        lines: [
          `${member.email} becomes ${change.email}`,
          `The hub admits them by ${change.email} from this state on. On production Access must admit it too: an Access change, the owner's.`,
        ],
        edit: () => void (member.email = change.email),
      };
    }

    case 'device.remove': {
      const member = memberOf(state, change.member);
      const device = deviceOf(member, change.device);
      if (device.id === self.device) refused('this-mac', "this Mac's own device leaves the org through New keys, never from here");
      const keys = await revocations(member, device);
      const roots = await rootsOf(state, [device]);
      return {
        summary: `remove ${member.email}'s device ${short(device)}`,
        lines: [`Remove ${member.email}'s device ${describe(device)} and revoke its keys`, ...roots.map(() => `Its step-up key leaves the root set`)],
        edit() {
          member.devices = member.devices.filter((d) => d.id !== device.id);
          state.revoked.push(...keys);
          leavesRoots(state, roots.map((r) => r.kid))();
        },
      };
    }

    case 'root.add': {
      const member = memberOf(state, change.member);
      const device = deviceOf(member, change.device);
      if (device.class !== 'native-mac' || device.stepUpPub === undefined) {
        refused('not-signing-device', `${short(device)} is a ${device.class} device${device.stepUpPub === undefined ? ' with no step-up key' : ''}: only a native-mac device with a step-up key signs org states`);
      }
      const kid = await keyId(device.stepUpPub!);
      if (state.root.keys.includes(kid)) refused('no-change', `${member.email}'s device ${short(device)} is a root already`);
      const fingerprint = await pairingFingerprint(state.org, member.id, device);
      return {
        summary: `make ${member.email}'s device ${short(device)} a root`,
        lines: [`Make ${member.email}'s device ${describe(device)} a root of the org: its step-up key ${kid} signs org states (fingerprint ${fingerprint})`],
        edit: () => void state.root.keys.push(kid),
      };
    }

    case 'machine.add': {
      const { name, ref, pub, owners } = change;
      const kid = await keyId(pub);
      const bound = state.machineNames.some((n) => machineNameKey(n.name) === machineNameKey(name) && n.ref === ref);
      return {
        summary: `enroll machine ${name}`,
        lines: [`Enroll ${name} (ref ${ref}) with its key ${kid}`, `Owned by ${ownersText(state, owners)}`],
        edit() {
          state.machines.push({ name, ref, pub, owners: owners === 'org' ? 'org' : [...owners] });
          // the name's binding to its ref, for the life of the org (RL DL 25), unless the state holds it already
          if (!bound) state.machineNames.push({ name, ref });
        },
      };
    }

    case 'machine.replace': {
      const entry = machineOf(state, change.ref, certificates, 'it is enrolled again through its delegation, never from here');
      if (entry.pub === change.pub) refused('no-change', `${entry.name} holds that key already`);
      const [was, now] = [await keyId(entry.pub), await keyId(change.pub)];
      return {
        summary: `re-enroll ${entry.name} with a new key`,
        lines: [`Re-enroll ${entry.name} (ref ${entry.ref}): its new key ${now} replaces ${was}, which is retired`, `Its ref and its owners (${ownersText(state, entry.owners)}) are kept`],
        edit() {
          // as `enroll --replace` does (admin.ts): the old key retired as of the successor's issue, its private half gone; or
          // later, where the machine goes on under it until it reads this state (`ChangeOptions`)
          const notAfter = new Date(Date.parse(state.issued) + (options.replacedKeyS ?? 0) * 1000).toISOString();
          state.retired.push({ keyId: was, pub: entry.pub, notAfter, holder: { machine: entry.ref } });
          entry.pub = change.pub;
        },
      };
    }

    case 'machine.owners': {
      const entry = machineOf(state, change.ref, certificates, "its owners are its delegation's, and change with the delegation");
      if (sameOwners(entry.owners, change.owners)) refused('no-change', `${entry.name} is owned by ${ownersText(state, entry.owners)} already`);
      const owners = change.owners === 'org' ? 'org' : [...change.owners];
      return {
        summary: `change ${entry.name}'s owners`,
        lines: [`${entry.name}'s owners become ${ownersText(state, owners)} (were ${ownersText(state, entry.owners)})`],
        edit: () => void (entry.owners = owners),
      };
    }

    case 'machine.drop': {
      if (change.ref === self.machine) refused('this-machine', "this Mac's own machine leaves the org through `mawsd endpoint unenroll` on it, never from here");
      const entry = machineOf(state, change.ref, certificates, 'it retires through `mawsd endpoint retire` on the machine, or by dropping its delegation');
      const kid = await keyId(entry.pub);
      return {
        summary: `drop machine ${entry.name}`,
        lines: [
          // what becomes of what people have comes first (RW11 H3), then what is signed
          'On every Mac its tabs and folders close, the copies of its conversations are deleted, and messages waiting for it are not sent',
          'What somebody wrote and has not saved or sent stays on their Mac, as text',
          RIGHTS_AFTER_DROP(options.endsRights ?? null),
          `Drop ${entry.name} (ref ${entry.ref}) from the org`,
          change.revoke ? `Revoke its key ${kid}: it may be compromised` : `Retire its key ${kid}`,
          `Its name stays bound to its ref for the life of the org; the hub's row for ${entry.name} is deleted once this is signed`,
        ],
        edit() {
          state.machines = state.machines.filter((m) => m.ref !== entry.ref);
          if (change.revoke) state.revoked.push({ keyId: kid, holder: { machine: entry.ref } });
          else state.retired.push({ keyId: kid, pub: entry.pub, notAfter: state.issued, holder: { machine: entry.ref } });
        },
      };
    }

    case 'delegation.add': {
      const { id, pub, prefix, expires, maxUses, offlineRevokeS, owners } = change;
      const kid = await keyId(pub);
      const uses = maxUses === NO_USE_CAP ? 'with no use limit' : `at most ${maxUses} times`;
      const offline = offlineRevokeS === NEVER_OFFLINE ? '' : `; a machine it provisioned is revoked once offline ${offlineRevokeS} s`;
      return {
        summary: `create delegation ${prefix}`,
        lines: [
          `Create delegation ${id} for machines named ${prefix}…, with its key ${kid}`,
          `It provisions until ${day(expires)}, ${uses}${offline}`,
          `Its machines are owned by ${ownersText(state, owners)}`,
        ],
        edit: () => void state.delegations.push({ id, pub, prefix, expires, maxUses, offlineRevokeS, owners: owners === 'org' ? 'org' : [...owners] }),
      };
    }

    case 'delegation.renew': {
      const delegation = delegationOf(state, change.id);
      if (delegation.expires === change.expires) refused('no-change', `delegation ${delegation.id} (prefix ${delegation.prefix}) expires at ${change.expires} already`);
      return {
        summary: `renew delegation ${delegation.prefix}`,
        lines: [
          `Renew delegation ${delegation.id} (prefix ${delegation.prefix}): it expires ${day(change.expires)}, not ${day(delegation.expires)}`,
          "The hub's key for it is renewed to the same date once this is signed",
        ],
        edit: () => void (delegation.expires = change.expires),
      };
    }

    case 'delegation.drop': {
      const delegation = delegationOf(state, change.id);
      const kid = await keyId(delegation.pub);
      const machines = await certifiedBy(state, delegation, certificates);
      // Its certificates go with it, history included (org-state.ts): an admin's retirement of one moves to `revoked`.
      const ours = (r: OrgState['retired'][number]) => 'machine' in r.holder && r.holder.machine.startsWith(`${delegation.id}_`);
      const retired = state.retired.filter(ours);
      return {
        summary: `drop delegation ${delegation.prefix}`,
        lines: [
          `Drop delegation ${delegation.id} (prefix ${delegation.prefix}) and revoke its key ${kid}: its id and its prefix stay reserved for the life of the org`,
          machines.length === 0 ? 'No machine holds a certificate of it' : `The machines it certified leave the org: ${machines.join(', ')}`,
          ...retired.map((r) => `Its certificate's retired key ${r.keyId} (${retiredHolder(state, r.holder, certificates)}) moves to revoked`),
          "The hub's key for it is revoked once this is signed",
        ],
        edit() {
          state.delegations = state.delegations.filter((d) => d.id !== delegation.id);
          state.revoked.push({ keyId: kid, holder: { delegation: delegation.id, prefix: delegation.prefix } });
          for (const r of retired) state.revoked.push({ keyId: r.keyId, holder: r.holder });
          state.retired = state.retired.filter((r) => !ours(r));
        },
      };
    }
  }
}
