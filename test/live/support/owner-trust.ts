// A scratch directory trusted in the person's own Claude Code config for one live run, and untrusted after it. For a live
// test whose sessions run under the person's engine login rather than a scratch CLAUDE_CONFIG_DIR: sminos launches its
// seats with `claude --bg`, which refuses a directory whose trust prompt was never accepted ("Workspace not trusted").
// Only the one key, the scratch directory's real path, is ever written or removed; the rest of the file is kept as read.
// Each write goes through a sibling file renamed over the real one (a symlinked config is followed, never replaced), so
// an engine reading the file never sees half of it. An engine that rewrites the file at the same moment can drop the
// key again, so a caller trusts again before each launch.
import { existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';

type ClaudeJson = { projects?: Record<string, unknown> } & Record<string, unknown>;

// The file the engine keeps its per-project trust in: `.claude.json` in CLAUDE_CONFIG_DIR when set, else in the home.
export function ownerClaudeJson(env: Record<string, string | undefined>): string {
  return env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : join(homedir(), '.claude.json');
}

// The one shape of directory this module writes a key for: a real path under the temp roots, made for this run.
function assertScratch(dir: string): void {
  const roots = ['/private/tmp/', '/tmp/', `${realpathSync(process.env.TMPDIR ?? '/tmp')}${sep}`];
  const real = existsSync(dir) ? realpathSync(dir) : null; // a directory that is not there is refused like any other
  if (real !== dir || !roots.some((root) => dir.startsWith(root))) throw new Error(`refusing to change trust for ${dir}: not a real path under the temp directory`);
}

function rewrite(file: string, change: (doc: ClaudeJson) => boolean): void {
  const target = realpathSync(file);
  const doc = JSON.parse(readFileSync(target, 'utf8')) as ClaudeJson;
  if (!change(doc)) return;
  const next = `${target}.maws-live-${process.pid}`;
  writeFileSync(next, `${JSON.stringify(doc, null, 2)}\n`, { mode: statSync(target).mode & 0o777 });
  renameSync(next, target);
}

// Trusts `dir` (adds its key, or sets trust on the key the engine has since added). True when the key was written.
export function trustScratch(file: string, dir: string): boolean {
  assertScratch(dir);
  if (!existsSync(file)) throw new Error(`no Claude Code config at ${file} to trust ${dir} in`);
  let wrote = false;
  rewrite(file, (doc) => {
    const was = doc.projects?.[dir] as Record<string, unknown> | undefined;
    if (was?.hasTrustDialogAccepted === true) return false;
    doc.projects = { ...doc.projects, [dir]: { ...was, hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } };
    return (wrote = true);
  });
  return wrote;
}

// Removes `dir`'s key whole: the directory was made for the run, so the key, with whatever the engine recorded under it,
// did not exist before the run.
export function untrustScratch(file: string, dir: string): void {
  assertScratch(dir);
  if (!existsSync(file)) return;
  rewrite(file, (doc) => {
    if (doc.projects === undefined || !(dir in doc.projects)) return false;
    delete doc.projects[dir];
    return true;
  });
}
