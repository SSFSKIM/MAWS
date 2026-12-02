// The SSH run's e2e scene, made on disk (board ticket 934, Add machine over SSH:
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M6, "The e2e scene"; the root spec docs/charter.md, parent
// pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7). One directory holds the fake `ssh` (fake-ssh.mjs behind a
// /bin/sh wrapper that names the directory), the host it plays (`host.json`), the Org page's fixture, and the scenario
// main reads (MAWS_E2E_SSH_ADD, src/main/ssh-add/e2e-scene.ts); a local HTTP server serves this scene's packs (a
// manifest naming the scene's commit, and an archive of a few bytes the fake host reads whole and never unpacks). Plain
// Node: e2e/ssh-add.spec.ts, the words rig's add-machine- scenes and the node-level test of the scene
// (test/ssh-add/e2e-scene.test.ts) all use it. Hosts are made up (build-box, gpu-1, jump-1).
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';

const FAKE = resolve(__dirname, 'fake-ssh.mjs');

/** The scene's commit: what the app's build is in this scene, and what its packs name. */
export const SCENE_BUILD = { sha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', committedAt: '2026-12-01T05:14:09.000Z', order: 2 } as const;
/** An older build, for a machine an update replaces. */
export const OLD_BUILD = { sha: '0f1e2d3c4b5a69788796a5b4c3d2e1f0aabbccdd', order: 1 } as const;
export const PACK_RELEASE = `0.0.0-${SCENE_BUILD.sha.slice(0, 9)}-e2e`;

/** A machine ref and key id of RL5's grammar. */
export const BUILD_BOX_REF = 'bldbox0123456789abcdef';
export const BUILD_BOX_KEY = 'K3yIdOfBuildBox0000001';

const LITERAL_EVALUATION = (host: string, user: string) =>
  [`hostname ${host}`, `port 22`, `user ${user}`, 'proxyjump none', 'stricthostkeychecking ask', 'userknownhostsfile ~/.ssh/known_hosts ~/.ssh/known_hosts2', ''].join('\n');

export type HostQuestion = { text: string; hint?: string; expect?: string; failWith?: string };
export type FakeHost = {
  evaluation?: string;
  questions?: HostQuestion[];
  master?: { fail?: string };
  facts: { os: 'Linux' | 'Darwin' | string; arch: string; user?: string; home?: string; libc?: string; claude?: boolean; freeKb?: number };
  /** The machine's mawsd before the run, or null for none. */
  mawsd?: { ref: string; running: boolean; commit: string | null; installed: { sha: string; order: number | null } | null; keys: Record<string, unknown> } | null;
  ref?: string; // the ref an install makes
  keyId?: string; // the key an enroll posts
  org?: string;
  echo?: boolean;
  install?: { ok: true; change: 'installed' | 'replaced' | 'same' } | { ok: false; reason: string; detail: string; user?: string };
  holds?: Partial<Record<'connecting' | 'checking' | 'installing' | 'enrolling', number>>;
};

export type SceneEnroll = {
  code?: string;
  candidate: { ref: string; keyId: string };
  approvals?: Array<'ok' | 'cancelled' | 'hold' | { reason: string; kept?: false }>;
  slot?: 'retrying' | 'blocked' | 'refused' | 'fork' | null;
  signPending?: boolean;
};

export type LogEntry = { pid: number; argv?: string[]; command?: string; stdin?: string; stdinBytes?: number; asked?: string; answered?: boolean; refused?: string };

export interface SshAddScene {
  /** The environment the app is launched with: MAWS_E2E_ORG_PAGE and MAWS_E2E_SSH_ADD. */
  env: Record<string, string>;
  dir: string;
  /** Every process the fake was started as, and every channel's stdin. */
  log(): LogEntry[];
  /**
   * Another host for the next run, with what it changed forgotten, and the enrollment the next start reads (the scene
   * reads its `enroll` again at each start; the rest only at launch): for the words rig, whose one launch takes many.
   */
  stage(host: FakeHost, enroll?: SceneEnroll | null): void;
  /** Answers an approval the scenario holds (`hold`) as a cancelled confirmation, so its run can end. */
  releaseApproval(): void;
  close(): Promise<void>;
}

/**
 * What OpenSSH prints when build-box's key (its HostName on port 2222) no longer matches the entry at line 3 of
 * `knownHosts`, a scratch file of the scene's: the whole text, for a master that fails with it.
 */
export const SSH_CHANGED_KEY = (knownHosts: string) =>
  [
    '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@',
    '@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @',
    '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@',
    'IT IS POSSIBLE THAT SOMEONE IS DOING SOMETHING NASTY!',
    'Someone could be eavesdropping on you right now (man-in-the-middle attack)!',
    'It is also possible that a host key has just been changed.',
    'The fingerprint for the ED25519 key sent by the remote host is',
    'SHA256:Q2hhbmdlZEJ1aWxkQm94SG9zdEtleTAwMDAwMDAwMDA.',
    'Please contact your system administrator.',
    `Add correct host key in ${knownHosts} to get rid of this message.`,
    `Offending ED25519 key in ${knownHosts}:3`,
    'Host key for [build-box.example.com]:2222 has changed and you have requested strict checking.',
    'Host key verification failed.',
    '',
  ].join('\n');

/** A fresh Linux host, build-box, that never ran MAWS: its first contact and its password are asked. */
export function freshLinuxHost(overrides: Partial<FakeHost> = {}): FakeHost {
  return {
    evaluation: LITERAL_EVALUATION('build-box.example.com', 'dev'),
    questions: [
      {
        text: "The authenticity of host 'build-box.example.com (192.0.2.10)' can't be established.\nED25519 key fingerprint is: SHA256:Qm9vdEJveEhvc3RLZXlGaW5nZXJwcmludDAwMDAwMDA\nThis key is not known by any other names.\nAre you sure you want to continue connecting (yes/no/[fingerprint])? ",
        expect: 'yes',
        failWith: 'Host key verification failed.\n',
      },
      { text: "dev@build-box.example.com's password: ", expect: 'e2e-password' },
    ],
    facts: { os: 'Linux', arch: 'x86_64', user: 'dev', home: '/home/dev', claude: true },
    mawsd: null,
    ref: BUILD_BOX_REF,
    keyId: BUILD_BOX_KEY,
    org: 'e2e-org',
    ...overrides,
  };
}

function servePacks(dir: string): Promise<{ base: string; server: Server }> {
  const archive = Buffer.from('a pack of the e2e scene, read whole and never unpacked\n');
  const pack = (arch: 'x64' | 'arm64') => ({
    file: `mawsd-${SCENE_BUILD.sha}-linux-${arch}.tar.gz`,
    sha256: createHash('sha256').update(archive).digest('hex'),
    bytes: archive.length,
    unpackedBytes: 1000,
    release: PACK_RELEASE,
    glibc: '2.28',
  });
  const manifest = { version: 1, commit: SCENE_BUILD.sha, committedAt: SCENE_BUILD.committedAt, order: SCENE_BUILD.order, packs: { 'linux-x64': pack('x64'), 'linux-arm64': pack('arm64') } };
  const tag = `mawsd-packs-${SCENE_BUILD.committedAt.slice(0, 10)}`;
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  const server = createServer((request, response) => {
    const asked = request.url ?? '';
    if (asked === `/${tag}/mawsd-${SCENE_BUILD.sha}.json`) return void response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(manifest));
    if (asked === `/${tag}/${pack('x64').file}` || asked === `/${tag}/${pack('arm64').file}`) return void response.writeHead(200, { 'content-length': archive.length }).end(archive);
    response.writeHead(404).end();
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done({ base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server })));
}

/**
 * Writes the scene into `dir` (made if missing) and starts its packs' server. `org` is the Org page fixture's file
 * contents (`{status, view, …}`); `machines` the machines up over RL2 with their handshake's build.
 */
export async function makeSshAddScene(dir: string, options: { host: FakeHost; org: unknown; enroll?: SceneEnroll | null; machines?: Array<{ ref: string; build: string }> }): Promise<SshAddScene> {
  mkdirSync(dir, { recursive: true });
  const writeHost = (host: FakeHost) => {
    writeFileSync(join(dir, 'host.json'), JSON.stringify({ evaluation: LITERAL_EVALUATION('build-box.example.com', 'dev'), ...host, packSha: SCENE_BUILD.sha, packOrder: SCENE_BUILD.order }));
    rmSync(join(dir, 'state.json'), { force: true });
  };
  writeHost(options.host);
  writeFileSync(join(dir, 'log.jsonl'), '');
  const ssh = join(dir, 'ssh');
  writeFileSync(ssh, `#!/bin/sh\nFAKE_SSH_DIR='${dir}' exec '${process.execPath}' '${FAKE}' "$@"\n`);
  chmodSync(ssh, 0o700);
  const { base, server } = await servePacks(dir);
  const orgFile = join(dir, 'org.json');
  writeFileSync(orgFile, JSON.stringify(options.org));
  // the home whose ~/.ssh/config the picker lists (Acceptance 1): literal details, two names on one line, patterns, a
  // catch-all, a Match exec whose command would leave a marker, and an Include
  const home = join(dir, 'home');
  mkdirSync(join(home, '.ssh', 'conf.d'), { recursive: true });
  writeFileSync(join(home, '.ssh', 'config'), [`Match exec "touch ${join(dir, 'match-exec-ran')}"`, '  User nobody', 'Host build-box', '  HostName build-box.example.com', '  User dev', '  Port 2222', 'Host gpu-1 gpu-2', 'Host *.lab !bad.lab', '  User lab', 'Include conf.d/*', 'Host *', '  ServerAliveInterval 30', ''].join('\n'));
  writeFileSync(join(home, '.ssh', 'conf.d', 'jump'), ['Host jump-1', '  HostName jump-1.example.com', ''].join('\n'));
  const sceneFile = join(dir, 'scene.json');
  const writeScene = (enroll: SceneEnroll | null) => writeFileSync(sceneFile, JSON.stringify({ ssh, home, packs: base, build: SCENE_BUILD, machines: options.machines ?? [], enroll }));
  writeScene(options.enroll ?? null);
  return {
    env: { MAWS_E2E: '1', MAWS_E2E_ORG_PAGE: orgFile, MAWS_E2E_SSH_ADD: sceneFile },
    dir,
    log: () =>
      readFileSync(join(dir, 'log.jsonl'), 'utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as LogEntry),
    releaseApproval: () => writeFileSync(join(dir, 'release-approval'), ''),
    stage(host, enroll) {
      writeHost(host);
      if (enroll !== undefined) writeScene(enroll);
    },
    close: () => new Promise((done) => server.close(() => done())),
  };
}

/** A links file (`<userData>/ssh-machines.json`) naming build-box as a Linux machine added over SSH, at `against`'s build. */
export function buildBoxLink(stands: 'older' | 'same' = 'older', against: string = SCENE_BUILD.sha) {
  return { version: 1, machines: [{ ref: BUILD_BOX_REF, host: { alias: 'build-box' }, platform: 'linux', arch: 'x64', mawsd: { sha: OLD_BUILD.sha, stands, against } }] };
}

/** gpu-1, a machine the org already lists, enrolled with a code (no link): its alias in the config is offered as a new host. */
export const GPU_1_REF = 'gpu1abcdef0123456789xy';

/**
 * The Org page fixture of the scene (`{status, view}`, page-fixture.ts): the org e2e-org, whose one member is you;
 * `admin` (default true) an admin whose Mac signs, or a member, who may not enroll; the machines listed are this Mac,
 * gpu-1 and, with `buildBox`, build-box; `enrolling` an enrollment already under way (the two windows' walk).
 */
export function sceneOrg(options: { local: string; admin?: boolean; buildBox?: boolean; enrolling?: unknown } = { local: 'thismac0123456789abcdef' }) {
  const admin = options.admin ?? true;
  const you = 'm0000000000000000000000000000001';
  const device = { id: 'dev0000000000000000001', class: 'native-mac', keyStorage: 'software', root: admin, thisMac: true, fingerprint: 'abcde-fghij' };
  const issued = '2026-11-30T09:00:00.000Z';
  const machine = (name: string, ref: string, keyId: string) => ({ name, ref, owners: 'org', keyId, certified: false, delegation: null, mayGrant: admin });
  const view = {
    version: 7,
    issued,
    maySign: admin,
    recoveryKid: 'recovery000000000000001',
    members: [{ id: you, email: 'you@example.com', name: 'You', role: admin ? 'admin' : 'member', you: true, devices: [device] }],
    machines: [
      machine('this-mac', options.local, 'thisMacKeyId0000000001'),
      machine('gpu-1', GPU_1_REF, 'gpu1KeyId0000000000001'),
      ...(options.buildBox === true ? [machine('build-box', BUILD_BOX_REF, BUILD_BOX_KEY)] : []),
    ],
    roots: admin ? [{ kid: 'rootkid000000000000001', member: you, device: device.id }] : [],
    delegations: [],
    strayKeys: [],
    hubKeys: { at: null, failed: false },
  };
  const status = {
    state: 'registered',
    org: 'e2e-org',
    hub: 'https://hub.e2e.example',
    member: { id: you, email: 'you@example.com' },
    device: device.id,
    session: 'signed-in',
    hubAccess: 'connected',
    head: { version: view.version, issued },
    problem: null,
    signer: { root: admin, maySign: admin, fingerprint: device.fingerprint, stepUpKid: 'stepupkid0000000000001', due: false, ageDays: 1, pending: null, offer: null, owing: [], abandoned: [], rekey: null, rekeying: null, oldDevice: null },
    pairing: null,
    enrolling: options.enrolling ?? null,
    hubRowsLeft: [],
    delegations: { creating: false, rev: 0 },
  };
  return { status, view };
}

/**
 * The registry fixture (`MAWS_E2E_REGISTRY`, src/main/org/registry-fixture.ts) of a member who may not enroll, with gpu-1
 * up over RL2 so the machine chip shows for them, written to `<dir>/registry.json`: its path. The member's Add machine…
 * is greyed with its reason (Acceptance 13); under the Org page fixture no machine is up, and the chip would not show.
 */
export function memberRegistry(dir: string, local: string): string {
  const { status, view } = sceneOrg({ local, admin: false });
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const file = join(dir, 'registry.json');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    file,
    JSON.stringify({
      status,
      view,
      rows: { machines: [GPU_1_REF], rows: [], complete: true, pending: [], members: view.members.map(({ id, email, name }) => ({ id, email, name })), member: view.members[0]!.id },
      machines: [
        { ref: local, name: 'this-mac', local: true, state: 'up', since, generation: 0 },
        { ref: GPU_1_REF, name: 'gpu-1', local: false, state: 'up', since, generation: 1, carrier: 'direct' },
      ],
      projects: { projects: [], keys: {}, moved: {}, removals: [], seen: {} },
      log: join(dir, 'registry-acts.log'),
    }),
  );
  return file;
}
