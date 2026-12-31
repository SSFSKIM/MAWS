// RW10's recomposition: B with a real sminos whose sessions really end, are taken up again and work by a plan
// (./recomposed-engine.py), beside the app, a second device and, where a journey wants one, an agent on A.
import { mkdirSync, readdirSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { readLock } from '../../../src/engine-host/supervisor-files';
import { daemonPaths } from '../../../src/shared/daemon/files';
import { addressOf } from '../../../src/shared/machine/address';
import { replicated } from '../../../test/support/rw/peer-membership';
import type { Producer } from '../../../test/support/rw/x2';
import { REPO_ROOT } from '../launch';
import { menu } from '../menu';
import { invoke, machineOf } from '../remote-page';
import { Machine, read, until, type Add } from './life-machine';
import type { sources } from './source';
import { TwoMachines, type Setting } from './two-machines';

export type Carrier = 'direct' | 'relay';
export type Act = Record<string, unknown>;
export const within = { timeout: 60_000 };

export class Recomposed {
  readonly stage: TwoMachines;
  /** B's Claude Code signed out, as MAWS there finds it. */
  signedOut() { writeFileSync(join(this.stage.scratch, 'host/auth.json'), '{"loggedIn": false}'); }
  readonly b: Machine;
  readonly add: Add;
  #shots = 0;
  private constructor(stage: TwoMachines, b: Machine, readonly name: string, readonly carrier: Carrier, add: Add) {
    this.stage = stage;
    this.b = b;
    this.add = add;
  }

  static async start(scratch: string, input: ReturnType<typeof sources>, name: string, carrier: Carrier, add: Add, setting: Partial<Setting> = {}) {
    const home = join(scratch, 'host');
    const cwd = join(home, 'repos/life');
    mkdirSync(cwd, { recursive: true });
    // what MAWS asks of Claude Code there: its version, and whether it is signed in, which its own line can change
    const claude = join(home, '.local/bin/claude');
    mkdirSync(dirname(claude), { recursive: true });
    writeFileSync(join(home, 'auth.json'), '{"loggedIn": true}');
    writeFileSync(claude, `#!/bin/sh\ncase "$1 $2" in --version*) echo '2.1.358 (Claude Code)';; 'auth login') echo '{"loggedIn": true}' > '${home}/auth.json'; echo 'Login successful.';; auth*) cat '${home}/auth.json';; *) exit 1;; esac\n`, { mode: 0o755 });
    // sminos itself comes up below, once B is enrolled: nothing of the scene's own stands in for it
    const none = { cwd: realpathSync(cwd), project: '', listed: new Set<string>(), close: async () => {}, reconnected: async () => {} } as unknown as Producer;
    const stage = await TwoMachines.start(scratch, {
      name, path: `macos/${carrier}/quick`, ...setting, hostEnv: { CLAUDE_CODE_TMPDIR: home, MAWS_E2E_ENGINE_BIN: claude, ...setting.hostEnv },
    }, { ...input, attach: async () => none });
    add(() => stage.stop());
    symlinkSync(setting.oldMachine ? input.oldRoot! : input.buildRoot, join(home, 'product'));
    const b = new Machine('B', stage.b, stage.b.ref, stage.b.directPort, home, 'recomposed-engine.py');
    b.env.CLAUDE_CODE_TMPDIR = home;
    add(() => b.end());
    const made = new Recomposed(stage, b, name, carrier, add);
    await b.up(process.env.RW_SMINOS_ROOT!);
    await b.ask(['daemon', 'policy', '--ceiling', 'auto', '--peer-rpc', 'on']);
    await b.ask(['project', 'init', '--name', 'life', '--hub']);
    return made;
  }

  get page(): Page { return this.stage.page; }
  address(session: string) { return addressOf(this.stage.b.ref, session); }
  /** The restarts of a part that arrived on B, by its endpoint's own ledger. */
  restarts(): number { return read(join(this.stage.b.userData, 'mawsd/endpoint/ops.jsonl')).split('\n').filter((line) => line.includes('"machine.restart"')).length; }
  plan(acts: Record<string, Act[]>) { writeFileSync(join(this.b.state, 'plan.json'), JSON.stringify(acts)); }
  /** What its person types at the session's own terminal. */
  typed(session: string, text: string) {
    const file = join(this.b.state, session + '.typed');
    writeFileSync(file + '.new', text);
    renameSync(file + '.new', file);
  }
  go(name: string) { writeFileSync(join(this.b.state, 'go-' + name), ''); }
  did(session: string): { did: string; pid: number; text?: string; request?: string; decision?: { behavior: string; updatedInput?: unknown } }[] {
    return read(join(this.b.state, session + '.did')).split('\n').slice(0, -1).map((line) => JSON.parse(line) as never);
  }
  rows(session: string) {
    return read(this.b.transcript(session)).split('\n').slice(0, -1).map((line) => JSON.parse(line) as { type: string; uuid: string; message?: { id?: string; content?: unknown } });
  }
  launches() { return read(join(this.b.state, 'calls.log')).split('\n').slice(0, -1).map((line) => (JSON.parse(line) as { argv: string[] }).argv).filter((argv) => argv.includes('--bg')); }

  /** A session its person starts at a prompt on B, at rest after its first turn. */
  async session(text: string, mode = 'auto'): Promise<string> {
    const said = await this.b.types(['--bg', '--permission-mode', mode, text]);
    const short = /backgrounded · (\w+)/.exec(said)?.[1];
    if (!short) throw new Error(said);
    let session = '';
    await until('its first turn', () => {
      session = (JSON.parse(read(join(this.b.daemon.claudeConfigDir, 'jobs', short, 'state.json')) || '{}') as { sessionId?: string }).sessionId ?? '';
      return session !== '' && this.did(session).some((each) => each.did === 'rests');
    });
    return session;
  }
  /** One that an agent on B starts there, at rest after its first turn. */
  async spawned(alias: string, text: string): Promise<{ session: string; by: string }> {
    const by = await this.b.writer(this.add, 'nearby');
    const { session, outcome } = JSON.parse(await this.b.ask(['spawn', '--thread', '--cwd', this.b.cwd, '--alias', alias, text], by)) as { session: string; outcome: string };
    if (outcome !== 'started') throw new Error(`${alias}: ${outcome}`);
    await this.rests(session, 1);
    return { session, by };
  }
  /** Three days in a second: the end sminos itself gives a session that stopped and nobody took up again. */
  async ended(session: string) {
    await until('it stopped', async () => /"state": *"stopped"/.test(await this.b.ask(['list', '--json', '--all', '--project', 'life'])));
    await this.b.down();
    const env = { ...this.b.env };
    Object.assign(this.b.env, { SMINOS_THREAD_END_AFTER: '1', SMINOS_THREAD_END_EVERY: '1' });
    await until('its end', async () => {
      await this.b.ask(['daemon', 'tick']);
      const all = JSON.parse(await this.b.ask(['list', '--json', '--all', '--project', 'life'])) as { session: string; state: string }[];
      const row = all.find((each) => each.session === session);
      return row === undefined || row.state === 'retired';
    });
    for (const name of ['SMINOS_THREAD_END_AFTER', 'SMINOS_THREAD_END_EVERY']) delete this.b.env[name];
    await this.b.up(env.LIFE_ROOT!);
  }
  async rests(session: string, times: number) { await until(`${times} turns over`, () => this.did(session).filter((each) => each.did === 'rests').length >= times); }

  up(page = this.page) {
    return expect.poll(async () => { const link = await machineOf(page, this.stage.b.ref); return link?.state === 'up' && link.carrier; }, within).toBe(this.carrier);
  }
  down(page = this.page) { return expect.poll(async () => (await machineOf(page, this.stage.b.ref))?.state, within).not.toBe('up'); }
  async listed(session: string, page = this.page): Promise<Record<string, unknown> | null> {
    const { rows } = await invoke<{ rows: { machine: string; session: string }[] }>(page, 'org.rows', undefined);
    return rows.find((row) => row.machine === this.stage.b.ref && row.session === session) ?? null;
  }

  /** An agent on A: its machine enrolled in the app's own profile, with sminos and B's project, before the app starts. */
  async agent(): Promise<{ a: Machine; writer: string; tell(text: string): Promise<string>; fate(ref: string): Promise<{ step: string; why?: string }[]> }> {
    const { stage, b } = this;
    const a = await Machine.enroll(stage.scratch, stage.scene.org, 'A', REPO_ROOT, this.add, join(stage.scratch, 'p'));
    await stage.scene.orgMoved();
    stage.setting.clientEnv = { ...stage.setting.clientEnv, SMINOS_HOME: a.daemon.sminosHome };
    writeFileSync(join(a.cwd, '.smns'), read(join(b.cwd, '.smns')));
    const { project } = JSON.parse(read(join(b.cwd, '.smns'))) as { project: string };
    await a.ask(['daemon', 'policy', '--ceiling', 'auto', '--peer-rpc', 'on']);
    await a.up(process.env.RW_SMINOS_ROOT!);
    const writer = await a.writer(this.add, 'planner');
    await until('A’s agent known on B', () => replicated(b, a, { engine: writer, project, cwd: a.cwd }, false));
    return {
      a, writer,
      tell: async (text) => {
        const { recorded } = JSON.parse(await a.ask(['say', '--to', `@${project}/${this.seat.slice(0, 8)}`, '--json', text], writer)) as { recorded: { ref: string }[] };
        return 'life/' + recorded[0]!.ref;
      },
      fate: async (ref) => (JSON.parse(await a.ask(['fate', ref, '--json'], writer)) as { messages: { to: { step: string; why?: string }[] }[] }).messages.flatMap((each) => each.to),
    };
  }
  seat = ''; // whom the agent writes to

  /** The part of B's MAWS that runs terminals, crashed until B gives it up. */
  async terminalsStop(gaveUp: () => Promise<boolean>) {
    const { b } = this.stage;
    const { ptyHost } = daemonPaths(b.userData);
    const { id: projectId } = await b.request<{ id: string }>('session.projects.add', { directory: this.b.cwd });
    const { appSessionId } = await b.request<{ appSessionId: string }>('session.create', { projectId, location: null });
    await expect.poll(async () => {
      if (await gaveUp()) return true;
      // an empty one goes by itself: a shell opened from here keeps it until the crash
      await invoke(this.page, 'pty.spawn', { appSessionId, label: 'terminal', cwd: this.b.cwd, cols: 80, rows: 24 } as never, b.ref).catch((error: unknown) => console.log('RW10 pty.spawn', String(error)));
      const lock = readLock(ptyHost);
      if (lock) try { process.kill(lock.pid, 'SIGKILL'); } catch { /* gone */ }
      return false;
    }, { timeout: 90_000, intervals: [2_000], message: 'B’s terminals have stopped' }).toBe(true);
  }

  /** What B's own MAWS holds of it. */
  async onB(session: string): Promise<string> {
    const { sessions } = await this.stage.b.request<{ sessions: { appId: string; engineSessionId: string | null }[] }>('session.list', {});
    const held = sessions.find((each) => each.engineSessionId === session);
    const parts: unknown[] = [held, await this.stage.b.request('attention.list')];
    if (held) parts.push(await this.stage.b.request('laneA.state', { appSessionId: held.appId }));
    const registry = join(this.b.daemon.claudeConfigDir, 'sessions');
    for (const name of readdirSync(registry)) parts.push(name + ' ' + read(join(registry, name)));
    return parts.map((each) => JSON.stringify(each)).join('\n');
  }

  /** The words looked for in every machine's conversations, as a person does it. */
  async search(words: string): Promise<Locator> {
    const palette = this.page.getByRole('dialog', { name: 'Command palette' });
    if (!await palette.isVisible()) await menu(this.stage.a.app, 'palette.open');
    await palette.getByRole('button', { name: 'Conversations' }).click();
    await palette.getByRole('combobox').fill(words);
    return palette;
  }

  async shoot(step: string, page = this.page) {
    const to = process.env.RW_PICTURES ?? join(this.stage.scratch, 'pictures');
    mkdirSync(to, { recursive: true });
    const name = `${this.name}-${this.carrier}-${String(++this.#shots).padStart(2, '0')}-${step}`;
    console.log('RW10', name);
    await page.screenshot({ path: join(to, name + '.png'), animations: 'disabled' });
  }
  logs(): string {
    return [this.b.daemon.log().slice(-2500), read(join(this.b.state, 'helper.err')).slice(-2000), read(join(this.b.daemon.sminosHome, 'daemon.log')).slice(-2500)].join('\n----\n');
  }
}
