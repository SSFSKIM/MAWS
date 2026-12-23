// The pinned engine run as a terminal would run it (interactively, in a PTY that can stay live), and what a run spent
// from its journals: what e2e/p1-live.spec.ts keeps of C12's §10 pre-run support (C12 execution document, M6), whose
// spec is deleted. Never the owner's ~/.claude or ~/.claude.json.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { ENGINE_BIN } from '../../test/support/engine-pin'; // FX4: the resolved live engine
import { REPO_ROOT } from './launch';
import { spentUnder } from './live-budget';
import { ptyArgs, terminalEnvironment } from './scratch-env';

// ---- the engine as a terminal runs it ----------------------------------------------------------------------------------

// The terminal's environment for the pinned engine under the scratch home (scratch-env.ts's terminalEnvironment over this
// runner's environment: no CLAUDE* variable of the owner's, E11 W-E, Decision Log 22).
export function terminalEnv(config: string, extra: Record<string, string> = {}): Record<string, string> {
  return terminalEnvironment(config, {}, process.env, extra);
}

// Marks a folder trusted and onboarding done in the scratch home's `.claude.json`, as a terminal's first-run dialogs
// would (so an interactive run goes straight to its prompt).
function trustInScratch(config: string, cwd: string): void {
  const claudeJson = join(config, '.claude.json');
  const state = (existsSync(claudeJson) ? JSON.parse(readFileSync(claudeJson, 'utf8')) : {}) as Record<string, unknown> & { projects?: Record<string, unknown> };
  writeFileSync(claudeJson, JSON.stringify({ ...state, hasCompletedOnboarding: true, theme: 'light', projects: { ...state.projects, [cwd]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }, null, 2));
}

// eslint-disable-next-line no-control-regex -- the terminal's escape sequences are what this strips
const ANSI = /\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\x1b[()][A-Z0-9]/g;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The pinned engine interactively in a PTY (a terminal session), left running until `exit()`: its screen, a prompt
// sender, the session id it writes to the scratch home. `args` may resume (`--resume <id>`). `model` is named by every
// caller (E11 W-E), and `env` adds variables to the terminal's environment (E11's teammate sitting passes
// CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1), set after the scratch home's own.
export interface PtyEngine {
  screen(): string;
  say(text: string): Promise<void>;
  waitFor(re: RegExp, ms: number, what: string): Promise<void>;
  replied(re: RegExp, ms: number): Promise<string>; // an assistant text written since the terminal started that matches
  sessionId(): string;
  exit(): Promise<void>;
  pid: number;
}
export async function ptyEngine(config: string, cwd: string, args: string[], logTo: string, opts: { model: string; env?: Record<string, string> }): Promise<PtyEngine> {
  trustInScratch(config, cwd);
  const pty = createRequire(join(REPO_ROOT, 'package.json'))('node-pty') as typeof import('node-pty');
  const started = Date.now();
  const term = pty.spawn(ENGINE_BIN, ptyArgs(opts.model, args), { name: 'xterm-256color', cols: 120, rows: 40, cwd, env: terminalEnv(config, opts.env) });
  let raw = '';
  term.onData((d) => (raw += d));
  let alive = true;
  const exited = new Promise<void>((resolve) => term.onExit(() => ((alive = false), resolve())));
  const screen = () => raw.replace(ANSI, '');
  const waitFor = async (re: RegExp, ms: number, what: string) => {
    for (const until = Date.now() + ms; Date.now() < until; await pause(250)) if (re.test(screen())) return;
    writeFileSync(logTo, screen());
    throw new Error(`the terminal never showed ${what}:\n${screen().slice(-1500)}`);
  };
  // The caller holds no handle until this returns, so a failure before then ends the engine here.
  try {
    await waitFor(/for shortcuts|❯/, 60_000, 'its prompt');
    await pause(1_500);
  } catch (error) {
    term.kill();
    await Promise.race([exited, pause(5_000)]);
    throw error;
  }
  const projectDir = join(config, 'projects', realpathSync(cwd).replace(/[^a-zA-Z0-9]/g, '-'));
  const sessionId = (): string => {
    const resumed = args.indexOf('--resume');
    if (resumed >= 0) return args[resumed + 1]!;
    const newest = readdirSync(projectDir)
      .filter((f) => f.endsWith('.jsonl') && statSync(join(projectDir, f)).mtimeMs >= started - 1_000)
      .sort((a, b) => statSync(join(projectDir, b)).mtimeMs - statSync(join(projectDir, a)).mtimeMs)[0];
    if (!newest) throw new Error(`no transcript under ${projectDir} since the terminal started`);
    return basename(newest, '.jsonl');
  };

  return {
    pid: term.pid,
    screen,
    waitFor,
    async say(text) {
      term.write(text);
      await pause(500);
      term.write('\r');
    },
    async replied(re, ms) {
      for (const until = Date.now() + ms; Date.now() < until; await pause(500)) {
        let id: string;
        try {
          id = sessionId();
        } catch {
          continue;
        }
        const file = join(projectDir, `${id}.jsonl`);
        if (!existsSync(file)) continue;
        for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
          const r = JSON.parse(line) as { type?: string; timestamp?: string; message?: { content?: unknown } };
          if (r.type !== 'assistant' || !r.timestamp || Date.parse(r.timestamp) < started - 1_000 || !Array.isArray(r.message?.content)) continue;
          const text = (r.message.content as { type: string; text?: string }[]).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
          if (re.test(text)) return text;
        }
      }
      writeFileSync(logTo, screen());
      throw new Error(`the terminal's transcript never held a reply matching ${re}:\n${screen().slice(-1500)}`);
    },
    sessionId,
    async exit() {
      if (alive) {
        term.write('/exit');
        await pause(500);
        term.write('\r');
        await Promise.race([exited, pause(15_000)]);
      }
      if (alive) term.kill();
      writeFileSync(logTo, screen());
    },
  };
}

// ---- spend -------------------------------------------------------------------------------------------------------------

export const transcriptFile = (config: string, cwd: string, sessionId: string): string => join(config, 'projects', realpathSync(cwd).replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`);

// What the run spent: every session under the profile (its launches one cumulative stream, `/clear` segments summed;
// live-budget.ts, spentUnder). A PTY run writes no journal, so its cost is counted only once MAWS resumes it. `journals`
// counts the journal files.
export function journalSpend(userData: string): { usd: number; journals: number } {
  const dir = join(userData, 'engine-host', 'journal');
  const journals = existsSync(dir) ? readdirSync(dir).reduce((n, id) => n + readdirSync(join(dir, id)).filter((f) => f.endsWith('.jsonl')).length, 0) : 0;
  return { usd: Number(spentUnder(userData).toFixed(4)), journals };
}
