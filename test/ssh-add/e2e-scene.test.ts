// The SSH run's e2e scene, proven under plain Node (board ticket 934, Add machine over SSH:
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M6, "The e2e scene"; the root spec docs/charter.md, parent
// pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7). The e2e group runs on the Mac lane only; this file drives
// the same scene through the same main modules the built app wires (the scene's port and machines, the real run, the
// real session module over the fake ssh of e2e/support/fake-ssh.mjs, the real pack source over the scene's server), so
// the walks' plumbing is proven wherever the unit suite runs: each walk the spec takes reaches the end the spec reads.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SshAddStatus } from '@shared/ipc/schema/ssh';
import { MachinesSchema } from '@shared/ipc/schema/machines';
import { OrgProjectsSchema, OrgRowsSchema, OrgStatusSchema, OrgViewSchema } from '@shared/ipc/schema/org';
import type { EnrollPort } from '../../src/main/org/enroll-port';
import { openSshSession } from '../../src/main/ssh';
import { listConfigHosts } from '../../src/main/ssh/config-hosts';
import { readSshAddScene } from '../../src/main/ssh-add/e2e-scene';
import { LINKS_FILE, openLinks } from '../../src/main/ssh-add/links';
import { packSource } from '../../src/main/ssh-add/packs';
import { createSshAddRun, type SshAddRun } from '../../src/main/ssh-add/run';
import { BUILD_BOX_KEY, BUILD_BOX_REF, buildBoxLink, freshLinuxHost, makeSshAddScene, memberRegistry, OLD_BUILD, sceneOrg, SSH_CHANGED_KEY, type FakeHost, type SceneEnroll, type SshAddScene } from '../../e2e/support/ssh-add-scene';

const LOCAL = 'thismac0123456789abcdef';
const CODE = 'e2e-code-Zx81Q0p4vT3k';

let cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  cleanups = [];
});

type Walk = { run: SshAddRun; port: EnrollPort; scene: SshAddScene; statuses: SshAddStatus[]; ended(): Promise<NonNullable<SshAddStatus>>; at(step: string): Promise<NonNullable<SshAddStatus>>; until(pass: (status: NonNullable<SshAddStatus>) => boolean): Promise<NonNullable<SshAddStatus>>; userData: string };

async function walk(options: { host: FakeHost; enroll?: SceneEnroll | null; admin?: boolean; buildBox?: boolean; enrolling?: unknown; links?: unknown; machines?: Array<{ ref: string; build: string }>; answers?: Record<string, string | null> }): Promise<Walk> {
  const dir = mkdtempSync(join(tmpdir(), 'ssh-add-scene-'));
  const userData = join(dir, 'profile');
  const scene = await makeSshAddScene(join(dir, 'scene'), { host: options.host, org: sceneOrg({ local: LOCAL, admin: options.admin, buildBox: options.buildBox, enrolling: options.enrolling }), enroll: options.enroll === undefined ? { code: CODE, candidate: { ref: BUILD_BOX_REF, keyId: BUILD_BOX_KEY } } : options.enroll, machines: options.machines });
  cleanups.push(() => scene.close(), () => rmSync(dir, { recursive: true, force: true }));
  const read = readSshAddScene({ ...scene.env }, false)!;
  const links = openLinks({ file: join(userData, LINKS_FILE), log: () => {} });
  if (options.links !== undefined) {
    mkdirSync(userData, { recursive: true });
    writeFileSync(join(userData, LINKS_FILE), JSON.stringify(options.links));
  }
  const run = createSshAddRun({
    port: read.port,
    open: (target, ask, signal) => openSshSession(target, { program: read.ssh, spawn, env: process.env, tmpDir: dir }, ask, signal),
    packs: packSource({ base: read.packs, fetch: globalThis.fetch, build: read.build, cacheDir: join(userData, 'mawsd-packs') }),
    app: { sha: read.build.sha, order: read.build.order },
    links,
    observedBuild: read.observedBuild,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 50))),
    log: () => {},
  });
  cleanups.push(() => run.close());
  const statuses: SshAddStatus[] = [];
  const answers = options.answers ?? { 'host-key': 'yes', password: 'e2e-password' };
  const waiters = new Set<() => void>();
  run.onChanged((status) => {
    statuses.push(status);
    if (status?.prompt) run.answer({ run: status.run, prompt: status.prompt.id, answer: answers[status.prompt.kind] ?? null });
    waiters.forEach((wake) => wake());
  });
  const until = (pass: (status: NonNullable<SshAddStatus>) => boolean) =>
    new Promise<NonNullable<SshAddStatus>>((resolve) => {
      const check = () => {
        const status = run.status();
        if (status !== null && pass(status)) {
          waiters.delete(check);
          resolve(status);
        }
      };
      waiters.add(check);
      check();
    });
  return { run, port: read.port, scene, statuses, userData, until, ended: () => until((s) => s.step === 'done' || s.step === 'failed'), at: (step) => until((s) => s.step === step) };
}

const add = { target: { alias: 'build-box' }, purpose: 'add' } as const;

describe('the SSH run e2e scene, under Node', () => {
  it('the scratch home’s config lists build-box with its literal detail, gpu-1, gpu-2 and the included jump-1, and runs no Match exec', async () => {
    const w = await walk({ host: freshLinuxHost() });
    const listed = listConfigHosts({ fs: { readFileSync: (path, encoding) => readFileSync(path, encoding), readdirSync: (path) => readdirSync(path), statSync: (path) => statSync(path) }, home: join(w.scene.dir, 'home') });
    expect(listed).toEqual({
      problem: null,
      hosts: [
        { alias: 'build-box', literal: { user: 'dev', hostname: 'build-box.example.com', port: 2222 } },
        { alias: 'gpu-1', literal: { user: null, hostname: null, port: null } },
        { alias: 'gpu-2', literal: { user: null, hostname: null, port: null } },
        { alias: 'jump-1', literal: { user: null, hostname: 'jump-1.example.com', port: null } },
      ],
    });
    expect(existsSync(join(w.scene.dir, 'match-exec-ran'))).toBe(false);
  });

  it('adds a fresh Linux host without Claude Code: first contact, password, install, the code on one stdin only, Added', async () => {
    const w = await walk({ host: freshLinuxHost({ facts: { os: 'Linux', arch: 'x86_64', user: 'dev', home: '/home/dev', claude: false } }) });
    expect(await w.run.start(add, 'client-a' as never)).toMatchObject({ ok: true });
    const ready = await w.at('ready');
    expect(ready.ready).toEqual({ platform: 'linux', installs: true, name: 'build-box', nameLocked: false, claude: false });
    expect(w.statuses.some((s) => s?.prompt?.kind === 'host-key')).toBe(true);
    expect(w.statuses.some((s) => s?.prompt?.kind === 'password')).toBe(true);
    expect(await w.run.install({ run: ready.run, name: 'build-box' })).toEqual({ ok: true });
    const end = await w.ended();
    expect(end.failure).toBeNull();
    expect(end.outcome).toMatchObject({ kind: 'added', name: 'build-box', claude: false });

    const log = w.scene.log();
    expect(log.filter((entry) => entry.stdin?.includes(CODE)).map((entry) => entry.command)).toEqual([`'/home/dev/.config/MAWS/mawsd/bin/mawsd' 'enroll' '--name' 'build-box' '--json'`]);
    expect(log.some((entry) => entry.argv?.some((arg) => arg.includes(CODE)))).toBe(false);
    expect(JSON.stringify(w.statuses)).not.toContain(CODE);
    // the picker, opened again, finds it enrolled: the scene's head now lists build-box
    expect((await w.port.head())?.lists(BUILD_BOX_REF)).toEqual({ name: 'build-box', keyId: BUILD_BOX_KEY });
  }, 30_000);

  it('a host that echoes the code: the code is in no status', async () => {
    const w = await walk({ host: freshLinuxHost({ echo: true }) });
    await w.run.start(add, 'client-a' as never);
    const ready = await w.at('ready');
    await w.run.install({ run: ready.run, name: 'build-box' });
    const end = await w.ended();
    expect(end.outcome).toMatchObject({ kind: 'added' });
    expect(JSON.stringify(w.statuses)).not.toContain(CODE);
  }, 30_000);

  it('a key the hub shows that is not the machine’s: keys-mismatch, and the words for what was left', async () => {
    const w = await walk({ host: freshLinuxHost(), enroll: { code: CODE, candidate: { ref: BUILD_BOX_REF, keyId: 'AnotherKeyId0000000001' } } });
    await w.run.start(add, 'client-a' as never);
    const ready = await w.at('ready');
    await w.run.install({ run: ready.run, name: 'build-box' });
    const end = await w.ended();
    expect(end.failure).toMatchObject({ reason: 'keys-mismatch', step: 'enrolling', left: 'unsigned' });
  }, 30_000);

  // the words rig's three failure scenes (add-machine-failed-linger, -no-key, -host-key-changed), staged as it stages them
  it('an install that answers linger: linger at Installing, with the user the machine named', async () => {
    const w = await walk({ host: freshLinuxHost({ install: { ok: false, reason: 'linger', detail: 'Failed to enable lingering: Access denied', user: 'dev' } }) });
    await w.run.start(add, 'client-a' as never);
    const ready = await w.at('ready');
    await w.run.install({ run: ready.run, name: 'build-box' });
    const end = await w.ended();
    expect(end.failure).toMatchObject({ reason: 'linger', step: 'installing', values: { user: 'dev' } });
  }, 30_000);

  it('a machine whose keys name no key after the hub showed one: no-key, never keys-mismatch', async () => {
    const w = await walk({ host: freshLinuxHost({ keyId: undefined }) });
    await w.run.start(add, 'client-a' as never);
    const ready = await w.at('ready');
    await w.run.install({ run: ready.run, name: 'build-box' });
    const end = await w.ended();
    expect(end.failure).toMatchObject({ reason: 'no-key', step: 'enrolling' });
  }, 30_000);

  it('ssh’s changed-key text: host-key-changed, with the identity and the scratch known_hosts ssh named', async () => {
    const w = await walk({ host: freshLinuxHost({ questions: [] }) });
    const knownHosts = join(w.scene.dir, 'home', '.ssh', 'known_hosts');
    w.scene.stage(freshLinuxHost({ questions: [], master: { fail: SSH_CHANGED_KEY(knownHosts) } }), { code: CODE, candidate: { ref: BUILD_BOX_REF, keyId: BUILD_BOX_KEY } });
    await w.run.start(add, 'client-a' as never);
    const end = await w.ended();
    expect(end.failure).toMatchObject({ reason: 'host-key-changed', step: 'connecting', values: { hostname: '[build-box.example.com]:2222', file: knownHosts } });
  }, 30_000);

  it('a Mac with no MAWS: mac-no-maws at the check', async () => {
    const w = await walk({ host: freshLinuxHost({ facts: { os: 'Darwin', arch: 'arm64', home: '/Users/dev' } }) });
    await w.run.start(add, 'client-a' as never);
    const end = await w.ended();
    expect(end.failure).toMatchObject({ reason: 'mac-no-maws', step: 'checking' });
  }, 30_000);

  it('an update of a linked machine on an older build: Updated, and the machine back on this build', async () => {
    const host = freshLinuxHost({
      questions: [],
      mawsd: { ref: BUILD_BOX_REF, running: true, commit: OLD_BUILD.sha.slice(0, 9), installed: { sha: OLD_BUILD.sha, order: OLD_BUILD.order }, keys: { enrollment: 'org-listed', name: 'build-box', org: 'e2e-org', ref: BUILD_BOX_REF, delegated: false, keyId: BUILD_BOX_KEY } },
      install: { ok: true, change: 'replaced' },
    });
    const w = await walk({ host, buildBox: true, links: buildBoxLink(), machines: [{ ref: BUILD_BOX_REF, build: `0.0.0+${OLD_BUILD.sha.slice(0, 9)}` }] });
    expect(await w.run.start({ machine: BUILD_BOX_REF, purpose: 'update' }, 'client-a' as never)).toMatchObject({ ok: true });
    const end = await w.ended();
    expect(end.failure).toBeNull();
    expect(end.outcome).toEqual({ kind: 'updated' });
  }, 30_000);

  it('one launch, two hosts: a staged host and enrollment are what the next start reads', async () => {
    const w = await walk({ host: freshLinuxHost({ questions: [] }) });
    await w.run.start(add, 'client-a' as never);
    await w.run.install({ run: (await w.at('ready')).run, name: 'build-box' });
    expect((await w.ended()).outcome).toMatchObject({ kind: 'added' });
    const second = { ref: 'secondbox0123456789abc', keyId: 'SecondBoxKeyId00000001' };
    w.scene.stage(freshLinuxHost({ questions: [], ...second, facts: { os: 'Linux', arch: 'x86_64', user: 'dev', home: '/home/dev', claude: false } }), { code: CODE, candidate: second });
    await w.run.start(add, 'client-a' as never);
    const ready = await w.at('ready');
    expect(ready.ready).toMatchObject({ installs: true, claude: false });
    await w.run.install({ run: ready.run, name: 'build-box-2' });
    expect((await w.ended()).outcome).toMatchObject({ kind: 'added', name: 'build-box-2', claude: false });
  }, 30_000);

  it('a held approval stays open until it is released, then answers as a cancelled confirmation', async () => {
    const host = freshLinuxHost({ questions: [] });
    const w = await walk({ host, enroll: { code: CODE, candidate: { ref: BUILD_BOX_REF, keyId: BUILD_BOX_KEY }, approvals: ['hold'] } });
    await w.run.start(add, 'client-a' as never);
    await w.run.install({ run: (await w.at('ready')).run, name: 'build-box' });
    const held = await w.until((s) => s.step === 'approving' && s.approval === 'open');
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(w.run.status()).toMatchObject({ run: held.run, step: 'approving', approval: 'open' });
    w.scene.releaseApproval();
    expect(await w.until((s) => s.approval === 'cancelled')).toMatchObject({ step: 'approving' });
  }, 30_000);

  it('the member’s registry fixture is one main reads: the org, the rows, this Mac and gpu-1 up', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ssh-add-member-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const fixture = JSON.parse(readFileSync(memberRegistry(dir, LOCAL), 'utf8'));
    expect(OrgStatusSchema.parse(fixture.status)).toMatchObject({ state: 'registered' });
    expect(OrgViewSchema.parse(fixture.view).members[0]).toMatchObject({ role: 'member', you: true });
    OrgRowsSchema.parse(fixture.rows);
    OrgProjectsSchema.parse(fixture.projects);
    expect(MachinesSchema.parse({ machines: fixture.machines }).machines.map((m) => [m.name, m.state])).toEqual([['this-mac', 'up'], ['gpu-1', 'up']]);
  });

  it('a member who may not enroll: refused before any ssh process', async () => {
    const w = await walk({ host: freshLinuxHost(), admin: false });
    expect(await w.run.start(add, 'client-a' as never)).toMatchObject({ ok: false, reason: 'not-admin' });
    expect(w.scene.log()).toEqual([]);
  }, 30_000);

  it('an enrollment the sheet holds: a start is refused busy, and the sheet’s enrollment stands', async () => {
    const enrolling = { generation: 2, name: 'gpu-box-02', replace: null, expires: '2026-12-31T00:00:00.000Z', candidate: { name: 'gpu-box-02', ref: 'gpuBox02Ref0000000000x', keyId: 'gpuBox02Key00000000001', digest: 'd' }, problem: null, owner: 'sheet' };
    const w = await walk({ host: freshLinuxHost(), enrolling });
    expect(await w.run.start(add, 'client-a' as never)).toMatchObject({ ok: false, reason: 'busy' });
    expect(w.port.status()).toEqual(enrolling);
    expect(w.scene.log()).toEqual([]);
  }, 30_000);
});
