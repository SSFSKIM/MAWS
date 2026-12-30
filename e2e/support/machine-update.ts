// The other machine of e2e/machine-update.spec.ts (RW11 H5): a Linux system of its own in the namespaces that
// ./machine-update.sh made, with a user manager, an sshd and a home, on which a released build of MAWS is installed by its
// own installer and serves as its unit. The way to its sshd can be held in the middle or closed, and the names of GitHub
// lead to a server here that gives the newer build. The app, the org, the chats and the words are ./machine-restart.ts's.
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { userInfo } from 'node:os';
import { basename, join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { daemonPaths } from '@shared/daemon/files';
import { reachMachine } from '../../src/mawsd/machine-client';
import { shown } from './machine-restart';
import { isAlive, processesNaming } from './processes';
import type { ProfileDaemon } from './profile-daemon';
import { TAILNET, type Elsewhere, type RemoteScene } from './remote-scene';

const env = (name: string): string => process.env[`MAWS_MACHINE_UPDATE_${name}`] ?? '';
export const [STAGE, RUN, CGROUP] = [env('STAGE'), env('RUN'), env('CGROUP')];
const ssh = (name: string): string => join(RUN, 'ssh', name);
/** What the machine is called in this Mac's SSH settings. */
export const HOST = 'studio.local';
export const PASSWORD = (): string => readFileSync(ssh('password'), 'utf8').trim();
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

// ---- the builds --------------------------------------------------------------------------------------------------------

export interface Build { root: string; release: string; version: string; sha: string; short: string; committedAt: string; order: number }
export function buildOf(which: 'older' | 'newer'): Build {
  const root = join(STAGE, 'packs', which, basename(readFileSync(join(STAGE, `${which}.pack`), 'utf8').trim()));
  const { version, mawsd } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: string; mawsd: { release: string; sha: string; committedAt: string; order: number } };
  return { root, release: mawsd.release, version: version ?? mawsd.release.split('-')[0]!, sha: mawsd.sha, short: mawsd.sha.slice(0, 7), committedAt: mawsd.committedAt, order: mawsd.order };
}

/** GitHub, as the app and the install line ask it: the newer build's script, manifest and archive, and no other. */
export class GitHub {
  readonly asked: string[] = [];
  /** Bytes of the archive given before it stands still, until it is called for; null: all of it. */
  heldAt: number | null = null;
  #free: (() => void)[] = [];
  private constructor(readonly server: HttpsServer) {}
  static async open(): Promise<GitHub> {
    const { root, release, sha, committedAt, order } = buildOf('newer');
    const archive = join(STAGE, 'newer.tar.gz');
    const pack = (arch: string) => ({
      file: `mawsd-${sha}-linux-${arch}.tar.gz`, sha256: createHash('sha256').update(readFileSync(archive)).digest('hex'), bytes: statSync(archive).size,
      unpackedBytes: Number(execFileSync('du', ['-sb', root], { encoding: 'utf8' }).split('\t')[0]), release, glibc: '2.28',
    });
    const manifest = JSON.stringify({ version: 1, commit: sha, committedAt, order, packs: { 'linux-x64': pack('x64'), 'linux-arm64': pack('arm64') } }, null, 2);
    const at = `github.com/SSFSKIM/MAWS/releases/download/mawsd-packs-${committedAt.slice(0, 10)}/mawsd-${sha}`;
    const server = createHttpsServer({ key: readFileSync(ssh('github.key')), cert: readFileSync(ssh('github.pem')) }, (request, response) => {
      const url = `${request.headers.host}${request.url}`;
      hub.asked.push(url);
      const api = 'api.github.com/repos/SSFSKIM/MAWS';
      if (url === `${api}/actions/workflows/mawsd-packs.yml/runs?branch=master&event=push&status=success&per_page=1`) return void response.end(JSON.stringify({ workflow_runs: [{ head_sha: sha }] }));
      if (url === `${api}/git/commits/${sha}`) return void response.end(JSON.stringify({ committer: { date: committedAt } }));
      if (url === 'raw.githubusercontent.com/SSFSKIM/MAWS/master/scripts/install-mawsd.sh' || url === `raw.githubusercontent.com/SSFSKIM/MAWS/${sha}/scripts/install-mawsd.sh`) return void createReadStream(join(STAGE, 'newer', 'scripts', 'install-mawsd.sh')).pipe(response);
      if (url === `${at}.json`) return void response.end(manifest);
      if (url !== `${at}-linux-x64.tar.gz`) return void response.writeHead(404).end();
      response.writeHead(200, { 'content-length': statSync(archive).size });
      let given = 0;
      const file = createReadStream(archive);
      file.on('data', (chunk) => {
        given += chunk.length;
        const full = !response.write(chunk);
        if (hub.heldAt !== null && given >= hub.heldAt) {
          file.pause();
          hub.#free.push(() => file.resume());
        } else if (full) {
          file.pause();
          response.once('drain', () => file.resume());
        }
      });
      file.on('end', () => response.end());
      response.on('close', () => file.destroy());
    });
    const hub = new GitHub(server);
    await new Promise<void>((done, fail) => server.once('error', fail).listen(443, '127.0.0.1', done));
    return hub;
  }
  free(): void {
    this.heldAt = null;
    this.#free.splice(0).forEach((go) => go());
  }
  close(): void {
    this.server.close();
    this.server.closeAllConnections();
  }
}

// ---- the way to its sshd ----------------------------------------------------------------------------------------------

const WAY = 22;
/** One address, which leads to an sshd that signs in by key, to one that asks for the password, to another machine's, or nowhere. */
export class Way {
  #to = 2222;
  #server: Server | null = null;
  #open = new Set<Socket>();
  #left: number | null = null; // of what may still go to the machine
  #waiting: (() => void)[] = [];
  /** How many connections came. */
  came = 0;

  /** What ssh is told of `HOST`. `known`: this Mac has seen its key. `at`: another address. */
  settings({ known = true, at = HOST }: { known?: boolean; at?: string } = {}): void {
    writeFileSync(ssh('known'), known ? `${HOST} ${readFileSync(ssh('host.pub'), 'utf8').split(' ').slice(0, 2).join(' ')}\n` : '');
    writeFileSync(ssh('config'), [`Host ${HOST}`, `  HostName ${at}`, 'Host *', `  User ${userInfo().username}`, `  UserKnownHostsFile ${ssh('known')}`, '  GlobalKnownHostsFile /dev/null', `  IdentityFile ${ssh('user')}`, '  IdentitiesOnly yes', '  IdentityAgent none', ''].join('\n'));
  }
  async leads(to: 'key' | 'password' | 'another'): Promise<void> {
    this.#to = { key: 2222, password: 2223, another: 2224 }[to];
    if (this.#server !== null) return;
    this.#server = createServer((from) => {
      this.came += 1;
      const upstream = connect(this.#to, '127.0.0.1');
      for (const [a, b] of [[from, upstream], [upstream, from]] as const) {
        this.#open.add(a);
        a.on('error', () => b.destroy());
        a.on('close', () => (this.#open.delete(a), b.destroy()));
      }
      upstream.pipe(from);
      from.on('data', (chunk) => {
        if (this.#left !== null) this.#left -= chunk.length;
        const full = !upstream.write(chunk);
        if (this.#left !== null && this.#left <= 0) {
          from.pause();
          this.#waiting.push(() => from.resume());
        } else if (full) {
          from.pause();
          upstream.once('drain', () => from.resume());
        }
      });
    });
    await new Promise<void>((done) => this.#server!.listen(WAY, '127.0.0.1', done));
  }
  /** Nothing goes to the machine after that many bytes from now, until `free`. */
  hold(bytes: number): void {
    this.#left = bytes;
  }
  free(): void {
    this.#left = null;
    this.#waiting.splice(0).forEach((go) => go());
  }
  /** Nobody listens at the address. */
  close(): void {
    this.#server?.close();
    this.#server = null;
    this.drop();
  }
  /** What is connected is cut off. */
  drop(): void {
    this.free();
    this.#open.forEach((socket) => socket.destroy());
  }
}

// ---- the machine ------------------------------------------------------------------------------------------------------

let systems = 0;
export class Machine {
  readonly home: string;
  readonly profile: string;
  readonly mawsd: string;
  #manager: ChildProcess | null = null;
  #sshd: ChildProcess | null = null;
  #cgroup = '';
  #env: Record<string, string> = {};

  /** `m`, or `n`: another one. */
  constructor(readonly at = join(RUN, 'm')) {
    // Before touching files or matching processes, require the wrapper's private mount and service cgroup.
    if (process.platform !== 'linux' || !/^\/tmp\/mu\.[a-zA-Z0-9]{6}$/.test(RUN)
      || ![join(RUN, 'm'), join(RUN, 'n')].includes(at) || realpathSync(at) !== at
      || !readFileSync('/proc/self/mountinfo', 'utf8').split('\n').some(line => line.split(' ')[4] === at && line.includes(' - tmpfs '))
      || !CGROUP.startsWith('/sys/fs/cgroup/') || !/\/mu-\d+$/.test(CGROUP) || !existsSync(join(CGROUP, 'cgroup.procs'))) {
      throw new Error('Machine requires the private Linux system in e2e/support/machine-update.sh');
    }
    this.home = join(at, 'h');
    this.profile = join(this.home, '.config', 'MAWS');
    this.mawsd = join(this.home, '.local', 'share', 'maws', 'mawsd');
    spawnSync('chmod', ['-R', 'u+rwX', at]); // its manager leaves some that nobody may enter
    for (const name of readdirSync(at)) rmSync(join(at, name), { recursive: true, force: true });
    for (const name of ['h', 'r', 't']) mkdirSync(join(at, name), { mode: 0o700 });
    writeFileSync(join(this.home, '.bashrc'), "PS1='dev@studio:\\w$ '\n");
    writeFileSync(join(this.home, '.bash_profile'), '. ~/.bashrc\n');
  }

  /** Its user manager runs, with what every program there is started with; and its sshd. */
  async start(more: Record<string, string> = {}): Promise<void> {
    const { username } = userInfo();
    this.#env = { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', USER: username, LOGNAME: username, SHELL: '/bin/bash', LANG: 'C.UTF-8', HOME: this.home, XDG_RUNTIME_DIR: join(this.at, 'r'), TMPDIR: join(this.at, 't'), CLAUDE_CONFIG_DIR: join(this.home, '.claude') };
    const cgroup = join(CGROUP, `s${process.pid}-${(systems += 1)}`);
    mkdirSync(cgroup);
    this.#cgroup = cgroup;
    const log = openSync(join(this.at, 'system.log'), 'a');
    this.#manager = spawn('/bin/bash', ['-c', 'echo $$ >"$0/cgroup.procs"; exec /lib/systemd/systemd --user --log-target=console', this.#cgroup], { env: { ...this.#env, ...more }, stdio: ['ignore', log, log] });
    const another = this.at !== join(RUN, 'm');
    const conf = join(this.at, 'sshd.conf');
    writeFileSync(conf, [`Port ${another ? 2224 : 2222}`, 'ListenAddress 127.0.0.1', `HostKey ${ssh('host')}`, 'PidFile none', `AuthorizedKeysFile ${ssh('user.pub')}`, 'StrictModes no', 'UsePAM no', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no', 'PermitUserRC no', 'PrintLastLog no', `SetEnv HOME=${this.home} XDG_RUNTIME_DIR=${this.#env.XDG_RUNTIME_DIR}`, ''].join('\n'));
    this.#sshd = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', conf], { stdio: ['ignore', log, log] });
    closeSync(log);
    await expect.poll(() => existsSync(join(this.at, 'r', 'systemd', 'private')) && this.ctl('is-system-running').out !== '', { timeout: 30_000, message: 'its user manager answers' }).toBe(true);
  }
  ctl(...args: string[]): { code: number | null; out: string } {
    const ran = spawnSync('systemctl', ['--user', ...args], { env: this.#env, encoding: 'utf8', timeout: 200_000 });
    return { code: ran.status, out: `${ran.stdout}${ran.stderr}`.trim() };
  }
  show(what: string): string {
    return this.ctl('show', 'mawsd.service', '-p', what, '--value').out;
  }
  /** `build` put there by its own installer, as the first one ever is. */
  install({ root, release }: Build): void {
    const ran = spawnSync(join(root, 'runtime', 'bin', 'node'), [join(root, 'out', 'main', 'mawsd.js'), '--profile', this.profile, '--label', 'dev.maws.mawsd', 'install', '--json', '--unprivileged'], { env: this.#env, encoding: 'utf8' });
    expect(ran.status, `${release} is installed: ${ran.stdout}${ran.stderr}`).toBe(0);
  }
  /** The release the service's process runs from; null: it has none. */
  runs(): string | null {
    const pid = this.pid;
    try {
      return pid === 0 ? null : readlinkSync(`/proc/${pid}/exe`).split('/releases/')[1]!.split('/')[0]!;
    } catch {
      return null;
    }
  }
  get pid(): number {
    return Number(this.show('MainPID'));
  }
  current(): string {
    return basename(readlinkSync(join(this.mawsd, 'current')));
  }
  /** What lies there of builds and of uploads. */
  lies(): { releases: string[]; uploads: string[] } {
    const names = (dir: string) => (existsSync(join(this.mawsd, dir)) ? readdirSync(join(this.mawsd, dir)).sort() : []);
    return { releases: names('releases'), uploads: names('upload') };
  }
  /** How often the service was started from now until it is called. */
  starts(): () => number {
    const seen = new Set([this.show('InvocationID')]);
    const child = spawn('/bin/sh', ['-c', 'while :; do systemctl --user show mawsd.service -p InvocationID --value; sleep 0.05; done'], { env: this.#env, stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    child.stdout!.on('data', (chunk: Buffer) => chunk.toString().split('\n').filter(Boolean).forEach((each) => seen.add(each)));
    return () => {
      if (child.exitCode === null && child.signalCode === null) process.kill(-child.pid!, 'SIGKILL');
      return seen.size - 1;
    };
  }
  log(part: string): string {
    const file = join(this.profile, 'mawsd', part, 'host.log');
    return existsSync(file) ? readFileSync(file, 'utf8').slice(-2_000) : 'no log';
  }
  free(): number {
    return Number(execFileSync('df', ['--output=avail', '-B1', this.home], { encoding: 'utf8' }).split('\n')[1]);
  }
  /** All but that many bytes of its disk are taken; called: given back. */
  fill(leave: number): () => void {
    const file = join(this.home, 'ballast');
    execFileSync('fallocate', ['-l', String(this.free() - leave), file]);
    return () => rmSync(file);
  }
  /** An installer that came over SSH stands still, as on a slow machine, until it is called. */
  async slow(): Promise<() => void> {
    let held: number[] = [];
    await expect.poll(() => (held = this.installers()).length, { timeout: 60_000, intervals: [10], message: 'the installer runs there' }).toBeGreaterThan(0);
    held.forEach((pid) => process.kill(pid, 'SIGSTOP'));
    return () => held.forEach((pid) => { try { process.kill(pid, 'SIGCONT'); } catch { /* gone */ } });
  }
  /** The processes of an installer that came over SSH. */
  installers(): number[] {
    const own = (pid: number) => { try { return readlinkSync(`/proc/${pid}/exe`).startsWith(join(this.mawsd, 'upload')); } catch { return false; } }; // not the shell that waits for it
    return processesNaming(join(this.mawsd, 'upload')).map(({ pid }) => pid).filter(own);
  }

  async stop(): Promise<void> {
    this.#sshd?.kill();
    if (this.#cgroup !== '') writeFileSync(join(this.#cgroup, 'cgroup.kill'), '1');
    for (const { pid } of processesNaming(`${this.at}/`)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
    await expect.poll(() => this.#manager === null || !isAlive(this.#manager.pid!) || this.#manager.signalCode !== null, { timeout: 20_000 }).toBe(true);
  }

  /** The machine as the scene's B: `build` installed, its service up and asked over its own socket. */
  async daemon(build: Build, more: Record<string, string>): Promise<ProfileDaemon> {
    try {
      return await this.#installDaemon(build, more);
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  async #installDaemon(build: Build, more: Record<string, string>): Promise<ProfileDaemon> {
    const given = { ...more, HOME: this.home };
    await this.start({ MAWS_E2E: '1', MAWS_SHEET_PAGE: '0', ...given });
    this.install(build);
    const paths = daemonPaths(this.profile);
    const log = join(paths.dir, 'mawsd.log');
    let welcome: ProfileDaemon['welcome'] | null = null;
    const request = async <T>(name: string, input?: unknown, timeoutMs = 30_000): Promise<T> => {
      const reached = await reachMachine(paths, { build: 'e2e-machine-update' });
      if (!reached.ok) throw new Error(`${name}: ${reached.why}`);
      welcome = reached.link.welcome;
      const answer = await reached.link.request(name, input, timeoutMs).finally(() => reached.link.close());
      if (!answer.ok) throw new Error(`${name}: ${answer.error.code}: ${answer.error.message}`);
      return answer.value as T;
    };
    const said = () => (existsSync(log) ? readFileSync(log, 'utf8') : `none; its system: ${readFileSync(join(this.at, 'system.log'), 'utf8').slice(-4_000)}`);
    await expect.poll(() => request('session.list', {}).then(() => 'answers', (error: Error) => error.message), { timeout: 60_000, message: `its mawsd answers\n${said()}` }).toBe('answers');
    const pid = () => this.pid;
    return {
      get welcome() { return welcome!; },
      userData: this.profile, claudeConfigDir: join(this.home, '.claude'), sminosHome: join(this.home, '.claude', 'sminos'),
      get pid() { return pid(); },
      readyAt: Date.now(),
      request,
      log: said,
      cli: (args, input = '') =>
        new Promise((done) => {
          const child = spawn(join(this.profile, 'mawsd', 'bin', 'mawsd'), args, { env: { ...this.#env, ...given }, stdio: 'pipe' });
          let [stdout, stderr] = ['', ''];
          child.stdout.on('data', (chunk: Buffer) => void (stdout += chunk.toString()));
          child.stderr.on('data', (chunk: Buffer) => void (stderr += chunk.toString()));
          child.once('close', (status) => done({ status, stdout, stderr }));
          child.stdin.end(input);
        }),
      restart: () => Promise.reject(new Error('its service manager restarts it')),
      stop: async () => (await this.stop(), { exitedAt: Date.now(), code: 0 }),
    };
  }
  /** For ./machine-restart.ts's Stage. `without`: what its MAWS doesn't say it can. */
  installed(build: Build, without: readonly string[] = []): { home: string; start(hubPort: number): Elsewhere } {
    return { home: this.home, start: (hubPort) => ({ hubPort, address: TAILNET, port: 47830, start: (given) => this.daemon(build, { ...given, ...(without.length > 0 && { MAWS_E2E_ENDPOINT_WITHOUT: without.join() }) }) }) };
  }
  /** What is started there from now on says all it can. */
  speaks(): void {
    this.ctl('set-environment', 'MAWS_E2E_ENDPOINT_WITHOUT='); // its manager was started with it, which it can't be made to forget
  }
  get shellEnv(): Record<string, string> { return { ...this.#env }; }
  /** A line somebody runs in a shell there. */
  async types(line: string): Promise<{ code: number | null; said: string }> {
    const child = spawn('/bin/bash', ['-c', line], { env: this.#env, cwd: this.home, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let said = '';
    for (const out of [child.stdout, child.stderr]) out.on('data', (chunk: Buffer) => void (said += chunk.toString()));
    return new Promise((done) => child.once('close', (code) => done({ code, said })));
  }
}

/** This Mac's memory that the machine is the one at `HOST`, as adding it over SSH leaves it; null: it isn't linked. */
export function link(userData: string, scene: RemoteScene, platform: 'linux' | 'darwin' = 'linux'): void {
  writeFileSync(join(userData, 'ssh-machines.json'), JSON.stringify({ version: 1, machines: [{ ref: scene.b.ref, host: { alias: HOST }, platform, arch: 'x64', mawsd: null }] }));
}
export const appRoot = (): string => realpathSync(join(STAGE, 'newer'));
export const appEnv = (): Record<string, string> => ({ NODE_EXTRA_CA_CERTS: ssh('ca.pem') });

// ---- the window -------------------------------------------------------------------------------------------------------

export const running = (page: Page) => shown(page).locator('[data-machine-run]');
export const told = (page: Page) => shown(page).locator('[data-machine-upkeep]');
export const newer = (page: Page) => shown(page).locator('[data-machine-newer]');
/** Every text the machine's row and its page's head show from now on, each once, in order; called: those so far. */
export async function words(page: Page): Promise<() => Promise<{ row: string[]; head: string[] }>> {
  await page.evaluate(() => {
    const heard = { row: [] as string[], head: [] as string[] };
    (window as unknown as { __heard: typeof heard }).__heard = heard;
    const read = () => {
      for (const [to, at] of [[heard.row, '[data-machine-row]'], [heard.head, '[data-machine-page] h2']] as const) {
        const text = document.querySelector(at)?.textContent ?? '';
        if (text !== '' && to.at(-1) !== text) to.push(text);
      }
    };
    read();
    new MutationObserver(read).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  return () => page.evaluate(() => (window as unknown as { __heard: { row: string[]; head: string[] } }).__heard);
}
export { sleep };
