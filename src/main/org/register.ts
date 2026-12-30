// `org.*`'s handlers (P5 O8 M1, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, Interfaces §B): the Org
// section's reads and acts on the production session, and `org.changed` at each change of its status. Under
// `MAWS_DEV_ORG` (O7's development session, unpackaged builds only) there is no production session: the status says
// `development`, from the development session's identity once it has loaded, and every act is refused `busy`.
//
// M2 adds `org.rows` (registerRowsHandler). M3 adds the signer's acts: `org.resign`, `org.revokeSuperseded`, `org.rekey`,
// `org.discardPending` and `org.resetSigning`, each refused under `MAWS_DEV_ORG` as the rest are. M4a adds the Org page's
// `org.view`, `org.preview`, `org.change` and `org.pair.*` (under `MAWS_DEV_ORG`: no view, and every act refused). M7a
// adds the project channel's `org.channel.open`, `.close` and `.send`, and forwards `org.channel.changed` through
// `emitChannel` for the app's life, apart from the status's forwarding, which the Org page's e2e fixture stops (under
// `MAWS_DEV_ORG` a channel reads signed out). Each page's opens are held for it (channel/holds.ts), and let go when the
// page reloads or its window is destroyed. M4b adds the enrollment's `org.enroll.*` and a drop's `org.drop.retry`
// (under `MAWS_DEV_ORG`: each refused, as the pairing's are), and the grants' `org.grants.view`, `.set` and `.regrant`,
// forwarding `org.grants.changed` through `emitGrants` (under `MAWS_DEV_ORG`: read signed out, each sign refused `busy`).
// M4c adds `org.delegation.*` (under `MAWS_DEV_ORG`: refused) and the destination's `org.provisioningSecret.*`, which
// read and write main's own file whichever session runs. M6b adds a session's reach, `org.policy.get` and `.set`, and M5b's
// `org.owners.add` (registerPolicyHandlers), over whichever session main runs. The project registry
// (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §I) adds `org.projects`, `org.removals.hold` and
// `.cancel` (registerProjectsHandlers) over whichever session main runs; `org.projects.changed` goes out from the
// registry's own `emit`.
//
// Electron-free: main injects its `registerMainHandler` and `emit`.
import type {
  ChannelChanged,
  DiscardResult,
  DropRetryResult,
  EnrollStartResult,
  GrantRegrantResult,
  DelegationResult,
  HubHalfResult,
  GrantSetResult,
  OrgAttempt,
  OrgRows,
  OrgStatus,
  PairStartResult,
  PreviewResult,
  SignResult,
} from '@shared/ipc/schema/org';
import type { MachineRef } from '@shared/machine/ref';
import type { MainHandler } from '../ipc/router';
import type { ProvisioningSecretStore } from './provisioning-secret-store';
import { channelHolds } from './channel/holds';
import type { OrgSessionService } from './org-session';
import type { OrgPolicies } from './policy';
import type { ProjectRegistry } from './project-registry';
import type { OrgSession } from './session';

type OrgCommand =
  | 'org.status'
  | 'org.register'
  | 'org.signIn'
  | 'org.reanchor'
  | 'org.cancel'
  | 'org.signOut'
  | 'org.resign'
  | 'org.revokeSuperseded'
  | 'org.rekey'
  | 'org.discardPending'
  | 'org.resetSigning'
  | 'org.view'
  | 'org.preview'
  | 'org.change'
  | 'org.pair.start'
  | 'org.pair.approve'
  | 'org.pair.cancel'
  | 'org.enroll.start'
  | 'org.enroll.approve'
  | 'org.enroll.cancel'
  | 'org.enroll.end'
  | 'org.enroll.effect'
  | 'org.drop.retry'
  | 'org.delegation.create'
  | 'org.delegation.rewrite'
  | 'org.delegation.renewHub'
  | 'org.delegation.revokeHub'
  | 'org.delegation.readKeys'
  | 'org.provisioningSecret.get'
  | 'org.provisioningSecret.set'
  | 'org.provisioningSecret.reset'
  | 'org.grants.view'
  | 'org.grants.set'
  | 'org.grants.regrant'
  | 'org.channel.open'
  | 'org.channel.close'
  | 'org.channel.send';

export function registerOrgHandlers(deps: {
  register<N extends OrgCommand>(name: N, handler: MainHandler<N>): void;
  emit(name: 'org.changed', status: OrgStatus): void;
  /** M7a: `org.channel.changed`. */
  emitChannel(changed: ChannelChanged): void;
  /** M4b: `org.grants.changed`. */
  emitGrants(changed: { ref: string }): void;
  /** The production session; null under `MAWS_DEV_ORG`. */
  service: OrgSessionService | null;
  /** O7's development session, when it is the one main runs. */
  development: OrgSession | null;
  /** M4c: the provisioning code's destination, main's own file, read and set whichever session runs. */
  destination: ProvisioningSecretStore;
}): () => void {
  const { service, development, destination } = deps;
  // M4c: the destination's commands, over main's own file; the renderer reaches it through these alone
  deps.register('org.provisioningSecret.get', () => {
    const read = destination.read();
    return read.ok ? read.value : { damaged: read.damaged };
  });
  deps.register('org.provisioningSecret.set', ({ value }) => {
    const written = destination.write(value);
    return written.ok ? { ok: true } : written;
  });
  deps.register('org.provisioningSecret.reset', () => destination.reset());
  if (service === null) {
    const status = (): OrgStatus => {
      const identity = development?.current()?.identity;
      return { state: 'development', org: identity?.org ?? '', member: identity?.member ?? '', device: identity?.device ?? '' };
    };
    const refused: OrgAttempt = { ok: false, reason: { code: 'busy', detail: 'MAWS_DEV_ORG is in force' } };
    const unsigned: SignResult = { ok: false, reason: 'busy', detail: 'MAWS_DEV_ORG is in force' };
    const undiscarded: DiscardResult = { ok: false, reason: 'none' };
    deps.register('org.status', status);
    deps.register('org.register', () => refused);
    deps.register('org.signIn', () => refused);
    deps.register('org.reanchor', () => refused);
    deps.register('org.cancel', () => {});
    deps.register('org.signOut', () => Promise.resolve());
    deps.register('org.resign', () => unsigned);
    deps.register('org.revokeSuperseded', () => unsigned);
    deps.register('org.rekey', () => refused);
    deps.register('org.discardPending', () => undiscarded);
    deps.register('org.resetSigning', () => {});
    const unpreviewed: PreviewResult = { ok: false, reason: 'not-root', detail: 'MAWS_DEV_ORG is in force', findings: [] };
    const unpaired: PairStartResult = { ok: false, reason: 'busy', detail: 'MAWS_DEV_ORG is in force' };
    deps.register('org.view', () => null);
    deps.register('org.preview', () => unpreviewed);
    deps.register('org.change', () => unsigned);
    deps.register('org.pair.start', () => unpaired);
    deps.register('org.pair.approve', () => unsigned);
    deps.register('org.pair.cancel', () => {});
    const unenrolled: EnrollStartResult = { ok: false, reason: 'busy', detail: 'MAWS_DEV_ORG is in force' };
    const unretried: DropRetryResult = { ok: false, reason: 'none', detail: 'MAWS_DEV_ORG is in force' };
    deps.register('org.enroll.start', () => unenrolled);
    deps.register('org.enroll.approve', () => unsigned);
    deps.register('org.enroll.cancel', () => ({ ok: false, reason: 'not-current', detail: 'MAWS_DEV_ORG is in force' }));
    deps.register('org.enroll.end', () => ({ ok: false, reason: 'refused', detail: 'MAWS_DEV_ORG is in force' }));
    deps.register('org.enroll.effect', () => ({ effect: 'unknown', silent: 'hub' }));
    deps.register('org.drop.retry', () => unretried);
    const unhalved: HubHalfResult = { ok: false, reason: 'none', detail: 'MAWS_DEV_ORG is in force' };
    const undelegated: DelegationResult = { ok: false, reason: 'busy', detail: 'MAWS_DEV_ORG is in force', phase: 'refused', stored: false, run: null, rev: 0 };
    deps.register('org.delegation.create', () => undelegated);
    deps.register('org.delegation.rewrite', () => undelegated);
    deps.register('org.delegation.renewHub', () => unhalved);
    deps.register('org.delegation.revokeHub', () => unhalved);
    deps.register('org.delegation.readKeys', () => ({ at: null, failed: false }));
    const ungranted: GrantSetResult & GrantRegrantResult = { ok: false, reason: 'busy', detail: 'MAWS_DEV_ORG is in force' };
    deps.register('org.grants.view', ({ ref }) => ({ ok: false, ref, reason: 'signed-out' }));
    deps.register('org.grants.set', () => ungranted);
    deps.register('org.grants.regrant', () => ungranted);
    deps.register('org.channel.open', () => ({ ok: false, reason: 'signed-out', rev: 0 }));
    deps.register('org.channel.close', () => {});
    deps.register('org.channel.send', () => ({ ok: false, reason: 'signed-out' }));
    return development?.onChanged(() => deps.emit('org.changed', status())) ?? (() => {});
  }
  deps.register('org.status', () => service.status());
  deps.register('org.register', ({ code }) => service.register(code));
  deps.register('org.signIn', () => service.signIn());
  deps.register('org.reanchor', ({ code }) => service.reanchor(code));
  deps.register('org.cancel', () => service.cancel());
  deps.register('org.signOut', () => service.signOut());
  deps.register('org.resign', () => service.resign());
  deps.register('org.revokeSuperseded', ({ offer }) => service.revokeSuperseded(offer));
  deps.register('org.rekey', ({ code }) => service.rekey(code));
  deps.register('org.discardPending', ({ confirmed, hash }) => service.discardPending(confirmed, hash));
  deps.register('org.resetSigning', ({ confirmed }) => service.resetSigning(confirmed));
  deps.register('org.view', () => service.view());
  deps.register('org.preview', ({ change }) => service.preview(change));
  deps.register('org.change', ({ change, digest }) => service.change(change, digest));
  deps.register('org.pair.start', (input) => service.pairStart(input));
  deps.register('org.pair.approve', (input) => service.pairApprove(input));
  deps.register('org.pair.cancel', () => service.pairCancel());
  deps.register('org.enroll.start', (input, { client }) => service.enrollStart(input, client.id));
  deps.register('org.enroll.approve', (input) => service.enrollApprove(input));
  deps.register('org.enroll.cancel', (input, { client }) => service.enrollCancel(input, client.id));
  deps.register('org.enroll.end', (input) => service.enrollEnd(input));
  deps.register('org.enroll.effect', (input) => service.enrollEffect(input));
  deps.register('org.drop.retry', ({ name }) => service.dropRetry(name));
  deps.register('org.delegation.create', (input) => service.delegationCreate(input));
  deps.register('org.delegation.rewrite', (input) => service.delegationRewrite(input));
  deps.register('org.delegation.renewHub', ({ id }) => service.delegationRenewHub(id));
  deps.register('org.delegation.revokeHub', ({ id }) => service.delegationRevokeHub(id));
  deps.register('org.delegation.readKeys', () => service.delegationReadKeys());
  deps.register('org.grants.view', (input) => service.grantsView(input));
  deps.register('org.grants.set', (input) => service.grantsSet(input));
  deps.register('org.grants.regrant', (input) => service.grantsRegrant(input));
  service.onGrants((ref) => deps.emitGrants({ ref }));
  const holds = channelHolds({ open: (project) => service.channelOpen(project), release: (project) => service.channelRelease(project) });
  deps.register('org.channel.open', ({ project }, { client }) => holds.open(client, project));
  deps.register('org.channel.close', ({ project }, { client }) => holds.close(client, project));
  deps.register('org.channel.send', ({ project, text }) => service.channelSend(project, text));
  service.onChannel((changed) => deps.emitChannel(changed));
  return service.onStatus((status) => deps.emit('org.changed', status));
}

/** M2: `org.rows`, the remote rows main holds (rows.ts); `org.rows.changed` goes out from the rows source's own `emit`. */
export function registerRowsHandler(deps: { register(name: 'org.rows', handler: MainHandler<'org.rows'>): void; rows: { rows(): OrgRows } }): void {
  deps.register('org.rows', () => deps.rows.rows());
}

/** M6b: a session's reach (policy.ts), and M5b's owner add, which `org.policies.changed` follows from the policies' own `emit`. */
export function registerPolicyHandlers(deps: { register<N extends 'org.policy.get' | 'org.policy.set' | 'org.owners.add'>(name: N, handler: MainHandler<N>): void; policies: OrgPolicies }): void {
  // the schema's ref, validated at the boundary
  deps.register('org.policy.get', (input) => deps.policies.get('machine' in input ? { machine: input.machine as MachineRef } : input));
  deps.register('org.policy.set', (input) => deps.policies.set(input));
  deps.register('org.owners.add', (input) => deps.policies.addOwner(input));
}

/** The project registry (Interfaces §I): what main holds of the org's projects, and the removals held for a machine that is off. */
export function registerProjectsHandlers(deps: {
  register<N extends 'org.projects' | 'org.removals.hold' | 'org.removals.cancel'>(name: N, handler: MainHandler<N>): void;
  registry: Pick<ProjectRegistry, 'projects' | 'hold' | 'cancel'>;
}): void {
  deps.register('org.projects', () => deps.registry.projects());
  deps.register('org.removals.hold', (input) => deps.registry.hold({ machine: input.machine as MachineRef, pid: input.pid })); // the schema's ref, validated at the boundary
  deps.register('org.removals.cancel', (input) => deps.registry.cancel(input));
}
