// Identity comparisons are private to the observers. The X1 record carries
// only the result, counts, timings and (if needed) the violation category.
import { record } from './observation';

export type Target = { ref: string; name: string };
export type Carrier = 'local' | 'direct' | 'relay';
type Link = Target & { local: boolean; state: string; carrier?: string; owner?: boolean; rights?: string[] };

export function machineRoster(rows: Link[], target: Target, carrier: Carrier, silent?: string) {
  const local = rows.filter(row => row.local);
  if (local.length !== 1 || local[0].state !== 'up') return false;
  const matches = rows.filter(r => r.ref === target.ref || (!r.local && r.name === target.name));
  const [link] = matches;
  if (matches.length !== 1 || link.ref !== target.ref || link.state !== 'up') return false;
  if (carrier === 'local') return link.local;
  if (link.local || link.name !== target.name || link.carrier !== carrier ||
      !link.owner || !link.rights?.includes('machine-admin')) return false;
  if (!silent) return true;
  const missing = rows.filter(row => row.ref === silent);
  return missing.length === 1 && !missing[0].local && ['connecting', 'down'].includes(missing[0].state);
}

type Service = { machine: string; pid: number; endpoint: { present: boolean; detail: unknown } };
type Endpoint = {
  name?: string; stateVersion?: number; enrollment: string; refusing?: string;
  hub: { connected: boolean }; listener: { bound: boolean }; channels: { direct: number; relayed: number };
};

export function endpointReady(status: Service, target: Target, carrier: Carrier, oldPid?: number, version?: number) {
  if (status.machine !== target.ref || !(status.pid > 0) || status.pid === oldPid) return false;
  if (carrier === 'local') return true;
  const ep = status.endpoint.detail as Endpoint | null;
  return status.endpoint.present && !!ep && ep.enrollment === 'org-listed' && ep.name === target.name &&
    !ep.refusing && ep.hub.connected && (version === undefined || (ep.stateVersion ?? 0) >= version) &&
    (carrier === 'direct' ? ep.listener.bound && ep.channels.direct > 0 : ep.channels.relayed > 0);
}

export interface MachineHead {
  machines: (Target & { pub: string; owners: string[] })[];
  machineNames: Target[];
  revoked: { keyId: string; holder: { machine?: string; [field: string]: unknown } }[];
}
export function replacementListed(head: MachineHead, old: Target & { pub: string }, kid: string, member: string) {
  const same = (m: Target) => m.ref === old.ref && m.name === old.name;
  const matches = head.machines.filter(m => m.ref === old.ref || m.name === old.name);
  return matches.length === 1 && same(matches[0]) && matches[0].pub !== old.pub && matches[0].owners.includes(member) &&
    head.machineNames.some(same) && head.revoked.some(k => k.keyId === kid && k.holder.machine === old.ref);
}

// Eight independent, filesystem-safe 128-byte labels. Only a fully
// reconstructed logical set earns the 1 KiB launch payload.
export const projectNames = (ordinal: number) => Array.from({ length: 8 }, (_, row) => record(ordinal, row).slice(0, 128));
export function projectBytes(ordinal: number, labels: string[]) {
  const want = projectNames(ordinal);
  return want.every(name => labels.filter(label => label === name).length === 1) ? Buffer.byteLength(want.join('')) : 0;
}
