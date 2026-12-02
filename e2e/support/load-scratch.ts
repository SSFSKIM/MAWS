// The load scene's scratch (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1): what the scene
// reads from its switches, the project folder (a linked git worktree of this repository, `node_modules` present and a
// few uncommitted edits, so the git watch, the common `.git` watch and Review have real work), the probe's line files,
// and the stub engines' counts files. Nothing here drives the app.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOAD_HEAD_PRODUCT, windowPlan, type PlannedWindow, type ProbeLine, type StubCounts } from '../../test/support/load';
import { REPO_ROOT } from './launch';

export interface LoadConfig {
  mode: 'counted' | 'measured' | 'diag';
  windows: PlannedWindow[];
  sessions: number; // live sessions on the stub engine
  tabs: number; // of them, in tabs
  ab: boolean; // base, tested, base over the peer build
  peerRoot: string | null; // the base build's checkout (MAWS_E2E_PEER_ROOT)
  headProduct: string | null; // the commit whose src/ the tested arm must be (MAWS_LOAD_HEAD_PRODUCT, else LOAD_HEAD_PRODUCT)
}

/** The run's switches (Interfaces §B), as the package scripts set them. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): LoadConfig {
  const mode = env.MAWS_LOAD_DIAG === '1' ? 'diag' : env.MAWS_LOAD_PERF === '1' ? 'measured' : 'counted';
  const int = (name: string, fallback: number) => {
    const value = Number(env[name] ?? fallback);
    if (!Number.isInteger(value) || value < 1) throw new Error(`${name} is not a count: ${env[name]}`);
    return value;
  };
  const sessions = int('MAWS_LOAD_SESSIONS', 10);
  const tabs = int('MAWS_LOAD_TABS', 5);
  if (tabs > sessions || sessions < 4 || tabs < 3) throw new Error(`the scene needs at least four sessions and three tabs, no more tabs than sessions: ${sessions} sessions, ${tabs} tabs`);
  return {
    mode,
    windows: mode === 'diag' ? [] : windowPlan(mode, env.MAWS_LOAD_WINDOWS ?? ''),
    sessions,
    tabs,
    ab: env.MAWS_LOAD_AB === '1',
    peerRoot: env.MAWS_E2E_PEER_ROOT || null,
    headProduct: env.MAWS_LOAD_HEAD_PRODUCT || LOAD_HEAD_PRODUCT,
  };
}

// The edits left uncommitted in the checkout: two tracked files changed and one file added, so its status and Review's
// diff are not empty.
const EDITS: { path: string; append: string }[] = [
  { path: 'README.md', append: '\nA line the load scene added.\n' },
  { path: 'src/shared/graph/ids.ts', append: '\n// a line the load scene added\n' },
];

/** A linked worktree of this repository at HEAD under `root`, with this checkout's `node_modules` linked in and the edits made. */
export function makeCheckout(root: string): string {
  const checkout = join(root, 'checkout');
  execFileSync('git', ['-C', REPO_ROOT, 'worktree', 'add', '--quiet', '--detach', checkout, 'HEAD'], { stdio: 'pipe' });
  symlinkSync(join(REPO_ROOT, 'node_modules'), join(checkout, 'node_modules'));
  for (const { path, append } of EDITS) appendFileSync(join(checkout, path), append);
  mkdirSync(join(checkout, 'notes'), { recursive: true });
  writeFileSync(join(checkout, 'notes', 'load-scene.md'), '# Notes\n\nA file the load scene added.\n');
  return checkout;
}

/** The checkout as the scene first left it (between arms): the stubs' tool files gone, the edits as made. */
export function resetCheckout(checkout: string): void {
  execFileSync('git', ['-C', checkout, 'checkout', '--quiet', '--', '.'], { stdio: 'pipe' });
  execFileSync('git', ['-C', checkout, 'clean', '-fdq', '-e', 'node_modules'], { stdio: 'pipe' });
  for (const { path, append } of EDITS) appendFileSync(join(checkout, path), append);
  mkdirSync(join(checkout, 'notes'), { recursive: true });
  writeFileSync(join(checkout, 'notes', 'load-scene.md'), '# Notes\n\nA file the load scene added.\n');
}

/** The linked worktree removed and its registration pruned, whatever state it is in. */
export function removeCheckout(checkout: string): void {
  spawnSync('git', ['-C', REPO_ROOT, 'worktree', 'remove', '--force', checkout], { stdio: 'ignore' });
  spawnSync('git', ['-C', REPO_ROOT, 'worktree', 'prune'], { stdio: 'ignore' });
}

/** Every line of every probe file in `dir` (Interfaces §A: `<role>-<pid>.jsonl`), a line that does not parse skipped. */
export function probeLines(dir: string): ProbeLine[] {
  if (!existsSync(dir)) return [];
  const lines: ProbeLine[] = [];
  for (const name of readdirSync(dir)) {
    if (!/^(main|mawsd|engine-host|pty-host|render-host)-\d+\.jsonl$/.test(name)) continue;
    for (const text of readFileSync(join(dir, name), 'utf8').split('\n')) {
      if (!text) continue;
      try {
        lines.push(JSON.parse(text) as ProbeLine);
      } catch {
        // a line cut by a read during its write
      }
    }
  }
  return lines;
}

/** The stub engines' counts files in `dir` (one per stub process, `<session>-<pid>.json`), by session id. */
export function stubCounts(dir: string): Map<string, StubCounts[]> {
  const out = new Map<string, StubCounts[]>();
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      const counts = JSON.parse(readFileSync(join(dir, name), 'utf8')) as StubCounts;
      out.set(counts.sessionId, [...(out.get(counts.sessionId) ?? []), counts]);
    } catch {
      // written by rename, so never half a file; anything else here is not a counts file
    }
  }
  return out;
}

/** The commit HEAD is, in full. */
export const headCommit = (cwd: string = REPO_ROOT): string => execFileSync('git', ['-C', cwd, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

/** Runs git in a checkout (the product's build), for productRefusal: the pinned commit fetched first when a shallow checkout lacks it. */
export const gitIn =
  (cwd: string) =>
  (args: readonly string[]): { status: number | null; stderr: string } => {
    const pinned = args[2];
    if (pinned && spawnSync('git', ['-C', cwd, 'cat-file', '-e', `${pinned}^{commit}`]).status !== 0) spawnSync('git', ['-C', cwd, 'fetch', '--quiet', '--depth=1', '--no-tags', 'origin', pinned], { stdio: 'ignore' });
    const run = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
    return { status: run.status, stderr: run.stderr };
  };

/** The stub processes the starts file lists (one line per start but a `--version` probe): pid, launch id and start time, in ms. */
export function stubStarts(file: string): { pid: number; launch: string; at: number; sessionId: string | null }[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { pid: number; launch: string; at: number; sessionId: string | null });
}

/**
 * The pinned product's own build (Design §1, Landing 1's retrospective comparison): the tested arm runs the product commit
 * exactly, apart from the driver whose scene drives it. Built as the gate builds a peer (.github/scripts/gate-peer.sh
 * prepare, the harness variant), in a worktree at `dir`; answers why it is refused when the build is not that commit.
 */
export const PRODUCT_BUILD_MS = 18 * 60_000;
export async function prepareProduct(commit: string, dir: string): Promise<string | null> {
  // its own deadline (the spec's timeout allows 20 minutes for it), the build in a process group of its own, killed
  // whole at the deadline, so a hung fetch or install fails the run and its teardown runs rather than holding the lane
  const child = spawn('bash', [join(REPO_ROOT, '.github', 'scripts', 'gate-peer.sh'), 'prepare', commit, dir, 'harness'], { cwd: REPO_ROOT, stdio: 'inherit', detached: true });
  const code = await new Promise<number | null>((resolve, reject) => {
    const deadline = setTimeout(() => {
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {
        // the group is gone
      }
      reject(new Error(`the pinned product's build did not finish in ${PRODUCT_BUILD_MS / 60_000} minutes`));
    }, PRODUCT_BUILD_MS);
    child.once('exit', (exit) => (clearTimeout(deadline), resolve(exit)));
    child.once('error', (error) => (clearTimeout(deadline), reject(error)));
  });
  if (code !== 0) return `the pinned product's build failed: gate-peer.sh prepare exited ${code}`;
  const head = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  return head === commit ? null : `the product build at ${dir} is ${head}, not the pinned product ${commit}`;
}

/** The product's worktree removed and its registration pruned. */
export const removeProduct = removeCheckout;
