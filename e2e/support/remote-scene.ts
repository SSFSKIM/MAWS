// e2e:remote's scene (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M2's "The e2e scene",
// Interfaces §Q): two machines on one Mac, joined the way production joins them, over RL2.
//
// - The org: desk-hub's local runner (local-org.ts), its admin the member both machines belong to.
// - Profile B, the remote machine: a private `mawsd` with no app (profile-daemon.ts), its endpoint's direct listener on
//   (`MAWS_ENDPOINT_DIRECT=1`, `MAWS_ENDPOINT_PORT`) behind a fake tailnet table: a `--require` preload gives it one
//   tailnet-shaped interface, which it listens on through 127.0.0.1 (src/mawsd/process-endpoint.test.ts's pattern), so
//   its endpoint record advertises `ws://<tailnet>:<port>` and nothing binds a real interface. B is enrolled as `B` with
//   its own code on its command line's stdin, and the admin lists it.
// - sminos on B's RL10 socket (fake-sminos.ts): the only source of B's lane B records and listings, as in production.
//   `sminos.list` states the session's project and its `member` frame once B's engine host runs the session (the
//   endpoint joins a lane B member to its appSessionId through `engine.sessions` at the frame).
// - Profile A, the app under test: its own device keys made first (`loadDeviceKeys`, the Time Machine exclusion
//   stubbed), listed by the admin as one of the member's devices; `devOrgDir` writes its `MAWS_DEV_ORG` directory
//   (dev-session.ts): the org's chain and pins, the local hub with the admin as the stand-in's user, and a `directMap`
//   from B's advertised address to the loopback one the link dials instead. A spec launches A once per carrier, since the
//   map is read once at the session's load: `directMap: true` maps B's address to its listener (the direct carrier);
//   `false` maps it to a closed loopback port, so the direct dial fails at once and the link goes through the hub (the
//   relay), with no dial leaving this Mac.
// - P5 O7 M8: optionally a second app of the same member (`secondUserData`): its own device keys, listed beside A's, and
//   its own `MAWS_DEV_ORG` directory (`devOrgDir(…, 'second')`), on the same pipe to the hub, so two clients are attached
//   to B at once, each over its own channel.
// - A's way to the hub (P5 O7 M4): a loopback TCP pipe in front of the hub (test/support/loopback-pipe.ts), which
//   `devOrgDir` names as A's hub, so a spec cuts A off from B (and from the hub) and joins it again, as a lost network
//   would: the pipe ends every connection through it and refuses new ones until restored. B's own hub link does not go
//   through it. With the relay launch's direct dial failing at once, the cut leaves A no carrier to B. P5 O15 M2b §I:
//   the pipe can also leave a sleep's state behind, its connections dead and silent and a new connect refused (`stall`),
//   or answer TCP and forward nothing (`hold`), and it records each connection's first line (`requests`).
//
// - UX wave U6f (docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, §G): `b.buildRoot` runs
//   B's daemon from another build's checkout (profile-daemon.ts's `buildRoot`: e2e:cross-build's peer as the other
//   machine); this checkout's build when absent, as before.
// - The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, M4): `b.restart`
//   restarts B in place (profile-daemon.ts's `restart`: its engine host and the sessions it runs left running, `between`
//   run while no daemon runs, `env` laid over B's own), and then the scene's sminos follows it as sminos follows a daemon
//   that came back: B's endpoint connected again (its hub link and its listener), sminos opens the socket the new B's
//   `rl10.json` names, and restates every project, session and owner it had listed, a lane B session once B's engine host
//   runs it again; a terminal session's plane is served from the same transcripts, through the handle `laneA` gave. It
//   returns once B's own listing (`listings.json`) names each restated session again under its owners.
//   `b.ref` and the direct port do not move: the enrolment is in B's profile and the port in its environment.
//
// - `elsewhere` (RW8's two-Mac check, e2e/support/rw/two-macs.ts): B on another Mac. Its daemon is started there by the
//   caller's `start`, its direct listener is on that Mac's real tailnet address, and it reaches this hub by the same
//   loopback URL through a tunnel, so the hub takes `hubPort`. `b` then gives the build alone.
//
// The scene changes nothing the machine checks: the device keys, the handshakes, the endpoint's authorization and the
// listings are all production's. Nothing reaches beyond 127.0.0.1.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect } from '@playwright/test';
import { build } from 'esbuild';
import type { MachineRef } from '../../src/shared/machine/ref';
import { pipeTo, type LoopbackPipe } from '../../test/support/loopback-pipe';
import { startFakeSminos, type FakeSminos, type LaneAPlane, type LaneASession } from './fake-sminos';
import { startLocalOrg, type LocalOrg } from './local-org';
import { currentBuildIdOf } from '../../src/engine-host/supervisor-files';
import { own } from '../../test/support/rw/leftovers';
import { endpointOf, rl10Pin, type Binding, type Producer } from '../../test/support/rw/x2';
import { startProfileDaemon, type ProfileDaemon } from './profile-daemon';

const REPO_ROOT = resolve(__dirname, '../..');
/** B's name in the org state, and the machine sminos names in its presence. */
export const B_NAME = 'B';
/** The tailnet-shaped address B's interface table holds (in 100.64.0.0/10, the range the link dials directly). */
export const TAILNET = '100.101.102.105';
const ENDPOINT_WITHIN_MS = 60_000; // B's hub link and listener after its enrollment, a cold Miniflare included

/** Another app of the admin's, or another member and device the test has listed in the org. */
type Client = 'first' | 'second' | { member: string; device: string; email: string };

export interface RemoteScene {
  org: LocalOrg;
  producer?: Producer;
  silent?: MachineRef;
  /** Profile B: its private mawsd, enrolled as `B`; `directPort` is its direct listener's loopback port. */
  b: ProfileDaemon & { ref: MachineRef; directPort: number };
  /** The member A signs in as (the org's admin), whom a session's owners name. */
  member: string;
  sminos: {
    /** A lane B session of B's listed through sminos: the project's presence (`cwd` its checkout), then its `member` frame
     * once B's engine host reports the session under `engine`; listed again, restated (`state` its word, `idle` unless
     * given), as sminos's observer restates a session at each change of its state. */
    list(session: { engine: string; app: string; owners: string[]; project: string; title?: string; cwd?: string; state?: string }): Promise<void>;
    gone(engine: string): Promise<void>;
    /** 2026-11-06: a terminal session of B's listed through sminos (the project's presence, `cwd` its checkout, then its
     * lane A `member` frame), its session plane served by sminos (fake-sminos.ts). */
    laneA(project: string, session: LaneASession): LaneAPlane;
    /** RW11 H3: B is about to take another key, which closes sminos's socket and opens another: called after it, sminos has followed. */
    follows(): () => Promise<void>;
    /** What B's endpoint wrote to sminos, for a failure to quote. */
    said(): string;
    /** RW11 H1: sminos on B ends, as it does when it is stopped there. */
    away(): void;
  };
  /** A's MAWS_DEV_ORG directory; `directMap` says whether the link may reach B's listener directly. P5 O7 M8: `client`
   * 'second' is the second device's (the scene started with `secondUserData`), the same member's, on the same hub pipe. */
  devOrgDir(directMap: boolean, client?: Client): string;
  /** RW11 H3: A reads the org's state as the hub has it now, running or at its next start: its development session asks no hub. */
  orgMoved(): Promise<void>;
  /** A's way to the hub (the pipe `devOrgDir` names): `cut` ends every connection through it and refuses new ones until
   * `restore`; P5 O15 M2b: `stall`, `hold` and `requests` as test/support/loopback-pipe.ts gives them. */
  aHub: PipeControl;
  /** P5 O7 M7: A's way to B's direct listener, a pipe as `aHub` is, which `devOrgDir(true)` maps B's address to when the
   * scene was started with `directPipe` (else null): `cut` ends every direct connection and refuses new ones until
   * `restore`, so a forced drop of the direct carrier is the network's. */
  aDirect: PipeControl | null;
  stop(): Promise<void>;
}

/** B's daemon on another computer: how to start it, and where its listener and this one's hub are. */
export interface Elsewhere {
  hubPort: number; address: string; port: number;
  /** B's daemon there, with the scene's own environment for it. */
  start(env: Record<string, string>): Promise<ProfileDaemon>;
  /** Where this computer dials B's listener, when not at the address B advertises. */
  dial?: string;
  /** B's sminos and B's files, for a scene that plays its sminos (`attach` brings one of its own). */
  sminos?(rl10Path: string): Promise<FakeSminos>;
  read?(path: string): string | null;
}

/** What a spec does with one of A's ways (test/support/loopback-pipe.ts). */
export type PipeControl = Pick<LoopbackPipe, 'cut' | 'stall' | 'hold' | 'restore' | 'requests'>;

// What the bundle of A's key loader gives (src/main/device/keys.ts), as far as the scene uses it.
type KeysModule = {
  loadDeviceKeys(profile: string, deps: { excludeFromBackup: (path: string) => Promise<boolean> }): Promise<unknown>;
  deviceKeyIds(profile: string, which: 'current'): Promise<{ device: string; channelPub: string; stepUpPub: string } | null>;
};

/** A's device keys, made now in A's profile, and the ids the org state lists them by. */
export async function deviceOf(scratch: string, userData: string): Promise<{ device: string; channelPub: string; stepUpPub: string }> {
  // keys.ts imports org-protocol by its TypeScript source and extension, which Playwright's transform cannot load, and
  // `@shared/*` by the alias tsconfig.base.json declares
  const outfile = join(scratch, 'device-keys.cjs');
  await build({
    stdin: { contents: "export { loadDeviceKeys, deviceKeyIds } from './src/main/device/keys.ts';", resolveDir: REPO_ROOT, sourcefile: 'remote-scene-keys.ts', loader: 'ts' },
    outfile,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node22',
    logLevel: 'error',
    alias: { '@shared': join(REPO_ROOT, 'src/shared') }, // the tsconfig paths esbuild does not read from the root's references
  });
  const keys = createRequire(__filename)(outfile) as KeysModule;
  await keys.loadDeviceKeys(userData, { excludeFromBackup: async () => true }); // no tmutil
  const ids = await keys.deviceKeyIds(userData, 'current');
  if (ids === null) throw new Error(`no device keys in ${userData}`);
  return ids;
}

const controlOf = (pipe: LoopbackPipe): PipeControl => ({ cut: () => pipe.cut(), stall: () => pipe.stall(), hold: () => pipe.hold(), restore: () => pipe.restore(), requests: () => pipe.requests() });

/** A loopback port free now (the listener's, or the closed one the relay launch maps B's address to). */
export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });
}

// B's preload: its interface table is one tailnet-shaped address, which it listens on through loopback.
export const FAKE_TAILNET = `const os = require('node:os');
const net = require('node:net');
const FAKE = ${JSON.stringify(TAILNET)};
os.networkInterfaces = () => ({ utun99: [{ address: FAKE, netmask: '255.255.255.255', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: FAKE + '/32' }] });
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  if (args[0] && typeof args[0] === 'object' && args[0].host === FAKE) args[0] = { ...args[0], host: '127.0.0.1' };
  return listen.apply(this, args);
};
`;

/**
 * The org, B enrolled and served, sminos on B's RL10 socket and A's device listed. `b.env` and `b.prepare` are B's
 * own (its replay fixtures, its trusted folders), as profile-daemon.ts takes them.
 */
export async function startRemoteScene(opts: {
  terminalWakes?: boolean;
  silent?: (org:LocalOrg,scratch:string,buildRoot?:string)=>Promise<MachineRef>;
  attach?: (binding: Binding) => Promise<Producer>;
  elsewhere?: Elsewhere;
  independentSecond?: boolean; // a cut of A's relay must leave the other device online
  signedIn?: boolean; // production org session on A: the development session's sign-out does nothing
  route?: { direct: boolean; switchable?: boolean; pipe(way: 'direct' | 'relay', target: string): Promise<LoopbackPipe> };
  scratch: string; aUserData: string; secondUserData?: string; b?: { env?: Record<string, string>; prepare?: (paths: { claudeConfigDir: string; sminosHome: string }) => void; root?: string; nodeArgs?: string[]; buildRoot?: string /* UX wave U6f */; name?: string /* RW9 F2: what B is called; `B` */ }; directPipe?: boolean; ended?: string }): Promise<RemoteScene> {
  const { scratch, aUserData, elsewhere } = opts;
  const name = opts.b?.name ?? B_NAME;
  mkdirSync(scratch, { recursive: true });
  const undo: (() => Promise<void> | void)[] = [];
  const unwind = async () => {
    const errors: unknown[] = [];
    for (const step of undo.splice(0).reverse()) {
      try { await step(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'remote scene cleanup');
  };
  try {
    const org = await startLocalOrg(scratch, elsewhere && { port: elsewhere.hubPort });
    undo.push(() => org.stop());
    const aDevice = await deviceOf(scratch, aUserData);
    await org.listDevice({ id: aDevice.device, channelPub: aDevice.channelPub, stepUpPub: aDevice.stepUpPub });
    // P5 O7 M8: a second app of the member's, its own device keys in its own profile, listed beside A's
    const secondDevice = opts.secondUserData === undefined ? null : await deviceOf(scratch, opts.secondUserData);
    if (secondDevice !== null) await org.listDevice({ id: secondDevice.device, channelPub: secondDevice.channelPub, stepUpPub: secondDevice.stepUpPub });

    const preload = join(scratch, 'fake-tailnet.cjs');
    writeFileSync(preload, FAKE_TAILNET);
    const directPort = elsewhere?.port ?? await freePort();
    let deadPort = await freePort();
    while (deadPort === directPort) deadPort = await freePort();
    // short: B's sockets stay under it (P5 O17 M10: under `b.root`, shorter still, a scene root of its own, `/tmp/mrb-…`,
    // so a session's cua socket and an app of B's own, whose cua socket is `<profile>/browser/cua/<session>.sock`, fit a
    // Unix socket's bound; realpathed, as the headless scene's `/tmp/mh-` is, so nothing of B's reads its profile through
    // the `/tmp` symlink)
    const bRoot = opts.b?.root === undefined || elsewhere !== undefined ? null : own(realpathSync(mkdtempSync(join(opts.b.root, 'mrb-'))));
    const localB = elsewhere !== undefined ? '' : bRoot === null ? mkdtempSync(join(tmpdir(), 'maws-rb-')) : join(bRoot, 'p');
    if (bRoot !== null) mkdirSync(localB);
    if (localB !== '') undo.push(() => rmSync(bRoot ?? localB, { recursive: true, force: true }));
    const read = (path: string): string | null => (elsewhere?.read ? elsewhere.read(path) : existsSync(path) ? readFileSync(path, 'utf8') : null);
    const bEnv = { MAWS_MACHINE_NAME: name, MAWS_ENDPOINT_DIRECT: '1', MAWS_ENDPOINT_PORT: String(directPort), ...opts.b?.env };
    const daemon = elsewhere !== undefined ? await elsewhere.start(bEnv) : await startProfileDaemon({
      userData: localB,
      // under `b.root`, B's tmpdir is the scene's root too: a replay seeds its transcripts only where the config home is
      // under the process's tmpdir (src/engine-host/replay-transcript.ts), and the sockets' short fallbacks are made there;
      // whatever B leaves in it goes with the scene
      env: { ...(bRoot !== null && { TMPDIR: bRoot }), ...bEnv },
      ...(opts.b?.prepare === undefined ? {} : { prepare: opts.b.prepare }),
      nodeArgs: ['--require', preload, ...(opts.b?.nodeArgs ?? [])],
      ...(opts.b?.buildRoot !== undefined && { buildRoot: opts.b.buildRoot }), // UX wave U6f
    });
    undo.push(() => daemon.stop().then(() => undefined));
    const ref = (await daemon.request<{ ref: MachineRef }>('machine.identity')).ref;
    const enrolled = await org.enroll(name, (code) => daemon.cli(['enroll', '--name', name, '--wait', '60', '--json'], `${code}\n`));
    expect(JSON.parse(enrolled.stdout), 'B is enrolled and listed').toMatchObject({ enrollment: 'org-listed', name, ref });
    type Status = { hub: { connected: boolean }; listener: { bound: boolean } };
    const endpointStatus = async (): Promise<Status | null> => {
      const ran = await daemon.cli(['endpoint', 'status', '--json']);
      return ran.status === 0 ? (JSON.parse(ran.stdout) as Status) : null;
    };
    const endpointUp = () =>
      expect
        .poll(async () => {
          const status = await endpointStatus();
          return status !== null && status.hub.connected && status.listener.bound;
        }, { timeout: ENDPOINT_WITHIN_MS, message: `B's hub link and direct listener:\n${daemon.log().slice(-4000)}` })
        .toBe(true);
    await endpointUp();

    const rl10Path = join(daemon.userData, 'mawsd', 'endpoint', 'rl10.json');
    const launch = async () => {
      const endpoint = endpointOf(daemon.pid, currentBuildIdOf(join(opts.b?.buildRoot ?? REPO_ROOT, 'out/main/mawsd.js')), daemon.welcome);
      // On a second computer only its helper can read the descriptor and attest the label.
      return elsewhere ? endpoint : rl10Pin(endpoint, rl10Path, daemon.request);
    };
    const producer = await opts.attach?.({
      endpoint: await launch(),
      rl10Path, userData: daemon.userData, sminosHome: daemon.sminosHome,
      claudeConfigDir: daemon.claudeConfigDir, machine: name, member: org.admin.member,
    });
    const attachFake = (open?: 'open') => elsewhere?.sminos ? elsewhere.sminos(rl10Path) : startFakeSminos(scratch, JSON.parse(readFileSync(rl10Path, 'utf8')) as { socket: string; token: string }, name, open, opts.ended ? { session: opts.ended, owner: org.admin.member } : undefined, opts.terminalWakes);
    let fake = producer ? undefined : await attachFake();
    const plane = (): FakeSminos => {
      if (!fake) throw new Error('fake plane not available with X2');
      return fake;
    };
    undo.push(() => producer ? producer.close() : plane().close());

    const aHub = await (opts.route?.pipe('relay', org.url) ?? pipeTo(org.url));
    undo.push(() => aHub.close());
    const target = elsewhere?.dial ?? `http://${elsewhere?.address ?? '127.0.0.1'}:${directPort}`;
    const aDirect = opts.route?.direct || opts.route?.switchable ? await opts.route.pipe('direct', target) : opts.directPipe === true ? await pipeTo(target) : null;
    if (aDirect !== null) undo.push(() => aDirect.close());
    const directTarget = aDirect === null ? directPort : Number(new URL(aDirect.url).port);

    // Read once every amendment is made (A listed, B enrolled): what A's dev session pins and holds.
    const silent = await opts.silent?.(org,scratch,opts.b?.buildRoot);
    if (opts.signedIn) {
      if (opts.route?.direct !== false || elsewhere) throw new Error('the scratch registration needs a local relay-only scene');
      await org.signInListed(aUserData, aDevice.device, aHub.url);
    }
    let chain = await org.chain();
    const devDirs = new Set<string>();
    const writeChain = (dir: string) => writeFileSync(join(dir, 'chain.json'), JSON.stringify({ chain: chain.chain, transitions: chain.transitions, certificates: chain.certificates }));
    const advertised = `ws://${elsewhere?.address ?? TAILNET}:${directPort}`;
    const devOrgDir = (directMap: boolean, client: Client = 'first'): string => {
      if (client === 'second' && secondDevice === null) throw new Error('the scene was started with no second device (secondUserData)');
      const who = typeof client === 'string' ? { ...org.admin, device: (client === 'second' ? secondDevice! : aDevice).device } : client;
      const suffix = typeof client === 'object' ? `-${client.device}` : client === 'second' ? '-second' : '';
      const dir = join(scratch, `${directMap ? 'dev-org-direct' : 'dev-org-relay'}${suffix}`);
      mkdirSync(dir, { recursive: true });
      const session = {
        version: 1,
        org: chain.org,
        member: who.member,
        device: who.device,
        pins: chain.pins,
        hub: { url: client === 'second' && opts.independentSecond ? org.url : aHub.url, standinUser: who.email },
        directMap: { [advertised]: `ws://127.0.0.1:${directMap || opts.route?.switchable ? directTarget : deadPort}` },
      };
      writeFileSync(join(dir, 'session.json'), JSON.stringify(session, null, 2));
      writeChain(dir);
      devDirs.add(dir);
      return dir;
    };

    const said = () => `B's endpoint said to sminos:\n${producer ? 'X2' : plane().said().slice(-4000)}\nB's log:\n${daemon.log().slice(-4000)}`;
    // What sminos has listed, restated to a B that started again (C6.2): each lane B session as last listed, and each
    // terminal session with the plane it is served on now
    type Listed = Parameters<RemoteScene['sminos']['list']>[0];
    const listedB = new Map<string, Listed>();
    const listedA: { project: string; session: LaneASession; plane: LaneAPlane }[] = [];
    const listOnB = async (session: Listed, ended = false) => {
      const cwd = session.cwd ?? '/';
      plane().project(session.project, [cwd]);
      type Live = { appSessionId: string; engineSessionId: string | null };
      if (!ended) await expect
        .poll(async () => (await daemon.request<Live[]>('engine.sessions')).some((s) => s.appSessionId === session.app && s.engineSessionId === session.engine), {
          timeout: 30_000,
          message: `B's engine host runs ${session.app} as ${session.engine}\n${said()}`,
        })
        .toBe(true);
      plane().member(session.project, { engine: session.engine, alias: session.app, title: session.title ?? session.app, cwd, owners: session.owners, ...(session.state === undefined ? {} : { state: session.state }) });
    };
    // B's own listings, as its endpoint keeps them for the hub (`listings.json` beside `rl10.json`), by listing id: a
    // terminal session's engine session, a lane B session's app session
    type Kept = Record<string, { revision: number; record: { body: { fields: { owners: string[]; project: string | null } } } }>;
    const listingsPath = join(dirname(rl10Path), 'listings.json');
    const kept = (): Kept => JSON.parse(read(listingsPath) ?? '{}') as Kept;
    const restartDaemon = daemon.restart.bind(daemon);
    /** sminos as it follows an endpoint that closed its socket and opened another: from what stands now, and then done. `whole`: with what it holds in its restatement, as sminos does, so that nothing listed is withdrawn on the way. */
    const follows = (whole?: 'whole', ended = false) => {
      const before = read(rl10Path);
      const restated = [...listedA.map((held) => held.session.engine), ...[...listedB.values()].map((session) => session.app)];
      const listedBefore = kept();
      return async () => {
        await expect.poll(() => { const now = read(rl10Path); return now !== null && now !== before; }, { timeout: ENDPOINT_WITHIN_MS, message: `the new B's rl10.json\n${daemon.log().slice(-4000)}` }).toBe(true);
        if (producer) {
          await producer.reconnected(await launch());
          // A byte-identical report need not be re-signed. Check authority here;
          // the restart journey additionally requires a new post-restart marker on RL2.
          await expect.poll(() => {
            const now = kept();
            for (const id of producer.listed) {
              const item = now[id];
              if (!item) return 'missing row';
              if (item.record.body.fields.project !== producer.project) return 'incorrect project';
              if (!item.record.body.fields.owners.includes(org.admin.member)) return 'incorrect owner';
              if (item.revision < (listedBefore[id]?.revision ?? -1)) return 'revision regressed';
            }
            return 'listed';
          }, {timeout: ENDPOINT_WITHIN_MS, message:'endpoint restatement with owner'}).toBe('listed');
          return;
        }
        fake?.close();
        fake = await attachFake(whole && 'open');
        for (const held of listedA) {
          plane().project(held.project, [held.session.cwd]);
          held.plane = plane().laneA(held.project, held.session);
        }
        for (const session of listedB.values()) await listOnB(session, ended);
        if (whole) return plane().restated?.();
        // The restatement's frames are sends: B has taken them once its own listing of each session is signed again since
        // the restart, under the owners it named before (the new sminos's empty restatement withdrew each first)
        const unlisted = () => {
          const now = kept();
          return restated.filter((id) => {
            const was = listedBefore[id];
            const is = now[id];
            return was === undefined || is === undefined || is.revision <= was.revision || is.record.body.fields.project === null || JSON.stringify(is.record.body.fields.owners) !== JSON.stringify(was.record.body.fields.owners);
          });
        };
        await expect.poll(unlisted, { timeout: ENDPOINT_WITHIN_MS, message: `B lists every session sminos restated, with its owners\n${said()}` }).toEqual([]);
      };
    };
    const restart: ProfileDaemon['restart'] = async (again) => {
      const follow = follows(undefined, again?.ended); // RW10 G2
      fake?.close();
      await restartDaemon(again);
      await endpointUp();
      await follow();
    };
    return {
      org, producer, silent,
      b: Object.assign(daemon, { ref, directPort, restart }),
      member: org.admin.member,
      sminos: {
        async list(session) {
          if (producer) {
            if (session.cwd !== producer.cwd || session.project !== producer.project) throw new Error('foreign project');
            return producer.member(session.engine, session.app);
          }
          await listOnB(session);
          listedB.set(session.engine, session);
        },
        async gone(engine) {
          listedB.delete(engine);
          plane().gone(engine);
        },
        laneA(project, session) {
          plane().project(project, [session.cwd]);
          const held = { project, session, plane: plane().laneA(project, session) };
          listedA.push(held);
          // the plane as sminos serves it now: a restart's restatement serves it afresh (C6.2)
          return {
            presence: (record) => held.plane.presence(record),
          };
        },
        follows: () => follows('whole'),
        said: () => producer ? 'X2' : plane().said(),
        away: () => plane().close(),
      },
      devOrgDir,
      async orgMoved() {
        chain = await org.chain();
        devDirs.forEach(writeChain);
      },
      aHub: controlOf(aHub),
      aDirect: aDirect === null ? null : controlOf(aDirect),
      stop: unwind,
    };
  } catch (error) {
    await unwind();
    throw error;
  }
}
