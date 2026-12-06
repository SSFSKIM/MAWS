// The Peers spec's M4 against a real sminos and real sessions (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md
// §9; M4's "against a real sminos on a scratch home"; acceptance 9's first half and 17's first): the wake's sender as
// MAWS's spine runs it (src/services/peers/send.ts), over the sminos installed for this user (or the `bin/sminos`
// PEERS_REAL_SMINOS names), 1.84.0 or newer, with a scratch SMINOS_HOME under /tmp and a scratch git repository there as
// the project. Seats are spawned by that sminos, so they are real Claude Code sessions under the person's own engine
// login, on Haiku: a short turn each and one of eight short Bash calls, so it spends a few cents and runs by hand, on a
// Mac, under the load rule:
//
//   MAWS_LIVE=1 pnpm exec vitest run --project live test/live/peers-wake.live.test.ts
//
// - A thread that starts a long turn between the panel's read and the send keeps its turn: the send is accepted while
//   the turn runs, the turn is not stopped and runs every call to its end, and the message reaches it inside the turn,
//   at a tool round (M0's question 4, case 2), where its receipt is read.
// - A seat retired and filled again between the projection and the Send receives nothing: the send naming the old
//   session is refused in sminos's words, and its words are in no transcript of the project.
// (The seatless thread gone with a session of its id on another machine needs no session to run:
// src/services/peers/send.real.test.ts.)
//
// The seats run under an engine config made for the run in the scratch directory (support/engine-config.ts), which
// trusts the scratch repository (`claude --bg` launches only in a trusted directory) and keeps the person's sign-in; the
// person's own config is never written. The sign-in is the person's keychain entry, shared as their own engines share
// it: a token refresh during a run is written back there, as any of their engines' would be. Everything the run's engines write (their supervisor's state, session records,
// transcripts) lands in that config, read back from it here; the teardown retires every seat, waits for their engines
// to exit and removes the scratch directory, and a run stopped before its teardown leaves nothing outside it. The seats
// load sminos's plugin from where the sminos found is installed, with its mods, as on the person's machines; nothing
// else of the person's settings reaches them, so they sign in directly (or by a route the run's own environment carries),
// whichever route the person's settings name.
//
// The route changes with this harness (the Peers branch's closing review, 2026-12-06): a machine whose engines reach the
// model through a gateway named in the person's settings (the Mac mini's) is bypassed, and the seats spend on the
// person's own claude.ai sign-in directly. Every live run needs the owner's yes; the ask names this routing change.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { slugOf } from '../../src/engine-host/fs/paths';
import { createPeersSender, type PeersSender } from '../../src/services/peers/send';
import { atLeast, PEERS_SEND_FLOOR } from '../../src/services/peers/version';
import { boardEnvironment } from '../../src/services/task-board/cli';
import { scratchEngineConfig } from './support/engine-config';

const TURN_MS = 300_000; // one Haiku turn of eight calls under a loaded machine
const CALLS = 8;

function realSminos(): { command: string } | { why: string } {
  // macOS: a real sminos and the person's engine login are this Mac's
  if (process.platform !== 'darwin') return { why: 'not macOS' };
  let command = process.env.PEERS_REAL_SMINOS;
  if (command === undefined) {
    try {
      const registry = JSON.parse(readFileSync(join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'plugins', 'installed_plugins.json'), 'utf8')) as { plugins?: Record<string, { installPath?: string }[]> };
      const installed = registry.plugins?.['sminos@doperpowers']?.[0]?.installPath;
      if (installed !== undefined) command = join(installed, 'bin', 'sminos');
    } catch {
      // no registry: none installed
    }
  }
  if (command === undefined || !existsSync(command)) return { why: 'no sminos is installed for this user, and PEERS_REAL_SMINOS names none' };
  let version: string | null;
  try {
    version = (JSON.parse(readFileSync(join(dirname(dirname(command)), '.claude-plugin', 'plugin.json'), 'utf8')) as { version?: string }).version ?? null;
  } catch {
    version = null;
  }
  if (version === null || !atLeast(version, PEERS_SEND_FLOOR)) return { why: `the sminos found is ${version ?? 'of no readable version'}, below ${PEERS_SEND_FLOOR}` };
  if (spawnSync('claude', ['--version']).status !== 0) return { why: 'no `claude` on the PATH to run a seat' };
  return { command };
}

const found = realSminos();
const reason = 'why' in found ? found.why : '';
const command = 'command' in found ? found.command : '';

type Row = { alias: string; session: string | null; state: string };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let scratch = '';
let repo = '';
let env: Record<string, string> = {};
let configDir = ''; // the run's engine config: every engine file below is read from it
let projectDir = '';
const spawned: string[] = [];

function sminos(...args: string[]): { code: number | null; out: string; err: string } {
  const ran = spawnSync(command, args, { cwd: repo, env, encoding: 'utf8', timeout: 120_000 });
  return { code: ran.status, out: ran.stdout ?? '', err: ran.stderr ?? '' };
}
const rows = (): Row[] => JSON.parse(sminos('list', '--json').out || '[]') as Row[];
const rowOf = (alias: string) => rows().find((row) => row.alias === alias) ?? null;

// `seen` says what was observed at the timeout, so a failed live run names its cause without another run.
async function until<T>(read: () => T | null | undefined | false, ms: number, what: string, seen: () => string = () => ''): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value !== null && value !== undefined && value !== false) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}${seen() === '' ? '' : `; seen: ${seen()}`}`);
    await sleep(2_000);
  }
}

function spawn(alias: string, task: string): void {
  const ran = sminos('spawn', alias, task, '--model', 'haiku');
  if (ran.code !== 0) throw new Error(`sminos spawn ${alias}: exit ${ran.code}: ${ran.err}`);
  spawned.push(alias);
}

// A session's transcript: in the project directory the scratch repository's real path names, or wherever else under
// the run's config's projects the engine wrote it (a launch's cwd is the engine's to resolve).
function transcriptOf(session: string): string | null {
  const named = join(projectDir, `${session}.jsonl`);
  if (existsSync(named)) return named;
  const projects = dirname(projectDir);
  for (const dir of existsSync(projects) ? readdirSync(projects) : []) {
    const path = join(projects, dir, `${session}.jsonl`);
    if (existsSync(path)) return path;
  }
  return null;
}
const transcriptRows = (session: string): Record<string, unknown>[] => {
  const path = transcriptOf(session);
  if (path === null) return [];
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
};
const content = (row: Record<string, unknown>): unknown[] => {
  const body = (row.message as { content?: unknown } | undefined)?.content;
  return Array.isArray(body) ? body : [];
};
const toolCalls = (session: string) => transcriptRows(session).flatMap((row) => (row.type === 'assistant' ? content(row).filter((block) => (block as { type?: string }).type === 'tool_use') : []));
const toolResults = (session: string) => transcriptRows(session).flatMap((row) => (row.type === 'user' ? content(row).filter((block) => (block as { type?: string }).type === 'tool_result') : []));
// A turn has ended once its last assistant row carries no tool call: the reply that closes it.
const turnClosed = (session: string): boolean => {
  const assistant = transcriptRows(session).filter((row) => row.type === 'assistant');
  const last = assistant.at(-1);
  return last !== undefined && !content(last).some((block) => (block as { type?: string }).type === 'tool_use');
};
// The long case's own steps, by the step number its command echoes: the seat may make other calls besides (its brief
// opens with the project chat, and the note may be answered with one), so the steps are counted, never every call.
type Block = { type?: string; id?: string; tool_use_id?: string; is_error?: boolean; input?: { command?: unknown } };
function stepCalls(session: string): Map<string, number> {
  const calls = new Map<string, number>();
  for (const block of toolCalls(session) as Block[]) {
    const step = typeof block.input?.command === 'string' ? /echo step (\d+)/.exec(block.input.command) : null;
    if (step !== null && block.id !== undefined) calls.set(block.id, Number(step[1]));
  }
  return calls;
}
// In the transcript's order, repeats kept: a step answered twice (a delivery that replayed the turn) or out of order
// fails the case's check, which wants 1 to CALLS once each.
function stepsDone(session: string): number[] {
  const calls = stepCalls(session);
  return (toolResults(session) as Block[]).filter((block) => block.is_error !== true && calls.has(block.tool_use_id ?? '')).map((block) => calls.get(block.tool_use_id!)!);
}
const observed = (alias: string, session: string) => () => {
  const calls = (toolCalls(session) as Block[]).map((block) => (typeof block.input?.command === 'string' ? block.input.command.slice(0, 40) : (block as { name?: string }).name ?? '?'));
  return `state ${rowOf(alias)?.state ?? 'no row'}, transcript ${transcriptOf(session) ?? 'not found'}, ${toolResults(session).length} results, steps done [${stepsDone(session).join(',')}], calls ${JSON.stringify(calls)}`;
};

let sender: PeersSender;

beforeAll(() => {
  if (reason !== '') return;
  scratch = realpathSync(mkdtempSync('/tmp/maws-peers-live-'));
  repo = join(scratch, 'work');
  spawnSync('git', ['init', '-q', repo]);
  // The seats' own project settings allow exactly the commands they are asked to run (and the project chat their brief
  // reads first), so no permission prompt that no one answers holds a turn as `waiting`; nothing else is allowed, and
  // the file goes with the repository at the teardown.
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude', 'settings.json'), `${JSON.stringify({ permissions: { allow: ['Bash(sleep:*)', 'Bash(echo:*)', 'Bash(sminos chat:*)'] } }, null, 2)}\n`);
  // sminos's plugin (the directory its `bin/sminos` is in) with its mods: the seat's hook claims its launch for sminos,
  // and the bridge beside it carries a send into a running turn, as on the person's machines.
  const engine = scratchEngineConfig(join(scratch, 'engine'), {
    trusted: [repo],
    settings: { skipAutoPermissionPrompt: true, env: { CLAUDE_CODE_PLUGIN_DIRS: dirname(dirname(command)), CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1' } },
    owner: process.env,
  });
  configDir = engine.configDir;
  env = { ...boardEnvironment(process.env), ...engine.env, SMINOS_HOME: join(scratch, 'sminos') };
  projectDir = join(configDir, 'projects', slugOf(repo));
  // Signed in before anything is spawned, so a run that cannot be names why instead of timing out on its first seat.
  const auth = spawnSync('claude', ['auth', 'status', '--json'], { cwd: scratch, env, encoding: 'utf8', timeout: 60_000 });
  let signedIn = false;
  try {
    signedIn = (JSON.parse(auth.stdout ?? '') as { loggedIn?: unknown }).loggedIn === true;
  } catch {
    // no answer to read: not signed in, as far as the run can tell
  }
  if (!signedIn) throw new Error('the run’s engine config is not signed in: its sessions use the person’s Claude Code sign-in (`claude auth login`), which `claude auth status` does not report');
  sender = createPeersSender({
    home: Promise.resolve(env.SMINOS_HOME!),
    shell: Promise.resolve(env),
    env: { MAWS_SMINOS_CLI: command },
    configHome: Promise.resolve(configDir),
    locate: { underTest: true },
  });
});

// Whether an engine process still runs in the scratch repository, by the run's config's session records: the scratch
// directory is removed only after the last, so no engine writes into it while it goes.
function engineRunsHere(): boolean {
  if (configDir === '') return false; // the run stopped before it made its config: no engine of its own
  const records = join(configDir, 'sessions');
  for (const file of existsSync(records) ? readdirSync(records).filter((name) => name.endsWith('.json')) : []) {
    try {
      const record = JSON.parse(readFileSync(join(records, file), 'utf8')) as { cwd?: string; pid?: number };
      if (record.cwd !== repo || typeof record.pid !== 'number') continue;
      process.kill(record.pid, 0);
      return true;
    } catch {
      // a record being rewritten, or its process gone
    }
  }
  return false;
}

afterAll(async () => {
  if (reason !== '') return;
  for (const alias of spawned) sminos('retire', alias);
  for (const end = Date.now() + 60_000; engineRunsHere() && Date.now() < end; ) await sleep(1_000);
  rmSync(scratch, { recursive: true, force: true });
}, 300_000); // three retires and the engines' exit

// A failed case keeps its seats' transcripts, which the teardown would remove, under test-results/ (the evidence a live
// run keeps beside its log); a passing case keeps nothing.
const caseSessions: string[] = [];
beforeEach(() => {
  caseSessions.length = 0;
});
afterEach((ctx) => {
  if (ctx.task.result?.state !== 'fail') return;
  const kept = join(process.cwd(), 'test-results', 'peers-wake-live');
  mkdirSync(kept, { recursive: true });
  for (const session of caseSessions) {
    const path = transcriptOf(session);
    if (path !== null) copyFileSync(path, join(kept, `${ctx.task.name.slice(0, 24).replace(/[^a-z]+/gi, '-')}-${session}.jsonl`));
  }
});

describe.skipIf(reason !== '')(`the wake against a real sminos and real seats${reason === '' ? '' : ` (skipped: ${reason})`}`, () => {
  it(
    'keeps a long turn the thread started before the send: every call runs to its end, and the message reaches it at a tool round',
    async () => {
      const steps = Array.from({ length: CALLS }, (_, i) => `sleep 4; echo step ${i + 1}`);
      spawn('long', `Run exactly these ${CALLS} Bash commands, one Bash call each, in this order, waiting for each to finish: ${steps.map((step) => `\`${step}\``).join(', ')}. If a note arrives while you work, answer it in one short sentence and carry on with the remaining commands. When all ${CALLS} have run, reply with the single word: done.`);
      const session = await until(() => rowOf('long')?.session, TURN_MS, 'the seat’s session');
      // Under way: a step called and not every step answered, read from the transcript rather than sminos's state word.
      caseSessions.push(session);
      await until(() => stepCalls(session).size >= 1 && stepsDone(session).length < CALLS, TURN_MS, 'its turn under way', observed('long', session));
      const sent = await sender.send(session, 'a note from the person: are you still counting?');
      expect(sent).toMatchObject({ outcome: 'pending', id: expect.stringMatching(/^[0-9a-f]{8}$/) });
      const turnEnded = await until(() => (stepsDone(session).length >= CALLS && turnClosed(session) && rowOf('long')?.state === 'idle' ? true : null), TURN_MS, 'its turn’s end', observed('long', session));
      expect(turnEnded).toBe(true);
      expect(stepsDone(session), observed('long', session)()).toEqual(Array.from({ length: CALLS }, (_, i) => i + 1)); // not stopped: every step ran
      expect(JSON.stringify(transcriptRows(session))).not.toContain('[Request interrupted');
      expect(await sender.seen(session, sent.id!)).toBe(true);
    },
    TURN_MS * 3,
  );

  it(
    'delivers nothing to a seat retired and filled again since: refused in sminos’s words, the words in no transcript',
    async () => {
      spawn('filled', 'Reply with the single word: ready.');
      const first = await until(() => rowOf('filled')?.session, TURN_MS, 'the seat’s first session');
      caseSessions.push(first);
      await until(() => turnClosed(first) && rowOf('filled')?.state === 'idle', TURN_MS, 'its first turn’s end', observed('filled', first));
      expect(sminos('retire', 'filled').code).toBe(0);
      const filled = sminos('fill', 'filled', 'Reply with the single word: again.', '--model', 'haiku');
      expect(filled.code, filled.err).toBe(0);
      const second = await until(() => {
        const session = rowOf('filled')?.session;
        return session !== undefined && session !== null && session !== first ? session : null;
      }, TURN_MS, 'the seat filled again');
      caseSessions.push(second);
      const canary = `canary-${Date.now()}`;
      const sent = await sender.send(first, `for the first session only: ${canary}`);
      expect(sent).toMatchObject({ outcome: 'refused', id: null, words: expect.stringMatching(/^no send: session \S+ does not fill seat .*; nothing was recorded$/) });
      await until(() => turnClosed(second) && rowOf('filled')?.state === 'idle', TURN_MS, 'the new session’s turn’s end', observed('filled', second));
      await sleep(10_000);
      // Not vacuous: both sessions' transcripts are read, from the directories they are in.
      const read = [transcriptOf(first), transcriptOf(second)];
      expect(read).not.toContain(null);
      for (const dir of new Set(read.map((path) => dirname(path!)))) {
        for (const file of readdirSync(dir)) {
          if (file.endsWith('.jsonl')) expect(readFileSync(join(dir, file), 'utf8'), file).not.toContain(canary);
        }
      }
      expect(second).not.toBe(first);
    },
    TURN_MS * 3,
  );
});
