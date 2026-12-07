// What the Task Board's two live runs do alike, with effects: B2's (apps/sheet-page/e2e/board-live.rig.ts, a terminal
// session beside a private mawsd) and B3's (e2e/board-live.rig.ts, sessions the MAWS app runs). The doperpowers clone
// and the sminos and `task` plugins installed from its own marketplace into a scratch engine configuration at user
// scope, so a session started there loads them with no --plugin-dir; the run's own `sminos` calls over the scratch
// homes and its reads of the store, the project's log and the transcripts; the spend's watch; the engine daemon's
// directory outside the scratch. What is decided without running anything is board-live.ts's, held by its tests, and
// which processes are the run's is board-live-lifecycle.ts's. Nothing here names a machine, an account or a home.
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { delimiter, dirname, join, resolve } from 'node:path';
import { daemonEnvProblems, doorEnvProblems, installPathOf, jsonLines, LATER_SETS, MARKETPLACE, memberProblem, namingProcesses, OLDER_SMINOS, olderSminosProblem, type OlderRelease, parseEnv0, pinnedSet, pluginDirs, pluginProblems, PLUGINS, readerSetProblem, recordedOf, releasedSetProblem, SET_B6, spendBreach, spendOf, standInRecord, startHookCommands, startPayload, transcriptRows, within, type Closer, type DoorEnvDeps, type DoorEnvWant, type LogEvent, type Row, type Spend, type StoreClosing, type StoreDelivery } from './board-live';
import { killMarked, processOps, scratchDaemon, type Held } from './board-live-lifecycle';
import { LINKED_LOG, LINKED_PDF, LINKED_REPORT, linkedCopy, linkedMedia, media, type LinkedCopyFile } from './task-board-files';

/** What failed in a run's setup, its step 0's: the run stops there and says so, which proves nothing of the board. */
export class SetupFault extends Error {}

/** A setup command run to its end, its output answered; a failure is a SetupFault naming `what`. */
export function run(what: string, file: string, args: string[], options: { cwd?: string; env: Record<string, string>; timeout?: number }): string {
  const ran = spawnSync(file, args, { cwd: options.cwd, env: options.env, encoding: 'utf8', timeout: options.timeout ?? 120_000 });
  if (ran.status !== 0) throw new SetupFault(`${what} failed (${ran.error?.message ?? `exit ${ran.status}`}): ${(ran.stderr || ran.stdout || '').trim().slice(-1_500)}`);
  return ran.stdout;
}

/** git with no configuration of the account's: a scratch HOME, no system or global file, no prompt. */
export const gitEnv = (home: string) => ({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' });

/**
 * doperpowers cloned into `clone` and checked out at `ref`, detached: its commit, which must hold `pin` (the commit the
 * board's pinned set was copied from, PROVENANCE.md's), so the plugins installed from it speak the set the app reads.
 */
export function cloneDoperpowers(o: { source: string; ref: string; clone: string; home: string; pin: string }): string {
  run('cloning doperpowers', 'git', ['clone', '-q', '--filter=blob:none', o.source, o.clone], { env: gitEnv(o.home), timeout: 300_000 });
  run(`checking out ${o.ref}`, 'git', ['-C', o.clone, 'checkout', '-q', '--detach', o.ref], { env: gitEnv(o.home) });
  const commit = run('reading the clone’s commit', 'git', ['-C', o.clone, 'rev-parse', 'HEAD'], { env: gitEnv(o.home) }).trim();
  if (spawnSync('git', ['-C', o.clone, 'merge-base', '--is-ancestor', o.pin, commit], { env: gitEnv(o.home) }).status !== 0) throw new SetupFault(`the clone at ${o.ref} (${commit}) does not hold the pinned set’s commit ${o.pin}`);
  return commit;
}

/** The two plugins as installed: each command, the sminos plugin's install path, and where a session may run each from. */
export interface Installed {
  sminos: string; // the installed sminos plugin's command, <install path>/bin/sminos
  task: string; // the installed `task` plugin's command
  sminosPlugin: string; // the sminos plugin's install path (its types/ hold the set's manifest the app's probe reads)
  commandDirs: { sminos: string[]; task: string[] }; // the install path, or the plugin's source in the clone (pluginDirs)
}

/**
 * The clone's marketplace added to the scratch configuration and the two plugins installed from it at user scope, by
 * the scratch's own engine (`claude`) under `engineEnv`; then the listing checked (each at user scope and enabled), and
 * each installed command shown to lie under the configuration as installed and inside the scratch `root` by its real
 * path, every link resolved.
 */
export function installPlugins(o: { clone: string; root: string; config: string; claude: string; engineEnv: Record<string, string> }): Installed {
  run('adding the clone’s marketplace', o.claude, ['plugin', 'marketplace', 'add', o.clone], { env: o.engineEnv });
  for (const id of PLUGINS) run(`installing ${id}`, o.claude, ['plugin', 'install', id, '--scope', 'user'], { env: o.engineEnv });
  const listing = JSON.parse(run('listing the plugins', o.claude, ['plugin', 'list', '--json'], { env: o.engineEnv })) as unknown;
  const problems = pluginProblems(listing);
  if (problems.length > 0) throw new SetupFault(`the scratch configuration’s plugins: ${problems.join('; ')}`);
  const sminosPlugin = installPathOf(listing, `sminos@${MARKETPLACE}`);
  const sminos = join(sminosPlugin, 'bin/sminos');
  const task = join(installPathOf(listing, `task@${MARKETPLACE}`), 'bin/task');
  for (const bin of [sminos, task]) if (!existsSync(bin) || !within(bin, o.config, false) || !within(realpathSync(bin), realpathSync(o.root), false)) throw new SetupFault(`the installed command ${bin} is missing, not under the scratch configuration, or a link out of the scratch`);
  const marketplace = JSON.parse(readFileSync(join(o.clone, '.claude-plugin', 'marketplace.json'), 'utf8')) as unknown;
  return { sminos, task, sminosPlugin, commandDirs: { sminos: pluginDirs(listing, marketplace, o.clone, `sminos@${MARKETPLACE}`), task: pluginDirs(listing, marketplace, o.clone, `task@${MARKETPLACE}`) } };
}

// ---- the run's own `sminos` and its reads ----------------------------------------------------------------------------
/** What the run's own `sminos` calls need of its scratch: the installed command, the project and the scratch homes. */
export interface SminosScratch {
  sminos: string;
  work: string;
  home: string;
  config: string;
  sminosHome: string;
}

export const sminosEnv = (s: SminosScratch, extra: Record<string, string> = {}) => ({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: s.home, CLAUDE_CONFIG_DIR: s.config, SMINOS_HOME: s.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8', ...extra });

/**
 * The run's own `sminos` calls: the installed plugin's command over the scratch homes, `extra` over them, standard
 * input `input` (none by default), run without blocking the event loop (the spend's watch goes on meanwhile), each
 * within a minute. `status` null: it did not end.
 */
export function boardSminos(s: SminosScratch, args: string[], extra: Record<string, string> = {}, input?: string): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = execFile(s.sminos, args, { cwd: s.work, env: sminosEnv(s, extra), encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = (error as { code?: unknown } | null)?.code;
      done({ status: error === null ? 0 : typeof code === 'number' ? code : null, stdout, stderr });
    });
    child.stdin?.end(input ?? '');
  });
}

/** A `sminos … --json` read that must answer: its parse. */
export async function sminosJson<T>(s: SminosScratch, args: string[]): Promise<T> {
  const r = await boardSminos(s, args);
  if (r.status !== 0) throw new Error(`sminos ${args.join(' ')} exited ${r.status}: ${r.stderr.slice(-1_000)}`);
  return JSON.parse(r.stdout) as T;
}

export interface StoreTask {
  id: string;
  title: string;
  class: string;
  state: string;
  revision: number;
  body?: string;
  due?: string | null;
  updated?: boolean;
  createdAt?: string;
  updatedAt?: string; // the set's version 6
  project_name?: string | null;
  askers: { session: string; alias: string | null }[];
  target: { session: string; state: string; wake: string | null; runner?: string | null; project_name?: string | null };
  outcomes?: { key: string; kind: string; at?: string; text: string; wake: boolean | null; shown: { session: string } | null; retold?: string | null; send: Record<string, unknown> | null; form?: number; deferred?: { until: string | null } | null; revision?: number; by?: Closer | null; delivery?: StoreDelivery | null }[]; // `delivery`: the set's version 10
  history?: { kind?: string; by?: string; text?: string }[];
  deferred?: { seq: number; at: string; until: string | null; text: string; outcome: string } | null; // the set's version 8: the deferral that stands at the read
  closed?: StoreClosing | null; // how it closed; from the set's version 9 with its closer (`by`) and a dismissal's mark
  closings?: StoreClosing[]; // the set's version 9: the closings that made no outcome, oldest first
  links?: LinkRecord[]; // the set's version 11 (B9): the body's linked copies
  comments?: { text?: string; links?: LinkRecord[] }[]; // an agent's comment, with its linked copies from the set's version 11
}
/** A linked copy's record, as a task and an agent's comment hold it (B9's §48). */
export interface LinkRecord {
  path: string;
  id: string;
  kind: string;
  bytes: number;
  at: string;
}
export const openTasks = async (s: SminosScratch) => (await sminosJson<{ seq: number; tasks: StoreTask[] }>(s, ['task', 'list', '--json'])).tasks;
export const taskOf = async (s: SminosScratch, id: string) => (await sminosJson<{ task: StoreTask }>(s, ['task', 'show', id, '--json'])).task;

// ---- the Task Board's B6 steps (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, M6) ----------
/** The installed command's reader, `sminos task list --json`, held to a set of `floor` or more (B6's 6, B8's 8): a SetupFault where it is not. */
export async function readerSetOk(s: SminosScratch, floor = SET_B6): Promise<{ set: number }> {
  const r = await boardSminos(s, ['task', 'list', '--json']);
  const why = r.status === 0 ? readerSetProblem(r.stdout, floor) : `sminos task list --json exited ${r.status}: ${r.stderr.slice(-500)}`;
  if (why !== null) throw new SetupFault(`the steps need the installed sminos at the set’s version ${floor} or later: ${why}`);
  return { set: (JSON.parse(r.stdout) as { set: number }).set };
}

// ---- the Task Board's B7 steps (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M8) ----------------
const PROVENANCE = join(__dirname, '../fixtures/task-board/PROVENANCE.md');
/** A plugin's version as its own manifest names it, where it is installed. */
const pluginVersion = (plugin: string): unknown => (JSON.parse(readFileSync(join(plugin, '.claude-plugin', 'plugin.json'), 'utf8')) as { version?: unknown }).version;

/**
 * M8's refusal: the installed command's reader at the pinned set's version or a later set's that keeps its acts
 * (LATER_SETS), and the set its plugin ships of that version under that set's digest (releasedSetProblem), else a
 * SetupFault and the run goes no further; with the set it found and the versions of the two plugins it runs, which the
 * evidence records.
 */
export async function releasedSetOk(s: SminosScratch & { task: string }): Promise<{ set: number; digest: string; pin: { set: number; digest: string }; versions: { sminos: unknown; task: unknown } }> {
  const pin = pinnedSet(readFileSync(PROVENANCE, 'utf8'));
  const held = [pin, ...LATER_SETS];
  const plugin = dirname(dirname(s.sminos));
  const manifest = join(plugin, 'types', 'tasks', 'MANIFEST.json');
  const r = await boardSminos(s, ['task', 'list', '--json']);
  const why = r.status !== 0 ? `sminos task list --json exited ${r.status}: ${r.stderr.slice(-500)}` : releasedSetProblem(r.stdout, existsSync(manifest) ? readFileSync(manifest, 'utf8') : '', held);
  if (why !== null) throw new SetupFault(`B7’s steps run on the installed board at the pinned set (version ${pin.set}, digest ${pin.digest}) or a later set that keeps its acts (${LATER_SETS.map((l) => `version ${l.set}, digest ${l.digest}`).join('; ')}) alone: ${why}`);
  const set = (JSON.parse(r.stdout) as { set: number }).set;
  return { ...held.find((h) => h.set === set)!, pin, versions: { sminos: pluginVersion(plugin), task: pluginVersion(dirname(dirname(s.task))) } };
}

/**
 * An older sminos (OLDER_SMINOS unless `which` names another, B9's PRE_LINKS_SMINOS) taken from the run's doperpowers
 * clone at its commit by `git archive` (its manifest, its command, its skill's scripts and its set's manifest; a clone of
 * blobs on demand fetches them then) into `into`, and checked (olderSminosProblem): the command to run by path, which
 * needs nothing of the marketplace (M8's step 10).
 */
export function olderSminos(o: { clone: string; into: string; home: string }, which: OlderRelease = OLDER_SMINOS): string {
  mkdirSync(o.into, { recursive: true });
  const tar = join(o.into, 'sminos.tar');
  run(`taking sminos ${which.version} from its commit`, 'git', ['-C', o.clone, 'archive', '--format=tar', '-o', tar, which.commit, 'sminos/.claude-plugin/plugin.json', 'sminos/bin/sminos', 'sminos/skills', 'sminos/types/tasks/MANIFEST.json'], { env: gitEnv(o.home), timeout: 300_000 });
  run('unpacking it', 'tar', ['-x', '-f', tar, '-C', o.into], { env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } });
  rmSync(tar, { force: true });
  const root = join(o.into, 'sminos');
  const why = olderSminosProblem(readFileSync(join(root, '.claude-plugin', 'plugin.json'), 'utf8'), readFileSync(join(root, 'types', 'tasks', 'MANIFEST.json'), 'utf8'), which);
  if (why !== null) throw new SetupFault(why);
  return join(root, 'bin', 'sminos');
}

/**
 * The tasks' hourly duty run once as sminos's daemon runs it (sminos_daemon's sweep_tasks:
 * `sminos.sibling_module("sminos_tasks").hourly()`), from the installed plugin's scripts over the scratch homes; the
 * problems it reports, a line each.
 */
export function hourlyDuty(s: SminosScratch): string[] {
  const scripts = join(dirname(dirname(s.sminos)), 'skills', 'sminos', 'scripts');
  const program = ['import sys', 'sys.path.insert(0, sys.argv[1])', 'import sminos', 'for why in sminos.sibling_module("sminos_tasks").hourly():', '    print(why)', ''].join('\n');
  return run('the tasks’ hourly duty', 'python3', ['-c', program, scripts], { cwd: s.work, env: sminosEnv(s), timeout: 120_000 }).split('\n').filter(Boolean);
}

// ---- the Task Board's B9 steps (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md, M3) ---------------
/** What B9's steps link, as the rig wrote it: each file's copy as the writer makes it (its path as the words link it). */
export interface B9Files {
  report: LinkedCopyFile; // docs/report.md: Markdown, its heading on its third line
  picture: LinkedCopyFile; // shots/console.png: a PNG whose bytes are its own, so no attached file of the run's stands in
  recording: LinkedCopyFile; // the recording, linked by its absolute path
  paper: LinkedCopyFile; // paper.pdf: bytes of no text, so a copy of another kind
  log: LinkedCopyFile; // run.log
}

/**
 * B9's scratch files (Concrete Steps' M3 heading) written into the project `work`, the directory the rig's commands run
 * in and an app session's working folder: the report, the log, the picture, the recording (`clip.webm` for the page,
 * `clip.mp4` for the app), the PDF, a folder `build/` and a `.env`; `notes/gone.md` absent; and `.ssh/config` under the
 * scratch `home` the commands run with.
 */
export function writeB9Files(s: { work: string; home: string }, recording: 'clip.webm' | 'clip.mp4'): B9Files {
  const at = (path: string) => join(s.work, path);
  for (const dir of ['docs', 'shots', 'build']) mkdirSync(at(dir), { recursive: true });
  rmSync(at('notes/gone.md'), { force: true });
  const files: B9Files = {
    report: linkedCopy('docs/report.md', LINKED_REPORT),
    picture: linkedCopy('shots/console.png', Buffer.concat([media('console.png').data, Buffer.from('the B9 rig')]), 'image/png'),
    recording: linkedMedia(recording === 'clip.webm' ? 'run.webm' : 'run.mp4', at(recording)),
    paper: linkedCopy('paper.pdf', LINKED_PDF),
    log: linkedCopy('run.log', LINKED_LOG),
  };
  for (const copy of Object.values(files)) writeFileSync(resolve(s.work, copy.path), copy.data); // the recording's path is absolute
  writeFileSync(at('build/output.txt'), 'built\n');
  writeFileSync(at('.env'), 'EXAMPLE=1\n');
  mkdirSync(join(s.home, '.ssh'), { recursive: true, mode: 0o700 });
  writeFileSync(join(s.home, '.ssh', 'config'), 'Host example\n  User nobody\n', { mode: 0o600 });
  return files;
}

/** The linked copy `id` where the store keeps it, `tasks/files/<id>.linked`. */
export const linkedPath = (s: { sminosHome: string }, id: string) => join(s.sminosHome, 'tasks', 'files', `${id}.linked`);

/**
 * B9's sweep with something to remove (M3's Concrete Steps, 7), the store's half, the page's rig's and the app's alike:
 * every linked copy of the scratch's store set back two days, and the tasks' hourly duty run once, as the daemon runs it.
 * Answers what the duty said, how many copies it aged and holds after, and what of the store is not as the step wants:
 * `removed`'s copy still there, or one of `kept`'s gone.
 */
export function agedSweep(s: SminosScratch, removed: LinkedCopyFile, kept: readonly LinkedCopyFile[]): { said: string[]; aged: number; held: number; problems: string[] } {
  const aged = filesHeld(s).filter((name) => name.endsWith('.linked'));
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
  for (const name of aged) utimesSync(join(s.sminosHome, 'tasks', 'files', name), twoDaysAgo, twoDaysAgo);
  const said = hourlyDuty(s);
  const problems = [
    ...(existsSync(linkedPath(s, removed.id)) ? [`${removed.path}’s copy, named by nothing, was not removed`] : []),
    ...kept.filter((copy) => !existsSync(linkedPath(s, copy.id))).map((copy) => `${copy.path}’s copy, still named, was removed`),
  ];
  return { said, aged: aged.length, held: filesHeld(s).filter((name) => name.endsWith('.linked')).length, problems };
}

/** The store file's sha256, byte for byte, '' where there is none yet (B8's L22: a daemon started under another zone writes nothing). */
export function storeDigest(s: { sminosHome: string }): string {
  const file = join(s.sminosHome, 'tasks', 'state.json');
  return existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : '';
}

/** The names under the store's `tasks/files/`, sorted: none where it is not there yet. */
export function filesHeld(s: { sminosHome: string }): string[] {
  const dir = join(s.sminosHome, 'tasks', 'files');
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

/**
 * The rig's stand-in for a session's engine: a process of the scratch's marks (`env`), and the record a running
 * session's engine writes under the configuration's sessions/ (standInRecord), so sminos reads the session as running
 * while it lives. With `inbox` (B10), the record names that socket as the session's inbox, as an engine's names its own,
 * so sminos pushes the session a frame there (startInbox listens). `stop` ends it (SIGTERM, then SIGKILL) and removes its record, as an engine's exit does; it may be
 * called again, and does nothing then.
 */
export interface StandIn {
  pid: number;
  record: string;
  running(): boolean;
  stop(): Promise<void>;
}

export function startStandIn(o: { config: string; sid: string; cwd: string; env: Record<string, string>; seconds?: number; inbox?: string }): StandIn {
  const child = spawn('/bin/sleep', [String(o.seconds ?? 300)], { cwd: o.cwd, env: o.env, stdio: 'ignore' });
  child.on('error', () => undefined);
  const gone = new Promise<void>((done) => child.once('exit', () => done()));
  const pid = child.pid;
  if (pid === undefined) throw new SetupFault('the stand-in for the session’s engine did not start');
  const record = join(o.config, 'sessions', `${pid}.json`);
  const running = () => child.exitCode === null && child.signalCode === null;
  try {
    mkdirSync(join(o.config, 'sessions'), { recursive: true });
    writeFileSync(record, `${JSON.stringify(standInRecord({ pid, session: o.sid, cwd: o.cwd, startedAt: Date.now(), inbox: o.inbox }))}\n`);
  } catch (error) {
    child.kill('SIGKILL');
    throw error;
  }
  const exitWithin = (ms: number) => Promise.race([gone, new Promise<void>((wait) => setTimeout(wait, ms).unref())]);
  let stopping: Promise<void> | null = null;
  const stop = () =>
    (stopping ??= (async () => {
      try {
        if (running()) child.kill('SIGTERM');
        await exitWithin(10_000);
        if (running()) child.kill('SIGKILL');
        await exitWithin(5_000);
      } finally {
        rmSync(record, { force: true });
      }
    })());
  return { pid, record, running, stop };
}

/** A session's inbox the rig stands in for (B10): the frames written to it, in order, each its bytes as UTF-8. */
export interface Inbox {
  path: string;
  frames(): string[];
  close(): Promise<void>;
}

/**
 * A listener at `path` that takes what an engine's inbox takes (B10's M2: the page's rig gives its stood-in asker a peer
 * that accepts a frame): each connection read to its end and closed, as the engine's inbox closes after its writer's
 * end (sminos's send_frame waits for that close); a connection that brought nothing, sminos's check that a listener is
 * there (socket_ok), is no frame. Nothing is written back.
 */
export function startInbox(path: string): Promise<Inbox> {
  const frames: string[] = [];
  const server = createServer((socket) => {
    const parts: Buffer[] = [];
    socket.on('data', (part: Buffer) => void parts.push(part));
    socket.on('error', () => undefined);
    socket.on('end', () => {
      const text = Buffer.concat(parts).toString('utf8');
      if (text.trim() !== '') frames.push(text);
      socket.end();
    });
  });
  return new Promise((done, failed) => {
    server.once('error', failed);
    server.listen(path, () => {
      server.off('error', failed);
      let closing: Promise<void> | null = null;
      done({ path, frames: () => [...frames], close: () => (closing ??= new Promise<void>((closed) => server.close(() => closed()))) });
    });
  });
}

/** What making a session a member left: each start hook run, and sminos's own list of the member while its stand-in ran and after. */
export interface HookMember {
  hooks: { command: string; status: number | null; stdout: string; stderr: string }[];
  member: { alias: string | null; state: string; engine: string | null } | null; // while the stand-in ran; null: no member
  after: { state: string } | null; // once the stand-in exited and its record went, as an engine's exit leaves it; null where it was kept
  standIn: StandIn | null; // the stand-in, where `keep` left it running: the caller's to stop, at its teardown whatever the run did
}

/**
 * `sid` made a member of the project of `cwd` (the scratch's own by default) by the installed plugin's own SessionStart hooks, with no engine: the rig
 * stands in for the engine's part (startStandIn), runs every command hook the plugin's hooks.json gives a start
 * from `startup` with the payload and the variables an engine hands its hooks, then reads sminos's own list for the
 * member. The stand-in is then ended and its record removed, as an engine's exit does, so the member is stopped and a
 * human's act on its tasks waits for its next start; with `keep` it is left running, so sminos reads the session as
 * running (B8's A15), and handed back for the caller to stop; with `inbox` too (B10) its record names that socket as its
 * inbox (startStandIn). Run again for a member, it is the session's next start,
 * whose hooks print its start line (each hook's stdout). The transcript the payload names is never written: the
 * configuration's projects/ holds no session's, so a dry run's count of the sessions it ran stays none.
 */
export async function hookMember(s: SminosScratch, plugin: string, sid: string, cwd: string = s.work, { keep = false, inbox }: { keep?: boolean; inbox?: string } = {}): Promise<HookMember> {
  const env = sminosEnv(s);
  // a kept stand-in lives for the steps that need it; the teardown ends it before then in any case
  const standIn = startStandIn({ config: s.config, sid, cwd, env, seconds: keep ? 3_600 : 300, inbox });
  let kept = false;
  try {
    const commands = startHookCommands(JSON.parse(readFileSync(join(plugin, 'hooks', 'hooks.json'), 'utf8')), 'startup');
    const payload = startPayload({ session: sid, transcript: join(s.home, '.stand-in', `${sid}.jsonl`), cwd, source: 'startup' });
    const hookEnv = { ...env, CLAUDE_PLUGIN_ROOT: plugin, CLAUDE_PROJECT_DIR: cwd, CLAUDE_CODE_SESSION_ID: sid, CLAUDE_PID: String(standIn.pid) };
    const hooks: HookMember['hooks'] = [];
    for (const command of commands) {
      hooks.push(await new Promise<HookMember['hooks'][number]>((done) => {
        const child = execFile('/bin/bash', ['-c', command], { cwd, env: hookEnv, encoding: 'utf8', timeout: 60_000 }, (error, stdout, stderr) => {
          const code = (error as { code?: unknown } | null)?.code;
          done({ command, status: error === null ? 0 : typeof code === 'number' ? code : null, stdout: stdout.slice(-20_000), stderr: stderr.slice(-500) });
        });
        child.stdin?.on('error', () => undefined); // a hook that exits before it reads its payload
        child.stdin?.end(payload);
      }));
    }
    const seen = (await membersOf(s, cwd)).find((m) => m.session === sid);
    const member = seen === undefined ? null : { alias: seen.alias, state: seen.state, engine: seen.engine?.kind ?? null };
    if (keep) {
      kept = true;
      return { hooks, member, after: null, standIn };
    }
    await standIn.stop();
    const after = (await membersOf(s, cwd)).find((m) => m.session === sid);
    return { hooks, member, after: after === undefined ? null : { state: after.state }, standIn: null };
  } finally {
    if (!kept) await standIn.stop();
  }
}

/** The rows of `sminos list --json` for the project of `cwd` (the scratch's own by default): each member, its engine's facts while one runs. */
export const membersOf = (s: SminosScratch, cwd: string = s.work) => sminosJson<{ session: string; alias: string | null; state: string; engine: { kind: string | null; status: string | null } | null }[]>({ ...s, work: cwd }, ['list', '--json']);

/**
 * That nothing started for `sid` over `ms` after an act that left its wake held: through the whole window no process
 * names it and it stays a stopped member. What broke the quiet, or null.
 */
export async function nothingStarted(s: SminosScratch, sid: string, ms: number): Promise<string | null> {
  const until = Date.now() + ms;
  for (;;) {
    const ps = spawnSync('/bin/ps', ['-Ao', 'pid=,command='], { encoding: 'utf8' });
    const started = namingProcesses(ps.stdout ?? '', sid);
    if (started.length > 0) return `a process started for ${sid}: ${started.join('; ').slice(0, 300)}`;
    const member = await stoppedMemberProblem(s, sid);
    if (member !== null) return member;
    if (Date.now() >= until) return null;
    await new Promise((wait) => setTimeout(wait, 500));
  }
}

/** The asker as the scratch project's members read now: a stopped member, or what it is instead (memberProblem); null when it is one. */
export const stoppedMemberProblem = async (s: SminosScratch, sid: string): Promise<string | null> => memberProblem(await membersOf(s), sid);

/**
 * The log reader's positive control (logControlProblems): `text` said into the scratch project's log from the rig's
 * shell, which is no session, so it is the human's writer's, as a `tasks` notice is, and wakes no one. Its writer and
 * seq, as `sminos say` recorded them.
 */
export async function logControl(s: SminosScratch, text: string): Promise<{ writer: string; seq: number; text: string }> {
  const r = await boardSminos(s, ['say', text]);
  const recorded = r.status === 0 ? recordedOf(r.stdout) : null;
  if (recorded === null) throw new Error(`sminos say exited ${r.status} and recorded nothing the run can read: ${r.stdout.slice(-300)}${r.stderr.slice(-300)}`);
  return { ...recorded, text };
}

/** The project's log from `since`, read whole (`sminos chat --since … --json`): every event, the machine's own included. */
export async function chatSince(s: SminosScratch, since: string): Promise<LogEvent[]> {
  const r = await boardSminos(s, ['chat', '--since', since, '--json']);
  if (r.status !== 0) throw new Error(`sminos chat exited ${r.status}: ${r.stderr.slice(-1_000)}`);
  return jsonLines<LogEvent>(r.stdout, { strict: true }); // a line it dropped could be the notice it is read for
}

/** Every event of the project's log and its host store, every kind, read from their files: what `sminos chat`'s chat-kind window leaves out. */
export function logFileEvents(s: { sminosHome: string }): LogEvent[] {
  const projects = join(s.sminosHome, 'projects');
  if (!existsSync(projects)) return [];
  return readdirSync(projects).flatMap((id) => ['log', 'host'].flatMap((store) => {
    const dir = join(projects, id, store);
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((name) => name.endsWith('.jsonl')).flatMap((name) => jsonLines<LogEvent>(readFileSync(join(dir, name), 'utf8')));
  }));
}

// ---- the transcripts and the spend -----------------------------------------------------------------------------------
/** The session's transcript under the scratch configuration, row by row (a line still being written is left out). */
export function rowsOf(s: { config: string }, sid: string): Row[] {
  const projects = join(s.config, 'projects');
  if (!existsSync(projects)) return [];
  return readdirSync(projects).flatMap((dir) => {
    const file = join(projects, dir, `${sid}.jsonl`);
    return existsSync(file) ? jsonLines<Row>(readFileSync(file, 'utf8')) : [];
  });
}

/** The sessions whose transcripts lie under the scratch configuration, each by its id. */
export function sessionsOf(s: { config: string }): string[] {
  const projects = join(s.config, 'projects');
  if (!existsSync(projects)) return [];
  return [...new Set(readdirSync(projects).flatMap((dir) => readdirSync(join(projects, dir)).filter((n) => n.endsWith('.jsonl')).map((n) => n.slice(0, -'.jsonl'.length))))];
}

/**
 * Every row of every transcript under the scratch configuration (every session's, their subagents'), and how many of
 * their lines do not parse. While sessions run (`live`), a file's last line that is still being written is left out;
 * any other line that does not parse is counted (transcriptRows).
 */
export function allRows(s: { config: string }, live = false): { rows: Row[]; broken: number } {
  const rows: Row[] = [];
  let broken = 0;
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.jsonl')) {
        const read = transcriptRows(readFileSync(path, 'utf8'), live);
        rows.push(...read.rows);
        broken += read.broken;
      }
    }
  };
  walk(join(s.config, 'projects'));
  return { rows, broken };
}

/** The sessions' spend: live while they may still write, whole once nothing runs. */
export function spendNow(s: { config: string }, live: boolean): Spend {
  const { rows, broken } = allRows(s, live);
  return spendOf(rows, broken);
}

/** The run's cap, watched while the sessions run: an unpriced call or the cap passed kills every process of the scratch at once. */
export class SpendGuard {
  tripped: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  constructor(
    private readonly s: { config: string; marks: string[] },
    private readonly budget: number,
    private readonly onTrip: (why: string, killed: string[] | null) => void, // after the kill: the run's own stop
  ) {}

  spend(): Spend {
    return spendNow(this.s, true);
  }

  /** One look: the breach, acted on once, or null. A transcript that cannot be read is a breach too: the cap fails closed. */
  check(): string | null {
    let why: string | null;
    try {
      why = spendBreach(this.spend(), this.budget);
    } catch (error) {
      why = `the sessions' transcripts cannot be read to count their spend (${String(error).slice(0, 200)})`;
    }
    if (why !== null && this.tripped === null) {
      this.tripped = why;
      this.onTrip(why, killMarked(processOps, this.s.marks));
    }
    return why;
  }

  start(every = 2_000): void {
    this.timer = setInterval(() => void this.check(), every);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}

// ---- the engine daemon's directory, outside the scratch --------------------------------------------------------------
/** The engine daemon's directory for this account (board-live.ts's engineDaemonEntry), outside the scratch: /tmp's, whatever TMPDIR says. */
export const ENGINE_DAEMON_DIR = `/tmp/cc-daemon-${process.getuid?.() ?? 0}`;

/** Its entries: none when it does not exist, null when it cannot be read (a listing that failed is never "none"). */
export function engineDaemonEntries(): string[] | null {
  try {
    return readdirSync(ENGINE_DAEMON_DIR);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null;
  }
}

/**
 * The scratch configuration's engine daemon, proven so in one `ps` read (scratchDaemon): held by its pid and the start
 * read with its argv and environment, and its `ps -E` line; null: none runs; undefined: the scan failed. The only
 * process a run signals as that daemon, through `end`, which rechecks that start before each signal.
 */
export function engineDaemonProcess(s: { config: string; marks: string[] }): { held: Held; line: string } | null | undefined {
  const all = processOps.scan();
  return all === null ? undefined : scratchDaemon(all, s.config, s.marks);
}

// ---- the door's environment, which a session it wakes inherits -------------------------------------------------------
/** What the door's checks need of a run's scratch: its homes, its engine directory and engine, and the door's record. */
export interface DoorScratch {
  home: string;
  config: string;
  sminosHome: string;
  bin: string; // the engine's one directory, first on every session's PATH
  claude: string; // <bin>/claude
  doorEnv: string; // where the barrier records the environment of the door's latest call (SMINOS_ENV_RECORD)
  marks: string[];
}

const doorWant = (s: DoorScratch, modelEnv: Record<string, string>): DoorEnvWant => ({ home: s.home, config: s.config, sminosHome: s.sminosHome, bin: s.bin, claude: s.claude, modelEnv });
const firstOnPath = (name: string, path: string): string | null => path.split(delimiter).map((dir) => (dir ? join(dir, name) : '')).find((file) => file !== '' && existsSync(file)) ?? null;
const checkDeps: DoorEnvDeps = { real: (path) => (existsSync(path) ? realpathSync(path) : path), exists: existsSync, firstOnPath };

/**
 * The environment the door ran with at the barrier's latest call, checked (doorEnvProblems): its problems, keys only,
 * or one saying no call was recorded.
 */
export function doorEnvVerdict(s: DoorScratch, modelEnv: Record<string, string>): { problems: string[] } {
  if (!existsSync(s.doorEnv)) return { problems: ['no door call recorded its environment'] };
  return { problems: doorEnvProblems(parseEnv0(readFileSync(s.doorEnv, 'utf8')), doorWant(s, modelEnv), checkDeps) };
}

/**
 * The scratch configuration's engine daemon checked as the door's environment is (daemonEnvProblems): whether one runs,
 * and what is wrong with its environment, keys only. A scan that failed is a problem, never "none runs".
 */
export function daemonVerdict(s: DoorScratch, modelEnv: Record<string, string>): { running: boolean; problems: string[] } {
  const daemon = engineDaemonProcess(s);
  if (daemon === undefined) return { running: false, problems: ['the account’s processes could not be scanned for the engine daemon'] };
  if (daemon === null) return { running: false, problems: [] };
  return { running: true, problems: daemonEnvProblems(daemon.line, doorWant(s, modelEnv), checkDeps) };
}
