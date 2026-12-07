// Fleet View FV2's machine on the hub's local runtime (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// M4; Test support): the built `mawsd` (out/main/mawsd.js) as a process on a scratch profile, as the endpoint's process
// scene runs it (src/mawsd/process-endpoint.test.ts), with `MAWS_FLEET_STORE=1`, enrolled through a capturing proxy in
// front of desk-hub's Worker in Miniflare (test/endpoint/miniflare-hub.ts) and listed by the store's scripted member's
// org (apps/desk-hub/test/support/rl1.ts). sminos is the suite's in its two halves: its commands, the scripted sminos of
// test/support/fake-sminos-fleet.mjs launched from a plugin's `bin/sminos` beside a manifest at Peers' floor or above, over
// the machine's files; and its side of RL10, a `FakeSminos` on the endpoint's socket that restates the members the suite
// holds for it at every link and sends each change as a member frame.
//
// "The bytes uploaded" are every request body the daemon sent under `/machine/store/`, captured at the proxy; the RL1
// socket and every other call cross it untouched. Nothing here reaches beyond 127.0.0.1.
//
// The hosted store's H4 (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, M5) reuses the machine through
// `MachineOptions`: its environment (the question's switch among it), lines its launcher runs first (the sheet's verbs
// sent to the stand-in door, question-machine.ts), its project, which sminos may open on the log plane so that its
// sessions are listed and the older road pushes, and a proxy that can refuse every connection.
//
// The hosted store's H5 (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, M7) adds what its scene needs and
// no other user calls: sminos's `host` message for a session it holds (`host`), sent again at every link as sminos sends
// a session's last messages after a reconnect; one frame sent and the endpoint's frame naming the same `id` read back
// (`ask`), which is how a `press?` is asked; the welcome the last link read (`welcome`); and a proxy that refuses the
// hub link's upgrade alone (`refuseLink`), so a machine enrolls over HTTP and syncs nothing until `mend`.
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { connect, type Socket } from 'node:net';
import { join, resolve } from 'node:path';
import { base64urlEncode, keyId } from 'org-protocol';
import { encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey } from 'desk-hub/protocol';
import { ADMIN, type LocalHub } from '../../apps/desk-hub/test/support/local';
import type { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { readLock } from '../../src/engine-host/supervisor-files';
import { endHostProcess, exitOf } from '../support/host-exit';
import { FakeSminos, type Frame } from './rl10/fake-sminos';

export const MAWSD = resolve(__dirname, '../../out/main/mawsd.js');
const FAKE_SMINOS = resolve(__dirname, '../support/fake-sminos-fleet.mjs');
const TAILNET = '100.101.102.105';
/** The sminos the scripted plugin's manifest states: the release whose rows name the writers of their drawn fields (doperpowers #765), its door at set 3. */
export const SMINOS_VERSION = '1.89.0';
export const PROJECT = 'work';

/** `text` as one word of a POSIX shell: single-quoted, each `'` in it closed, escaped and reopened. */
export const shellQuoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** `what` names the wait; a function is read at the timeout (a log's state then). */
export async function until<T>(check: () => T | null | undefined | false | Promise<T | null | undefined | false>, what: string | (() => string), ms = 60_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found;
    if (Date.now() > deadline) throw new Error(`no ${typeof what === 'function' ? what() : what} within ${ms} ms`);
    await sleep(100);
  }
}

/** The preload each daemon runs under: one tailnet-shaped interface, listened on through loopback (process-endpoint's). */
export function writeFakeTailnet(file: string): void {
  writeFileSync(
    file,
    `const os = require('node:os');
const net = require('node:net');
const FAKE = ${JSON.stringify(TAILNET)};
os.networkInterfaces = () => ({ utun99: [{ address: FAKE, netmask: '255.255.255.255', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: FAKE + '/32' }] });
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  if (args[0] && typeof args[0] === 'object' && args[0].host === FAKE) args[0] = { ...args[0], host: '127.0.0.1' };
  return listen.apply(this, args);
};
`,
  );
}

/** A request body sent under `/machine/store/`: its path, its text, its bytes as sent, and when the proxy had it whole. */
export type CapturedBody = { path: string; body: string; raw: Buffer; at: number };

/** An HTTP proxy to `upstream` that keeps every request body sent under `/machine/store/`; upgrades are piped as they come. */
export class CaptureProxy {
  private constructor(
    private readonly server: Server,
    readonly url: string,
    readonly bodies: CapturedBody[],
    private readonly sockets: Set<Socket>,
    private readonly away: { cut: boolean; link: boolean },
  ) {}

  static async start(upstream: string): Promise<CaptureProxy> {
    const target = new URL(upstream);
    const host = `${target.hostname}:${target.port}`;
    const bodies: CapturedBody[] = [];
    const sockets = new Set<Socket>();
    const away = { cut: false, link: false };
    const server = createServer((req, res) => {
      if (away.cut) return void req.socket.destroy();
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        if ((req.url ?? '').startsWith('/machine/store/')) bodies.push({ path: req.url!, body: body.toString('utf8'), raw: body, at: Date.now() });
        const up = httpRequest({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: { ...req.headers, host }, agent: false }, (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
        });
        up.on('error', () => {
          if (!res.headersSent) res.writeHead(502);
          res.end();
        });
        up.end(body);
      });
    });
    server.on('upgrade', (req, socket: Socket, head: Buffer) => {
      if (away.cut || away.link) return void socket.destroy();
      const up = connect(Number(target.port), target.hostname, () => {
        const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
        for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i]!.toLowerCase() === 'host' ? host : req.rawHeaders[i + 1]}`);
        up.write(`${lines.join('\r\n')}\r\n\r\n`);
        up.write(head);
        socket.pipe(up);
        up.pipe(socket);
      });
      for (const s of [socket, up]) {
        sockets.add(s);
        s.on('error', () => (socket.destroy(), up.destroy()));
        s.on('close', () => (sockets.delete(s), socket.destroy(), up.destroy()));
      }
    });
    server.on('connection', (s: Socket) => {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return new CaptureProxy(server, `http://127.0.0.1:${(server.address() as { port: number }).port}`, bodies, sockets, away);
  }

  /** The hub away from this machine (the hosted store's H3, M5): every connection ended, and each new one, until `mend`. */
  cut(): void {
    this.away.cut = true;
    for (const s of this.sockets) s.destroy();
  }

  /** The hub link's upgrade refused, and each new one, until `mend` (H5's M7); every other call crosses as before. */
  refuseLink(): void {
    this.away.link = true;
  }

  mend(): void {
    this.away.cut = false;
    this.away.link = false;
  }

  /** The bytes uploaded from the `from`th body on, joined: what a search for a file's bytes reads. */
  uploadedBytes(from = 0): Buffer {
    return Buffer.concat(this.bodies.slice(from).map((b) => b.raw));
  }

  /** The bodies uploaded from the `from`th on, joined: what a search for a literal string reads. */
  uploaded(from = 0): string {
    return this.bodies
      .slice(from)
      .map((b) => b.body)
      .join('\n');
  }

  close(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    return new Promise((done) => this.server.close(() => done()));
  }
}

/** One session as sminos's RL10 restates it (a `member` frame), with what the suite varies. */
export type HeldMember = { session: string; alias: string; lane?: 'A' | 'B'; state?: string; owners: string[]; access?: string; channels?: string[] };

/**
 * What a scene lays over FV2's machine (the hosted store's H4). `env` over the daemon's environment, a value of
 * `undefined` taking one away; `launch`, shell lines the plugin's `bin/sminos` runs before it runs the fleet's stand-in;
 * `project`, the one its sessions and checkout are in (`PROJECT` unless given); `relay`, sminos opens that project on
 * the log plane at each link, so the endpoint lists its sessions at the hub (the hub takes a project's id alone there).
 */
export type MachineOptions = { env?: Record<string, string | undefined>; launch?: string; project?: string; relay?: boolean };

const memberFrame = (m: HeldMember, project: string) => ({
  t: 'member',
  session: m.session,
  alias: m.alias,
  project,
  lane: m.lane ?? 'A',
  state: m.state ?? 'idle',
  title: m.alias,
  cwd: '/work/fleet',
  owners: m.owners,
  ownersProof: [],
  origin: { kind: 'terminal' },
  access: m.access ?? 'listed',
  channels: m.channels ?? [],
});

type Run = { argv: string[]; input: string | null; parent: string | null };

/**
 * A machine: a scratch profile, the scripted sminos's files, its capturing proxy and the daemon's process. `start` runs
 * the daemon and links sminos (the members held restated), `stop` ends it as a unit's stop does and `kill` with
 * SIGKILL; the hub's copy and the scripted sminos's files outlive both.
 */
export class FleetMachine {
  readonly members = new Map<string, HeldMember>();
  ref = '';
  #child: ChildProcess | null = null;
  #output = '';
  #starts = 0;
  #sminos: FakeSminos | null = null;
  #welcome: Frame | null = null;
  /** The `host` messages sminos sent (H5's M7), in order: sent again at each link, as sminos sends a session's last ones. */
  readonly #hosts: object[] = [];

  private constructor(
    readonly name: string,
    readonly profile: string,
    readonly env: NodeJS.ProcessEnv,
    readonly files: string,
    readonly proxy: CaptureProxy,
    private readonly preload: string,
    readonly project: string,
    private readonly relay: boolean,
  ) {}

  /** A machine under `scratch`, its proxy in front of `hub`, its door at set 3; not started, not enrolled. */
  static async create(scratch: string, preload: string, hub: LocalHub, name: string, options: MachineOptions = {}): Promise<FleetMachine> {
    const profile = join(scratch, name);
    const files = join(profile, 'fleet');
    const plugin = join(profile, 'plugin');
    for (const dir of ['home', 'sminos', join('fleet', 'channels'), join('plugin', 'bin'), join('plugin', '.claude-plugin')]) mkdirSync(join(profile, dir), { recursive: true });
    // The launcher names its files itself: the command runs with the login shell's environment, not the daemon's.
    const command = join(plugin, 'bin', 'sminos');
    writeFileSync(command, `#!/bin/sh\n${options.launch ?? ''}FAKE_SMINOS_FLEET=${shellQuoted(files)} exec ${shellQuoted(process.execPath)} ${shellQuoted(FAKE_SMINOS)} "$@"\n`);
    chmodSync(command, 0o755);
    writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: SMINOS_VERSION }));
    writeFileSync(join(files, 'door.json'), JSON.stringify({ set: 3 }));
    writeFileSync(join(files, 'listing.json'), '[]');
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: join(profile, 'home'),
      SMINOS_HOME: join(profile, 'sminos'),
      MAWS_USER_DATA: profile,
      MAWS_SMINOS_CLI: command,
      MAWS_FLEET_STORE: '1',
    };
    for (const [key, value] of Object.entries(options.env ?? {})) {
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
    return new FleetMachine(name, profile, env, files, await CaptureProxy.start(hub.url), preload, options.project ?? PROJECT, options.relay === true);
  }

  // --- the daemon ------------------------------------------------------------------------------------------------

  log(): string {
    try {
      return readFileSync(join(this.profile, 'mawsd', 'mawsd.log'), 'utf8');
    } catch {
      return '';
    }
  }

  get running(): boolean {
    return this.#child !== null && this.#child.exitCode === null && this.#child.signalCode === null;
  }

  /** The daemon started and serving; once enrolled, sminos linked with the members held. */
  async start(): Promise<void> {
    const child = spawn(process.execPath, ['--disable-sigusr1', '--require', this.preload, MAWSD, 'run', '--private', '--dir', join(this.profile, 'mawsd')], { env: this.env, stdio: ['ignore', 'pipe', 'pipe'] });
    this.#child = child;
    this.#starts += 1;
    const nth = this.#starts;
    child.stdout!.on('data', (chunk: Buffer) => void (this.#output = (this.#output + chunk.toString()).slice(-20_000)));
    child.stderr!.on('data', (chunk: Buffer) => void (this.#output = (this.#output + chunk.toString()).slice(-20_000)));
    const serving = () => this.log().split('\n').filter((line) => line.includes(' serving;')).length;
    await until(() => serving() >= nth || child.exitCode !== null, () => `${this.name}'s mawsd serving:\n${this.#output}\n${this.log()}`);
    if (child.exitCode !== null) throw new Error(`${this.name}'s mawsd exited ${child.exitCode}:\n${this.#output}\n${this.log()}`);
    if (this.ref !== '') await this.link();
  }

  /** The daemon stopped as a unit stops it (SIGTERM), and waited for; sminos's connection goes with it. */
  async stop(signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
    this.unlink();
    const child = this.#child;
    if (child === null) return;
    if (this.running) child.kill(signal);
    await exitOf(child);
    this.#child = null;
  }

  /** The daemon's process ended at once (SIGKILL). */
  kill(): Promise<void> {
    return this.stop('SIGKILL');
  }

  /** Everything this machine started ended, a host its daemon woke among it. */
  async dispose(): Promise<void> {
    await this.kill();
    const pid = readLock(join(this.profile, 'supervisor'))?.pid;
    if (pid !== undefined) await endHostProcess(pid);
    await this.proxy.close();
  }

  /** The command line as a process; `input` on its stdin. */
  cli(args: string[], input = ''): Promise<{ status: number | null; stdout: string; stderr: string }> {
    return new Promise((done) => {
      const child = spawn(process.execPath, [MAWSD, ...args], { env: this.env, stdio: ['pipe', 'pipe', 'pipe'] });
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

  /**
   * Enrolled with its code on stdin (its hub the capturing proxy, which the code's MAC does not bind), and listed by
   * the org's admin with `owners`; the daemon must be running. sminos is linked after.
   */
  async enroll(org: TestOrg, owners: string[]): Promise<void> {
    const hub = org.hub;
    const issued = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
    const code = encodeEnrollmentCodeV2({ hub: this.proxy.url, token: issued.token, roots: [await keyId(org.device.stepUp!.pub)], recoveryPub: org.recovery.pub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
    const enrolling = this.cli(['enroll', '--name', this.name, '--wait', '60', '--json'], `${code}\n`);
    const key = await until(async () => {
      const response = await hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
      return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
    }, 'the posted key');
    await org.accept((s) => {
      s.machines.push({ name: this.name, ref: key.ref, pub: key.pub, owners });
      s.machineNames.push({ name: this.name, ref: key.ref });
    });
    const done = await enrolling;
    if (done.status !== 0) throw new Error(`${this.name} did not enroll: ${done.stdout}${done.stderr}\n${this.log()}`);
    this.ref = key.ref;
    await this.link();
  }

  // --- sminos's side of RL10 ---------------------------------------------------------------------------------------

  get linked(): boolean {
    return this.#sminos !== null && !this.#sminos.closed;
  }

  /** sminos connected to the endpoint's socket and welcomed, its machine's presence and every member held restated. */
  async link(): Promise<void> {
    this.unlink();
    const path = join(this.profile, 'mawsd', 'endpoint', 'rl10.json');
    const s = await until(async () => {
      if (!existsSync(path)) return null;
      const info = JSON.parse(readFileSync(path, 'utf8')) as { socket: string; token: string };
      const opened = await FakeSminos.open(info.socket).catch(() => null);
      if (opened === null) return null;
      opened.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities: [], token: info.token, sminos: { version: SMINOS_VERSION }, policy: { read_only: false, ceiling: 'settings' } });
      const welcomed = await opened.next((x) => x.t === 'welcome', 'welcome').then(
        (welcome) => welcome,
        () => null,
      );
      if (welcomed === null) opened.close();
      else this.#welcome = welcomed;
      return welcomed === null ? null : opened;
    }, () => `sminos welcomed on ${this.name}'s RL10 socket:\n${this.log()}`);
    s.send({ t: 'session', message: { project: this.project, machine: this.name, session: null, kind: 'machine', sub: null, n: null, body: { online: true, policy: { read_only: false, ceiling: 'settings' }, checkouts: [{ path: '/work/fleet', branch: 'main' }], desk: {} } } });
    if (this.relay) s.send({ t: 'hello', project: this.project, name: 'maws', have: {} });
    for (const m of this.members.values()) s.send(memberFrame(m, this.project));
    s.send({ t: 'restated' });
    for (const frame of this.#hosts) s.send(frame);
    this.#sminos = s;
  }

  /** The welcome the endpoint wrote on sminos's last link; null before any. */
  get welcome(): Frame | null {
    return this.#welcome;
  }

  /** sminos's connection ended: the link is down, and the endpoint keeps what it held until the next restatement. */
  unlink(): void {
    this.#sminos?.close();
    this.#sminos = null;
  }

  /** A member held (and, while linked, sent as sminos sends a change). */
  put(m: HeldMember): void {
    this.members.set(m.session, m);
    if (this.linked) this.#sminos!.send(memberFrame(m, this.project));
  }

  /**
   * sminos's `host` message for `session`, writer `<machine>/<session>` at `seq`, as sminos frames one (H5's M7): sent now
   * where linked, and again at each link. `event` lies over a message's own fields (`kind`, `writer`, `seq`).
   */
  host(session: string, seq: number, event: Record<string, unknown>): void {
    const writer = `${this.name}/${session}`;
    const frame = { t: 'session', message: { project: this.project, machine: this.name, session, kind: 'host', sub: null, n: null, body: { id: { writer, seq }, event: { writer, seq, kind: 'message', ...event } } } };
    this.#hosts.push(frame);
    if (this.linked) this.#sminos!.send(frame);
  }

  /** One frame sent on sminos's link, and the endpoint's frame that names its `id` (H5's M7: a `press?` and its answer). */
  ask(frame: { t: string; id: string } & Record<string, unknown>, ms = 10_000): Promise<Frame> {
    if (!this.linked) throw new Error(`sminos is not linked to ${this.name}'s endpoint`);
    this.#sminos!.send(frame);
    return this.#sminos!.next((x) => x.id === frame.id, `the endpoint's answer to ${frame.t} ${frame.id}`, ms);
  }

  /** A member no longer held (and, while linked, said gone). */
  gone(session: string): void {
    this.members.delete(session);
    if (this.linked) this.#sminos!.send({ t: 'member', session, gone: true });
  }

  // --- sminos's commands -------------------------------------------------------------------------------------------

  /** What `sminos list --org --json` prints. */
  listing(rows: unknown[]): void {
    writeFileSync(join(this.files, 'listing.json'), JSON.stringify(rows));
  }

  rows(): Array<Record<string, unknown>> {
    return JSON.parse(readFileSync(join(this.files, 'listing.json'), 'utf8')) as Array<Record<string, unknown>>;
  }

  /** What `sminos channel show <id> --json` prints. */
  show(id: string, shown: unknown): void {
    writeFileSync(join(this.files, 'channels', `${id}.json`), JSON.stringify(shown));
  }

  door(fields: Record<string, unknown>): void {
    writeFileSync(join(this.files, 'door.json'), JSON.stringify({ set: 3, ...fields }));
  }

  /** Every run of the scripted sminos, in order. */
  runs(): Run[] {
    try {
      return readFileSync(join(this.files, 'runs.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Run);
    } catch {
      return [];
    }
  }

  /** The runs of `sminos list` and of `sminos channel show`. */
  reads(): { lists: number; shows: string[] } {
    const runs = this.runs();
    return { lists: runs.filter((r) => r.argv[0] === 'list').length, shows: runs.filter((r) => r.argv[0] === 'channel' && r.argv[1] === 'show').map((r) => r.argv[2]!) };
  }

  /**
   * Every run of the scripted sminos as it started, before it read anything; throws where the log cannot be read, so that
   * no absence is concluded from a missing record.
   */
  starts(): string[][] {
    return readFileSync(join(this.files, 'starts.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => (JSON.parse(line) as { argv: string[] }).argv);
  }

  /** The door's runs that started (not `--set`), proved on a start log that holds a known command: the listing's first read. */
  actsStarted(): number {
    const starts = this.starts();
    if (!starts.some((argv) => argv.join(' ') === 'list --org --json')) throw new Error(`${this.name}'s start log holds no listing read: it proves nothing`);
    return starts.filter((argv) => argv[0] === 'channel' && argv[1] === 'act' && !argv.includes('--set')).length;
  }

  /** The door's runs (not `--set`), each with the line it was given. */
  acts(): string[] {
    return this.runs()
      .filter((r) => r.argv[0] === 'channel' && r.argv[1] === 'act' && !r.argv.includes('--set'))
      .map((r) => r.input ?? '');
  }

  /** The door's ledger: each key's line and the verdict it first printed. */
  ledger(): Record<string, { line: string; verdict: Record<string, unknown> }> {
    try {
      return JSON.parse(readFileSync(join(this.files, 'ledger.json'), 'utf8')) as Record<string, { line: string; verdict: Record<string, unknown> }>;
    } catch {
      return {};
    }
  }

  /** The keys the door applied, once each time it applied one. */
  applied(): string[] {
    try {
      return readFileSync(join(this.files, 'applied.jsonl'), 'utf8').trim().split('\n').filter(Boolean);
    } catch {
      return [];
    }
  }

  /** The door's barrier `name` armed: its next new line waits there. */
  hold(name: 'before' | 'after'): void {
    rmSync(join(this.files, `at-${name}`), { force: true });
    writeFileSync(join(this.files, `hold-${name}`), '');
  }

  /** The key of the line waiting at the barrier `name`, once one is. */
  at(name: 'before' | 'after'): Promise<string> {
    return until(() => (existsSync(join(this.files, `at-${name}`)) ? readFileSync(join(this.files, `at-${name}`), 'utf8') : null), `a line at the door's barrier ${name}`);
  }

  release(name: 'before' | 'after'): void {
    rmSync(join(this.files, `hold-${name}`), { force: true });
  }
}
