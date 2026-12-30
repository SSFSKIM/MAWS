// The RL2 links' source for the connection manager (P5 O7 M1, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md,
// "The roster and the manager", Interfaces §C): the roster of machines a handshake can succeed with, one eager link per
// machine on it, and the network watch.
//
// The roster: every ref in the held head's `machines` and every `machine` of the view's certificates, this machine's
// left out, each kept when `machineKeys` answers at least one key for it, the check `openChannel` makes against `h2`, so a
// contested ref, a dead certificate and a revoked key are all left out. A machine is named by its entry, else by its live
// certificate's name. It is recomputed at each change of the org session and at each certificate's delegation expiry,
// and is empty signed out. RW4: one read for another person or enrollment (the org, the member or the device changed) is
// empty first, so every link of the one before is closed, and what was read over it goes with its access.
//
// The network watch reads the non-internal interface addresses every NETWORK_POLL_MS while any link exists, and probes
// every link (`network`) when the set changes (`reachAddresses`: a local VM's interfaces left out). Electron-free:
// unlock and focus reach `probeAll` from index.ts, and a wake (P5 O15 M2b) reaches `wakeAll` from the wake source there.
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import { join } from 'node:path';
import { machineKeys, machineOwners, ownerMembers, verifyMachineCert } from '../../../../apps/org-protocol/src/index.ts';
import type { MachineRef } from '@shared/machine/ref';
import type { OrgSession, SignedIn } from '../../org/session';
import type { MachineLink } from '../manager';
import { createEndpointRecords, ENDPOINT_RECORDS_FILE } from './endpoint-records';
import { createRemoteLink, nextCertExpiry, timeoutAt, type ProbeReason, type RemoteLink, type RemoteLinkDeps } from './link';
import { REMOTE_TIMING } from './timing';

/**
 * A machine of the roster. `owner` (the UX wave, U9): the signed-in member is one of its owners in the held state, by the
 * reading `signsUnasked` makes (src/main/device/step-up.ts); absent for a machine the state places with no owners.
 */
export type RosterMachine = { ref: MachineRef; name: string; owner?: boolean; mine?: true };
/** RW9 F5: whose each machine of the roster is, as the signed-in member's org has it: another text when the org, the member or the machine's owners are others. */
export type Enrolled = ReadonlyMap<MachineRef, string>;

export interface RemoteSource {
  /** The roster: the head's machines and live certificates, local and contested refs left out. */
  machines(): readonly RosterMachine[];
  onChanged(listener: () => void): () => void;
  /** A RemoteLink; the source keeps it for `link`. */
  connect(machine: { ref: MachineRef; name: string }): MachineLink;
}

export type RemoteSourceDeps = {
  session: OrgSession;
  /** This machine: never on its own roster. */
  local: MachineRef;
  userData: string;
  log(line: string): void;
  now?(): number;
  networkPollMs?: number;
  /** os.networkInterfaces by default. */
  interfaces?(): NodeJS.Dict<NetworkInterfaceInfo[]>;
  linkDeps?: Partial<RemoteLinkDeps>;
};

type Roster = RosterMachine[];

const owns = (owners: Awaited<ReturnType<typeof machineOwners>>, member: string): boolean => Array.isArray(owners) && owners.includes(member);

/** RW10 G11: whether the person signed in owns the machine themselves, by the org's state as it is held now. */
export async function ownsItself(session: Pick<OrgSession, 'current'>, machine: MachineRef, now: () => number = Date.now): Promise<boolean> {
  for (;;) {
    const signedIn = session.current();
    if (signedIn === null) return false;
    const { state } = signedIn.view.head();
    const certificates = signedIn.view.certificates();
    const owners = await machineOwners(state, machine, certificates, new Date(now()));
    const after = session.current();
    if (after?.view.head().state !== state || after.identity.member !== signedIn.identity.member) continue;
    return owns(owners, signedIn.identity.member);
  }
}

/** The machines a handshake can succeed with under `signedIn`'s view (see the header). */
export async function rosterOf(signedIn: SignedIn | null, local: MachineRef, now: Date, enrolled: Map<MachineRef, string> = new Map()): Promise<Roster> {
  if (signedIn === null) return [];
  const head = signedIn.view.head().state;
  const certificates = signedIn.view.certificates();
  const names = new Map<string, string>();
  for (const entry of head.machines) names.set(entry.ref, entry.name);
  const candidates = new Set<string>([...head.machines.map((m) => m.ref), ...certificates.certs.map((c) => c.body.machine)]);
  const roster: Roster = [];
  for (const ref of candidates) {
    if (ref === local) continue;
    const { keys } = await machineKeys(head, ref, certificates, now);
    if (keys.length === 0) continue;
    let name = names.get(ref);
    if (name === undefined) {
      for (const cert of certificates.certs) {
        if (cert.body.machine === ref && (await verifyMachineCert(head, cert, now)).ok) {
          name = cert.body.name;
          break;
        }
      }
    }
    const owners = await machineOwners(head, ref, certificates, now);
    enrolled.set(ref as MachineRef, JSON.stringify([signedIn.identity.org, signedIn.identity.member, owners, [...keys].sort()]));
    roster.push({ ref: ref as MachineRef, name: name ?? ref, ...(owners === null ? {} : { owner: ownerMembers(head, owners).includes(signedIn.identity.member) }), ...(owns(owners, signedIn.identity.member) && { mine: true as const }) });
  }
  return roster.sort((a, b) => a.ref.localeCompare(b.ref));
}

/**
 * board 952: the interfaces a local VM's start or stop adds or removes, macOS vmnet's bridges (bridge100 and on, made for
 * Tart, UTM or Docker) and their members (vmenetN), which carry no route to another machine. Every other interface
 * counts: bridge0 is the Thunderbolt bridge, which can reach another Mac, and a VPN's utunN changes what is reachable.
 */
const LOCAL_VM_INTERFACE = /^(?:bridge1\d\d|vmenet\d+)$/;

/** The set of non-internal addresses, a local VM's interfaces left out, as one comparable string. */
export function reachAddresses(table: NodeJS.Dict<NetworkInterfaceInfo[]>): string {
  const out: string[] = [];
  for (const [name, infos] of Object.entries(table)) {
    if (LOCAL_VM_INTERFACE.test(name)) continue;
    for (const info of infos ?? []) if (!info.internal) out.push(info.address);
  }
  return out.sort().join(' ');
}

export function createRemoteSource(deps: RemoteSourceDeps): RemoteSource & {
  /** RW10 G1: once `machines` follows from the org session as it is now. */
  settled(): Promise<void>;
  link(machine: MachineRef): RemoteLink | null;
  probeAll(reason: ProbeReason): void;
  /** P5 O15 M2b §F: every link's `wake`. */
  wakeAll(sleptMs: number): void;
  close(): void;
  /** RW9 F5: at every reading of the org's state, changed or not; null: nobody is signed in. At once when it has been read. */
  onEnrolled(listener: (enrolled: Enrolled | null) => void): () => void;
} {
  const now = deps.now ?? Date.now;
  const log = (line: string) => deps.log(`remote: ${line}`);
  const interfaces = deps.interfaces ?? networkInterfaces;
  const pollMs = deps.networkPollMs ?? REMOTE_TIMING.NETWORK_POLL_MS;
  const records = createEndpointRecords({ file: join(deps.userData, ENDPOINT_RECORDS_FILE), now, log });
  const links = new Map<MachineRef, RemoteLink & { rename(name: string): void }>();
  const listeners = new Set<() => void>();
  let roster: Roster = [];
  let enrolment: Enrolled | null | undefined;
  const enrolmentListeners = new Set<(enrolled: Enrolled | null) => void>();
  let whose: string | null = null; // the enrollment `roster` was read for
  let closed = false;
  let poll: ReturnType<typeof setInterval> | null = null;
  let seen = '';

  function watchNetwork(): void {
    if (links.size > 0 && poll === null && !closed) {
      seen = reachAddresses(interfaces());
      poll = setInterval(() => {
        const next = reachAddresses(interfaces());
        if (next === seen) return;
        seen = next;
        log('the network changed: probing every machine');
        for (const link of links.values()) link.probe('network');
      }, pollMs);
      poll.unref?.();
    } else if ((links.size === 0 || closed) && poll !== null) {
      clearInterval(poll);
      poll = null;
    }
  }

  // Recomputed in order, so an older head's roster never lands after a newer one's.
  let recompute: Promise<void> = Promise.resolve();
  let clearExpiry: (() => void) | null = null;
  function refresh(): void {
    recompute = recompute.then(async () => {
      if (closed) return;
      const signedIn = deps.session.current();
      // A certificate leaves the roster when its delegation expires, with no change to the session: recomputed then.
      clearExpiry?.();
      const at = signedIn === null ? null : nextCertExpiry(signedIn.view.head().state, signedIn.view.certificates(), now());
      clearExpiry = at === null ? null : timeoutAt(at, now, refresh);
      let next: Roster;
      const read = new Map<MachineRef, string>();
      try {
        next = await rosterOf(signedIn, deps.local, new Date(now()), read);
      } catch (error) {
        return log(`the roster could not be read: ${(error as Error).message}`);
      }
      enrolment = signedIn === null ? null : read; // before the roster is told: a link comes of it
      for (const listener of [...enrolmentListeners]) listener(enrolment);
      const me = signedIn?.identity;
      const enrolled = me === undefined ? null : `${me.org} ${me.member} ${me.device}`;
      if (enrolled !== whose && whose !== null && next.length > 0) publish([]);
      whose = enrolled;
      const same = next.length === roster.length && next.every((m, i) => m.ref === roster[i].ref && m.name === roster[i].name && m.owner === roster[i].owner && m.mine === roster[i].mine);
      if (!same) publish(next);
    });
  }
  function publish(next: Roster): void {
    roster = next;
    for (const machine of next) links.get(machine.ref)?.rename(machine.name);
    for (const ref of [...links.keys()]) if (!next.some((m) => m.ref === ref)) links.delete(ref); // the manager closes it
    for (const listener of [...listeners]) listener();
    watchNetwork();
  }
  const unsubscribe = deps.session.onChanged(refresh);
  refresh();

  return {
    machines: () => roster,
    settled: () => recompute,
    onChanged(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    connect(machine) {
      const link = createRemoteLink({ machine, session: deps.session, records, now, log: deps.log, ...deps.linkDeps });
      links.set(machine.ref, link);
      watchNetwork();
      return link;
    },
    link: (ref) => links.get(ref) ?? null,
    onEnrolled(listener) {
      enrolmentListeners.add(listener);
      if (enrolment !== undefined) listener(enrolment);
      return () => void enrolmentListeners.delete(listener);
    },
    probeAll(reason) {
      for (const link of links.values()) link.probe(reason);
    },
    wakeAll(sleptMs) {
      for (const link of links.values()) link.wake(sleptMs);
    },
    close() {
      closed = true;
      unsubscribe();
      clearExpiry?.();
      clearExpiry = null;
      for (const link of links.values()) link.close();
      links.clear();
      watchNetwork();
    },
  };
}
