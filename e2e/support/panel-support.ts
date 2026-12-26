// C8a's end-to-end support (C8a execution document, M4): the scratch git repository the summary's cases read through
// C4's real git service, and the scenario file derived from C5's nine-sessions.json.
import { isolatedGitEnv } from '../../test/support/git-env';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from './launch';

// ---- the scratch repository --------------------------------------------------------------------------------------------

export interface ScratchRepository {
  dir: string; // the working tree (a real path: C4 reports roots resolved, and the git store matches them)
  git(...args: string[]): string;
  cleanup(): void;
}

// `main` with three commits, the second pushed to a local bare `origin` and tracked (`git branch -u origin/main`), the
// third not pushed; then one tracked file edited by one appended line and one untracked file. So the summary reads
// `⎇ main`, `+1 −0 · 2 files` (1 untracked its tooltip) and `↑1` (named `1 ahead of origin/main`), and no "Open on
// GitHub" (a local remote).
export function scratchRepository(): ScratchRepository {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-panel-repo-')));
  const dir = join(root, 'repo');
  const origin = join(root, 'origin.git');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: isolatedGitEnv(), encoding: 'utf8' }).trim();
  git(root, 'init', '--quiet', '--bare', '-b', 'main', origin);
  mkdirSync(dir);
  git(dir, 'init', '--quiet', '-b', 'main');
  const commit = (file: string, text: string, message: string) => {
    writeFileSync(join(dir, file), text);
    git(dir, 'add', file);
    git(dir, 'commit', '--quiet', '-m', message);
  };
  commit('notes.txt', 'one\n', 'one');
  commit('plan.txt', 'two\n', 'two');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '--quiet', 'origin', 'main');
  git(dir, 'branch', '--quiet', '-u', 'origin/main');
  commit('later.txt', 'three\n', 'three');
  appendFileSync(join(dir, 'notes.txt'), 'edited\n');
  writeFileSync(join(dir, 'untracked.txt'), 'new\n');
  return {
    dir,
    git: (...args) => git(dir, ...args),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

// ---- the scenario (acceptance item 2's product-host cases) ---------------------------------------------------------------

export const CHARTER = 'Charter + research'; // the record pointed at the scratch repository
export const SIDEBAR_DRAG = 'Fix sidebar drag'; // left at its probe directory, which does not exist here

// C5's nine-sessions.json copied as `panel-scenario.json` into `into`, the *Charter + research* record's directory
// rewritten to `directory`; C5's file is not edited. Returns the copy's path.
export function panelScenario(into: string, directory: string): string {
  const scenario = JSON.parse(readFileSync(join(REPO_ROOT, 'test/fixtures/shell/nine-sessions.json'), 'utf8')) as { sessions: { title: { text: string }; directory: string }[] };
  const record = scenario.sessions.find((session) => session.title.text === CHARTER);
  if (!record) throw new Error(`nine-sessions.json has no ${CHARTER}`);
  record.directory = directory;
  const path = join(into, 'panel-scenario.json');
  writeFileSync(path, JSON.stringify(scenario, null, 2));
  return path;
}
