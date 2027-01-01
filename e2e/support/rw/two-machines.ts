// RW8's stage: the app (A), a machine without an app (B) with sessions of both kinds, a second device of the same person
// (C), and a machine enrolled and never heard from. Terminal sessions come from the real sminos daemon and bridge with a
// stand-in for the terminal; app sessions from the real engine host with a stand-in engine. A reaches B through the
// shaped pipe alone, so a cut is the network's. What B's sessions hold is read from B's own files.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { expect, type Page } from '@playwright/test';
import { appTrace } from '../../../test/support/rw/app';
import { prepareApp } from '../../../test/support/rw/app-host';
import { record } from '../../../test/support/rw/observation';
import { NativeRoute } from '../../../test/support/rw/route';
import type { Producer } from '../../../test/support/rw/x2';
import { launchMaws, quitForRestart, type MawsLaunch } from '../launch';
import { linkOf } from '../remote-latency-page';
import { q, type Ground } from '../remote-folder';
import { startRemoteScene, type Elsewhere, type RemoteScene } from '../remote-scene';
import { showView } from '../sidebar';
import { create, sessionRow, state } from './app-session';
import { enrollSilent, silentName } from './machine-silent';
import type { Native } from './native';
import { scratchHome, type sources } from './source';
import { target } from './terminal';

export type Lane = 'app' | 'terminal';
export interface Session { lane: Lane; id: string; engine: string; address: string; ordinal: number; size: number }
export interface Setting {
  name: string;
  path: 'macos/direct/quick' | 'macos/relay/quick' | 'macos/direct/impaired' | 'macos/relay/impaired';
  clientEnv?: Record<string, string>;
  independentSecond?: boolean;
  signedIn?: boolean;
  // A second shaped way to B and a production org session that can sign out after moving between them.
  busy?: { other: NativeRoute; second: NativeRoute; far?: { ground: Ground; elsewhere: Elsewhere; env: Record<string, string>; appHost: Native['appHost'] } };
  hostArgs?: string[];
  hostEnv?: Record<string, string>;
  releaseCli?: string;
  oldClient?: boolean;
  oldMachine?: boolean; // B runs the build at RW_OLD_ROOT
  load?: number; // this many busy processes beside everything
}

const APP_FILE = (scratch: string, engine: string, name: string) => join(scratch, `${engine}.${name}`);

export class TwoMachines {
  scene!: RemoteScene;
  producer!: Producer;
  route!: NativeRoute;
  a!: MawsLaunch;
  #second: MawsLaunch | null = null;
  #secondPipe?: { close(): Promise<void> };
  readonly #ended: MawsLaunch[] = [];
  readonly #hogs: ChildProcess[] = [];
  readonly #clientHome: string;
  readonly #apps: Session[] = [];
  readonly silentName = silentName;

  private constructor(readonly scratch: string, readonly setting: Setting, private readonly input: ReturnType<typeof sources>) {
    this.#clientHome = join(scratch, 'client');
  }

  static async start(scratch: string, setting: Setting, input: ReturnType<typeof sources>): Promise<TwoMachines> {
    const made = new TwoMachines(scratch, setting, input);
    try {
      await made.#start();
      return made;
    } catch (error) {
      await made.stop().catch(() => undefined);
      throw error;
    }
  }

  async #start(): Promise<void> {
    const { scratch, setting, input } = this;
    if (setting.oldMachine && !input.oldRoot) throw new Error('name the older build: RW_OLD_ROOT and RW_OLD_PIN');
    for (const name of ['p', 'second']) mkdirSync(join(scratch, name));
    this.route = new NativeRoute(setting.path);
    const { busy } = setting;
    const far = busy?.far;
    const first = this.route;
    const route = busy ? {
      direct: true,
      pipe: (way: 'direct' | 'relay', target: string) => (way === (first.direct ? 'direct' : 'relay') ? first : busy.other).pipe(way, target),
    } : first;
    this.scene = await startRemoteScene({
      scratch: join(scratch, 'scene'), aUserData: join(scratch, 'p'), secondUserData: join(scratch, 'second'),
      route, silent: enrollSilent, attach: input.attach, ...(far && { elsewhere: far.elsewhere }),
      ...(setting.independentSecond && { independentSecond: true }), ...(setting.signedIn && { signedIn: true }),
      b: { root: '/tmp', ...(setting.hostArgs && { nodeArgs: setting.hostArgs }), buildRoot: setting.oldMachine ? input.oldRoot! : input.buildRoot, env: far?.env ?? { ...scratchHome(scratch, 'host'), ...prepareApp(scratch).env, ...(setting.releaseCli && { MAWS_SMINOS_CLI: setting.releaseCli }), ...setting.hostEnv } },
    });
    this.route.bindTarget(this.scene.b.ref);
    if (busy) {
      busy.other.bindTarget(this.scene.b.ref);
      if (!first.direct) this.scene.aDirect!.cut();
      const dir = this.scene.devOrgDir(true);
      const { device, hub } = JSON.parse(readFileSync(join(dir, 'session.json'), 'utf8'));
      await this.scene.org.signInListed(join(scratch, 'p'), device, hub.url);
    }
    if (!this.scene.producer) throw new Error('no terminal producer');
    this.producer = this.scene.producer;
    if (!far) writeFileSync(join(this.scene.b.claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [this.producer.cwd]: { hasTrustDialogAccepted: true } } }));
    // B stops no idle session: there is no sminos command here to tell of it, so the session would leave B's listings. As
    // B's own setting, since a restarted MAWS starts from that
    await this.scene.b.request('machineSettings.set', { patch: { supervisor: { idleExitMinutes: null } } });
    await this.scene.b.request('host.configure', { idleExitMs: null });
    for (let i = 0; i < (setting.load ?? 0); i += 1) this.#hogs.push(spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore' }));
  }

  get b() { return this.scene.b; }
  get appSessions(): readonly Session[] { return this.#apps; }
  get secondPage() { return this.#second?.page; }
  get page(): Page { return this.a.page; }

  /** What the older helpers of this directory take for a scene. */
  get native(): Native {
    const app = () => this.a;
    return {
      cell: { scene: { id: 'B/send' } }, ordinal: 0, barrier: '', scratch: this.scratch, cwd: this.producer.cwd, project: this.producer.project,
      scene: this.scene, route: this.route, producer: this.producer, host: this.scene.b, appHost: this.setting.busy?.far?.appHost, get app() { return app(); },
    } as unknown as Native;
  }

  async launch(which: 'first' | 'second' = 'first', hostReady = true): Promise<MawsLaunch> {
    const second = which === 'second';
    const devOrg = this.scene.devOrgDir(this.route.direct, which);
    if (second && this.setting.busy) {
      // Don't let C bypass either shaper through its independent hub, or
      // switch along with A when we cut A's own direct path.
      const route = this.setting.busy.second;
      route.bindTarget(this.b.ref);
      const path = join(devOrg, 'session.json');
      const file = JSON.parse(readFileSync(path, 'utf8'));
      const pipe = await route.pipe(route.direct ? 'direct' : 'relay',
        route.direct ? 'http://127.0.0.1:' + this.b.directPort : this.scene.org.url);
      this.#secondPipe = pipe;
      if (route.direct) file.directMap[Object.keys(file.directMap)[0]!] = pipe.url.replace(/^http:/, 'ws:');
      else file.hub.url = pipe.url;
      writeFileSync(path, JSON.stringify(file));
    }
    const launch = await launchMaws({
      root: this.setting.oldClient ? this.input.oldRoot! : this.input.buildRoot, userData: join(this.scratch, second ? 'second' : 'p'), keepConfigHome: true, privateEvidence: true, hostReady,
      requireFirst: join(__dirname, '../../../test/support/rw', this.setting.busy ? 'busy-wire.cjs' : this.setting.signedIn ? 'local-wire.cjs' : 'watch-main.cjs'),
      env: {
        ...scratchHome(this.scratch, second ? 'responder' : 'client'), MAWS_DEV_ORG: devOrg,
        // isolated() scrubs MAWS_* except QUIET. The busy Mac is disposable,
        // too: a transparent window there need not present frames.
        ...((process.platform === 'linux' || (this.setting.busy?.far && process.env.RUNNER_ENVIRONMENT === 'github-hosted')) && { MAWS_E2E_FOREGROUND: '1' }),
        ...(second && this.setting.independentSecond && { MAWS_E2E_STEP_UP: 'accept' }),
        ...(this.setting.signedIn && !second && { MAWS_DEV_ORG: '', MAWS_E2E_REMOTE_CARRIER: 'relay', MAWS_DEV_STANDIN_USER: this.scene.org.admin.email }),
        ...(this.setting.busy && { MAWS_E2E_STEP_UP: 'accept', RW_BUSY_MAP: this.scene.devOrgDir(true),
          ...(!second && { MAWS_DEV_ORG: '', MAWS_DEV_STANDIN_USER: this.scene.org.admin.email }) }),
        ...(!second && this.setting.clientEnv), MAWS_MACHINE_NAME: second ? 'C' : 'A',
      },
    });
    launch.page.setDefaultTimeout(60_000);
    this.#ended.push(launch);
    if (second) this.#second = launch;
    else this.a = launch;
    return launch;
  }
  async second(): Promise<MawsLaunch> {
    if (this.#second === null) {
      await this.launch('second');
      await this.linkUp(this.#second!);
    }
    return this.#second!;
  }
  /** The window closed as a person closes the app, or the process killed. */
  async endApp(how: 'quit' | 'kill'): Promise<void> {
    const { app } = this.a;
    if (how === 'quit') return quitForRestart(app);
    const child = app.process();
    const gone = new Promise<void>((done) => child.once('exit', () => done()));
    child.kill('SIGKILL');
    await gone;
  }
  async linkUp(launch = this.a, ms = 60_000): Promise<void> {
    await expect.poll(async () => (await linkOf(launch.page, this.scene.b.ref))?.state ?? null, { timeout: ms, message: 'the link to B is up' }).toBe('up');
  }

  // ---- sessions ---------------------------------------------------------------------------------------------------

  /** An app session of B's with `times` × 32 rows of work, at rest and listed. */
  async appSession(ordinal: number, times = 1): Promise<Session> {
    const made = await create(this.native, 32, ordinal);
    const s: Session = { lane: 'app', id: made.id, engine: made.engine, address: made.address, ordinal, size: 32 * times };
    for (let i = 1; i < times; i += 1) await this.onB(s, `rw seed ${ordinal} 32 ${i * 32}`);
    this.#apps.push(s);
    return s;
  }
  /** A terminal session of B's, listed. Its stand-in takes one text, `words(session)`. */
  async terminal(ordinal: number): Promise<Session> {
    const t = await this.producer.terminal(ordinal, 'small');
    const s = await target(this.native, t, 32);
    return { lane: 'terminal', id: s.id, engine: s.engine, address: s.address, ordinal, size: 32 };
  }
  /** What a person can write to it. An app session takes any words; a terminal's stand-in only its own. */
  words(s: Session, text: string): string {
    return s.lane === 'terminal' ? record(s.ordinal, 0).trim() : text;
  }
  lastRow(s: Session): string { return record(s.ordinal, s.size - 1).trim(); }

  /** A turn on B that nobody on A asked for, over. */
  async onB(s: Session, text: string): Promise<void> {
    await this.atRest(s);
    const had = this.entered(s, text);
    const sent = await this.b.request<{ disposition: string }>('session.send', { appSessionId: s.id, content: text });
    // on a slow machine the engine can still be at the turn before: then it takes this one next
    if (sent.disposition === 'queued') await expect.poll(() => this.entered(s, text), { timeout: 60_000, message: 'B took its own turn' }).toBeGreaterThan(had);
    else if (sent.disposition !== 'sent') throw new Error(`B did not take its own turn: ${sent.disposition}`);
    await this.atRest(s);
  }
  async atRest(s: Session): Promise<void> {
    if (s.lane === 'terminal') return;
    await expect.poll(async () => { const now = await state(this.native, s); return now.process === 'ready' && now.turn === null; }, { timeout: 60_000, message: 'B’s turn is over' }).toBe(true);
  }
  /** After a step that broke: no turn of B's app sessions left running or asking, which every later step would meet. */
  async clear(): Promise<void> {
    for (const { id } of this.#apps) {
      if ((await state(this.native, { id })).turn !== null) await this.b.request('session.interrupt', { appSessionId: id, cancelEngineQueued: true });
    }
  }
  /** The engine answers these words as ones it was waiting for. */
  expects(s: Session, text: string): void {
    if (s.lane === 'terminal') return;
    const ground = this.setting.busy?.far?.ground;
    const file = APP_FILE(ground?.root ?? this.scratch, s.engine, 'armed');
    if (ground) {
      ground.sh(`printf %s ${q(JSON.stringify({ barrier: 'rw8', expected: text }))} > ${q(file)}.new; mv ${q(file)}.new ${q(file)}`);
      return;
    }
    writeFileSync(`${file}.new`, JSON.stringify({ barrier: 'rw8', expected: text }));
    renameSync(`${file}.new`, file);
  }
  /** Work that runs until it is stopped, begun on B. */
  async work(s: Session): Promise<void> {
    if (s.lane === 'terminal') return this.producer.stream(s.engine);
    await this.atRest(s);
    const sent = await this.b.request<{ disposition: string }>('session.send', { appSessionId: s.id, content: 'rw work 1' });
    if (sent.disposition !== 'sent') throw new Error(`B did not begin: ${sent.disposition}`);
  }
  /** A request for approval, raised on B. */
  async ask(s: Session): Promise<void> {
    if (s.lane === 'terminal') return void (await this.producer.request(s.engine));
    await this.atRest(s);
    const sent = await this.b.request<{ disposition: string }>('session.send', { appSessionId: s.id, content: `rw ask ${s.ordinal}` });
    if (sent.disposition !== 'sent') throw new Error(`B did not ask: ${sent.disposition}`);
  }

  // ---- what B's own files and services say ------------------------------------------------------------------------

  #transcript(s: Session): string {
    const projects = join(this.b.claudeConfigDir, 'projects');
    const far = this.setting.busy?.far;
    if (far) return far.ground.read(join(projects, this.producer.cwd.replace(/[^a-zA-Z0-9]/g, '-'), s.engine + '.jsonl')) ?? '';
    for (const slug of existsSync(projects) ? readdirSync(projects) : []) {
      const file = join(projects, slug, `${s.engine}.jsonl`);
      if (existsSync(file)) return readFileSync(file, 'utf8');
    }
    return '';
  }
  /** Completed scratch records only: a read may meet a write. Keep row identity, not
   * just text: the terminal producer intentionally reuses its first row on Send. */
  history(s: Session) {
    return this.#transcript(s).split('\n').slice(0, -1).map((line) => JSON.parse(line) as {
      uuid: string; type: string; message?: { id?: string; content?: unknown };
    });
  }
  /** How often these words stand in B's conversation as a person's. */
  entered(s: Session, text: string): number {
    return this.history(s).filter((row) => row.type === 'user' && row.message?.content === text).length;
  }
  /** The id written before this app hands a Send to the link. */
  pendingSend(s: Session): string {
    const path = join(this.a.userData, 'intents', 'intents.json');
    type Row = { kind: string; to: string; stands: string; attempt: { opId?: string } | null };
    const { intents } = JSON.parse(readFileSync(path, 'utf8')) as { intents: Row[] };
    const pending = intents.filter(row => row.to === s.address && row.kind === 'message' && row.stands === 'out');
    const id = pending[0]?.attempt?.opId;
    if (pending.length !== 1 || !id) throw new Error('no unique outstanding Send in the app’s book');
    return id;
  }

  #read(path: string) {
    const far = this.setting.busy?.far;
    return far ? far.ground.read(path) : existsSync(path) ? readFileSync(path, 'utf8') : null;
  }

  /** A distinct operation, even if rejected or deduplicated later, would be another press. */
  claims(s: Session): string[] {
    if (s.lane === 'terminal') {
      const path = join(this.b.sminosHome, 'daemon', 'rpcs.json');
      type Entry = { rpc: string; session: string };
      const ledger = JSON.parse(this.#read(path) ?? '{}') as Record<string, Entry>;
      return Object.entries(ledger).filter(([, e]) => e.session === s.engine && e.rpc === 'send').map(([key]) => key);
    }
    const path = join(this.b.userData, 'supervisor', 'ops.jsonl');
    type Row = { opId: string; claim?: { target: string; name: string } };
    return (this.#read(path) ?? '').split('\n').slice(0, -1)
      .map(line => JSON.parse(line) as Row).filter(row => row.claim?.target === s.id && row.claim.name === 'session.send').map(row => row.opId);
  }

  trace(s: Session): ReturnType<typeof appTrace> {
    const far = this.setting.busy?.far;
    return far ? (far.ground.read(APP_FILE(far.ground.root, s.engine, 'trace')) ?? '').split('\n').slice(0, -1).map(line => JSON.parse(line)) : appTrace(this.scratch, s.engine);
  }

  /** Interrupts and answers that reached the engine of an app session since it began. */
  reached(s: Session, kind: 'stop' | 'settled' | 'launch'): number {
    return this.trace(s).filter((event) => event.kind === kind).length;
  }
  /** X2's summary proves the path but collapses repeated marks. Count its raw
   * mod observations too, from the trace selected for this turn/request. */
  async observeAction(s: Session, action: 'stop' | 'answer') {
    if (s.lane === 'app') {
      const before = this.trace(s).length;
      return async () => {
        const events = this.trace(s).slice(before);
        if (action === 'answer') {
          expect(events.filter(e => e.kind === 'answer' || e.kind === 'misdirected').map(e => e.decision)).toEqual(['allow']);
        }
        const mark = action === 'stop' ? 'stop' : 'settled';
        return events.filter(e => e.kind === mark).length;
      };
    }
    const barrier = randomUUID().replaceAll('-', '') + ':A/' + action + ':' + this.setting.path + '#' + s.ordinal;
    const witness = await this.producer.arm(barrier, s.engine, null);
    const root = dirname(this.producer.cwd);
    const arm = JSON.parse(this.#read(join(root, 'arm-' + s.engine))!) as { trace: string; request: string };
    const effect = action === 'stop' ? 'interrupted' : 'answered';
    return async () => {
      const result = await witness.finish();
      expect(result.final.fault).toBeNull();
      expect(result.executor.result).toBe(action === 'stop' ? 'interrupted' : 'settled');
      if (action === 'answer') {
        expect((await this.#terminalOnB(s)).settled).toContainEqual(expect.objectContaining({ request: arm.request, outcome: 'allow' }));
      }
      return this.#read(join(root, arm.trace))!.split('\n').filter(line => line.split(' ')[1] === effect).length;
    };
  }

  async #terminalOnB(s: Session): Promise<{ turn: { running: boolean }; pending: unknown[]; settled: { outcome: string }[] }> {
    const { sessions } = await this.b.request<{ sessions: { appId: string; engineSessionId: string | null }[] }>('session.list', {});
    const id = sessions.find((held) => held.engineSessionId === s.engine)?.appId;
    if (id === undefined) throw new Error('B holds no record of its terminal session');
    return this.b.request('laneA.state', { appSessionId: id });
  }
  async running(s: Session): Promise<boolean> {
    return s.lane === 'terminal' ? (await this.#terminalOnB(s)).turn.running : (await state(this.native, s)).turn !== null;
  }
  async waits(s: Session): Promise<number> {
    if (s.lane === 'terminal') return (await this.#terminalOnB(s)).pending.length;
    return (await this.b.request<{ appSessionId: string; state: string }[]>('attention.list')).filter((item) => item.appSessionId === s.id && item.state === 'pending').length;
  }

  /** What this machine's and B's programs wrote of the run, all of it synthetic, for whoever looks into a step. */
  keepLogs(dir: string): void {
    const kept: [string, string][] = [['a-main.log', join(this.scratch, 'p', 'logs', 'main.log')], ['b-host.log', join(this.b.userData, 'supervisor', 'host.log')], ['b-listings.json', join(this.b.userData, 'mawsd', 'endpoint', 'listings.json')]];
    for (const name of readdirSync(this.scratch)) if (name.endsWith('.trace')) kept.push([`b-engine-${name}`, join(this.scratch, name)]);
    for (const [name, from] of kept) if (existsSync(from)) copyFileSync(from, join(dir, name));
    writeFileSync(join(dir, 'b-mawsd.log'), this.b.log());
  }

  // ---- A's window ---------------------------------------------------------------------------------------------------

  /** The session's row, found as a person finds it: by the sidebar's search. */
  row(s: Session, page = this.page) { return sessionRow(this.native, s, s.lane === 'app' ? 'B' : 'A', page); }
  /** Search rows can be relabelled and disappear as a restored tab hydrates.
   * Do not select it twice when the window has already brought it back. */
  async select(s: Session, page = this.page): Promise<void> {
    const open = page.locator(`[data-region="main"] [data-composer="${s.address}"]:visible`);
    for (let tries = 0; tries < 5; tries++) {
      if (await open.isVisible()) return;
      const row = await this.row(s, page);
      if (await open.isVisible()) return;
      try {
        await row.click({ timeout: 4_000 });
        return;
      } catch (error) {
        if (!(error instanceof Error && error.name === 'TimeoutError') || tries === 4) throw error;
      }
    }
  }
  /** The search put away and the first view back, as the sidebar stands while a person works. */
  async tidy(page = this.page): Promise<void> {
    await showView(page, 'Attention');
    await this.rest(page);
  }
  /** The pointer off the lists, which hold still under it. */
  async rest(page = this.page): Promise<void> { await page.mouse.move(700, 20); }
  /** Whether A's window ever put this session on screen: its layout keeps the last 64 shown. A reader opened without that is
   * not seen here. */
  async openInA(s: Session, page = this.page): Promise<boolean> {
    const known = await page.evaluate(async () => {
      const spaces = await window.maws.invoke('layout.get', { key: 'spaces' });
      if (!spaces.ok || spaces.value.value === null) throw new Error('A does not say which sessions it has shown');
      return JSON.stringify(spaces.value.value);
    });
    return known.includes(s.address);
  }

  async stop(): Promise<void> {
    const errors: unknown[] = [];
    const steps: (() => Promise<unknown> | void)[] = [
      () => { for (const hog of this.#hogs) hog.kill('SIGKILL'); },
      ...this.#ended.reverse().map((launch) => () => launch.cleanup()),
      () => this.#secondPipe?.close(),
      () => this.scene?.stop(),
      () => rmSync(this.#clientHome, { recursive: true, force: true }),
    ];
    for (const step of steps) try { await step(); } catch (error) { errors.push(error); }
    if (errors.length > 0) throw new AggregateError(errors, 'the stage did not come down cleanly');
  }
}
