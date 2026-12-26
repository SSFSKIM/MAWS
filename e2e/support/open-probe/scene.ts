// THROWAWAY (rw5-open-probe, never landed). The open probe's machines and sessions: this Mac's own (a private daemon and
// the app on its profile), or another machine's (remote-scene.ts, both ways to it through the shaped pipes). Sessions are
// made once and stay live and idle; the app is launched again and again over them, so each launch finds every one of
// them never opened.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { addressOf } from '../../../src/shared/machine/address';
import type { MachineRef } from '../../../src/shared/machine/ref';
import { FIXTURE_ENGINE_VERSION } from '../../../test/support/engine-pin';
import { launchMaws, REPO_ROOT, type MawsLaunch } from '../launch';
import { startProfileDaemon, type ProfileDaemon } from '../profile-daemon';
import { cleanupAll, linkOf, pings, trust } from '../remote-latency-page';
import { startRemoteScene, type RemoteScene } from '../remote-scene';
import { showProjectList, sidebarOf } from '../sidebar';
import { ShapedRoute, SHAPES } from './shaped-pipe';

const NEVER = 7 * 24 * 60 * 60_000;
const PROJECT = 'e2e-open-probe';
export type Path = 'local' | 'direct' | 'relay';
export interface Kind { name: string; bytes: number; asks: number; big: number }
// Turns are played until the launch's journal is about `bytes` long; `asks` and `big` come on top of those turns
export const KINDS = {
  small: { name: '0.3MB', bytes: 300_000, asks: 0, big: 0 },
  mid: { name: '3MB', bytes: 3_000_000, asks: 0, big: 0 },
  large: { name: '30MB', bytes: 30_000_000, asks: 0, big: 0 },
  result: { name: '3MB+2MB-result', bytes: 3_000_000, asks: 0, big: 2_000_000 },
  asks: { name: '3MB+20k-asks', bytes: 3_000_000, asks: 20_000, big: 0 },
} as const satisfies Record<string, Kind>;

export interface Session { kind: string; app: string; engine: string; address: string; marker: string; launch: string; journalBytes: number; turns: number; events: number; seededMs: number }
interface Status { process: string; turn: unknown; engineSessionId: string | null; launchId: string; lastEventSeq: number; journalPath: string }

const PARTS = ['the outbox', 'the retry queue', 'the session index', 'the attachment store', 'the sign-in page', 'the search box', 'the export'];
export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export class Scene {
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-op-')));
  readonly route = new ShapedRoute();
  readonly a: string = join(this.root, 'a');
  readonly checkout = join(this.root, 'checkout');
  readonly turnsDir = join(this.root, 'turns');
  remote: RemoteScene | null = null;
  host!: ProfileDaemon;
  ref!: MachineRef;
  app: MawsLaunch | null = null;
  readonly opened: MawsLaunch[] = [];
  #project = '';
  #n = 0;
  readonly #turns = new Map<number, number>(); // how many turns made that many bytes

  constructor(readonly where: 'local' | 'remote') {}

  async start(): Promise<this> {
    for (const dir of [this.a, this.checkout, this.turnsDir]) mkdirSync(dir);
    const bin = join(this.root, 'engine');
    const q = (s: string) => `'${s}'`;
    writeFileSync(bin, `#!/bin/sh\nexec ${q(process.execPath)} ${q(join(REPO_ROOT, 'e2e/support/open-probe/engine.mjs'))} ${q(this.turnsDir)} ${q(FIXTURE_ENGINE_VERSION)} "$@"\n`, { mode: 0o755 });
    const env = { MAWS_E2E_ENGINE_BIN: bin, MAWS_E2E_SUPERVISOR_IDLE_MS: String(NEVER) };
    if (this.where === 'remote') {
      this.remote = await startRemoteScene({ scratch: join(this.root, 'scene'), aUserData: this.a, route: this.route, b: { env, prepare: trust(this.checkout) } });
      this.host = this.remote.b;
      this.ref = this.remote.b.ref;
    } else {
      this.host = await startProfileDaemon({ userData: this.a, env, prepare: trust(this.checkout) });
      this.ref = (await this.host.request<{ ref: MachineRef }>('machine.identity')).ref;
    }
    this.#env = env;
    await this.host.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    await this.host.request('host.configure', { idleExitMs: null });
    this.#project = (await this.host.request<{ id: string }>('session.projects.add', { directory: this.checkout })).id;
    return this;
  }
  #env: Record<string, string> = {};

  status(app: string): Promise<Status> { return this.host.request<Status>('session.status', { appSessionId: app }); }
  done(engine: string): string[] {
    const path = join(this.turnsDir, `${engine}.done`);
    return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean) : [];
  }
  async idle(app: string, engine: string, turns: number, ms = 60_000): Promise<void> {
    const by = Date.now() + ms;
    for (;;) {
      if (this.done(engine).length >= turns && (await this.status(app)).turn === null) return;
      if (Date.now() > by) throw new Error(`session ${app}: ${this.done(engine).length} of ${turns} turns over\n${this.host.log().slice(-2_000)}`);
      await sleep(4);
    }
  }
  send(app: string, content: string): Promise<{ disposition: string }> { return this.host.request('session.send', { appSessionId: app, content }); }

  /** A live session whose launch holds `kind`'s work, idle at the end of its last turn. */
  async seed(kind: Kind): Promise<Session> {
    const from = Date.now();
    const n = ++this.#n;
    const marker = `END-${kind.name.replace(/\W/g, '')}-${n}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const app = (await this.host.request<{ appSessionId: string }>('session.create', { projectId: this.#project, location: null })).appSessionId;
    await this.host.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
    let engine = '';
    let journal = '';
    const size = () => { const dir = dirname(journal); const id = basename(journal, '.jsonl'); return readdirSync(dir).filter((f) => f.startsWith(id)).reduce((sum, f) => sum + statSync(join(dir, f)).size, 0); };
    // a kind with something on top takes the turns its plain one took, so the plain one is made first
    if (kind.asks + kind.big > 0 && !this.#turns.has(kind.bytes)) throw new Error(`make the plain ${kind.bytes} first`);
    let turns = this.#turns.get(kind.bytes) ?? Infinity;
    for (let k = 1; ; k += 1) {
      const last = k >= turns;
      const content = `Check ${PARTS[k % PARTS.length]} before the release, pass ${k}, and tell me what still holds it. (seed ${k} asks=${Number.isFinite(turns) ? Math.ceil(kind.asks / turns) : 0} big=${last ? kind.big : 0} mark=${last ? marker : '-'})`;
      const at = journal === '' ? 0 : size();
      if (k === 1) {
        const started = await this.host.request<{ status: string }>('session.start', { appSessionId: app, message: { content, display: content }, options: {} });
        if (started.status === 'needs_trust') throw new Error('the checkout is not trusted');
        await expect.poll(async () => (engine = (await this.status(app).catch(() => null))?.engineSessionId ?? ''), { timeout: 60_000 }).not.toBe('');
      } else {
        const sent = await this.send(app, content);
        if (sent.disposition !== 'sent') throw new Error(`turn ${k} of ${app} was ${sent.disposition}`);
      }
      await this.idle(app, engine, k);
      if (last) break;
      if (k === 1) journal = (await this.status(app)).journalPath;
      if (!Number.isFinite(turns) && k > 1) {
        const now = size();
        if (now + (now - at) >= kind.bytes) turns = k + 1; // the next one is the last
      }
    }
    if (!this.#turns.has(kind.bytes)) this.#turns.set(kind.bytes, turns);
    if (kind.asks > 0) await sleep(8_000); // each request no window took is refused after 5 s
    const status = await this.status(app);
    const journalBytes = size();
    if (this.remote) await this.remote.sminos.list({ engine, app, owners: [this.remote.member], project: PROJECT, title: `Probe ${kind.name} ${n}`, cwd: this.checkout });
    return { kind: kind.name, app, engine, address: addressOf(this.ref, app), marker, launch: status.launchId, journalBytes, turns, events: status.lastEventSeq, seededMs: Date.now() - from };
  }

  /** The app, launched afresh with no layout kept, so no session is open and none was opened in it. */
  async launch(path: Path, shape: keyof typeof SHAPES): Promise<Page> {
    await this.quit();
    rmSync(join(this.a, 'layout.json'), { force: true });
    this.route.shape = SHAPES[shape];
    if (this.remote) {
      this.app = await launchMaws({ userData: this.a, env: { MAWS_DEV_ORG: this.remote.devOrgDir(path === 'direct'), MAWS_MACHINE_NAME: 'A' } });
      const { page } = this.app;
      await expect.poll(async () => { const m = await linkOf(page, this.ref); return m === undefined ? null : `${m.state}/${m.carrier ?? ''}`; }, { timeout: 90_000, message: `the link comes up over ${path}` }).toBe(`up/${path}`);
    } else {
      this.app = await launchMaws({ userData: this.a, keepConfigHome: true, env: { ...this.#env, SMINOS_HOME: this.host.sminosHome } });
    }
    this.app.page.setDefaultTimeout(60_000);
    await this.countCommands();
    return this.app.page;
  }
  async quit(): Promise<void> {
    const app = this.app;
    this.app = null;
    if (!app) return;
    if (this.remote) return app.cleanup();
    this.opened.push(app); // its cleanup would end the machine's own daemon: after the last
    await app.app.close();
  }
  async linkSays(): Promise<string> {
    if (!this.remote || !this.app) return 'local';
    const m = await linkOf(this.app.page, this.ref);
    return m === undefined ? 'gone' : `${m.state}/${m.carrier ?? ''}`;
  }
  async ping(count = 10): Promise<number[]> {
    if (!this.remote || !this.app) return [];
    const { app } = this.app;
    const took: number[] = [];
    for (let i = 0; i < count; i += 1) {
      took.push(await app.evaluate(async (_electron, ref) => {
        const seam = (globalThis as { __maws_remote_bench?: { ping(ref: string, count: number): Promise<unknown[]> } }).__maws_remote_bench!;
        const at = performance.now();
        const [answer] = await seam.ping(ref, 1);
        return answer ? Math.round((performance.now() - at) * 10) / 10 : -1;
      }, this.ref));
    }
    return took;
  }

  /** Every command the page asks main for, by name and time, from now on. */
  async countCommands(): Promise<void> {
    await this.app!.app.evaluate(({ ipcMain }, weigh) => {
      type Handler = (...args: unknown[]) => unknown;
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
      const log: { name: string; at: number; took: number | null; bytes?: number }[] = [];
      (globalThis as unknown as { __openCommands: typeof log }).__openCommands = log;
      for (const [channel, handler] of [...handlers]) {
        if (!channel.startsWith('maws:cmd:')) continue;
        handlers.set(channel, (...args) => {
          const entry = { name: channel.slice(9), at: performance.timeOrigin + performance.now(), took: null as number | null, bytes: undefined as number | undefined };
          log.push(entry);
          const answer = handler(...args);
          void Promise.resolve(answer).then((value) => { entry.took = Math.round(performance.timeOrigin + performance.now() - entry.at); if (weigh) entry.bytes = JSON.stringify(value).length; }, () => undefined);
          return answer;
        });
      }
    }, this.weigh);
  }
  weigh = false; // each command's answer measured too: it costs time, so never under a sample
  answers(from: number, to: number): Promise<{ name: string; at: number; took: number | null; bytes?: number }[]> {
    return this.app!.app.evaluate((_electron, [from, to]) => (globalThis as unknown as { __openCommands: { name: string; at: number; took: number | null; bytes?: number }[] }).__openCommands
      .filter(({ at }) => at >= from && at <= to).map((entry) => ({ ...entry, at: Math.round(entry.at - from) })), [from, to] as const);
  }
  commands(from: number, to: number): Promise<Record<string, number>> {
    return this.app!.app.evaluate((_electron, [from, to]) => {
      const log = (globalThis as unknown as { __openCommands: { name: string; at: number }[] }).__openCommands;
      const counts: Record<string, number> = {};
      for (const { name, at } of log) if (at >= from && at <= to) counts[name] = (counts[name] ?? 0) + 1;
      return counts;
    }, [from, to] as const);
  }

  /** The session's row in the sidebar's Projects view, its machine or project opened and any fold over it with it. */
  async row(s: Session): Promise<Locator> {
    const { page } = this.app!;
    const row = sidebarOf(page).locator(`[role="treeitem"][data-menu="session:${s.address}"]`).first();
    const by = Date.now() + 90_000;
    for (;;) {
      if (await row.isVisible()) break;
      if (Date.now() > by) throw new Error(`no row for ${s.address}: ${(await sidebarOf(page).innerText()).slice(0, 1_500)}`);
      await showProjectList(page);
      const projects = sidebarOf(page).locator('[data-kind="project"]');
      for (let i = 0; i < (await projects.count()); i += 1) {
        if ((await projects.nth(i).getAttribute('aria-expanded')) !== 'true') await projects.nth(i).locator('[data-project-line]').first().click().catch(() => undefined);
        await sleep(400);
        for (const id of ['more:top', 'fold:quiet', 'more:quiet', 'fold:completed', 'more:completed']) {
          if (await row.isVisible()) break;
          const more = sidebarOf(page).locator(`[data-tree-id="${id}"]`).first();
          if ((await more.count()) > 0 && (await more.getAttribute('aria-expanded')) !== 'true') await more.click().catch(() => undefined);
          await sleep(200);
        }
        if (await row.isVisible()) break;
      }
    }
    await row.scrollIntoViewIfNeeded();
    return row;
  }

  async stop(): Promise<void> {
    await cleanupAll([
      () => this.quit(),
      ...this.opened.map((launch) => () => launch.cleanup()),
      () => (this.remote ? this.remote.stop() : this.host?.stop()),
      () => rmSync(this.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }),
    ]);
  }
}
export { pings };
