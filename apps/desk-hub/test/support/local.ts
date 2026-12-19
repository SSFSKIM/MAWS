// The hub on the local runtime behind its stand-in for Access, as DC4 and DC5 meet it: the bundled Worker in Miniflare
// (configured from wrangler.jsonc, its assets and their routing included), listening on a port with its storage on
// disk, and the stand-in's proxy in front. Clients speak HTTP, SSE, and WebSockets to the proxy's URL with service
// tokens or test identities, never to the Worker directly. The Worker's own fetches to the certificate endpoint and
// the service-token API reach the stand-in in-process, through a hook a suite uses to make the API fail.
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { convertV4MiniflareOptions, Miniflare, Response as MiniflareResponse, type V4WorkerOptions } from 'miniflare';
import { inject } from 'vitest';
import { startProxy, type Proxy } from '../../local/proxy.ts';
import { AccessStandin, IDENTITY_HEADER } from '../../local/standin.ts';
import type { MachineView } from '../../src/protocol/identity';
import { generateVapidKey } from '../../src/push/web-push';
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
  SEND_FAULT_PATH,
  REVOKE_FAULT_PATH,
  REVOKE_HELD_PATH,
  REVOKE_RELEASE_PATH,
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
  STORE_ALARM_PATH,
  STORE_CLOCK_PATH,
  STORE_FAULT_PATH,
  STORE_HOLD_PATH,
  STORE_LACKS_PATH,
  RELAY_WORKER_BEFORE_PATH,
  type StoreHold,
  STORE_JUDGE_PATH,
  STORE_OWED_PATH,
  STORE_PRESS_CLOCK_PATH,
  STORE_PUSH_HOLD_PATH,
  STORE_PURGE_PATH,
  STORE_VIEW_PATH,
} from './send-fault';

const require = createRequire(import.meta.url);
const { unstable_getMiniflareWorkerOptions } = require('wrangler') as typeof import('wrangler');

export const ORG = 'org-local';
export const ADMIN = 'owner@example.com';
const STANDIN = 'http://standin.test';

/**
 * What the Worker's fetch to the stand-in does instead of reaching it: a `Response` answered in its place, `'fail'`
 * for a fetch that never reaches it, `'lost'` for one the stand-in handled whose answer never came back (the fetch
 * fails either way), or null to proceed.
 */
type Effect = Response | 'lost' | 'fail' | null;
export type Fault = (request: Request) => Effect | Promise<Effect>;
export type Push = { endpoint: string; headers: Record<string, string>; body: Uint8Array };

export type LocalHub = Awaited<ReturnType<typeof startLocalHub>>;

/**
 * Further workers of the hub's instance, in the shape `convertV4MiniflareOptions` takes. They are given the hub worker's
 * name, for a service binding; the origin the hub is reached at from outside (the stand-in's proxy, allocated before
 * the instance starts), which is what `deployment admin pair` writes into a code; the stand-in's issuer, audience and
 * certificates address; and the outbound service that reaches the stand-in, as the hub's own does.
 */
export type Siblings = (at: {
  hub: string;
  origin: string;
  access: { issuer: string; audience: string; certsUrl: string };
  outbound: V4WorkerOptions['outboundService'];
}) => V4WorkerOptions[];

/** What a suite's `Store` holds and shows (STORE_VIEW_PATH), on its clock. */
export type StoreView = {
  lists: Array<{ kind: string; link: number; list: number; form: string; listed: number }>;
  records: Array<{ kind: string; id: string; state: 'shown' | 'erased' | 'arriving'; digest: string; seq: number | null }>;
  files: Array<{ sha256: string; state: string; size: number | null; unnamed: number | null }>;
  maxLink: number | null;
  heard: number | null;
  silent: number | null;
  purging: number | null;
  rows: number;
  /** The inbox (store-inbox.ts): each press's row, its text while it is open, and each upload. */
  presses: Array<{ key: string; member: string; state: string; press: string | null; lines: string[]; answer: string | null; goes: number | null }>;
  uploads: Array<{ member: string; sha256: string; held: number }>;
  /** The notices' ledger (store-notices.ts): each id with the record it was met on (null for a private count's), and
   * the kinds that have their baseline. */
  notices: Array<{ kind: string; notice: string; record: string | null }>;
  baselines: string[];
  now: number;
  alarm: number | null;
};

/**
 * `script` is the bundled Worker (`bundleHub`); a suite of desk-hub's own leaves it to its global setup's. `store` turns
 * the hosted store's switch on with those sites; without it the switch is off, as every suite before the store met the
 * hub, and the bucket is bound either way. `restart` takes another `store` for the hub it starts again. `siblings` adds
 * further workers to the same instance (Fleet Web's site and frame host, docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md
 * M2), asked again at each start; without it the instance is the hub's one worker.
 */
export async function startLocalHub(options: { script?: string; store?: { sites: string[] }; siblings?: Siblings } = {}) {
  const script = options.script ?? inject('hubScript');
  const standin = await AccessStandin.create({ issuer: `${STANDIN}/standin`, audience: 'aud-desk-local', account: 'acct-local' });
  const persist = mkdtempSync(join(tmpdir(), 'desk-hub-state-'));
  const vars = {
    ORG_ID: ORG,
    ORG_NAME: 'Local org',
    ORG_ADMIN_EMAIL: ADMIN,
    ACCESS_ISSUER: standin.issuer,
    ACCESS_AUD: standin.audience,
    ACCESS_CERTS_URL: `${STANDIN}/standin/certs`,
    CF_API_URL: `${STANDIN}/standin/client/v4`,
    CF_ACCOUNT_ID: standin.account,
    CF_API_TOKEN: standin.apiToken,
    // Generated for this run, never committed (the deployed key is a Worker secret).
    VAPID_KEY: await generateVapidKey(),
  };
  const faults: Fault[] = [];
  /** Pushes the Worker sent to a push service at `https://push.test/…`, which answers 201 unless told otherwise. */
  const pushes: Push[] = [];
  const pushAnswers = new Map<string, number>();
  const outbound = async (request: Request): Promise<Response> => {
    if (new URL(request.url).hostname === 'push.test') {
      const headers: Record<string, string> = {};
      request.headers.forEach((value, name) => (headers[name] = value));
      pushes.push({ endpoint: request.url, headers, body: new Uint8Array(await request.arrayBuffer()) });
      return new Response(null, { status: pushAnswers.get(request.url) ?? 201 });
    }
    let effect: Effect = null;
    for (const fault of faults) if ((effect = await fault(request)) !== null) break;
    if (effect instanceof Response) return effect;
    if (effect === 'fail') throw new Error('the stand-in is unreachable (a fault the suite set)');
    const response = (await standin.handle(request)) ?? new Response('no outbound fetch beyond the stand-in', { status: 502 });
    if (effect === 'lost') throw new Error('the answer was lost on its way back (a fault the suite set)');
    return response;
  };

  // workerd's own log lines. A line a suite said it expects (`expectRuntimeLog`) is kept for it to assert and not
  // printed, as is the hub's own record of a machine's stream and of a project's failed frame or send
  // (`{"desk":"machine-stream",…}`, `{"desk":"project",…}`, a few per test, many where a suite injects failures); every
  // other goes out as Miniflare's default handler would print it, so an unexpected error stays visible. The Registry's
  // record of a failed push (`{"desk":"registry",…}`) is kept the same way.
  const runtimeLogs: Array<{ level: string; message: string }> = [];
  const expectedLogs: RegExp[] = [/^\{"desk":"(machine-stream|project|registry|store)"/];
  const handleStructuredLogs = ({ level, message }: { level: string; message: string }) => {
    if (expectedLogs.some((pattern) => pattern.test(message))) return void runtimeLogs.push({ level, message });
    if (level === 'error' || level === 'warn') console.error(message);
    else console.log(message);
  };

  const { workerOptions } = unstable_getMiniflareWorkerOptions(resolve(import.meta.dirname, '../../wrangler.jsonc'));
  // `r2Buckets` too: without it the bucket is not simulated, and STORE_BYTES is not bound.
  const picked = workerOptions as Pick<V4WorkerOptions, 'durableObjects' | 'compatibilityDate' | 'compatibilityFlags' | 'bindings' | 'assets' | 'r2Buckets'>;
  let port = 0;
  let store = options.store;
  const storeVars = (): Record<string, string> => (store ? { STORE_ON: 'on', STORE_SITES: store.sites.join(',') } : {});
  const outboundService: V4WorkerOptions['outboundService'] = async (request) => {
    const response = await outbound(request as unknown as Request);
    const headers: Record<string, string> = {};
    response.headers.forEach((value, name) => (headers[name] = value));
    return new MiniflareResponse(await response.arrayBuffer(), { status: response.status, headers });
  };
  // The proxy first: its origin is a sibling's input. It reads the hub's port at each request, so it may start before
  // the hub does.
  const proxy: Proxy = await startProxy({
    standin,
    upstream: () => `http://127.0.0.1:${port}`,
  });
  const siblings = () =>
    options.siblings?.({
      hub: 'desk-hub',
      origin: proxy.url,
      access: { issuer: vars.ACCESS_ISSUER, audience: vars.ACCESS_AUD, certsUrl: vars.ACCESS_CERTS_URL },
      outbound: outboundService,
    }) ?? [];
  const start = async () => {
    const mf = new Miniflare(
      convertV4MiniflareOptions({
        host: '127.0.0.1',
        port,
        handleStructuredLogs,
        resourcePersistencePath: persist,
        workers: [
          {
            name: 'desk-hub',
            durableObjects: picked.durableObjects,
            compatibilityDate: picked.compatibilityDate,
            compatibilityFlags: picked.compatibilityFlags,
            assets: picked.assets,
            r2Buckets: picked.r2Buckets,
            modules: true,
            scriptPath: script,
            modulesRoot: dirname(script),
            bindings: { ...picked.bindings, ...vars, ...storeVars() },
            outboundService,
          },
          ...siblings(),
        ],
      }),
    );
    const url = await mf.ready;
    port = Number(url.port);
    return mf;
  };
  let mf: Miniflare;
  try {
    mf = await start();
  } catch (error) {
    await proxy.close();
    throw error;
  }

  /** A request to an object's own fetch, which only Miniflare reaches: the suites' seams. */
  const seam = async (binding: 'MACHINE' | 'PROJECT' | 'REGISTRY' | 'STORE', name: string, path: string, body?: unknown): Promise<string> => {
    const namespace = await mf.getDurableObjectNamespace(binding);
    const response = await namespace
      .get(namespace.idFromName(binding === 'REGISTRY' ? ORG : binding === 'STORE' ? `${ORG}:store:${name}` : `${ORG}:${name}`))
      .fetch(`http://seam${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
    const text = await response.text();
    if (response.status !== 200) throw new Error(`seam ${path}: ${response.status} ${text}`);
    return text;
  };

  /** A request through the stand-in, as `who` (a person's email, a service token's credentials, or nobody). */
  const fetchAs = (who: Who, path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    fetch(`${proxy.url}${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: { ...credentials(who), ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers },
      body: init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body),
    });

  return {
    standin,
    url: proxy.url,
    /** The Worker's fetches to the stand-in, for a fault to apply; remove what you push. */
    faults,
    fetchAs,
    mf: () => mf,
    /** Makes the machine's next send of a `kind` frame throw, as a failed RPC from a project would (the suites' Worker
     * only: test/support/worker-under-test.ts). */
    async failNextSend(machine: string, kind: string) {
      await seam('MACHINE', machine, `${SEND_FAULT_PATH}?kind=${kind}`);
    },
    pushes,
    /** A push service's answer per endpoint (201 when unset): 404 or 410 says the subscription is gone. */
    pushAnswers,
    /**
     * A member's socket upgrade straight to a project's object (`/socket`) or the Registry (`/grid`), with the headers
     * the Worker sets once it resolved the member: how an upgrade the Worker admitted reaches the object late, after
     * a state that dropped the member. Answers the status; an accepted socket is closed at once.
     */
    async socketUpgrade(to: { project: string } | 'registry', member: string): Promise<number> {
      const binding = to === 'registry' ? 'REGISTRY' : 'PROJECT';
      const namespace = await mf.getDurableObjectNamespace(binding);
      const response = await namespace
        .get(namespace.idFromName(to === 'registry' ? ORG : `${ORG}:${to.project}`))
        .fetch(to === 'registry' ? 'https://registry/grid' : 'https://project/socket', {
          headers: { Upgrade: 'websocket', 'X-Desk-Member': member, 'X-Desk-Org': ORG, ...(to === 'registry' ? {} : { 'X-Desk-Project': to.project }) },
        });
      const socket = response.webSocket;
      if (socket) {
        socket.accept();
        socket.close(1000, 'done');
      } else await response.body?.cancel();
      return response.status;
    },
    /** Shortens a machine's heartbeat and lease (and its grace, the heartbeat's unless given); set before its connection
     * opens (the suites' Worker only). */
    async timing(machine: string, timing: { heartbeatMs: number; leaseMs: number; graceMs?: number }) {
      const query = new URLSearchParams(Object.entries(timing).map(([name, value]): [string, string] => [name, String(value)]));
      await seam('MACHINE', machine, `${TIMING_PATH}?${query}`);
    },
    /** Which instance of a machine's object answers (an evicted object woken is another). */
    async probe(machine: string): Promise<{ life: string }> {
      return JSON.parse(await seam('MACHINE', machine, MACHINE_PROBE_PATH)) as { life: string };
    },
    /** Adds a member to the org (the suites' Worker only: the hub has no such endpoint before the org phase). */
    async addMember(email: string, role: 'admin' | 'member') {
      await seam('REGISTRY', ORG, MEMBER_PATH, { email, role });
    },
    /** Which instance of a project's object answers; a different one after an eviction or a hibernation. */
    async projectLife(project: string): Promise<string> {
      return seam('PROJECT', project, PROJECT_LIFE_PATH);
    },
    /**
     * Keeps one wrapped copy of the org key at the Registry, as a hub from before O14 M5b holds them (its bytes and the
     * key's check `copy`'s where given); answers its id.
     */
    async seedWrappedKey(copy: { wrapped?: string; check?: string } = {}): Promise<string> {
      return (JSON.parse(await seam('REGISTRY', ORG, WRAPPED_KEY_SEED_PATH, copy)) as { id: string }).id;
    },
    /** How many RPC records a project keeps: none since O14 M5b dropped their table (0 for a table that is gone). */
    async projectRpcs(project: string): Promise<number> {
      return (JSON.parse(await seam('PROJECT', project, PROJECT_RPCS_PATH)) as { rpcs: number }).rpcs;
    },
    /** Rewrites the org's stored record, as an object still on a deploy's previous version would have made it. */
    async rewriteOrgRow(row: { id: string; name: string }) {
      await seam('REGISTRY', ORG, ORG_ROW_PATH, row);
    },
    /** Consume an alarm as workerd does, optionally ageing receipts to model time passing; inspect SQL directly. */
    async receiptAlarm(project: string, ageByMs = 0): Promise<{ before: number; rows: Array<{ rpc: string; updated: number }>; alarm: number | null }> {
      return JSON.parse(await seam('PROJECT', project, PROJECT_RECEIPTS_PATH, { ageByMs }));
    },
    /** How many calls machines made to a project's object, and how many frames they carried. */
    async projectCalls(project: string): Promise<{ calls: number; frames: number }> {
      return JSON.parse(await seam('PROJECT', project, PROJECT_CALLS_PATH)) as { calls: number; frames: number };
    },
    /**
     * Hands a project a machine's frames as DX2's stream handed them, under that machine's credential and a generation of
     * the suite's: how a suite seeds the history phase 1 left in a log (DX1 writers, mac-only events) now that no machine
     * reaches the hub but on RL1, whose machines the org state lists. Answers the project's account of them.
     */
    async phaseOneFrames(project: string, machine: string, client: string, generation: number, frames: unknown[]) {
      // The project's replies (a hello's `have`, the backlog) are owed to a stream: the machine's object takes them.
      await seam('MACHINE', machine, PHASE_ONE_SINK_PATH);
      const namespace = await mf.getDurableObjectNamespace('PROJECT');
      const stub = namespace.get(namespace.idFromName(`${ORG}:${project}`)) as unknown as {
        fromMachine(ctx: object, frames: unknown[]): Promise<{ applied: number; stale: boolean; failed: boolean; refused: unknown[] }>;
      };
      return stub.fromMachine({ org: ORG, project, machine, client, generation, leaseMs: 60_000 }, frames);
    },
    /** Hands a project a lease's renewal or close for any generation, as a late one from an older stream would come. */
    async lease(project: string, change: { op: 'renew' | 'closed' | 'forget'; machine: string; generation: number; leaseMs?: number }) {
      await seam('PROJECT', project, PROJECT_LEASE_PATH, { org: ORG, project, client: '', leaseMs: 0, ...change });
    },
    /**
     * Evicts an object, as Cloudflare does to an idle one: its memory is gone and the next request constructs it again.
     * With `hibernate`, its WebSockets stay open and wake it (a real hibernation); the default closes them.
     */
    async evict(className: 'Project' | 'Machine' | 'Registry' | 'Store', name: string, webSockets: 'close' | 'hibernate' = 'close') {
      await mf.unsafeEvictDurableObject('desk-hub', className, { name, webSockets });
    },
    /** Terminates a machine's object (`ctx.abort()`): its memory and its stream end, and nothing tells its projects.
     * `evict` cannot do this to a `Machine` with an open stream, which workerd holds as an active reference. The seam's
     * request fails with the abort's own reason, and only that failure is taken for a termination. */
    async terminate(machine: string) {
      let failure: unknown;
      try {
        await seam('MACHINE', machine, MACHINE_ABORT_PATH);
      } catch (error) {
        failure = error;
      }
      if (!(failure instanceof Error && failure.message.includes(ABORT_REASON))) {
        throw new Error(`the Machine was not terminated: ${failure === undefined ? 'its seam answered' : String(failure)}`);
      }
    },
    /** Holds the machine's next send of a `kind` frame until `releaseSend` (the suites' Worker only). */
    async holdSend(machine: string, kind: string) {
      await seam('MACHINE', machine, `${SEND_HOLD_PATH}?kind=${kind}`);
    },
    /** Hands `frames` to the project as the machine's object would, under `ctx` (a frame RL1 never carries, say). */
    async projectFrames(project: string, ctx: Record<string, unknown>, frames: unknown[]): Promise<unknown> {
      return JSON.parse(await seam('PROJECT', project, PROJECT_FRAMES_PATH, { ctx, frames }));
    },
    /** The machine streams a project fans out to: its `machines` rows. */
    async projectMachines(project: string): Promise<Array<{ name: string; generation: number }>> {
      return JSON.parse(await seam('PROJECT', project, PROJECT_MACHINES_PATH)) as Array<{ name: string; generation: number }>;
    },
    /** Releases the machine's held send, once it is held (waiting for it to be). */
    async releaseSend(machine: string) {
      const deadline = Date.now() + 10_000;
      while ((await seam('MACHINE', machine, SEND_RELEASE_PATH)) !== 'released') {
        if (Date.now() > deadline) throw new Error(`no send of ${machine} was held`);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
    /** Holds the answer to the machine's next revocation until `releaseRevoke`, loses it once the revocation is stored
     * (`lose`), as a slow or a lost RPC answer would, or fails it before it is applied (`fail`), as an RPC that never
     * arrived (the suites' Worker only). */
    async faultNextRevoke(machine: string, mode: 'hold' | 'lose' | 'fail') {
      await seam('MACHINE', machine, `${REVOKE_FAULT_PATH}?mode=${mode}`);
    },
    /** Whether the answer to a revocation of the machine is held. */
    async revokeHeld(machine: string): Promise<boolean> {
      return (await seam('MACHINE', machine, REVOKE_HELD_PATH)) === 'held';
    },
    /** Releases the held answer to the machine's revocation, once it is held (waiting for it to be). */
    async releaseRevoke(machine: string) {
      const deadline = Date.now() + 10_000;
      while ((await seam('MACHINE', machine, REVOKE_RELEASE_PATH)) !== 'released') {
        if (Date.now() > deadline) throw new Error(`no revocation of ${machine} was held`);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
    /** Moves a machine's `seen` or `confirmed`, a provisioning key's expiry, or a machine's pending enrollment's expiry
     * back, as the time having passed would leave them; the Registry schedules its alarm after, and the alarm is
     * answered (ms, or null). A pending device's expiry moves the same way. */
    async backdate(change: {
      machines?: Array<{ name: string; seen?: string; confirmed?: string }>;
      key?: { id: string; expires: string };
      enrollment?: { machine: string; expires: string };
      pendingDevice?: { member: string; device: string; expires: string };
      /** A project row's `unlisted` (a sminos channel's: since when no counted record listed it) or `created`. */
      projects?: Array<{ id: string; unlisted?: string; created?: string }>;
      /** The alarm deleted rather than scheduled, so that nothing but what the suite does next acts on the times. */
      clearAlarm?: boolean;
    }): Promise<number | null> {
      return (JSON.parse(await seam('REGISTRY', ORG, BACKDATE_PATH, change)) as { alarm: number | null }).alarm;
    },
    /** The Registry's alarm (ms, or null); with `clear`, deleted first. */
    async registryAlarm(clear = false): Promise<number | null> {
      return (JSON.parse(await seam('REGISTRY', ORG, ALARM_PATH, clear ? { clear } : undefined)) as { alarm: number | null }).alarm;
    },
    /** Runs the Registry's sweep as its alarm does (with `clear`, the alarm deleted first), and answers the alarm the
     * sweep left (ms, or null). */
    async registrySweep(options: { clear?: boolean } = {}): Promise<number | null> {
      return (JSON.parse(await seam('REGISTRY', ORG, ALARM_PATH, { ...options, sweep: true })) as { alarm: number | null }).alarm;
    },
    /** A project row's `unlisted` at the Registry: since when no counted projects record has listed it as known (an ISO
     * time), or null. */
    async unlisted(id: string): Promise<string | null> {
      return (JSON.parse(await seam('REGISTRY', ORG, UNLISTED_PATH, { id })) as { unlisted: string | null }).unlisted;
    },
    /** Drops `unlisted` from the Registry's `projects`, as a registry stored before it; evict the Registry next, and its
     * construction adds the column again. */
    async projectsBeforeUnlisted() {
      await seam('REGISTRY', ORG, PROJECTS_BEFORE_UNLISTED_PATH);
    },
    /** Holds the Registry's next `hold` passes over sminos channels' rows between their verification and their apply
     * (`release` lets the one held go on); answers whether one is held, and the projects records held now. */
    async passHold(change: { hold?: number; release?: boolean } = {}): Promise<{ held: boolean; records: Array<{ machine: string; revision: number }> }> {
      return JSON.parse(await seam('REGISTRY', ORG, PASS_HOLD_PATH, change)) as { held: boolean; records: Array<{ machine: string; revision: number }> };
    },
    /** Resets the Registry (`ctx.abort()`) once what it stored is durable, as a code update would: a pass held and every
     * call in flight end with it. The seam's request fails with the abort's own reason, and only that failure counts. */
    async resetRegistry() {
      let failure: unknown;
      try {
        await seam('REGISTRY', ORG, PASS_HOLD_PATH, { reset: true });
      } catch (error) {
        failure = error;
      }
      if (!(failure instanceof Error && failure.message.includes(ABORT_REASON))) {
        throw new Error(`the Registry was not reset: ${failure === undefined ? 'its seam answered' : String(failure)}`);
      }
    },
    /** Sets how long an unfinished offline revocation waits before it is tried again (null: the deployed minute), and
     * wakes the Registry's alarm. */
    async offlineRetry(ms: number | null) {
      await seam('REGISTRY', ORG, OFFLINE_RETRY_PATH, { ms });
    },
    /** Holds the Registry's next `leave` (a machine's `DELETE /machine/enrollment`, once the Worker resolved it) until
     * `releaseLeave`. */
    async holdNextLeave() {
      await seam('REGISTRY', ORG, LEAVE_HOLD_PATH);
    },
    /** Whether a `leave` is held. */
    async leaveHeld(): Promise<boolean> {
      return (await seam('REGISTRY', ORG, LEAVE_HELD_PATH)) === 'held';
    },
    /** Releases the held `leave`, once it is held (waiting for it to be). */
    async releaseLeave() {
      const deadline = Date.now() + 10_000;
      while ((await seam('REGISTRY', ORG, LEAVE_RELEASE_PATH)) !== 'released') {
        if (Date.now() > deadline) throw new Error('no leave was held');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
    /** Holds, or releases, a project's lookups of its archive machine (an upload of a legacy/ feed makes one). */
    async holdArchiveLookups(project: string, hold: boolean) {
      await seam('PROJECT', project, PROJECT_ARCHIVE_HOLD_PATH, { hold });
    },
    /** A project's send queues, `<machine>#<generation>#<lane>`. */
    async projectQueues(project: string): Promise<string[]> {
      return JSON.parse(await seam('PROJECT', project, PROJECT_QUEUES_PATH)) as string[];
    },
    /** Has a project queue a frame for a machine's stream of `generation`, as a reply on a retired stream is queued. */
    async projectSend(project: string, machine: string, generation: number, frame: unknown) {
      await seam('PROJECT', project, PROJECT_SEND_PATH, { machine, generation, frame });
    },
    /** Makes the Registry throw from the project's next `times` summary reports (0 disarms), as a report to a Registry a
     * code update reset fails; without `times`, arms nothing. Answers the throws still armed and the reports taken since
     * it was armed (the suites' Worker only). */
    async summaryFault(project: string, times?: number): Promise<{ remaining: number; calls: number }> {
      return JSON.parse(await seam('REGISTRY', ORG, SUMMARY_FAULT_PATH, { project, times })) as { remaining: number; calls: number };
    },
    /** How long the first retry of the Registry's failed pushes of projects records and state announcements waits, of a
     * project's failed summary reports, or of a ref object's failed snapshot reads (the deployed second; each retry
     * after waits twice the one before). */
    async retryBase(of: 'registry' | { project: string } | { relay: string }, ms: number) {
      if (of === 'registry') await seam('REGISTRY', ORG, RETRY_BASE_PATH, { ms });
      else if ('relay' in of) await seam('MACHINE', `ref:${of.relay}`, RETRY_BASE_PATH, { ms });
      else await seam('PROJECT', of.project, RETRY_BASE_PATH, { ms });
    },
    /** Makes the Registry's next `times` reads of a projects page throw (none armed without `times`), each held until
     * released when `hold` is set; `release` lets the held one throw. Answers the throws still armed, the reads taken
     * since it was armed, and whether one is held. */
    async projectPageFault(times?: number, options: { hold?: boolean; release?: boolean } = {}): Promise<{ remaining: number; calls: number; held: boolean }> {
      return JSON.parse(await seam('REGISTRY', ORG, PROJECT_PAGE_FAULT_PATH, { times, ...options })) as { remaining: number; calls: number; held: boolean };
    },
    /** Arms the Registry (`arm`) to be reset between the next projects record's store and its pushes, once the store is
     * durable, as a code update's reset under them would; answers whether it is armed and how many resets it made. */
    async projectsPushReset(arm = false): Promise<{ armed: boolean; resets: number }> {
      return JSON.parse(await seam('REGISTRY', ORG, PROJECTS_PUSH_RESET_PATH, { arm })) as { armed: boolean; resets: number };
    },
    /** How a machine's ref object's projects snapshot stands: null when none is being read. */
    async relaySnapshot(ref: string): Promise<{ conn: number; held: number; waiting: boolean } | null> {
      return JSON.parse(await seam('MACHINE', `ref:${ref}`, RELAY_SNAPSHOT_PATH)) as { conn: number; held: number; waiting: boolean } | null;
    },
    /** The number of a machine's current RL1 connection, as its ref object's relay counts it; null when none is held. */
    async relayConn(ref: string): Promise<number | null> {
      return JSON.parse(await seam('MACHINE', `ref:${ref}`, RELAY_CONN_PATH)) as number | null;
    },
    /** Whether a retry of the project's failed summary report waits for its time (the suites' Worker only). */
    async reportRetryWaits(project: string): Promise<boolean> {
      return (JSON.parse(await seam('PROJECT', project, REPORT_RETRY_PATH)) as { waiting: boolean }).waiting;
    },
    /** Makes a project's next `forget` throw, as a failed RPC from the Registry would (the suites' Worker only). */
    async failNextForget(project: string) {
      await seam('PROJECT', project, PROJECT_FORGET_FAULT_PATH);
    },
    /** How many pages of `hello` backlogs a project has read. */
    async backlogPages(project: string): Promise<number> {
      return JSON.parse(await seam('PROJECT', project, PROJECT_BACKLOG_PATH)) as number;
    },
    /** Holds, or releases, a project's `hello`s at their registration. */
    async holdHellos(project: string, hold: boolean) {
      await seam('PROJECT', project, PROJECT_HOLD_PATH, { hold });
    },
    /** Shortens how long a socket's `visibility` holds a project's pushes back (90 s deployed). */
    async visibleWindow(project: string, ms: number) {
      await seam('PROJECT', project, PROJECT_VISIBLE_PATH, { ms });
    },
    /** Drops a project's row from the Registry, as a hub from before machine projects never held one. */
    async unregister(id: string) {
      await seam('REGISTRY', ORG, UNREGISTER_PATH, { id });
    },
    /** Hands the Registry a project's summary report, as one delivered late would arrive; the org's machines after. */
    async report(project: string, report: unknown): Promise<{ machines: MachineView[] }> {
      return JSON.parse(await seam('REGISTRY', ORG, REPORT_PATH, { project, report })) as { machines: MachineView[] };
    },
    /** Drops `live` from the Registry's `summaries`, as a registry stored before it; evict the Registry next, and its
     * construction adds the column again. */
    async summariesBeforeLive() {
      await seam('REGISTRY', ORG, SUMMARIES_BEFORE_LIVE_PATH);
    },
    /** Has the Registry take `project`'s next summary report as the version before `live` did: stored without it,
     * answered with nothing. */
    async nextSummaryAsPrevious(project: string) {
      await seam('REGISTRY', ORG, SUMMARY_AS_PREVIOUS_PATH, { project });
    },
    /** Puts `count` projects straight into the Registry, with long names. */
    async addProjects(count: number, prefix: string) {
      await seam('REGISTRY', ORG, PROJECTS_PATH, { count, prefix });
    },
    /** The Registry's projection of the org state. */
    async projection(): Promise<{
      members: Array<{ id: string; email: string; role: string }>;
      devices: Array<{ id: string; member: string; class: string; access_client_id: string | null }>;
      machines: Array<{ ref: string; name: string; pub: string; owners: string[] | 'org' }>;
    }> {
      return JSON.parse(await seam('REGISTRY', ORG, PROJECTION_PATH));
    },
    /** Makes a project's next `times` state announcements throw (0 disarms), as a reset object's would, or with
     * `missing` as a project on the code before the announcement refuses the method; without `times`, arms nothing.
     * Answers the throws still armed, the calls taken since, and the newest version announced (the suites' Worker only). */
    async stateFault(project: string, arm: { times?: number; missing?: boolean } = {}): Promise<{ remaining: number; calls: number; announced: number | null }> {
      return JSON.parse(await seam('PROJECT', project, PROJECT_STATE_FAULT_PATH, arm));
    },
    /** Calls one of the Registry's RPC methods as another object would (M6's Machine DO; a `Project`'s push), and
     * answers its result (the suites' Worker only). */
    async registryRpc<T>(method: 'storeListing' | 'storeEndpoint' | 'storeProjects' | 'notify' | 'ownersOf' | 'push' | 'policies', ...args: unknown[]): Promise<T> {
      return JSON.parse(await seam('REGISTRY', ORG, REGISTRY_RPC_PATH, { method, args })) as T;
    },
    /** Calls the Registry's RPC methods all at once, as several objects would, and answers each one's result in order. */
    async registryRpcs<T>(calls: Array<{ method: 'storeListing' | 'storeEndpoint' | 'storeProjects'; args: unknown[] }>): Promise<T[]> {
      return JSON.parse(await seam('REGISTRY', ORG, REGISTRY_RPC_PATH, { concurrent: calls })) as T[];
    },
    /** Makes every `Registry.head()` fail from now on (`true`), or answer again (`false`) (the suites' Worker only). */
    async headFault(fail: boolean) {
      await seam('REGISTRY', ORG, REGISTRY_HEAD_FAULT_PATH, { fail });
    },
    /** Moves a project's clock on by `ahead` ms, so the org state it cached ages; holds its reads of the org-state head
     * (`hold: true`) or releases them (`false`); bounds them by `readTimeoutMs`; answers how many times the project read
     * the org-state head (the suites' Worker only). */
    async stateCache(project: string, change: { ahead?: number; hold?: boolean; readTimeoutMs?: number } = {}): Promise<{ reads: number }> {
      return JSON.parse(await seam('PROJECT', project, PROJECT_STATE_CACHE_PATH, change));
    },
    /** Makes the Registry refuse calls of `method` as one on older code would (null: as deployed). */
    async registryLacks(method: string | null) {
      await seam('REGISTRY', ORG, LACKS_PATH, { method });
    },
    /** Calls the Registry's `call` for `member` as given (a record the Worker resolved earlier), with `args`; its answer. */
    async asMember(call: string, member: unknown, ...args: unknown[]): Promise<unknown> {
      return JSON.parse(await seam('REGISTRY', ORG, AS_MEMBER_PATH, { call, member, args }));
    },
    /** Whether the Registry takes workerd's own refusal of a method a callee lacks for one on older code. */
    async missingMethod(): Promise<{ lacks: boolean; message: string }> {
      return JSON.parse(await seam('REGISTRY', ORG, MISSING_METHOD_PATH));
    },
    /** Holds the answer to a machine's next RL1 generation claim (its name's object) until `releaseClaim`. */
    async holdClaim(machine: string) {
      await seam('MACHINE', machine, CLAIM_HOLD_PATH);
    },
    /** Whether a claim's answer is held. */
    async claimHeld(machine: string): Promise<boolean> {
      return (await seam('MACHINE', machine, CLAIM_HELD_PATH)) === 'held';
    },
    async releaseClaim(machine: string) {
      if ((await seam('MACHINE', machine, CLAIM_RELEASE_PATH)) !== 'released') throw new Error(`no claim of ${machine} was held`);
    },
    /** Holds the next endpoint upgrade a machine's ref object is handed, before its relay sees it, until `releaseUpgrade`. */
    async holdUpgrade(ref: string) {
      await seam('MACHINE', `ref:${ref}`, UPGRADE_HOLD_PATH);
    },
    /** Whether an upgrade is held at a ref's object. */
    async upgradeHeld(ref: string): Promise<boolean> {
      return (await seam('MACHINE', `ref:${ref}`, UPGRADE_HELD_PATH)) === 'held';
    },
    async releaseUpgrade(ref: string) {
      if ((await seam('MACHINE', `ref:${ref}`, UPGRADE_RELEASE_PATH)) !== 'released') throw new Error(`no upgrade to ${ref} was held`);
    },
    /** A generation claim of `machine`'s under another credential, granted by its name's object, that no socket follows. */
    async claimAs(machine: string, ref: string, client: string): Promise<unknown> {
      return JSON.parse(await seam('MACHINE', machine, CLAIM_PATH, { org: ORG, name: machine, ref, client }));
    },
    /** Makes a machine's ref object throw from its next `times` calls of `method` (`relayRevoke`, `relayState`,
     * `relayProjects`). */
    async relayFault(ref: string, method: 'relayRevoke' | 'relayState' | 'relayProjects' | 'relayPresence' | 'relayCerts', times: number) {
      await seam('MACHINE', `ref:${ref}`, RELAY_FAULT_PATH, { method, times });
    },
    /** Makes a machine's ref object refuse `relayProjects` as one of the build before projects records (`'projects'`),
     * or take it as deployed (null). */
    async relayLacks(ref: string, method: 'projects' | null) {
      await seam('MACHINE', `ref:${ref}`, RELAY_PROJECTS_PATH, { method });
    },
    /** How many `relayProjects` calls a machine's ref object took. */
    async relayProjectsCalls(ref: string): Promise<number> {
      return (JSON.parse(await seam('MACHINE', `ref:${ref}`, RELAY_PROJECTS_PATH)) as { calls: number }).calls;
    },
    /** A member's app-socket upgrade straight to a machine's ref object, as the Worker forwards one it resolved: how an
     * upgrade admitted just before a removal reaches the object late. Answers the status; an accepted socket is closed. */
    async relayUpgrade(ref: string, member: string): Promise<number> {
      const namespace = await mf.getDurableObjectNamespace('MACHINE');
      const response = await namespace
        .get(namespace.idFromName(`${ORG}:ref:${ref}`))
        .fetch('https://machine/app', { headers: { Upgrade: 'websocket', 'X-Desk-Member': member, 'X-Desk-Org': ORG, 'X-Desk-Machine-Ref': ref } });
      const socket = response.webSocket;
      if (socket) {
        socket.accept();
        socket.close(1000, 'done');
      } else await response.body?.cancel();
      return response.status;
    },
    /** What a machine's `Store` holds and shows on its clock, what was due applied first as every entry applies it. */
    async storeView(ref: string): Promise<StoreView> {
      return JSON.parse(await seam('STORE', ref, STORE_VIEW_PATH)) as StoreView;
    },
    /** Moves a machine's store clock on by `ms`. From then the runtime's alarm does nothing: run it with `storeAlarm`. */
    async storeClock(ref: string, ms: number): Promise<number> {
      return (JSON.parse(await seam('STORE', ref, STORE_CLOCK_PATH, { ms })) as { now: number }).now;
    },
    /** Runs a machine's store alarm as the runtime would, and answers what the Store holds after. */
    async storeAlarm(ref: string): Promise<StoreView> {
      return JSON.parse(await seam('STORE', ref, STORE_ALARM_PATH, {})) as StoreView;
    },
    /** Holds a machine's Store at its next call at the gate `hold` (store-under-test.ts) until `storeRelease`. */
    async storeHold(ref: string, hold: StoreHold) {
      await seam('STORE', ref, STORE_HOLD_PATH, { hold });
    },
    /** Disarms a gate armed and not yet reached. */
    async storeDisarm(ref: string, hold: StoreHold) {
      await seam('STORE', ref, STORE_HOLD_PATH, { disarm: hold });
    },
    /** Whether the Store holds a call at `hold` now. */
    async storeHolding(ref: string, hold: StoreHold): Promise<boolean> {
      return (await seam('STORE', ref, STORE_HOLD_PATH, { held: hold })) === 'held';
    },
    /** Waits until the Store holds a call at `hold`. */
    async storeHeld(ref: string, hold: StoreHold) {
      const deadline = Date.now() + 10_000;
      while ((await seam('STORE', ref, STORE_HOLD_PATH, { held: hold })) !== 'held') {
        if (Date.now() > deadline) throw new Error(`no ${hold} of the store of ${ref} was held`);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
    /** Releases the call the Store holds at `hold`. */
    async storeRelease(ref: string, hold: StoreHold) {
      if ((await seam('STORE', ref, STORE_HOLD_PATH, { release: hold })) !== 'released') throw new Error(`no ${hold} of the store of ${ref} was held`);
    },
    /** Fails a machine's Store's next `bytesHeld` (`held`), next bucket deletion (`bucket`), next `waiting` or next
     * `reads`. */
    async storeFault(ref: string, fault: 'held' | 'bucket' | 'waiting' | 'reads') {
      await seam('STORE', ref, STORE_FAULT_PATH, { fault });
    },
    /** Makes a machine's Store refuse `reads` or `waiting` as a Store of before H5 (null: as deployed). */
    async storeLacks(ref: string, method: 'reads' | 'waiting' | null) {
      await seam('STORE', ref, STORE_LACKS_PATH, { method });
    },
    /** Makes a machine's ref object take each endpoint upgrade as a Worker of before H5 forwards one (false: as
     * deployed). */
    async relayWorkerBefore(ref: string, before: boolean) {
      await seam('MACHINE', `ref:${ref}`, RELAY_WORKER_BEFORE_PATH, { before });
    },
    /** Tells a machine's Store to purge, as the Registry does a day after its machine left; answers what it holds. */
    async storePurge(ref: string): Promise<StoreView> {
      return JSON.parse(await seam('STORE', ref, STORE_PURGE_PATH, {})) as StoreView;
    },
    /** Makes the Registry's next judgement of whether the machine `ref` left the org come out unsettled (the state
     * moving under every attempt). */
    async storeUnsettled(ref: string) {
      await seam('REGISTRY', ORG, STORE_OWED_PATH, { unsettled: ref });
    },
    /** Holds the Registry's next store pushes once they are made ready, before they are judged for sending. */
    async storePushHold() {
      await seam('REGISTRY', ORG, STORE_PUSH_HOLD_PATH, { hold: true });
    },
    /** Waits until store pushes are held. */
    async storePushHeld() {
      const deadline = Date.now() + 10_000;
      while (!(JSON.parse(await seam('REGISTRY', ORG, STORE_PUSH_HOLD_PATH, {})) as { held: boolean }).held) {
        if (Date.now() > deadline) throw new Error('no store push was held');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
    /** Lets the held store pushes go. */
    async storePushRelease() {
      await seam('REGISTRY', ORG, STORE_PUSH_HOLD_PATH, { release: true });
    },
    /** The Registry's judgements of a store request under the head since the count began, and whether one is held;
     * `hold` begins the count again and holds the n-th judgement from now (0: none), `release` lets the held one go. */
    async storeJudge(change: { hold?: number; release?: boolean } = {}): Promise<{ judged: number; held: boolean }> {
      return JSON.parse(await seam('REGISTRY', ORG, STORE_JUDGE_PATH, change));
    },
    /** Waits until the Registry holds a judgement `storeJudge` armed. */
    async storeJudged() {
      const deadline = Date.now() + 10_000;
      while (!(JSON.parse(await seam('REGISTRY', ORG, STORE_JUDGE_PATH, {})) as { held: boolean }).held) {
        if (Date.now() > deadline) throw new Error('no store judgement was held');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
    /** Moves on the clock the Registry holds an arriving press to the present by. */
    async storePressClock(ms: number) {
      await seam('REGISTRY', ORG, STORE_PRESS_CLOCK_PATH, { ms });
    },
    /** The machines the store served, and the purges the Registry owes; with `backdate`, each owed purge's times moved
     * that many ms back first. */
    async storeOwed(backdate?: number): Promise<{ machines: string[]; owed: Array<{ ref: string; since: number; due: number }> }> {
      return JSON.parse(await seam('REGISTRY', ORG, STORE_OWED_PATH, backdate === undefined ? undefined : { backdate }));
    },
    /** A key's bytes in the bucket, or a range of them; null when the bucket holds no such key. */
    async bucketBytes(key: string, range?: { offset: number; length: number }): Promise<Uint8Array | null> {
      const bucket = await mf.getR2Bucket('STORE_BYTES');
      const object = await bucket.get(key, range ? { range } : undefined);
      return object ? new Uint8Array(await object.arrayBuffer()) : null;
    },
    /** The keys the bucket holds under a prefix (every key without one). */
    async bucketKeys(prefix = ''): Promise<string[]> {
      const bucket = await mf.getR2Bucket('STORE_BYTES');
      const listed = await bucket.list({ prefix });
      return listed.objects.map((o) => o.key);
    },
    /** Takes workerd's log lines matching `pattern` out of the output, kept in `runtimeLogs` for the suite to assert. */
    expectRuntimeLog(pattern: RegExp) {
      expectedLogs.push(pattern);
    },
    runtimeLogs,
    /** The directory Miniflare persists the hub's storage in (removed at `close`): a suite reads every byte the hub
     * stored from it. */
    persist,
    /** Stops the runtime and starts it again on its stored state, as a redeploy does: every object restarts and every
     * connection drops. With `options.store`, the store's switch as given (null: off); otherwise as it was. */
    async restart(options: { store?: { sites: string[] } | null } = {}) {
      if (options.store !== undefined) store = options.store ?? undefined;
      await mf.dispose();
      mf = await start();
    },
    async close() {
      await proxy.close();
      await mf.dispose();
      rmSync(persist, { recursive: true, force: true });
    },
  };
}

export type Who = string | { clientId: string; clientSecret: string } | null;

export function credentials(who: Who): Record<string, string> {
  if (who === null) return {};
  if (typeof who === 'string') return { [IDENTITY_HEADER]: who };
  return { 'CF-Access-Client-Id': who.clientId, 'CF-Access-Client-Secret': who.clientSecret };
}
