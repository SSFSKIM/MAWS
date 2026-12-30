// The built `mawsd` with its endpoint module, as processes (P5 O10 M10's Proves; docs/doperpowers/plans/2026-10-27-p5-o10-
// endpoint.md): `out/main/mawsd.js` under plain Node on scratch profiles (a scratch HOME and SMINOS_HOME each), against
// desk-hub's Worker in Miniflare on loopback (test/endpoint/miniflare-hub.ts). A daemon enrolls with its code on stdin,
// `keys --json` shows it listed, a test device opens a channel over the hub's multiplex and over the direct listener,
// `mawsd restart` closes both with `restart`, and the device resumes by cursor on the daemon that comes back. A
// channel after the first of a machine's life starts no engine host. Each
// endpoint command by itself is test/endpoint/cli.test.ts's.
//
// The direct listener binds only tailnet addresses, which a test host may not have and must never offer: each daemon
// is started with a preload (`fakeTailnet`) that gives it a one-address interface table, a tailnet-shaped address that
// it listens on through 127.0.0.1. Nothing binds a real interface, so no firewall prompt is raised. Skipped without a
// build, as the bundle guard is; class 1a builds first.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { base64urlEncode, generateSigningKey, keyId, memoryOrgView, type ByteDuplex, type Channel, type ChannelMessage, type SignedOrgState } from 'org-protocol';
import { encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey, type MachineEndpoint } from 'desk-hub/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TestDevice as Device } from '../../apps/org-protocol/test-support/test-device.ts';
import { readLock } from '../engine-host/supervisor-files';
import { endHostProcess, exitOf } from '../../test/support/host-exit';
import { RelayDialer, dialDirect } from '../../test/endpoint/carriers';
import { ADMIN, credentials, ORG, startMiniflareHub, type LocalHub } from '../../test/endpoint/miniflare-hub';
import { genesis, newDevice, successor, type TestDevice } from '../../test/endpoint/org-fixtures';
import { FakeSminos, type Frame } from '../../test/endpoint/rl10/fake-sminos';
import { CHECKOUT, counter, laneAMember, PROJECT, serve } from '../../test/endpoint/sub-harness';

const MAWSD = resolve(__dirname, '../../out/main/mawsd.js');
const TAILNET = '100.101.102.104';
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** `what` names the wait; a function is read at the timeout (a log's state then). */
async function until<T>(check: () => T | null | undefined | false | Promise<T | null | undefined | false>, what: string | (() => string), ms = 20_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found;
    if (Date.now() > deadline) throw new Error(`no ${typeof what === 'function' ? what() : what} within ${ms} ms`);
    await sleep(50);
  }
}

// --- the scene: a hub, an org with its admin's device, scratch profiles -------------------------------------------

let scratch: string;
let hub: LocalHub;
let stopHub: () => Promise<void>;
let A: string;
let a1: TestDevice;
const chain: SignedOrgState[] = [];
const daemons: ChildProcess[] = [];
const profiles: string[] = [];

async function publish(state: SignedOrgState): Promise<void> {
  const response = await hub.fetchAs(ADMIN, '/api/org/state', { body: state });
  if (response.status !== 201) throw new Error(`state: ${response.status} ${await response.text()}`);
  chain.push(state);
}

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-mpe-'));
  // The preload each daemon runs under: its interface table is one tailnet-shaped address, listened on through loopback.
  writeFileSync(
    join(scratch, 'fake-tailnet.cjs'),
    `const os = require('node:os');
const net = require('node:net');
const FAKE = ${JSON.stringify(TAILNET)};
os.networkInterfaces = () => ({ utun99: [{ address: FAKE, netmask: '255.255.255.255', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: FAKE + '/32' }] });
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  if (args[0] && typeof args[0] === 'object' && args[0].host === FAKE) {
    if (args[0].port !== Number(process.env.MAWS_ENDPOINT_PORT)) throw new Error('wrong direct port');
    args[0] = { ...args[0], host: '127.0.0.1', port: 0 };
    this.once('listening', () => require('node:fs').writeFileSync(__dirname + '/port-' + process.pid, String(this.address().port)));
  }
  return listen.apply(this, args);
};
`,
  );
  if (!existsSync(MAWSD)) return;
  ({ hub, stop: stopHub } = await startMiniflareHub());
  A = ((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { member: { id: string } }).member.id;
  a1 = await newDevice('a1');
  await publish(await genesis(ORG, A, a1, await generateSigningKey()));
});

// Each daemon, and a host something woke (the last scene's first channel does), is ended and its exit waited for: one still
// writing under its profile when afterAll removes the scratch fails the removal ENOTEMPTY.
afterEach(async () => {
  const left = daemons.splice(0);
  for (const child of left) if (child.exitCode === null) child.kill('SIGKILL');
  await Promise.all(left.map(exitOf));
  for (const profile of profiles.splice(0)) {
    const pid = readLock(join(profile, 'supervisor'))?.pid;
    if (pid !== undefined) await endHostProcess(pid);
  }
});

afterAll(async () => {
  await stopHub?.();
  rmSync(scratch, { recursive: true, force: true });
});

function newProfile(name: string): { profile: string; env: NodeJS.ProcessEnv } {
  const profile = join(scratch, name);
  for (const dir of ['home', 'sminos']) mkdirSync(join(profile, dir), { recursive: true });
  profiles.push(profile);
  return { profile, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: join(profile, 'home'), SMINOS_HOME: join(profile, 'sminos'), MAWS_USER_DATA: profile } };
}

const log = (profile: string) => {
  try {
    return readFileSync(join(profile, 'mawsd', 'mawsd.log'), 'utf8');
  } catch {
    return '';
  }
};

type Daemon = { child: ChildProcess; exited: Promise<number | null> };

/** A private mawsd on `profile`, serving (its `nth` start over the profile's log). */
async function runDaemon(profile: string, env: NodeJS.ProcessEnv, nth = 1): Promise<Daemon> {
  const child = spawn(process.execPath, ['--disable-sigusr1', '--require', join(scratch, 'fake-tailnet.cjs'), MAWSD, 'run', '--private', '--dir', join(profile, 'mawsd')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  daemons.push(child);
  let output = '';
  child.stdout!.on('data', (chunk: Buffer) => void (output += chunk.toString()));
  child.stderr!.on('data', (chunk: Buffer) => void (output += chunk.toString()));
  const exited = new Promise<number | null>((done) => child.once('exit', (code) => done(code)));
  const serving = () => log(profile).split('\n').filter((line) => line.includes(' serving;')).length;
  await until(() => serving() >= nth || child.exitCode !== null, () => `mawsd serving:\n${output}\n${log(profile)}`);
  expect(child.exitCode, `${output}\n${log(profile)}`).toBeNull();
  return { child, exited };
}

/** The command line as a process; `input` on its stdin. */
function cli(env: NodeJS.ProcessEnv, args: string[], input = ''): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [MAWSD, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => void (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => void (stderr += chunk.toString()));
    const timer = setTimeout(() => child.kill('SIGKILL'), 90_000);
    child.once('exit', (status) => {
      clearTimeout(timer);
      done({ status, stdout, stderr });
    });
    child.stdin.end(input);
  });
}

type EndpointStatus = { enrollment: string; hub: { connected: boolean }; listener: { bound: boolean }; channels: { relayed: number; direct: number }; rl10: { connected: boolean } };

async function endpointStatus(env: NodeJS.ProcessEnv): Promise<EndpointStatus> {
  const answer = await cli(env, ['endpoint', 'status', '--json']);
  expect(answer.status, answer.stderr).toBe(0);
  return JSON.parse(answer.stdout) as EndpointStatus;
}

/** `name` enrolled on `profile`'s running daemon with its code on stdin, the member listing it as its app would. */
async function enroll(profile: string, env: NodeJS.ProcessEnv, name: string): Promise<{ ref: string }> {
  const issued = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
  const code = encodeEnrollmentCodeV2({ hub: hub.url, token: issued.token, roots: [await keyId(a1.stepUp.pub)], recoveryPub: chain[0].state.root.recoveryPub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
  const enrolling = cli(env, ['enroll', '--name', name, '--wait', '60', '--json'], `${code}\n`);
  const key = await until(async () => {
    const response = await hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
    return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
  }, 'the posted key');
  await publish(
    await successor(chain[chain.length - 1], [a1], (state) => {
      state.machines.push({ name, ref: key.ref, pub: key.pub, owners: [A] });
      state.machineNames.push({ name, ref: key.ref });
    }),
  );
  const done = await enrolling;
  expect(done.status, `${done.stdout}${done.stderr}\n${log(profile)}`).toBe(0);
  expect(JSON.parse(done.stdout)).toMatchObject({ enrollment: 'org-listed', name, org: ORG, ref: key.ref });
  // The code reached the daemon on stdin and over machine.sock alone: no log line holds it.
  expect(log(profile)).not.toContain(code);
  return { ref: key.ref };
}

// --- sminos and the device ---------------------------------------------------------------------------------------

/** A fake sminos on the endpoint's RL10 socket, welcomed and restated with lane A `sessions` (owned by `@machine`). */
async function sminosOn(profile: string, sessions: string[]): Promise<FakeSminos> {
  const path = join(profile, 'mawsd', 'endpoint', 'rl10.json');
  await until(() => existsSync(path), 'rl10.json');
  const info = JSON.parse(readFileSync(path, 'utf8')) as { socket: string; token: string };
  const s = await FakeSminos.open(info.socket);
  s.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities: [], token: info.token, sminos: { version: 'test' }, policy: { read_only: false, ceiling: 'settings' } });
  await s.next((x) => x.t === 'welcome', 'welcome');
  s.send({ t: 'session', message: { project: PROJECT, machine: 'mini', session: null, kind: 'machine', sub: null, n: null, body: { online: true, policy: { read_only: false, ceiling: 'settings' }, checkouts: [{ path: CHECKOUT, branch: 'main' }], desk: {} } } });
  for (const session of sessions) s.send({ t: 'member', ...laneAMember({ session }) });
  s.send({ t: 'restated' });
  return s;
}

type Remote = { channel: Channel; inbox: Array<ChannelMessage & Record<string, unknown>>; closed: Promise<string> };

async function openRemote(ref: string, dial: () => Promise<ByteDuplex>, capabilities: string[] = []): Promise<Remote> {
  const device = new Device({ identity: { org: ORG, member: A, device: a1.device.id, clientClass: a1.device.class, channelKey: a1.channel, build: 'm10', capabilities }, org: memoryOrgView({ chain: [...chain] }) });
  const channel = await device.open(dial, ref);
  const inbox: Remote['inbox'] = [];
  channel.onMessage((m) => void inbox.push(m as Remote['inbox'][number]));
  const closed = new Promise<string>((done) => channel.onClose((reason) => done(reason)));
  return { channel, inbox, closed };
}

const of = (r: Remote, sub: string, t: string) => r.inbox.filter((m) => m.sub === sub && m.t === t);

/**
 * A lane A subscription, answered by sminos's snapshot. The endpoint hears sminos's members on RL10 while the device's
 * `sub` comes over the channel, so a `sub` that arrives first is ended (no record yet) and is sent again, for 10 s.
 */
async function subscribe(r: Remote, s: FakeSminos, sub: string, session: string, cursor: { epoch: string; seq: number } | null): Promise<{ subbed: Record<string, unknown>; upstream: Frame }> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const from = r.inbox.length;
    await r.channel.send({ t: 'sub', sub, session: { lane: 'A', id: session }, view: 'full', cursor, credit: 4 * 1024 * 1024 });
    const answer = await until(() => r.inbox.slice(from).find((m) => m.sub === sub && (m.t === 'subbed' || m.t === 'ended')), `the answer to ${sub}`, 10_000);
    if (answer.t === 'subbed') return { subbed: answer, upstream: await serve(s, session) };
    if (Date.now() > deadline) throw new Error(`${sub} was ended: ${JSON.stringify(answer)}`);
    await sleep(100);
  }
}

// --- the scenes --------------------------------------------------------------------------------------------------

describe.skipIf(!existsSync(MAWSD))('the built mawsd with its endpoint', () => {
  it('enrolls with the code on stdin, serves a device over the relay and the direct listener, and is resumed by cursor across a restart', async () => {
    const { profile, env: base } = newProfile('one');
    // Check the configured port in the preload, but let the kernel allocate the actual one at each bind.
    const env = { ...base, MAWS_ENDPOINT_DIRECT: '1', MAWS_ENDPOINT_PORT: '47831' };
    const first = await runDaemon(profile, env);

    // Unenrolled, the daemon has not loaded the endpoint (lever (a)): daemon.status says unenrolled from the seam, and so
    // do the read-only commands, which leave it unloaded; the module's chunk comes with the first command that needs it.
    const daemonStatus = await cli(env, ['status', '--json']);
    expect(JSON.parse(daemonStatus.stdout)).toMatchObject({ endpoint: { present: true, detail: { enrollment: 'none', hub: { connected: false }, listener: { bound: false } } } });
    expect(log(profile)).not.toContain('loading the endpoint');
    expect(await endpointStatus(env)).toMatchObject({ enrollment: 'none', hub: { connected: false }, listener: { bound: false }, rl10: { connected: false } });
    const unlisted = await cli(env, ['keys', '--json']);
    expect(unlisted.status, unlisted.stderr).toBe(0);
    expect(JSON.parse(unlisted.stdout)).toEqual({ enrollment: 'none', ref: (JSON.parse(daemonStatus.stdout) as { machine: string }).machine, delegated: false });
    expect(log(profile)).not.toContain('loading the endpoint');
    expect(existsSync(join(profile, 'mawsd', 'endpoint', 'rl10.json'))).toBe(false);

    const { ref } = await enroll(profile, env, 'm10-mini');
    expect(log(profile)).toContain('loading the endpoint for its first command');
    const keys = await cli(env, ['keys', '--json']);
    expect(keys.status, keys.stderr).toBe(0);
    const shown = JSON.parse(keys.stdout) as Record<string, unknown>;
    expect(shown).toMatchObject({ enrollment: 'org-listed', name: 'm10-mini', org: ORG, ref, delegated: false, heldKeys: 1 });
    // No path and no key material: the machine key's private half, the service token's secret and the profile's paths
    // appear nowhere in what `keys` says.
    const stateDir = join(profile, 'mawsd', 'endpoint');
    const jwk = (JSON.parse(readFileSync(join(stateDir, 'machine-key.json'), 'utf8')) as { jwk: { d: string; x: string; y: string } }).jwk;
    const secret = (JSON.parse(readFileSync(join(stateDir, 'enrollment.json'), 'utf8')) as { credentials: { clientSecret: string } }).credentials.clientSecret;
    for (const hidden of [jwk.d, jwk.x, jwk.y, secret, profile, scratch]) expect(keys.stdout).not.toContain(hidden);

    // Listed: the hub link up, the listener bound on the tailnet address, and the hub serving the record that names it.
    await until(async () => {
      const s = await endpointStatus(env);
      return s.hub.connected && s.listener.bound;
    }, () => `hub link and listener:\n${log(profile)}`);
    const direct = async ({ child }: Daemon) => {
      const port = readFileSync(join(scratch, `port-${child.pid}`), 'utf8');
      const address = `ws://${TAILNET}:${port}`;
      const record = await until(async () => {
        const response = await hub.fetchAs(ADMIN, `/api/machines/${ref}/endpoint`);
        if (response.status !== 200) return void (await response.body?.cancel());
        const served = (await response.json()) as MachineEndpoint;
        return served.record.body.addresses.includes(address) ? served.record : null;
      }, `the endpoint record for ${address}`);
      expect(record.body.addresses).toEqual([address]);
      return dialDirect(`ws://127.0.0.1:${port}`);
    };

    let s = await sminosOn(profile, ['la-relayed', 'la-direct']);
    let relay = await RelayDialer.open(hub.url, ref, credentials(ADMIN));
    const relayed = await openRemote(ref, () => relay.dial());
    const straight = await openRemote(ref, () => direct(first));
    // The h2 names mawsd's build: the bundle's own id, which the endpoint was built with.
    // its version and commit, by which another Mac tells whether it runs the same MAWS
    const [, version, commit] = /mawsd (\S+) \(([^)]+)\) pid/.exec(log(profile))!;
    expect([relayed.channel.peer.build, straight.channel.peer.build]).toEqual([`${version}+${commit}`, `${version}+${commit}`]);
    expect(await endpointStatus(env)).toMatchObject({ channels: { relayed: 1, direct: 1 }, rl10: { connected: true } });

    // Each device subscribes to its session; sminos's snapshot, then two live messages each.
    const cursors = new Map<string, { epoch: string; seq: number }>();
    for (const [r, sub, session] of [
      [relayed, 'r1', 'la-relayed'],
      [straight, 'd1', 'la-direct'],
    ] as const) {
      const { subbed, upstream } = await subscribe(r, s, sub, session, null);
      expect(subbed).toMatchObject({ mode: 'snapshot' });
      const next = counter(session);
      for (const text of ['one', 'two']) s.send(next(upstream.sub as string, 'row', { uuid: `${session}-${text}` }));
      const evs = await until(() => (of(r, sub, 'ev').length >= 2 ? of(r, sub, 'ev') : null), `${sub}'s live messages`);
      expect(evs.map((m) => (m.body as { body: { uuid: string } }).body.uuid)).toEqual([`${session}-one`, `${session}-two`]);
      cursors.set(sub, { epoch: evs[1].epoch as string, seq: evs[1].seq as number });
    }

    // `mawsd restart`: both channels end with the endpoint's sealed `restart`, and the daemon exits 75 as a unit restarts.
    const restart = await cli(env, ['restart']);
    expect(restart.status, restart.stderr).toBe(0);
    expect(await relayed.closed).toBe('restart');
    expect(await straight.closed).toBe('restart');
    await expect(first.exited).resolves.toBe(75);
    s.close();
    relay.close();

    // The daemon comes back (as its unit would start it), enrolled from its state, and the device resumes by cursor. A
    // restart loses the endpoint's rings, so each resume is a snapshot under a new epoch: nothing lost, nothing doubled.
    const second = await runDaemon(profile, env, 2);
    expect(log(profile)).toContain('loading the endpoint: an enrollment is on disk'); // at its start, before any command
    await until(async () => {
      const status = await endpointStatus(env);
      return status.enrollment === 'org-listed' && status.hub.connected && status.listener.bound;
    }, () => `hub link and listener again:\n${log(profile)}`);
    s = await sminosOn(profile, ['la-relayed', 'la-direct']);
    relay = await RelayDialer.open(hub.url, ref, credentials(ADMIN));
    const back = await openRemote(ref, () => relay.dial());
    const backDirect = await openRemote(ref, () => direct(second));
    for (const [r, sub, session] of [
      [back, 'r1', 'la-relayed'],
      [backDirect, 'd1', 'la-direct'],
    ] as const) {
      const before = cursors.get(sub)!;
      const { subbed, upstream } = await subscribe(r, s, sub, session, before);
      expect(subbed.mode).toBe('snapshot');
      expect(subbed.epoch).not.toBe(before.epoch);
      s.send(counter(session)(upstream.sub as string, 'row', { uuid: `${session}-three` }));
      const evs = await until(() => (of(r, sub, 'ev').length >= 1 ? of(r, sub, 'ev') : null), `${sub}'s message after the resume`);
      expect(evs.map((m) => [m.epoch, (m.body as { body: { uuid: string } }).body.uuid])).toEqual([[subbed.epoch, `${session}-three`]]);
    }
    back.channel.close('done');
    backDirect.channel.close('done');
    s.close();
    relay.close();
  });

  // RW11 H1: the parts are this system's own (its installer's places, its service manager), so the scene runs on both
  it('says what works on this machine, found where this system keeps it, and starts neither host for it', async () => {
    const { profile, env } = newProfile('says');
    const { HOME: home } = env as { HOME: string };
    const claude = join(home, '.local', 'bin', 'claude');
    mkdirSync(join(home, '.local', 'bin'), { recursive: true });
    const put = (signedIn: boolean) => writeFileSync(claude, `#!/bin/sh\ncase "$1" in --version) echo '2.1.358 (Claude Code)';; auth) echo '{"loggedIn": ${signedIn}}';; *) exit 1;; esac\n`, { mode: 0o755 });
    writeFileSync(join(profile, 'machine-settings.json'), JSON.stringify({ version: 1, gateway: { defaultRoute: 'direct' } }));
    await runDaemon(profile, { ...env, SHELL: '/bin/sh' });
    const { ref } = await enroll(profile, env, 'h1-says');
    await until(async () => (await endpointStatus(env)).hub.connected, () => `the hub link:\n${log(profile)}`);
    const relay = await RelayDialer.open(hub.url, ref, credentials(ADMIN));
    const r = await openRemote(ref, () => relay.dial());
    type Says = { facts: { platform: string; parts: Record<string, { is: string; why?: string; version?: string; looked?: string }> } };
    await r.channel.send({ t: 'sub', sub: 'm', feed: 'machine', cursor: null, credit: 1024 * 1024 });
    const told = () => of(r, 'm', 'ev').map((m) => m.body as Says);
    await until(() => told().length > 0, 'the first statement');
    expect(told()[0]!.facts, 'nobody looked yet, and that is said').toMatchObject({ platform: process.platform, parts: { chats: { is: 'ok' }, terminals: { is: 'ok' }, claude: { is: 'unknown' } } });
    let calls = 0;
    const check = async (): Promise<Says['facts']['parts']> => {
      const id = `c${(calls += 1)}`;
      await r.channel.send({ t: 'call', id, name: 'machine.check', input: null });
      const answer = await until(() => r.inbox.find((m) => m.t === 'result' && m.id === id), 'the look');
      expect(answer.error).toBeUndefined();
      return (answer.output as { says: Says }).says.facts.parts;
    };
    expect((await check()).claude).toMatchObject({ is: 'missing' });
    put(false);
    expect((await check()).claude).toMatchObject({ is: 'signed-out', version: '2.1.358' });
    put(true);
    const service = process.platform === 'darwin' ? join(home, 'Library', 'LaunchAgents', 'com.doperpowers.sminos-daemon.plist') : join(home, '.config', 'systemd', 'user', 'sminos-daemon.service');
    mkdirSync(join(service, '..'), { recursive: true });
    writeFileSync(service, '');
    const parts = await check();
    expect(parts.claude).toMatchObject({ is: 'ok', version: '2.1.358', looked: expect.any(String) });
    expect(told().at(-1)!.facts.parts.claude, 'the feed says what the look found').toEqual(parts.claude);
    // sminos has its thirty seconds from the endpoint's start; then it is here by its file, and has no connection. A
    // device that sends nothing for so long isn't kept, so another one hears it
    r.channel.close('done');
    await sleep(30_000);
    const later = await openRemote(ref, () => relay.dial());
    await later.channel.send({ t: 'sub', sub: 'm', feed: 'machine', cursor: null, credit: 1024 * 1024 });
    const { sminos } = (await until(() => of(later, 'm', 'ev').at(-1)?.body as Says | undefined, 'its statement')).facts.parts;
    expect(sminos).toMatchObject({ is: 'down', why: expect.stringMatching(/^not-(running|connected)$/) });
    later.channel.close('done');
    expect([existsSync(join(profile, 'supervisor', 'host.lock')), log(profile).includes('waking it')], log(profile)).toEqual([false, false]);
    relay.close();
  });

  it('starts no engine host for a device’s channel, once the machine has heard its ledger’s name', async () => {
    const { profile, env: base } = newProfile('resting');
    const env = { ...base, MAWS_ENDPOINT_DIRECT: '1', MAWS_ENDPOINT_PORT: '47831' };
    const host = () => readLock(join(profile, 'supervisor'))?.pid ?? null;
    const told = async (daemon: Daemon, ref: string) => {
      await until(async () => (await endpointStatus(env)).listener.bound, () => `listener:\n${log(profile)}`);
      const remote = await openRemote(ref, () => dialDirect(`ws://127.0.0.1:${readFileSync(join(scratch, `port-${daemon.child.pid}`), 'utf8')}`), ['rl2.ledger-names']);
      const name = await until(() => remote.inbox.map((m) => (m.names as Record<string, string | null> | undefined)?.['engine-host']).find((n) => n), 'the engine host’s ledger’s name');
      return { remote, name };
    };
    const first = await runDaemon(profile, env);
    const { ref } = await enroll(profile, env, 'resting');
    const heard = await told(first, ref); // the machine's first: its host is started and asked
    const pid = host();
    expect(pid).not.toBeNull();

    first.child.kill('SIGTERM');
    await first.exited;
    await endHostProcess(pid!);
    const second = await runDaemon(profile, env, 2);
    const { remote, name } = await told(second, ref);
    expect(name).toBe(heard.name);
    await sleep(2_000); // a start would show its lock within one
    expect([null, pid]).toContain(host());
    remote.channel.close('done');
  });
});
