// The Worker as the suites load it: the deployed Worker, with seams the deployed one does not have, each reached
// through an object's own fetch at a `/__test/…` path, which only Miniflare reaches (`LocalHub`), never the Worker:
//   - a `Machine` armed to throw on its next send of one frame kind, as a failed RPC from a `Project` would, or to hold
//     it until the suite releases it, as a slow one would;
//   - a `Machine` whose heartbeat and lease are shortened, so a lease can lapse within a test;
//   - a `Machine` the suite terminates (`ctx.abort()`), as a crash or a runtime's reset would: no `closed` reaches its
//     projects, only the lease's lapse;
//   - a `Machine` that says which instance answers (an evicted object woken is another);
//   - a `Machine` armed to hold its next revocation's answer until the suite releases it, or to lose it once the
//     revocation is stored;
//   - a `Project` that says which instance answers (a woken object is a new one), and takes a lease's renewal or close
//     for any generation, as a late one from an older stream would arrive;
//   - a `Project` that holds a `hello` at its registration, so a close can arrive while the Registry answers, and
//     takes a shorter window for a socket's visibility, so one can expire within a test;
//   - a `Project` that counts the calls machines make to it and the frames they carry, and the pages of `hello` backlogs
//     it has read;
//   - a `Project` that holds its archive lookups, lists its send queues and the machine streams it fans out to, and
//     queues a frame for any generation;
//   - a `Project` armed to fail its next `forget`, as a failed RPC from the Registry would;
//   - a `Project` whose clock is moved on, so the org state it cached ages, and a `Registry` armed to fail `head()`, as
//     an unreachable one would (O11 M5);
//   - a `Registry` whose org record can be rewritten, as an object still on a deploy's previous version would make it;
//   - a `Registry` that takes a member, so a suite has a member who is not an admin, and projects by the thousand;
//   - a `Registry` that drops a project's row, as a hub from before machine projects lacks a machine's, and takes a
//     project's summary report straight, as a late one would arrive;
//   - a `Registry` whose `summaries` lose their `live` column, as a registry stored before it had them, and one armed to
//     take its next summary report as the version before `live` took it;
//   - a `Registry` whose machines' `seen` and `confirmed`, keys' expiry, enrollments' expiry and projects' `unlisted` and
//     `created` are moved back, as the time having passed would leave them, whose alarm is read or cleared and whose
//     sweep is run as its alarm would run it, which answers a project's `unlisted`, and whose `projects` lose that
//     column, as a registry stored before it had it; and one armed to hold a pass over sminos channels' rows between
//     its verification and its apply, as a slow verification would;
//   - a `Registry` armed to hold its next `leave` until the suite releases it, as the Worker held between resolving a
//     machine's credential and asking for its revocation would be;
//   - a `Registry` whose unfinished offline revocations wait less than a minute before they are tried again;
//   - a `Registry` that runs a method for a member record the suite gives, as one the Worker resolved before a state
//     changed it, and one that lacks a method, as a Registry on older code; armed `projects`, it lacks the three a
//     Relay calls of a Registry that keeps projects records, as the build before them (the project registry, §C);
//   - a `Machine` (a ref's) that lacks `relayProjects`, as a ref object of the build before projects records, and
//     counts the calls of it it took; whose first retry of a failed snapshot read waits another time than the deployed
//     second; and a `Registry` armed to throw from its next reads of a projects page, counting the reads, or to be reset
//     between a projects record's store and its pushes, as a code update's reset under them would;
//   - a `Registry` that answers its projection of the org state, moves a pending
//     device's expiry back, and calls a method no `Project` has, saying whether it takes the refusal for older code;
//   - a `Project` armed to throw from its next state announcements, as a reset object's call fails or as a project on
//     the code before the announcement refuses it, saying the newest version announced;
//   - a `Registry` armed to throw from its next summary reports of a project, as a call to an object a code update reset
//     fails, counting the calls it took; a
//     `Registry` and a `Project` whose first retry of such a call waits another time than the deployed second; and a
//     `Project` that says whether a retry of its report waits;
//   - the hosted store's `Store` and the Worker's bucket with their seams (store-under-test.ts); and a `Registry` that
//     answers the machines the store served and the purges it owes, moves an owed purge's time back, counts and holds
//     the store's judgements under the head, and lacks `keepsStore`, `storeChanged` and the feed's path, as one on the
//     code before the store.
import { Machine as DeployedMachine, type Timing } from '../../src/objects/machine';
import { Project as DeployedProject } from '../../src/objects/project';
import { Registry as DeployedRegistry, type SummaryReport } from '../../src/objects/registry';
import type { DownFrame, UpFrame } from '../../src/protocol/machine';
import type { MachineContext } from '../../src/objects/project';
import type { Env } from '../../src/env';
import type { MachineRecord, MemberRecord, ProjectRecord } from '../../src/protocol/identity';
import {
  ABORT_REASON,
  ALARM_PATH,
  BACKDATE_PATH,
  UNLISTED_PATH,
  PROJECTS_BEFORE_UNLISTED_PATH,
  PASS_HOLD_PATH,
  LEAVE_HELD_PATH,
  LEAVE_HOLD_PATH,
  LEAVE_RELEASE_PATH,
  OFFLINE_RETRY_PATH,
  MACHINE_ABORT_PATH,
  MACHINE_PROBE_PATH,
  MEMBER_PATH,
  ORG_ROW_PATH,
  PROJECT_ARCHIVE_HOLD_PATH,
  PROJECT_BACKLOG_PATH,
  PROJECT_CALLS_PATH,
  PROJECT_FORGET_FAULT_PATH,
  PROJECT_HOLD_PATH,
  PROJECT_LEASE_PATH,
  PROJECT_LIFE_PATH,
  PROJECT_QUEUES_PATH,
  PROJECT_SEND_PATH,
  PROJECT_VISIBLE_PATH,
  PROJECT_RECEIPTS_PATH,
  PROJECTS_PATH,
  REVOKE_FAULT_PATH,
  REVOKE_HELD_PATH,
  REVOKE_RELEASE_PATH,
  SEND_FAULT_PATH,
  SEND_HOLD_PATH,
  SEND_RELEASE_PATH,
  REPORT_PATH,
  REPORT_RETRY_PATH,
  RETRY_BASE_PATH,
  SUMMARIES_BEFORE_LIVE_PATH,
  SUMMARY_AS_PREVIOUS_PATH,
  SUMMARY_FAULT_PATH,
  TIMING_PATH,
  UNREGISTER_PATH,
  PROJECT_MACHINES_PATH,
  PROJECT_FRAMES_PATH,
  PROJECTION_PATH,
  PROJECT_STATE_FAULT_PATH,
  MISSING_METHOD_PATH,
  REGISTRY_RPC_PATH,
  REGISTRY_HEAD_FAULT_PATH,
  PROJECT_STATE_CACHE_PATH,
  AS_MEMBER_PATH,
  LACKS_PATH,
  CLAIM_HOLD_PATH,
  CLAIM_HELD_PATH,
  CLAIM_RELEASE_PATH,
  UPGRADE_HOLD_PATH,
  UPGRADE_HELD_PATH,
  UPGRADE_RELEASE_PATH,
  RELAY_FAULT_PATH,
  RELAY_PROJECTS_PATH,
  PROJECT_PAGE_FAULT_PATH,
  PROJECTS_PUSH_RESET_PATH,
  RELAY_SNAPSHOT_PATH,
  RELAY_CONN_PATH,
  CLAIM_PATH,
  WRAPPED_KEY_SEED_PATH,
  PROJECT_RPCS_PATH,
  PHASE_ONE_SINK_PATH,
  STORE_JUDGE_PATH,
  STORE_OWED_PATH,
  STORE_PRESS_CLOCK_PATH,
  STORE_PUSH_HOLD_PATH,
  RELAY_WORKER_BEFORE_PATH,
  CLAIMED_READS_HEADER,
} from './send-fault';
import { lacksMethod } from '../../src/objects/retry';

import worker from '../../src/worker';
import { withStoreBucket } from './store-under-test';

export default withStoreBucket(worker);
export { Store } from './store-under-test';

/** An armed fault: the throws still armed, and the calls taken since it was armed. */
type Fault = { remaining: number; calls: number };
/** An armed fault of state announcements: `missing` throws workerd's refusal of a method the callee lacks. */
type StateFault = Fault & { missing?: boolean };

/** The Registry's RPC methods a suite calls as an object would (REGISTRY_RPC_PATH). */
const REGISTRY_RPCS = ['storeListing', 'storeEndpoint', 'storeProjects', 'notify', 'ownersOf', 'push', 'policies'] as const;

/** The org's registry, which can also take a member (the hub has no endpoint for that before the org phase). */
export class Registry extends DeployedRegistry {
  private leaveRelease: (() => void) | undefined;
  private pageRelease: (() => void) | undefined;
  private passRelease: (() => void) | undefined;
  private judgeRelease: (() => void) | undefined;
  private pushRelease: (() => void) | undefined;
  /** Set once an armed reset of the projects pushes began (`pushProjects`). */
  private resetting = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Armed for a machine (STORE_OWED_PATH, `unsettled`), the store's next judgement of that machine finds the org state
    // moving under every attempt, as a state accepted during each would; a judgement of another machine (the Registry's
    // own pass) leaves it armed.
    const gone = this.storeGate.gone.bind(this.storeGate);
    this.storeGate.gone = async (ref, name) => (this.ctx.storage.kv.delete(`store-unsettled:${ref}`) ? null : gone(ref, name));
    // Armed (STORE_PUSH_HOLD_PATH), the next store pushes made ready wait for the suite's release before they are judged
    // for sending: a state accepted meanwhile is one the pushes were not planned under.
    const prepare = this.storePushes.prepare.bind(this.storePushes);
    this.storePushes.prepare = async (planned) => {
      const prepared = await prepare(planned);
      if (this.ctx.storage.kv.delete('push-hold')) await new Promise<void>((resolve) => (this.pushRelease = resolve));
      return prepared;
    };
    // Moved on (STORE_PRESS_CLOCK_PATH), an arriving press is held to the present as the suite's clock reads it.
    this.storeGate.pressClock = () => Date.now() + (this.ctx.storage.kv.get<number>('press-clock-ahead') ?? 0);
    // Each judgement of a store request under the head is counted, and the one armed (STORE_JUDGE_PATH) waits, once it
    // is made, for the suite's release before the gate looks at the head again: a request in its last wait.
    const gate = this.storeGate as unknown as { underHead: (judge: (...args: unknown[]) => Promise<unknown>, ...rest: unknown[]) => Promise<unknown> };
    const underHead = gate.underHead.bind(this.storeGate);
    gate.underHead = (judge, ...rest) =>
      underHead(async (...args: unknown[]) => {
        const judged = await judge(...args);
        const kv = this.ctx.storage.kv;
        const count = (kv.get<number>('judge-count') ?? 0) + 1;
        kv.put('judge-count', count);
        if (kv.get<number>('judge-hold') === count) {
          kv.delete('judge-hold');
          await new Promise<void>((resolve) => (this.judgeRelease = resolve));
        }
        return judged;
      }, ...rest);
  }

  /** Armed, the org-state head a `Project` reads to check a v2 event fails, as an unreachable Registry's would. */
  head(): ReturnType<DeployedRegistry['head']> {
    if (this.ctx.storage.kv.get<boolean>('head-fault')) throw new Error('a failure the suite injected into head');
    return super.head();
  }

  /** Armed (PASS_HOLD_PATH), a pass waits once its records are verified, before it applies them, until released. */
  protected async countedProjects() {
    const verified = await super.countedProjects();
    const armed = this.ctx.storage.kv.get<number>('pass-hold') ?? 0;
    if (armed > 0) {
      this.ctx.storage.kv.put('pass-hold', armed - 1);
      await new Promise<void>((resolve) => (this.passRelease = resolve));
    }
    return verified;
  }

  /** A suite's wait before an unfinished offline revocation is tried again, over the deployed minute. */
  protected offlineRetryMs(): number {
    return this.ctx.storage.kv.get<number>('offline-retry-ms') ?? super.offlineRetryMs();
  }

  /** A suite's first wait before a failed push of a projects record or a state announcement is sent again, over the
   * deployed second. */
  protected retryBaseMs(): number {
    return this.ctx.storage.kv.get<number>('retry-base-ms') ?? super.retryBaseMs();
  }

  /** Armed, the next leave waits for the suite's release before the Registry's own. */
  async leave(machine: MachineRecord): ReturnType<DeployedRegistry['leave']> {
    if (this.ctx.storage.kv.get<boolean>('leave-hold')) {
      this.ctx.storage.kv.delete('leave-hold');
      await new Promise<void>((resolve) => (this.leaveRelease = resolve));
    }
    return super.leave(machine);
  }

  /** Armed, refused as a Registry on the code before the org state would refuse it. */
  orgState(since: string | null): ReturnType<DeployedRegistry['orgState']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'orgState') throw new TypeError('The RPC receiver does not implement the method "orgState".');
    return super.orgState(since);
  }

  /** Armed, refused as a Registry on the code before the checked list would refuse it. */
  memberPushSubscriptions(member: MemberRecord): ReturnType<DeployedRegistry['memberPushSubscriptions']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'memberPushSubscriptions') throw new TypeError('The RPC receiver does not implement the method "memberPushSubscriptions".');
    return super.memberPushSubscriptions(member);
  }

  /** Armed, refused as a Registry on the code before an admin's read of another member's entries would refuse it. */
  pendingDevicesOf(member: MemberRecord, of: string): ReturnType<DeployedRegistry['pendingDevicesOf']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'pendingDevicesOf') throw new TypeError('The RPC receiver does not implement the method "pendingDevicesOf".');
    return super.pendingDevicesOf(member, of);
  }

  /** Armed, refused as a Registry on the code before a provisioning key's renewal (P5 O8 M4c) would refuse it. */
  renewProvisioningKey(member: MemberRecord, id: string): ReturnType<DeployedRegistry['renewProvisioningKey']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'renewProvisioningKey') throw new TypeError('The RPC receiver does not implement the method "renewProvisioningKey".');
    return super.renewProvisioningKey(member, id);
  }

  /** Armed, refused as a Registry on the code before an admin's key-bound removal of a machine (P5 O8 M4b) would refuse it. */
  revokeKeyed(member: MemberRecord, name: string, key: Parameters<DeployedRegistry['revokeKeyed']>[2]): ReturnType<DeployedRegistry['revokeKeyed']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'revokeKeyed') throw new TypeError('The RPC receiver does not implement the method "revokeKeyed".');
    return super.revokeKeyed(member, name, key);
  }

  /** Armed, refused as a Registry on the code before the policy registry (P5 O18), as an unreadable one fails. */
  policies(request: Parameters<DeployedRegistry['policies']>[0]): ReturnType<DeployedRegistry['policies']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'policies') throw new TypeError('The RPC receiver does not implement the method "policies".');
    return super.policies(request);
  }

  /** Armed `projects`, refused as a Registry on the code before projects records would refuse it. */
  keepsProjects(): ReturnType<DeployedRegistry['keepsProjects']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'projects') throw new TypeError('The RPC receiver does not implement the method "keepsProjects".');
    return super.keepsProjects();
  }

  /** Armed `storeChanged`, refused as a Registry on the code before the store would refuse it: the one call a Store's
   * feed frames and notices ride, failed. Armed `store-privates`, read as a Registry that still pushed private counts
   * reads it, which throws where the report has no `privates`; armed `store-owning`, taken as a Store of that code sends
   * it, a task's private count changed for the members the report's records name. */
  storeChanged(...args: Parameters<DeployedRegistry['storeChanged']>): ReturnType<DeployedRegistry['storeChanged']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'storeChanged') throw new TypeError('The RPC receiver does not implement the method "storeChanged".');
    const [ref, report] = args;
    const fault = this.ctx.storage.kv.get<string>('lacks');
    if (fault === 'store-privates') for (const count of (report as unknown as { privates: unknown[] }).privates) void count;
    if (fault === 'store-owning') {
      const owning = report.changed.flatMap((c) => (Array.isArray(c.whose) ? c.whose : []));
      return super.storeChanged(ref, { ...report, changed: [{ kind: 'task', whose: { owning } }, ...report.changed] });
    }
    return super.storeChanged(...args);
  }

  /** Armed `keepsStore`, refused as a Registry on the code before the store would refuse it. */
  keepsStore(): ReturnType<DeployedRegistry['keepsStore']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'keepsStore') throw new TypeError('The RPC receiver does not implement the method "keepsStore".');
    return super.keepsStore();
  }

  async setRelayPresence(...args: Parameters<DeployedRegistry['setRelayPresence']>): ReturnType<DeployedRegistry['setRelayPresence']> {
    const fault = this.ctx.storage.kv.get<string>('lacks');
    const update = args[1];
    if (!update.renewOnly) {
      if ((fault === 'presence-offline' && !update.online) || (fault === 'presence-status' && update.sminosPeerRpc)) throw new Error('injected presence failure');
      if (fault === 'presence-short' && update.sminosPeerRpc) update.expires = Date.now() + 300;
    }
    return super.setRelayPresence(...args);
  }

  machinesPresence(): ReturnType<DeployedRegistry['machinesPresence']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'presence-snapshot') throw new Error('injected snapshot failure');
    return super.machinesPresence();
  }

  /** Armed `peers`, refused as a Registry on the code before Phase 3 peer presence would refuse it. */
  keepsPeers(): ReturnType<DeployedRegistry['keepsPeers']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'peers') throw new TypeError('The RPC receiver does not implement the method "keepsPeers".');
    return super.keepsPeers();
  }

  /** Armed, a read throws while the fault has throws left; every read is counted. */
  async projectPage(after: string | null): ReturnType<DeployedRegistry['projectPage']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'projects') throw new TypeError('The RPC receiver does not implement the method "projectPage".');
    const fault = this.ctx.storage.kv.get<Fault & { hold?: boolean }>('project-page-fault') ?? { remaining: 0, calls: 0 };
    this.ctx.storage.kv.put('project-page-fault', { ...fault, remaining: Math.max(0, fault.remaining - 1), calls: fault.calls + 1 });
    if (fault.remaining > 0) {
      if (fault.hold) await new Promise<void>((resolve) => (this.pageRelease = resolve));
      throw new Error('a failure the suite injected into a projects page read');
    }
    return super.projectPage(after);
  }

  storeProjects(record: unknown): ReturnType<DeployedRegistry['storeProjects']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'projects') throw new TypeError('The RPC receiver does not implement the method "storeProjects".');
    return super.storeProjects(record);
  }

  /** Armed, the first push after a store resets this object once what the store wrote is durable, and every push this
   * instance began goes with it: none reaches a ref object. */
  protected async pushProjects(org: string, ref: string, machine: string): Promise<void> {
    if (this.resetting || this.ctx.storage.kv.delete('projects-push-reset')) {
      if (!this.resetting) this.ctx.storage.kv.put('projects-push-resets', (this.ctx.storage.kv.get<number>('projects-push-resets') ?? 0) + 1);
      this.resetting = true;
      await this.ctx.storage.sync();
      this.ctx.abort(ABORT_REASON);
      return;
    }
    return super.pushProjects(org, ref, machine);
  }

  /** Armed, refused as a Registry on the code before the relay's binding check would refuse it. */
  machineBinds(name: string, ref: string): ReturnType<DeployedRegistry['machineBinds']> {
    if (this.ctx.storage.kv.get<string>('lacks') === 'machineBinds') throw new TypeError('The RPC receiver does not implement the method "machineBinds".');
    return super.machineBinds(name, ref);
  }

  /** Armed for the project, its next report is taken as the version before `live` took it, once: its counts stored
   * without `live`, and nothing answered. Other projects' reports, an earlier case's among them, pass as they are. */
  summary(project: string, report: SummaryReport): true {
    const fault = this.ctx.storage.kv.get<Fault>(`summary-fault:${project}`);
    if (fault) {
      this.ctx.storage.kv.put(`summary-fault:${project}`, { remaining: Math.max(0, fault.remaining - 1), calls: fault.calls + 1 });
      if (fault.remaining > 0) throw new Error(`a failure the suite injected into a summary report of ${project}`);
    }
    if (!this.ctx.storage.kv.delete(`summary-as-previous:${project}`)) return super.summary(project, report);
    super.summary(project, { ...report, live: undefined });
    return undefined as unknown as true;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === OFFLINE_RETRY_PATH) {
      const { ms } = (await request.json()) as { ms: number | null };
      if (ms === null) this.ctx.storage.kv.delete('offline-retry-ms');
      else this.ctx.storage.kv.put('offline-retry-ms', ms);
      await this.ctx.storage.setAlarm(Date.now() + 100);
      return new Response('set');
    }
    if (url.pathname === REGISTRY_HEAD_FAULT_PATH) {
      this.ctx.storage.kv.put('head-fault', ((await request.json()) as { fail: boolean }).fail);
      return new Response('armed');
    }
    if (url.pathname === LEAVE_HOLD_PATH) {
      this.ctx.storage.kv.put('leave-hold', true);
      return new Response('armed');
    }
    if (url.pathname === SUMMARY_FAULT_PATH) {
      const { project, times } = (await request.json()) as { project: string; times?: number };
      if (times !== undefined) this.ctx.storage.kv.put(`summary-fault:${project}`, { remaining: times, calls: 0 });
      return Response.json(this.ctx.storage.kv.get<Fault>(`summary-fault:${project}`) ?? { remaining: 0, calls: 0 });
    }
    if (url.pathname === RETRY_BASE_PATH) {
      this.ctx.storage.kv.put('retry-base-ms', ((await request.json()) as { ms: number }).ms);
      return new Response('set');
    }
    if (url.pathname === LEAVE_HELD_PATH) return new Response(this.leaveRelease ? 'held' : 'none');
    if (url.pathname === LEAVE_RELEASE_PATH) {
      const release = this.leaveRelease;
      this.leaveRelease = undefined;
      release?.();
      return new Response(release ? 'released' : 'none');
    }
    if (url.pathname === BACKDATE_PATH) {
      const { machines, key, enrollment, pendingDevice, projects, clearAlarm } = (await request.json()) as {
        machines?: Array<{ name: string; seen?: string; confirmed?: string }>;
        key?: { id: string; expires: string };
        enrollment?: { machine: string; expires: string };
        pendingDevice?: { member: string; device: string; expires: string };
        projects?: Array<{ id: string; unlisted?: string; created?: string }>;
        clearAlarm?: boolean;
      };
      const sql = this.ctx.storage.sql;
      for (const machine of machines ?? []) {
        if (machine.seen !== undefined) sql.exec('UPDATE machines SET seen = ? WHERE name = ?', machine.seen, machine.name);
        if (machine.confirmed !== undefined) sql.exec('UPDATE machines SET confirmed = ? WHERE name = ?', machine.confirmed, machine.name);
      }
      for (const project of projects ?? []) {
        if (project.unlisted !== undefined) sql.exec('UPDATE projects SET unlisted = ? WHERE id = ?', project.unlisted, project.id);
        if (project.created !== undefined) sql.exec('UPDATE projects SET created = ? WHERE id = ?', project.created, project.id);
      }
      if (key) sql.exec('UPDATE provisioning_keys SET expires = ? WHERE id = ?', key.expires, key.id);
      if (enrollment) sql.exec('UPDATE enrollments SET expires = ? WHERE id = (SELECT enrollment FROM machines WHERE name = ?)', enrollment.expires, enrollment.machine);
      if (pendingDevice) sql.exec('UPDATE pending_devices SET expires = ? WHERE member = ? AND device = ?', pendingDevice.expires, pendingDevice.member, pendingDevice.device);
      // `clearAlarm`: no alarm is left, so that what follows is the one thing that can act on the moved times.
      if (clearAlarm) await this.ctx.storage.deleteAlarm();
      else await this.scheduleAlarm();
      return Response.json({ alarm: await this.ctx.storage.getAlarm() });
    }
    if (url.pathname === ALARM_PATH) {
      const { clear, sweep } = request.method === 'POST' ? ((await request.json()) as { clear?: boolean; sweep?: boolean }) : {};
      if (clear) await this.ctx.storage.deleteAlarm();
      if (sweep) await this.alarm();
      return Response.json({ alarm: await this.ctx.storage.getAlarm() });
    }
    if (url.pathname === UNLISTED_PATH) {
      const { id } = (await request.json()) as { id: string };
      const row = this.ctx.storage.sql.exec<{ unlisted: string | null }>('SELECT unlisted FROM projects WHERE id = ?', id).toArray()[0];
      return Response.json({ unlisted: row?.unlisted ?? null });
    }
    if (url.pathname === PASS_HOLD_PATH) {
      const { hold, release, reset } = request.method === 'POST' ? ((await request.json()) as { hold?: number; release?: boolean; reset?: boolean }) : {};
      if (reset) {
        // What is stored stays; the pass held, and every call in flight, go with this instance.
        await this.ctx.storage.sync();
        this.ctx.abort(ABORT_REASON);
      }
      if (hold !== undefined) this.ctx.storage.kv.put('pass-hold', hold);
      if (release) {
        const released = this.passRelease;
        this.passRelease = undefined;
        released?.();
      }
      const records = this.ctx.storage.sql.exec<{ machine: string; revision: number }>('SELECT machine, revision FROM projects_records ORDER BY machine').toArray();
      return Response.json({ held: this.passRelease !== undefined, records });
    }
    if (url.pathname === PROJECTS_BEFORE_UNLISTED_PATH) {
      this.ctx.storage.sql.exec('ALTER TABLE projects DROP COLUMN unlisted');
      return new Response('dropped');
    }
    if (url.pathname === SUMMARY_AS_PREVIOUS_PATH) {
      this.ctx.storage.kv.put(`summary-as-previous:${((await request.json()) as { project: string }).project}`, true);
      return new Response('armed');
    }
    if (url.pathname === PROJECTS_PATH) {
      const { count, prefix } = (await request.json()) as { count: number; prefix: string };
      const created = new Date().toISOString();
      this.ctx.storage.transactionSync(() => {
        for (let i = 0; i < count; i++) {
          const id = `${prefix}-${String(i).padStart(12, '0')}`;
          this.ctx.storage.sql.exec('INSERT OR IGNORE INTO projects (id, name, registered_by, created, archive_machine) VALUES (?, ?, ?, ?, NULL)', id, `${id} ${'n'.repeat(160)}`, 'suite', created);
        }
      });
      return new Response('added');
    }
    if (url.pathname === REPORT_PATH) {
      const { project, report } = (await request.json()) as { project: string; report: SummaryReport };
      this.summary(project, report);
      return Response.json({ machines: this.machines() });
    }
    if (url.pathname === SUMMARIES_BEFORE_LIVE_PATH) {
      this.ctx.storage.sql.exec('ALTER TABLE summaries DROP COLUMN live');
      return new Response('dropped');
    }
    if (url.pathname === UNREGISTER_PATH) {
      const { id } = (await request.json()) as { id: string };
      this.ctx.storage.sql.exec('DELETE FROM projects WHERE id = ?', id);
      return new Response('unregistered');
    }
    if (url.pathname === PROJECTION_PATH) {
      const sql = this.ctx.storage.sql;
      return Response.json({
        members: sql.exec('SELECT id, email, role FROM members ORDER BY id').toArray(),
        devices: sql.exec('SELECT id, member, class, access_client_id FROM devices ORDER BY id').toArray(),
        machines: sql
          .exec<{ ref: string; name: string; pub: string; owners: string }>('SELECT ref, name, pub, owners FROM state_machines ORDER BY ref')
          .toArray()
          .map((m) => ({ ...m, owners: JSON.parse(m.owners) as unknown })),
      });
    }
    if (url.pathname === REGISTRY_RPC_PATH) {
      type Call = { method: (typeof REGISTRY_RPCS)[number]; args: unknown[] };
      const body = (await request.json()) as Call | { concurrent: Call[] };
      const calls = 'concurrent' in body ? body.concurrent : [body];
      if (!calls.every((c) => REGISTRY_RPCS.includes(c.method))) return new Response('no such RPC', { status: 400 });
      const results = await Promise.all(calls.map(async ({ method, args }) => ((await (this[method] as (...a: unknown[]) => unknown).apply(this, args)) ?? null)));
      return Response.json('concurrent' in body ? results : results[0]);
    }
    if (url.pathname === PROJECT_PAGE_FAULT_PATH) {
      const { times, hold, release } = (await request.json()) as { times?: number; hold?: boolean; release?: boolean };
      if (release) {
        const released = this.pageRelease;
        this.pageRelease = undefined;
        released?.();
      }
      const kept = this.ctx.storage.kv.get<Fault & { hold?: boolean }>('project-page-fault') ?? { remaining: 0, calls: 0 };
      const fault = times === undefined ? kept : { remaining: times, calls: 0, ...(hold ? { hold } : {}) };
      this.ctx.storage.kv.put('project-page-fault', fault);
      return Response.json({ remaining: fault.remaining, calls: fault.calls, held: this.pageRelease !== undefined });
    }
    if (url.pathname === LACKS_PATH) {
      const { method } = (await request.json()) as { method: string | null };
      if (method === null) this.ctx.storage.kv.delete('lacks');
      else this.ctx.storage.kv.put('lacks', method);
      return new Response('armed');
    }
    if (url.pathname === PROJECTS_PUSH_RESET_PATH) {
      if (((await request.json()) as { arm?: boolean }).arm) this.ctx.storage.kv.put('projects-push-reset', true);
      return Response.json({ armed: this.ctx.storage.kv.get<boolean>('projects-push-reset') === true, resets: this.ctx.storage.kv.get<number>('projects-push-resets') ?? 0 });
    }
    if (url.pathname === AS_MEMBER_PATH) {
      const { call, member, args } = (await request.json()) as { call: string; member: MemberRecord; args: unknown[] };
      const method = (this as unknown as Record<string, (member: MemberRecord, ...args: unknown[]) => unknown>)[call];
      return Response.json(await method.call(this, member, ...args));
    }
    if (url.pathname === MISSING_METHOD_PATH) {
      const stub = this.env.PROJECT.get(this.env.PROJECT.idFromName('missing-method')) as unknown as { noSuchMethod(): Promise<void> };
      try {
        await stub.noSuchMethod();
        return Response.json({ lacks: false, message: 'answered' });
      } catch (error) {
        return Response.json({ lacks: lacksMethod(error, 'noSuchMethod'), message: error instanceof Error ? error.message : String(error) });
      }
    }
    if (url.pathname === WRAPPED_KEY_SEED_PATH) {
      // Every copy is of the org's one key: under its check once there is one. A suite may give the copy's bytes and the
      // key's check.
      const given = (await request.json()) as { wrapped?: string; check?: string };
      const held = this.ctx.storage.sql.exec<{ key_check: string | null }>('SELECT key_check FROM org').toArray()[0]?.key_check;
      const check = held ?? given.check ?? Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
      const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
      this.ctx.storage.sql.exec(
        'INSERT INTO wrapped_keys (id, method, label, credential, kdf, iv, wrapped, "check", created_by, created) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)',
        id, 'passphrase', 'seeded', '{}', 'iv', given.wrapped ?? 'wrapped', check, 'suite', new Date().toISOString(),
      );
      this.ctx.storage.sql.exec('UPDATE org SET key_check = ?', check);
      return Response.json({ id });
    }
    if (url.pathname === STORE_JUDGE_PATH) {
      const { hold, release } = (await request.json()) as { hold?: number; release?: boolean };
      const kv = this.ctx.storage.kv;
      if (hold !== undefined) {
        kv.put('judge-count', 0);
        if (hold > 0) kv.put('judge-hold', hold);
        else kv.delete('judge-hold');
      }
      if (release) {
        this.judgeRelease?.();
        this.judgeRelease = undefined;
      }
      return Response.json({ judged: kv.get<number>('judge-count') ?? 0, held: this.judgeRelease !== undefined });
    }
    // Armed `store-feed`, the feed's path is one this Registry does not know, as a Registry on the code before the store.
    if (url.pathname === '/store-feed' && this.ctx.storage.kv.get<string>('lacks') === 'store-feed') return new Response('not found', { status: 404 });
    if (url.pathname === STORE_PUSH_HOLD_PATH) {
      const { hold, release } = (await request.json()) as { hold?: boolean; release?: boolean };
      if (hold) this.ctx.storage.kv.put('push-hold', true);
      if (release) {
        this.pushRelease?.();
        this.pushRelease = undefined;
      }
      return Response.json({ held: this.pushRelease !== undefined });
    }
    if (url.pathname === STORE_PRESS_CLOCK_PATH) {
      const { ms } = (await request.json()) as { ms: number };
      this.ctx.storage.kv.put('press-clock-ahead', (this.ctx.storage.kv.get<number>('press-clock-ahead') ?? 0) + ms);
      return new Response('moved');
    }
    if (url.pathname === STORE_OWED_PATH) {
      const { backdate, unsettled } = request.method === 'POST' ? ((await request.json()) as { backdate?: number; unsettled?: string }) : {};
      if (unsettled !== undefined) {
        this.ctx.storage.kv.put(`store-unsettled:${unsettled}`, true);
        return new Response('armed');
      }
      const sql = this.ctx.storage.sql;
      if (backdate !== undefined) sql.exec('UPDATE store_owed SET since = since - ?, due = due - ?', backdate, backdate);
      return Response.json({
        machines: sql.exec<{ ref: string }>('SELECT ref FROM store_machines ORDER BY ref').toArray().map((r) => r.ref),
        owed: sql.exec<{ ref: string; since: number; due: number }>('SELECT ref, since, due FROM store_owed ORDER BY ref').toArray(),
      });
    }
    if (url.pathname === ORG_ROW_PATH) {
      const { id, name } = (await request.json()) as { id: string; name: string };
      this.ctx.storage.sql.exec('UPDATE org SET id = ?, name = ?', id, name);
      return new Response('rewritten');
    }
    if (url.pathname !== MEMBER_PATH) return super.fetch(request);
    const { email, role } = (await request.json()) as { email: string; role: 'admin' | 'member' };
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    this.ctx.storage.sql.exec('INSERT OR IGNORE INTO members (id, email, role, created) VALUES (?, ?, ?, ?)', id, email.toLowerCase(), role, new Date().toISOString());
    return new Response('added');
  }
}

export class Machine extends DeployedMachine {
  /** This instance's id: an object evicted and woken is another instance (MACHINE_PROBE_PATH). */
  private readonly life = crypto.randomUUID();
  private release: (() => void) | undefined;
  private claimHeld = false;
  private claimRelease: (() => void) | undefined;
  private upgradeHeld = false;
  private upgradeRelease: (() => void) | undefined;
  private revokeRelease: (() => void) | undefined;

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === REVOKE_FAULT_PATH) {
      this.ctx.storage.kv.put('revoke-fault', url.searchParams.get('mode') ?? '');
      return new Response('armed');
    }
    if (url.pathname === REVOKE_HELD_PATH) return new Response(this.revokeRelease ? 'held' : 'none');
    if (url.pathname === REVOKE_RELEASE_PATH) {
      const release = this.revokeRelease;
      this.revokeRelease = undefined;
      release?.();
      return new Response(release ? 'released' : 'none');
    }
    if (url.pathname === CLAIM_HOLD_PATH) {
      this.claimHeld = true;
      return new Response('armed');
    }
    if (url.pathname === CLAIM_HELD_PATH) return new Response(this.claimRelease ? 'held' : 'none');
    if (url.pathname === CLAIM_RELEASE_PATH) {
      const release = this.claimRelease;
      this.claimRelease = undefined;
      release?.();
      return new Response(release ? 'released' : 'none');
    }
    if (url.pathname === UPGRADE_HOLD_PATH) {
      this.upgradeHeld = true;
      return new Response('armed');
    }
    if (url.pathname === UPGRADE_HELD_PATH) return new Response(this.upgradeRelease ? 'held' : 'none');
    if (url.pathname === UPGRADE_RELEASE_PATH) {
      const release = this.upgradeRelease;
      this.upgradeRelease = undefined;
      release?.();
      return new Response(release ? 'released' : 'none');
    }
    if (url.pathname === RELAY_WORKER_BEFORE_PATH) {
      this.ctx.storage.kv.put('worker-before', ((await request.json()) as { before: boolean }).before);
      return new Response('armed');
    }
    if (url.pathname === '/socket' && this.ctx.storage.kv.get<boolean>('worker-before') === true) {
      // As a Worker of before H5 forwards an upgrade: the one fixed URL, every header of the caller's copied through.
      const before = new Request('https://machine/socket', request);
      before.headers.set(CLAIMED_READS_HEADER, 'waits');
      return super.fetch(before);
    }
    if (url.pathname === '/socket' && this.upgradeHeld) {
      this.upgradeHeld = false;
      await new Promise<void>((resolve) => (this.upgradeRelease = resolve));
    }
    if (url.pathname === CLAIM_PATH) {
      const { org, name, ref, client } = (await request.json()) as { org: string; name: string; ref: string; client: string };
      return Response.json(await this.claimGeneration(org, name, ref, client));
    }
    if (url.pathname === RELAY_FAULT_PATH) {
      const { method, times } = (await request.json()) as { method: string; times: number };
      this.ctx.storage.kv.put(`relay-fault:${method}`, times);
      return new Response('armed');
    }
    if (url.pathname === RETRY_BASE_PATH) {
      this.ctx.storage.kv.put('retry-base-ms', ((await request.json()) as { ms: number }).ms);
      return new Response('set');
    }
    if (url.pathname === RELAY_CONN_PATH) return Response.json(this.ctx.storage.kv.get<{ conn: number }>('endpoint')?.conn ?? null);
    if (url.pathname === RELAY_SNAPSHOT_PATH) {
      type Held = { snapshot?: { conn: number; records: unknown[]; timer?: unknown } };
      const snapshot = (this as unknown as { relayInstance?: Held }).relayInstance?.snapshot;
      return Response.json(snapshot ? { conn: snapshot.conn, held: snapshot.records.length, waiting: snapshot.timer !== undefined } : null);
    }
    if (url.pathname === RELAY_PROJECTS_PATH) {
      if (request.method === 'GET') return Response.json({ calls: this.ctx.storage.kv.get<number>('relay-projects-calls') ?? 0 });
      const { method } = (await request.json()) as { method: string | null };
      if (method === null) this.ctx.storage.kv.delete('lacks');
      else this.ctx.storage.kv.put('lacks', method);
      return new Response('armed');
    }
    if (url.pathname === SEND_HOLD_PATH) {
      this.ctx.storage.kv.put('send-hold', url.searchParams.get('kind') ?? '');
      return new Response('armed');
    }
    if (url.pathname === SEND_RELEASE_PATH) {
      const release = this.release;
      this.release = undefined;
      release?.();
      return new Response(release ? 'released' : 'none');
    }
    if (url.pathname === SEND_FAULT_PATH) {
      this.ctx.storage.kv.put('send-fault', url.searchParams.get('kind') ?? '');
      return new Response('armed');
    }
    if (url.pathname === TIMING_PATH) {
      const number = (name: string) => (url.searchParams.has(name) ? { [name]: Number(url.searchParams.get(name)) } : {});
      this.ctx.storage.kv.put('timing', { ...number('heartbeatMs'), ...number('leaseMs'), ...number('graceMs') });
      return new Response('timed');
    }
    if (url.pathname === MACHINE_PROBE_PATH) return Response.json({ life: this.life });
    if (url.pathname === PHASE_ONE_SINK_PATH) {
      this.ctx.storage.kv.put('phase-one-sink', true);
      return new Response('sinking');
    }
    if (url.pathname === MACHINE_ABORT_PATH) this.ctx.abort(ABORT_REASON);
    return super.fetch(request);
  }

  /** A suite's wait before a failed snapshot read is asked again, over the deployed second. */
  protected retryBaseMs(): number {
    return this.ctx.storage.kv.get<number>('retry-base-ms') ?? super.retryBaseMs();
  }

  /** A suite's timing over the deployed one; a shortened heartbeat shortens the grace with it unless one is given. */
  protected timing(): Timing {
    const set = this.ctx.storage.kv.get<Partial<Timing>>('timing');
    return set ? { ...super.timing(), graceMs: set.heartbeatMs ?? super.timing().graceMs, ...set } : super.timing();
  }

  async revoke(clientId: string | null): Promise<number> {
    if (this.ctx.storage.kv.get<string>('revoke-fault') === 'fail') {
      this.ctx.storage.kv.delete('revoke-fault');
      throw new Error('a revocation that failed before it was applied (the suite armed it)');
    }
    const generation = await super.revoke(clientId);
    const fault = this.ctx.storage.kv.get<string>('revoke-fault');
    if (fault) this.ctx.storage.kv.delete('revoke-fault');
    if (fault === 'lose') {
      await this.ctx.storage.sync(); // the revocation is stored; only its answer is lost
      throw new Error('a revocation answer the suite lost');
    }
    if (fault === 'hold') await new Promise<void>((resolve) => (this.revokeRelease = resolve));
    return generation;
  }

  /** Armed, the next claim is granted and stored, and its answer held until the suite releases it: a claim in flight. */
  async claimGeneration(...args: Parameters<DeployedMachine['claimGeneration']>): ReturnType<DeployedMachine['claimGeneration']> {
    const claimed = await super.claimGeneration(...args);
    if (this.claimHeld) {
      this.claimHeld = false;
      await new Promise<void>((resolve) => (this.claimRelease = resolve));
    }
    return claimed;
  }

  /** Throws from a relay method while the suite's fault for it has throws left. */
  private relayFault(method: string): void {
    const left = this.ctx.storage.kv.get<number>(`relay-fault:${method}`) ?? 0;
    if (left <= 0) return;
    this.ctx.storage.kv.put(`relay-fault:${method}`, left - 1);
    throw new Error(`a failure the suite injected into ${method}`);
  }

  relayPresence(...args: Parameters<DeployedMachine['relayPresence']>): ReturnType<DeployedMachine['relayPresence']> {
    this.relayFault('relayPresence');
    return super.relayPresence(...args);
  }
  relayCerts(...args: Parameters<DeployedMachine['relayCerts']>): ReturnType<DeployedMachine['relayCerts']> {
    this.relayFault('relayCerts');
    return super.relayCerts(...args);
  }

  relayRevoke(...args: Parameters<DeployedMachine['relayRevoke']>): ReturnType<DeployedMachine['relayRevoke']> {
    this.relayFault('relayRevoke');
    return super.relayRevoke(...args);
  }

  relayState(...args: Parameters<DeployedMachine['relayState']>): ReturnType<DeployedMachine['relayState']> {
    this.relayFault('relayState');
    return super.relayState(...args);
  }

  /** Counted; armed `projects`, refused as a ref object of the build before projects records refuses it. */
  relayProjects(...args: Parameters<DeployedMachine['relayProjects']>): ReturnType<DeployedMachine['relayProjects']> {
    this.ctx.storage.kv.put('relay-projects-calls', (this.ctx.storage.kv.get<number>('relay-projects-calls') ?? 0) + 1);
    if (this.ctx.storage.kv.get<string>('lacks') === 'projects') throw new TypeError('The RPC receiver does not implement the method "relayProjects".');
    this.relayFault('relayProjects');
    return super.relayProjects(...args);
  }

  async send(frame: DownFrame, generation?: number): ReturnType<DeployedMachine['send']> {
    if (this.ctx.storage.kv.get<string>('send-fault') === frame.t) {
      this.ctx.storage.kv.delete('send-fault');
      throw new Error(`a failure the suite injected into the send of ${frame.t}`);
    }
    if (this.ctx.storage.kv.get<string>('send-hold') === frame.t) {
      this.ctx.storage.kv.delete('send-hold');
      await new Promise<void>((resolve) => (this.release = resolve));
    }
    const sent = await super.send(frame, generation);
    // Armed, a frame no connection holds is taken and dropped, as phase 1's stream took a project's replies.
    return sent === 'offline' && this.ctx.storage.kv.get<boolean>('phase-one-sink') ? 'written' : sent;
  }
}

export class Project extends DeployedProject {
  private held: { promise: Promise<void>; release: () => void } | undefined;
  private heldArchive: { promise: Promise<void>; release: () => void } | undefined;
  private backlogPages = 0;
  private readHold: { promise: Promise<void>; release: () => void } | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Counts the pages of `hello` backlogs as they are read.
    const log = (this as unknown as { log: { beyond: (...args: unknown[]) => Iterable<unknown> } }).log;
    const beyond = log.beyond.bind(log);
    log.beyond = (...args: unknown[]) => {
      const pages = beyond(...args);
      const count = () => this.backlogPages++;
      return (function* () {
        for (const page of pages) {
          count();
          yield page;
        }
      })();
    };
  }

  protected async archiveMachine(project: string): Promise<string | null | undefined> {
    await this.heldArchive?.promise;
    return super.archiveMachine(project);
  }

  async fromMachine(ctx: MachineContext, frames: UpFrame[]): ReturnType<DeployedProject['fromMachine']> {
    const calls = this.ctx.storage.kv.get<{ calls: number; frames: number }>('calls') ?? { calls: 0, frames: 0 };
    this.ctx.storage.kv.put('calls', { calls: calls.calls + 1, frames: calls.frames + frames.length });
    return super.fromMachine(ctx, frames);
  }

  protected visibleMs(): number {
    return this.ctx.storage.kv.get<number>('visible-window') ?? super.visibleMs();
  }

  /** The deployed clock, moved on by what the suite asked (`PROJECT_STATE_CACHE_PATH`). */
  protected now(): number {
    return super.now() + (this.ctx.storage.kv.get<number>('clock-ahead') ?? 0);
  }

  /** The org-state head as deployed, each read counted, and held while the suite holds it. */
  protected async readOrgState(): ReturnType<DeployedProject['readOrgState']> {
    this.ctx.storage.kv.put('state-reads', (this.ctx.storage.kv.get<number>('state-reads') ?? 0) + 1);
    await this.readHold?.promise;
    return super.readOrgState();
  }

  /** The bound on a read of the org-state head, as the suite set it. */
  protected stateReadTimeoutMs(): number {
    return this.ctx.storage.kv.get<number>('read-timeout-ms') ?? super.stateReadTimeoutMs();
  }

  /** A suite's first wait before a failed summary report is sent again, over the deployed second. */
  protected retryBaseMs(): number {
    return this.ctx.storage.kv.get<number>('retry-base-ms') ?? super.retryBaseMs();
  }

  forget(org: string, project: string, machine: string, generation: number): void {
    if (this.ctx.storage.kv.get<boolean>('forget-fault')) {
      this.ctx.storage.kv.delete('forget-fault');
      throw new Error('a failure the suite injected into forget');
    }
    super.forget(org, project, machine, generation);
  }

  /** Armed, the next announcements throw: as a reset object's call fails, or as one on older code lacks the method. */
  async stateAdvanced(version: number, members?: string[]): Promise<void> {
    const fault = this.ctx.storage.kv.get<StateFault>('state-fault');
    if (fault) {
      this.ctx.storage.kv.put('state-fault', { ...fault, remaining: Math.max(0, fault.remaining - 1), calls: fault.calls + 1 });
      if (fault.remaining > 0) {
        throw fault.missing ? new TypeError('The RPC receiver does not implement the method "stateAdvanced".') : new Error('a failure the suite injected into a state announcement');
      }
    }
    this.ctx.storage.kv.put('announced', Math.max(version, this.ctx.storage.kv.get<number>('announced') ?? 0));
    return super.stateAdvanced(version, members);
  }

  protected async register(project: string, name: string, machine: string): Promise<ProjectRecord> {
    await this.held?.promise;
    return super.register(project, name, machine);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === PROJECT_RECEIPTS_PATH) {
      const { ageByMs } = await request.json() as { ageByMs: number };
      const before = this.ctx.storage.sql.exec<{ count: number }>('SELECT COUNT(*) AS count FROM op_outcomes').one().count;
      // Model the elapsed day without any browser/machine message or ops() read that could lazy-clean the table.
      this.ctx.storage.sql.exec('UPDATE op_outcomes SET updated = updated - ?', ageByMs);
      await this.ctx.storage.deleteAlarm();
      await this.alarm();
      return Response.json({ before, rows: this.ctx.storage.sql.exec('SELECT rpc, updated FROM op_outcomes').toArray(), alarm: await this.ctx.storage.getAlarm() });
    }
    if (url.pathname === PROJECT_VISIBLE_PATH) {
      this.ctx.storage.kv.put('visible-window', ((await request.json()) as { ms: number }).ms);
      return new Response('windowed');
    }
    if (url.pathname === RETRY_BASE_PATH) {
      this.ctx.storage.kv.put('retry-base-ms', ((await request.json()) as { ms: number }).ms);
      return new Response('set');
    }
    if (url.pathname === REPORT_RETRY_PATH) return Response.json({ waiting: (this as unknown as { reportRetry: unknown }).reportRetry !== undefined });
    if (url.pathname === PROJECT_HOLD_PATH) {
      const { hold } = (await request.json()) as { hold: boolean };
      if (hold && !this.held) {
        let release!: () => void;
        const promise = new Promise<void>((resolve) => (release = resolve));
        this.held = { promise, release };
      } else if (!hold && this.held) {
        this.held.release();
        this.held = undefined;
      }
      return new Response('held');
    }
    if (url.pathname === PROJECT_ARCHIVE_HOLD_PATH) {
      const { hold } = (await request.json()) as { hold: boolean };
      if (hold && !this.heldArchive) {
        let release!: () => void;
        const promise = new Promise<void>((resolve) => (release = resolve));
        this.heldArchive = { promise, release };
      } else if (!hold && this.heldArchive) {
        this.heldArchive.release();
        this.heldArchive = undefined;
      }
      return new Response('held');
    }
    if (url.pathname === PROJECT_RPCS_PATH) {
      const sql = this.ctx.storage.sql;
      const held = sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'rpcs'").toArray().length > 0;
      return Response.json({ rpcs: held ? sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM rpcs').one().n : 0 });
    }
    if (url.pathname === PROJECT_QUEUES_PATH) return Response.json([...this.queues.keys()]);
    if (url.pathname === PROJECT_MACHINES_PATH) return Response.json(this.ctx.storage.sql.exec('SELECT name, generation FROM machines').toArray());
    if (url.pathname === PROJECT_FRAMES_PATH) {
      const { ctx, frames } = (await request.json()) as { ctx: MachineContext; frames: UpFrame[] };
      return Response.json(await this.fromMachine(ctx, frames));
    }
    if (url.pathname === PROJECT_SEND_PATH) {
      const { machine, generation, frame } = (await request.json()) as { machine: string; generation: number; frame: DownFrame };
      void this.toMachine(machine, generation, frame, 'replies').catch(() => {});
      return new Response('queued');
    }
    if (url.pathname === PROJECT_BACKLOG_PATH) return Response.json(this.backlogPages);
    if (url.pathname === PROJECT_STATE_FAULT_PATH) {
      const { times, missing = false } = (await request.json()) as { times?: number; missing?: boolean };
      if (times !== undefined) this.ctx.storage.kv.put('state-fault', { remaining: times, calls: 0, missing });
      const fault = this.ctx.storage.kv.get<StateFault>('state-fault') ?? { remaining: 0, calls: 0 };
      return Response.json({ remaining: fault.remaining, calls: fault.calls, announced: this.ctx.storage.kv.get<number>('announced') ?? null });
    }
    if (url.pathname === PROJECT_STATE_CACHE_PATH) {
      const { ahead = 0, hold, readTimeoutMs } = (await request.json()) as { ahead?: number; hold?: boolean; readTimeoutMs?: number };
      this.ctx.storage.kv.put('clock-ahead', (this.ctx.storage.kv.get<number>('clock-ahead') ?? 0) + ahead);
      if (readTimeoutMs !== undefined) this.ctx.storage.kv.put('read-timeout-ms', readTimeoutMs);
      if (hold && !this.readHold) {
        let release!: () => void;
        const promise = new Promise<void>((resolve) => (release = resolve));
        this.readHold = { promise, release };
      } else if (hold === false && this.readHold) {
        this.readHold.release();
        this.readHold = undefined;
      }
      return Response.json({ reads: this.ctx.storage.kv.get<number>('state-reads') ?? 0 });
    }
    if (url.pathname === PROJECT_FORGET_FAULT_PATH) {
      this.ctx.storage.kv.put('forget-fault', true);
      return new Response('armed');
    }
    if (url.pathname === PROJECT_LIFE_PATH) return new Response(this.life);
    if (url.pathname === PROJECT_CALLS_PATH) return Response.json(this.ctx.storage.kv.get('calls') ?? { calls: 0, frames: 0 });
    if (url.pathname === PROJECT_LEASE_PATH) {
      const { op, ...ctx } = (await request.json()) as { op: 'renew' | 'closed' | 'forget'; org: string; project: string; machine: string; client: string; generation: number; leaseMs: number };
      if (op === 'renew') this.renew(ctx);
      else if (op === 'forget') this.forget(ctx.org, ctx.project, ctx.machine, ctx.generation);
      else this.closed(ctx);
      return new Response('done');
    }
    return super.fetch(request);
  }
}
