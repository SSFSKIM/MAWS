// The SSH run's e2e scene (board ticket 934, Add machine over SSH: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M6, "The e2e scene"; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// The e2e lanes have no org that can sign: the Org page's fixture (org/page-fixture.ts) answers `org.*` without effect,
// and the run calls its enrollment in main, not over IPC. So under MAWS_E2E=1, in a build that is not packaged, beside
// that fixture, MAWS_E2E_SSH_ADD names a JSON scenario that gives the run what the scene needs, and nothing else changes:
//
// - `ssh`: the program the run's real session module (src/main/ssh) drives in place of /usr/bin/ssh, a fake that plays a
//   host (e2e/support/fake-ssh.mjs); the askpass helper, the master, the channels and the probe, install and enroll
//   steps are the product's own;
// - `home`: the home whose ~/.ssh/config the picker lists (A6), a scratch one, never the runner's;
// - `packs` and `build`: the packs' base URL and the build identity the app states in this scene (the pack source takes
//   both as dependencies, M4), so the manifest a local server serves names this scene's commit;
// - a scripted enrollment port in place of the org session's: it reads the fixture's own `enrolling` for `running()` and
//   for the owner, so the Org page and the run see one enrollment; its head is the fixture's view, which a machine
//   approved here joins; its approvals answer as the scenario lists them (`ok` by default, `cancelled`, `hold`, or a
//   refusal, `kept: false` or not; a `hold` stays open until a file `release-approval` appears beside the scenario,
//   then answers as a cancelled confirmation), and `slot` is what a refusal that kept the state leaves in the signer's slot. The
//   file's `enroll` is read again at each start, so one launch can take scenes that need different enrollments (the
//   words rig's); the rest of the file is read once, at launch;
// - `machines`: the machines up over RL2 and the build each one's handshake named, for the Update mawsd mark; a machine
//   an update finished on comes back with this scene's build, as a real one reconnects after its mawsd restarts.
//
// Only a harness build's main contains this module's call (app.ts's guard on `__MAWS_HARNESS_BUILD__`).
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import * as z from 'zod';
import type { ClientId } from '@shared/ipc/client';
import { MachineRefSchema, type MachineRef } from '@shared/machine/ref';
import type { EnrollCancelResult, EnrollStartResult, OrgEnrollingStatus, SignResult } from '@shared/ipc/schema/org';
import type { Classified, EnrollHead, EnrollPort } from '../org/enroll-port';
import { readOrgPageFixture } from '../org/page-fixture';

export const SSH_ADD_SCENE_ENV = 'MAWS_E2E_SSH_ADD';

const SignRefusalSchema = z.strictObject({ reason: z.enum(['hub', 'busy', 'invalid', 'refused', 'stale', 'pending']), kept: z.literal(false).optional() });

/** The scenario file's shape. */
export const SceneSchema = z.strictObject({
  ssh: z.string().refine(isAbsolute, 'an absolute path'),
  home: z.string().refine(isAbsolute, 'an absolute path'),
  packs: z.string().url(),
  build: z.strictObject({ sha: z.string().regex(/^[0-9a-f]{40}$/), committedAt: z.string(), order: z.number().int().positive().nullable() }),
  machines: z.array(z.strictObject({ ref: MachineRefSchema, build: z.string() })).default([]),
  enroll: z
    .strictObject({
      code: z.string().min(1).default('e2e-enrollment-code'),
      // what the hub shows as posted for the run's enrollment; its name is the one the run started with
      candidate: z.strictObject({ ref: z.string(), keyId: z.string() }),
      approvals: z.array(z.union([z.enum(['ok', 'cancelled', 'hold']), SignRefusalSchema])).default([]),
      slot: z.enum(['retrying', 'blocked', 'refused', 'fork']).nullable().default(null),
      signPending: z.boolean().default(false),
    })
    .nullable()
    .default(null),
});
export type Scene = z.infer<typeof SceneSchema>;

export interface SshAddScene {
  ssh: string;
  home: string;
  packs: string;
  build: Scene['build'];
  port: EnrollPort;
  /** The scene's machines up over RL2, as `machines.list` would say them. */
  machines(): Array<{ ref: MachineRef; state: 'up'; build: string }>;
  onMachines(listener: () => void): () => void;
  observedBuild(ref: string): string | null;
  /** An update finished on `ref`: it comes back with this scene's build. */
  updated(ref: string): void;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;

/** Null unless the scene is asked for; throws, naming the file, when it does not read. */
export function readSshAddScene(env: Record<string, string | undefined>, packaged: boolean): SshAddScene | null {
  const path = env[SSH_ADD_SCENE_ENV];
  if (env.MAWS_E2E !== '1' || packaged || path === undefined || !isAbsolute(path)) return null;
  const parsed = SceneSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  if (!parsed.success) throw new Error(`${SSH_ADD_SCENE_ENV}: ${path} is not an SSH add scene: ${parsed.error.message}`);
  const fixture = readOrgPageFixture(env, packaged);
  if (fixture === null) throw new Error(`${SSH_ADD_SCENE_ENV} needs the Org page fixture (MAWS_E2E_ORG_PAGE) beside it`);
  const reread = (): Scene['enroll'] => SceneSchema.parse(JSON.parse(readFileSync(path, 'utf8'))).enroll;
  const release = join(dirname(path), RELEASE_FILE);
  const released = () => {
    if (!existsSync(release)) return false;
    rmSync(release, { force: true });
    return true;
  };
  return sceneOf(parsed.data, fixture, reread, released);
}

type Fixture = NonNullable<ReturnType<typeof readOrgPageFixture>>;

/** The file whose appearance beside the scenario answers a held approval (the words rig's, after its capture). */
export const RELEASE_FILE = 'release-approval';

export function sceneOf(scene: Scene, fixture: Fixture, reread: () => Scene['enroll'] = () => scene.enroll, released: () => boolean = () => false): SshAddScene {
  const status = fixture.status.state === 'registered' ? fixture.status : null;
  const view = fixture.view;
  const listed = new Map<string, { name: string; keyId: string; certified: boolean }>((view?.machines ?? []).map((m) => [m.ref, { name: m.name, keyId: m.keyId, certified: m.certified }]));
  let version = view?.version ?? 1;
  // the fixture's own enrollment, the sheet's, until a scene of this port's replaces it
  let enrolling: OrgEnrollingStatus = status?.enrolling ?? null;
  let generations = Math.max(100, enrolling?.generation ?? 0);
  let enroll = scene.enroll; // the scenario's enrollment, as read at the last start
  let approvals = [...(enroll?.approvals ?? [])];
  let slot: { ref: string; keyId: string } | null = null;
  const changed = new Set<() => void>();
  const machinesChanged = new Set<() => void>();
  const builds = new Map(scene.machines.map((m) => [m.ref, m.build]));
  const say = () => [...changed].forEach((listener) => listener());
  const refuse = (reason: Extract<EnrollStartResult, { ok: false }>['reason']) => ({ ok: false as const, reason, detail: 'the e2e scene' });

  const port: EnrollPort = {
    mayEnroll() {
      if (status === null || status.session !== 'signed-in' || view === null) return refuse('not-root');
      if (view.members.find((m) => m.you)?.role !== 'admin') return refuse('not-admin');
      if (!view.maySign) return refuse('not-root');
      return enrolling !== null ? refuse('busy') : null;
    },
    checkName({ name }) {
      if (!NAME.test(name) || ['hub', 'legacy'].includes(name.toLowerCase())) return refuse('shape');
      return [...listed.values()].some((m) => m.name.toLowerCase() === name.toLowerCase()) ? refuse('machine-name-taken') : null;
    },
    running: () => enrolling !== null,
    signPending: () => enroll?.signPending === true,
    reread: async () => {},
    async classify(ref, keyId): Promise<Classified> {
      if (listed.get(ref)?.keyId === keyId) return { kind: 'listed', version };
      const kept = enroll?.slot ?? null;
      if (slot === null || slot.ref !== ref || slot.keyId !== keyId || kept === null) return { kind: 'none' };
      return kept === 'fork' ? { kind: 'fork' } : { kind: 'pending', waits: kept };
    },
    onEnded: () => () => {},
    async start({ name }): Promise<EnrollStartResult> {
      const refused = port.mayEnroll() ?? port.checkName({ name });
      if (refused !== null) return refused;
      enroll = reread();
      approvals = [...(enroll?.approvals ?? [])];
      slot = null;
      if (enroll === null) return refuse('refused');
      const generation = ++generations;
      const expires = new Date(Date.now() + 15 * 60_000).toISOString();
      const { ref, keyId } = enroll.candidate;
      enrolling = { generation, name, replace: null, expires, candidate: { name, ref, keyId, digest: `e2e-${generation}` }, problem: null, owner: 'ssh', beside: true, ended: null, ender: null, holder: null };
      say();
      return { ok: true, code: enroll.code, expires, generation };
    },
    status: () => enrolling,
    onChanged(listener) {
      changed.add(listener);
      return () => void changed.delete(listener);
    },
    matched: () => {},
    async approve({ generation }): Promise<SignResult> {
      const candidate = enrolling?.generation === generation ? enrolling.candidate : null;
      if (candidate === null) return { ok: false, reason: 'stale', kept: false };
      const answer = approvals.shift() ?? 'ok';
      if (answer === 'hold')
        return new Promise<SignResult>((resolve) => {
          const poll = setInterval(() => {
            if (!released()) return;
            clearInterval(poll);
            resolve({ ok: false, reason: 'cancelled', kept: false });
          }, 200);
          poll.unref(); // a hold the spec never releases does not keep the app alive at its close
        });
      if (answer === 'cancelled') return { ok: false, reason: 'cancelled', kept: false };
      if (answer !== 'ok') {
        if (answer.kept === undefined) slot = { ref: candidate.ref, keyId: candidate.keyId };
        return { ok: false, reason: answer.reason, ...(answer.kept === false && { kept: false as const }) };
      }
      listed.set(candidate.ref, { name: candidate.name, keyId: candidate.keyId, certified: false });
      version += 1;
      enrolling = null;
      say();
      return { ok: true, version };
    },
    cancelRun({ generation }): EnrollCancelResult {
      if (enrolling === null || enrolling.owner !== 'ssh' || (generation !== null && generation !== enrolling.generation)) return { ok: false, reason: 'not-current', detail: 'the e2e scene' };
      enrolling = null;
      say();
      return { ok: true };
    },
    // RW11 H3: this scene's hub keeps attempts, and none is under way beside the run's
    async endRun(generation) {
      port.cancelRun({ generation }, 'e2e' as ClientId);
      return 'ended';
    },
    attemptsOf: async () => [],
    endAttempt: async () => ({ ok: true, state: 'ended' }),
    async head(): Promise<EnrollHead | null> {
      if (status === null || view === null) return null;
      return {
        version,
        org: status.org,
        hub: status.hub,
        lists: (ref) => {
          const machine = listed.get(ref);
          return machine === undefined ? null : { name: machine.name, keyId: machine.keyId };
        },
        certified: (ref) => listed.get(ref)?.certified === true,
        boundName: (ref) => listed.get(ref)?.name ?? null,
        held: () => true, // the scene's listing is read live
      };
    },
  };

  return {
    ssh: scene.ssh,
    home: scene.home,
    packs: scene.packs,
    build: scene.build,
    port,
    machines: () => [...builds].map(([ref, build]) => ({ ref, state: 'up' as const, build })),
    onMachines(listener) {
      machinesChanged.add(listener);
      return () => void machinesChanged.delete(listener);
    },
    observedBuild: (ref) => builds.get(ref as MachineRef) ?? null,
    updated(ref) {
      if (!builds.has(ref as MachineRef)) return;
      builds.set(ref as MachineRef, `0.0.0+${scene.build.sha.slice(0, 9)}`);
      [...machinesChanged].forEach((listener) => listener());
    },
  };
}
