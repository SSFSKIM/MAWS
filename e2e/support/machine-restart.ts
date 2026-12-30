// The stage of e2e/machine-restart.spec.ts (RW11 H5): the app (A) and a machine it reaches (B, a real `mawsd` with its real
// engine host, terminal service and session hosts), and what is read there past the page: which processes run, and what the
// conversations hold. A way from A to B can also be made deaf: what A sends arrives, and nothing comes back.
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statfsSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { daemonPaths } from '@shared/daemon/files';
import { PEER_CAPABILITIES, SOCKET_PROTOCOL } from '@shared/host/socket-protocol';
import { WIRE_MINOR } from '@shared/ipc/wire';
import type { EngineSessionStatus } from '../../src/shared/engine/status';
import type { MachineState } from '../../src/shared/ipc/schema/machines';
import type { Pressed } from '../../src/shared/machine/press';
import { addressOf } from '../../src/shared/machine/address';
import { currentBuildIdOf, isSameProcess, procStartOf, readLock } from '../../src/engine-host/supervisor-files';
import { pipeTo, type LoopbackPipe } from '../../test/support/loopback-pipe';
import { appReplay } from '../../test/support/rw/app';
import { appHost } from '../../test/support/rw/app-host';
import { invoke, value } from './c7-replay';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './launch';
import { endProfileProcesses, isAlive } from './processes';
import { freePort, startRemoteScene, type Elsewhere, type RemoteScene } from './remote-scene';
import { showView, sidebarOf } from './sidebar';

export const NAME = 'studio';
export const FOLDER = 'atlas';

/** Whether what B says is kept from A for now. */
interface Ear { deaf: boolean }
async function eared(target: string, ear: Ear): Promise<LoopbackPipe> {
  // The installed machine listens on the namespace's tailnet address, not its loopback.
  const { hostname, port } = new URL(target);
  const server = createServer((from) => {
    const to = connect(Number(port), hostname);
    from.on('data', (chunk) => void to.write(chunk));
    to.on('data', (chunk) => void (ear.deaf || from.write(chunk)));
    for (const [a, b] of [[from, to], [to, from]] as const) {
      a.on('error', () => b.destroy());
      a.on('close', () => b.destroy());
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const pipe = await pipeTo(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  return { ...pipe, close: async () => { await pipe.close(); server.close(); } };
}

export interface Chat {
  title: string; id: string; engine: string; address: string;
  /** The processes it runs in: its session host's and its engine's. */
  pids: { host: number; engine: number };
}
export interface StageOptions {
  direct?: boolean;
  /** The checkout whose build B runs; this one's when absent. */
  buildRoot?: string;
  /** The checkout whose app A is. */
  appRoot?: string;
  /** Where B's profile is made; a folder of a small filesystem. */
  under?: string;
  second?: boolean;
  /** B is installed as a service of a system of its own (./machine-update.ts): its home, and how it is started for the hub at that port. */
  installed?: { home: string; start(hubPort: number): Elsewhere };
  /** What A is started with besides, and what its profile holds before it first is. */
  a?: { env?: Record<string, string>; prepare?(userData: string, scene: RemoteScene): void };
}
type Lock = { pid: number; procStart: string; buildId: string };

export class Stage {
  scene!: RemoteScene;
  a!: MawsLaunch;
  /** The same person's other device. */
  c: MawsLaunch | null = null;
  home!: string;
  folder!: string;
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-restart-')));
  readonly ear: Ear = { deaf: false };
  /** Each engine host seen there, in order. */
  readonly chatsParts: number[] = [];
  readonly #undo: (() => Promise<unknown> | void)[] = [() => rmSync(this.root, { recursive: true, force: true })];
  readonly #children = new Map<MawsLaunch, ReturnType<MawsLaunch['app']['process']>>();
  #projectId = '';

  private constructor(readonly options: StageOptions) {}

  static async start(options: StageOptions = {}): Promise<Stage> {
    const s = new Stage(options);
    try {
      await s.#start();
      return s;
    } catch (error) {
      await s.stop();
      throw error;
    }
  }

  async #start(): Promise<void> {
    const { direct = false, buildRoot, under = '/tmp', second, installed } = this.options;
    this.home = installed?.home ?? realpathSync(mkdtempSync('/tmp/mrh-'));
    if (installed === undefined) this.#undo.push(() => rmSync(this.home, { recursive: true, force: true }));
    this.folder = join(this.home, 'code', FOLDER);
    mkdirSync(this.folder, { recursive: true });
    writeFileSync(join(this.folder, 'README.md'), 'Atlas\n');
    writeFileSync(join(this.folder, '.smns'), JSON.stringify({ project: FOLDER, name: FOLDER }));
    const engine = appReplay(this.root); // an engine that answers any words, each launch a process
    const bin = join(this.home, '.local', 'bin', 'claude');
    mkdirSync(dirname(bin), { recursive: true });
    writeFileSync(bin, `#!/bin/sh\ncase "$1" in --version) echo '2.1.358 (Claude Code)';; auth) echo '{"loggedIn": true}';; *) exec '${engine}' "$@";; esac\n`, { mode: 0o755 });
    for (const name of ['a', 'c']) mkdirSync(join(this.root, name));
    const trusted = (config: string) => writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [this.folder]: { hasTrustDialogAccepted: true } } }));
    if (installed !== undefined) {
      mkdirSync(join(this.home, '.claude'));
      trusted(join(this.home, '.claude'));
    }
    this.scene = await startRemoteScene({
      scratch: join(this.root, 'scene'), aUserData: join(this.root, 'a'), ...(second && { secondUserData: join(this.root, 'c') }),
      route: { direct, pipe: (way, target) => (way === (direct ? 'direct' : 'relay') ? eared(target, this.ear) : pipeTo(target)) },
      b: {
        root: under, name: NAME, ...(buildRoot !== undefined && { buildRoot }),
        env: { HOME: this.home, MAWS_E2E_ENGINE_BIN: bin, DISABLE_AUTOUPDATER: '1', MAWS_MACHINE_ROLE: 'laptop', MAWS_E2E_ATTENTION_GRACE_MS: '0' },
        prepare: ({ claudeConfigDir }) => trusted(claudeConfigDir),
      },
      ...(installed !== undefined && { elsewhere: installed.start(await freePort()) }),
    });
    this.#undo.push(() => this.scene.stop());
    const { b } = this;
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' }, supervisor: { idleExitMinutes: null } } });
    await b.request('host.configure', { idleExitMs: null });
    this.#projectId = (await b.request<{ id: string }>('session.projects.add', { directory: this.folder })).id;
    const watching = setInterval(() => {
      const pid = this.chatsPart()?.pid;
      if (pid !== undefined && !this.chatsParts.includes(pid)) this.chatsParts.push(pid);
    }, 25);
    this.#undo.push(() => clearInterval(watching));
    this.options.a?.prepare?.(join(this.root, 'a'), this.scene);
    await this.launch();
    if (second) {
      this.c = await this.#app('c');
      // each in sight: a window that another covers draws no frames, and takes no press before its next one
      for (const [app, at] of [[this.a, 0], [this.c, 400]] as const) await app.app.evaluate(({ BrowserWindow }, to) => BrowserWindow.getAllWindows().forEach((window) => window.setPosition(to, to)), at);
    }
  }

  get b() { return this.scene.b; }
  get page(): Page { return this.a.page; }
  get ways() { return this.options.direct ? [this.scene.aDirect!, this.scene.aHub] : [this.scene.aHub]; } // one gone, the link takes the other
  cut(): void { this.ways.forEach((way) => way.cut()); }
  restore(): void {
    this.ear.deaf = false;
    this.ways.forEach((way) => way.restore());
  }

  async #app(which: 'a' | 'c'): Promise<MawsLaunch> {
    const app = await launchMaws({
      ...(this.options.appRoot !== undefined && { root: this.options.appRoot }), userData: join(this.root, which),
      env: { MAWS_DEV_ORG: this.scene.devOrgDir(this.options.direct === true, which === 'a' ? 'first' : 'second'), MAWS_MACHINE_NAME: which.toUpperCase(), MAWS_E2E_STEP_UP: 'accept', ...this.options.a?.env },
    });
    this.#children.set(app, app.app.process()); // which can't be asked for once it is gone
    this.#undo.push(() => this.#close(app));
    app.page.setDefaultTimeout(30_000); // a press that finds nothing says so, not the test's own end
    await showView(app.page, 'Projects');
    return app;
  }
  async launch(linked = true): Promise<void> {
    this.a = await this.#app('a');
    if (linked) await this.linkIs('up');
  }
  /** The app's process gone at once, as when it crashes or the Mac goes off. */
  async killApp(): Promise<void> {
    const child = this.#children.get(this.a)!;
    const gone = new Promise<void>((done) => child.once('exit', () => done()));
    child.kill('SIGKILL');
    await gone;
    await this.#close(this.a).catch(() => undefined);
  }
  /** The app quit, as a person quits it. */
  async quit(): Promise<void> {
    await this.#close(this.a);
  }
  /** On Linux an app's close waits for the output of its own `mawsd`, which goes on without it: that one is ended once the app is gone. */
  async #close(app: MawsLaunch): Promise<void> {
    const child = this.#children.get(app)!;
    const over = () => void endProfileProcesses(app.userData);
    if (child.exitCode !== null || child.signalCode !== null) over();
    else child.once('exit', over);
    await app.cleanup();
  }
  async linkIs(state: 'up' | 'down', page = this.page): Promise<void> {
    await expect.poll(async () => ((await entry(page, this.scene))?.state === 'up' ? 'up' : 'down'), { timeout: 90_000, message: `the link to ${NAME}\n${this.b.log().slice(-3000)}` }).toBe(state);
  }

  // ---- what runs on B ------------------------------------------------------------------------------------------------

  get supervisor(): string { return join(this.b.userData, 'supervisor'); }
  get paths() { return daemonPaths(this.b.userData, dirname(this.b.userData)); }
  #lock(dir: string): Lock | null {
    const lock = readLock(dir);
    return lock !== null && isSameProcess(lock, { isAlive, procStartOf }) ? lock : null;
  }
  /** The engine host that runs there now. */
  chatsPart(): Lock | null { return this.#lock(this.supervisor); }
  terminalsPart(): Lock | null { return this.#lock(this.paths.ptyHost); }

  async status(id: string): Promise<EngineSessionStatus> { return this.b.request('session.status', { appSessionId: id }); }
  async pidsOf(id: string, engine: string): Promise<Chat['pids']> {
    const dir = join(this.b.claudeConfigDir, 'sessions');
    const found = readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as { pid: number; sessionId: string }).filter((each) => each.sessionId === engine && isAlive(each.pid));
    expect(found, `one engine runs ${id}`).toHaveLength(1);
    const host = (await this.status(id)).holder?.pid;
    if (host === undefined) throw new Error(`${id} runs under no session host`);
    return { host, engine: found[0]!.pid };
  }
  /** A chat that runs there, listed to the person unless `unseen`. */
  async chat(title: string, unseen = false): Promise<Chat> {
    const { b } = this;
    const { appSessionId: id } = await b.request<{ appSessionId: string }>('session.create', { projectId: this.#projectId, location: null });
    await b.request('session.intent.patch', { appSessionId: id, patch: { gateway: 'direct' } });
    await appHost(this.root, b.claudeConfigDir).start(id);
    const started = await b.request<{ status: string }>('session.start', { appSessionId: id, message: { content: title, display: title }, options: {} });
    if (started.status === 'needs_trust') throw new Error('the folder isn’t trusted');
    await this.atRest(id);
    const engine = (await this.status(id)).engineSessionId!;
    if (!unseen) await this.scene.sminos.list({ app: id, engine, project: FOLDER, cwd: this.folder, owners: [this.scene.member], title });
    return { title, id, engine, address: addressOf(b.ref, id), pids: await this.pidsOf(id, engine) };
  }
  async atRest(id: string): Promise<void> {
    await expect.poll(async () => { const now = await this.status(id).catch(() => null); return now !== null && now.engineSessionId !== null && now.process === 'ready' && now.turn === null; }, { timeout: 60_000, message: `${id} is at rest\n${this.b.log().slice(-3000)}` }).toBe(true);
  }
  /** Each chat runs in the processes it ran in. */
  async sameProcesses(chats: readonly Chat[]): Promise<void> {
    for (const chat of chats) expect(await this.pidsOf(chat.id, chat.engine), `“${chat.title}” in its own processes`).toEqual(chat.pids);
  }
  /** The conversation on B's disk: each message of a person's with whether it was answered. */
  said(chat: Chat): { text: string; answered: boolean }[] {
    const projects = join(this.b.claudeConfigDir, 'projects');
    const file = readdirSync(projects).map((slug) => join(projects, slug, `${chat.engine}.jsonl`)).find(existsSync);
    if (file === undefined) throw new Error(`no conversation of ${chat.title}`);
    const rows = readFileSync(file, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line) as { type: string; message?: { content?: unknown } });
    return rows.flatMap((row, at) => (row.type === 'user' && typeof row.message?.content === 'string' ? [{ text: row.message.content, answered: rows[at + 1]?.type === 'assistant' }] : []));
  }
  took(chat: Chat, text: string): number { return this.said(chat).filter((each) => each.text.trim() === text && each.answered).length; }
  /** An exchange asked for on B itself, and answered. */
  async onB(chat: Chat, text: string): Promise<void> {
    const sent = await this.b.request<{ disposition: string }>('session.send', { appSessionId: chat.id, content: text });
    expect(sent.disposition).toBe('sent');
    await expect.poll(() => this.took(chat, text), { timeout: 30_000, message: `“${chat.title}” answers on ${NAME}` }).toBe(1);
  }

  /** The chats' part killed until its MAWS gives it up. */
  async stopChats(page = this.page): Promise<void> {
    await expect.poll(async () => {
      void this.b.request('engine.sessions').catch(() => null); // something needs it
      const pid = this.chatsPart()?.pid;
      if (pid !== undefined) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
      return row(page).textContent();
    }, { timeout: 90_000, intervals: [1_500] }).toContain('chats have stopped');
    expect(this.chatsPart(), 'none runs').toBeNull();
    this.chatsParts.length = 0;
  }
  /** Its ledger can't be written, or can again. */
  ledger(writable: boolean): void { chmodSync(join(this.supervisor, 'ops.jsonl'), writable ? 0o600 : 0o400); }
  /** Whether that part itself has said that its ledger is closed. */
  ledgerClosed(): boolean { return /ops\.jsonl is closed/.test(readFileSync(join(this.supervisor, 'host.log'), 'utf8')); }
  /** The part says that it can't write, which it learns from the next thing asked of it from here. The ledger can be written afterwards. */
  async closeLedger(chat: Chat, again = true): Promise<void> {
    const text = `lost ${Date.now()}`;
    this.ledger(false);
    await write(this.page, chat, text);
    await openPage(this.page);
    await expect(row(this.page)).toContainText('chats need a restart', { timeout: 60_000 });
    expect(this.said(chat).some((each) => each.text === text), 'it took nothing').toBe(false);
    if (again) this.ledger(true);
    this.chatsParts.length = 0;
    this.chatsParts.push(this.chatsPart()!.pid);
  }
  /** One of MAWS's tools at work in the chat until the answer is called. An app is attached on B meanwhile, whose windows don't answer. */
  async tool(chat: Chat): Promise<() => Promise<void>> {
    const file = join(this.root, `${chat.engine}.tool`);
    const leave = await attachApp(this.paths);
    writeFileSync(file, '');
    const sent = await this.b.request<{ disposition: string }>('session.send', { appSessionId: chat.id, content: 'rw tool' });
    expect(sent.disposition).toBe('sent');
    await expect.poll(async () => (await this.b.request<{ holder?: { inFlight?: number } }>('host.supervisorStatus')).holder?.inFlight ?? 0, { timeout: 20_000, message: 'a tool is at work' }).toBeGreaterThan(0);
    this.#undo.push(leave);
    return async () => {
      rmSync(file);
      await expect.poll(() => this.took(chat, 'rw tool'), { timeout: 40_000, message: 'the tool ended' }).toBeGreaterThan(0);
      leave();
    };
  }

  /** What the restarts of `machine.restart` that arrived there are, by its endpoint's own ledger. */
  arrived(): number {
    const file = join(this.paths.endpoint, 'ops.jsonl');
    return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter((line) => line.includes('"machine.restart"')).length : 0;
  }

  async stop(): Promise<void> {
    for (const step of this.#undo.splice(0).reverse()) await Promise.resolve().then(step).catch((error: unknown) => console.log(`[machine-restart] cleaning up: ${String(error)}`));
  }
}

/** An app's two connections to `mawsd`, ready for what is asked of its windows, and no windows. */
async function attachApp(paths: ReturnType<typeof daemonPaths>): Promise<() => void> {
  const token = readFileSync(join(paths.dir, 'mawsd.token'), 'utf8').trim();
  const open = (path: string) =>
    new Promise<Socket>((resolve, reject) => {
      const socket = connect(path);
      let first = '';
      const read = (chunk: Buffer) => {
        first += chunk.toString('utf8');
        if (!first.includes('\n')) return;
        socket.off('data', read);
        socket.resume();
        const answer = JSON.parse(first.slice(0, first.indexOf('\n'))) as { t: string };
        if (answer.t !== 'welcome') return reject(new Error(`the attached app was refused: ${JSON.stringify(answer)}`));
        socket.write(`${JSON.stringify({ t: 'ready' })}\n`);
        resolve(socket);
      };
      socket.on('error', reject);
      socket.on('data', read);
      socket.write(`${JSON.stringify({ t: 'hello', protocol: SOCKET_PROTOCOL, token, minor: WIRE_MINOR, build: 'e2e-attached', capabilities: PEER_CAPABILITIES.app, appPid: process.pid })}\n`);
    });
  const sockets = [await open(paths.sockets['engine-host']), await open(paths.sockets.machine)];
  return () => sockets.forEach((socket) => socket.destroy());
}

/** This checkout's build with another terminal service in it, and what puts this build's own in its place. */
export function olderBuild(under: string): { root: string; id: string; update(): void } {
  const root = join(under, 'older');
  mkdirSync(root);
  cpSync(join(REPO_ROOT, 'out'), join(root, 'out'), { recursive: true });
  for (const name of readdirSync(REPO_ROOT)) if (!['out', 'test-results', '.git'].includes(name)) symlinkSync(join(REPO_ROOT, name), join(root, name)); // its native programs among them
  const main = join(root, 'out', 'main');
  // the two hosts are the build's own bundles, named by their contents; the terminals' is the smaller by far, and the
  // journey holds it against the build that the service which started says it is
  const [host] = readdirSync(main).filter((name) => /^index-.*\.js$/.test(name)).sort((x, y) => statSync(join(main, x)).size - statSync(join(main, y)).size);
  if (host === undefined) throw new Error(`no hosts in ${main}`);
  const own = readFileSync(join(main, host));
  writeFileSync(join(main, host), Buffer.concat([own, Buffer.from('\n// an older one\n')]));
  return { root, id: currentBuildIdOf(join(main, host))!, update: () => writeFileSync(join(main, host), own) };
}

/** What a disk has left, and a file that takes all but `leave` bytes of it. */
export const roomIn = (dir: string): number => { const { bavail, bsize } = statfsSync(dir); return bavail * bsize; };
export function fill(dir: string, leave: number): () => void {
  const file = join(dir, 'ballast');
  writeFileSync(file, Buffer.alloc(Math.max(0, roomIn(dir) - leave)));
  return () => rmSync(file);
}

// ---- the window -------------------------------------------------------------------------------------------------------

export const entry = async (page: Page, scene: RemoteScene): Promise<MachineState | undefined> => value(await invoke(page, 'machines.list', undefined)).machines.find((m) => m.ref === scene.b.ref);
export const pressed = async (s: Stage, page = s.page): Promise<Pressed[]> => (await entry(page, s.scene))?.pressed ?? [];
export const row = (page: Page) => sidebarOf(page).locator('[data-machine-row]');
export const shown = (page: Page) => page.locator('[data-machine-page]').filter({ visible: true });
export const head = (page: Page) => shown(page).getByRole('heading', { level: 2 });
export const said = (page: Page) => shown(page).locator('[data-machine-said]');
export const part = (page: Page, name: string) => shown(page).locator(`[data-machine-part="${name}"]`);
export const acts = (page: Page) => shown(page).locator('[data-machine-acts]');
export const question = (page: Page) => page.getByRole('dialog');
export async function openPage(page: Page): Promise<void> {
  await row(page).click();
  await expect(head(page)).toBeVisible();
}
export async function openChat(page: Page, chat: Chat): Promise<void> {
  const box = sidebarOf(page).getByRole('searchbox', { name: 'Search projects and sessions', exact: true });
  await box.fill(chat.title);
  await sidebarOf(page).locator(`[role="treeitem"][data-menu="session:${chat.address}"]`).first().click({ timeout: 60_000 });
  await box.fill('');
  await expect(page.locator(`[data-composer="${chat.address}"]`).filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 });
}
/** A message written here to a chat there. */
export async function write(page: Page, chat: Chat, text: string): Promise<void> {
  await openChat(page, chat);
  const message = page.locator('[data-region="main"]').getByRole('textbox', { name: 'Message', exact: true }).filter({ visible: true });
  await message.click();
  await page.keyboard.press('ControlOrMeta+a'); // a message that was refused may be back in the box
  await page.keyboard.press('Delete');
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await expect(message, 'the message left the box').not.toContainText(text);
}
let texts = 0;
/** A message written here to a chat there, answered once, and drawn. */
export async function exchange(s: Stage, chat: Chat, page = s.page): Promise<void> {
  const text = `Go on ${++texts}`;
  await write(page, chat, text);
  await expect.poll(() => s.took(chat, text), { timeout: 60_000, message: `“${chat.title}” answers\n${s.b.log().slice(-3000)}` }).toBe(1).catch(async (error: unknown) => {
    await page.screenshot({ path: test.info().outputPath('no-answer.png') });
    throw new Error(`${String(error)}\nthe chat: ${await page.locator('[data-region="main"]').innerText()}\nmain: ${readFileSync(join(s.root, page === s.page ? 'a' : 'c', 'logs', 'main.log'), 'utf8').slice(-5_000)}`);
  });
  if ((await row(page).count()) > 0) await openPage(page);
}

export const PICTURES = process.env.MAWS_MACHINE_RESTART_PICTURES;
export async function picture(page: Page, name: string): Promise<void> {
  if (PICTURES !== undefined) mkdirSync(PICTURES, { recursive: true });
  for (const theme of ['light', 'dark'] as const) {
    value(await invoke(page, 'settings.set', { theme }));
    await page.waitForTimeout(250);
    const path = PICTURES === undefined ? undefined : join(PICTURES, `${name}-${theme}.png`);
    await test.info().attach(`${name}-${theme}`, { body: await page.screenshot({ animations: 'disabled', path }), contentType: 'image/png' });
  }
}
