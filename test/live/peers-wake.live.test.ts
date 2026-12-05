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
// The sessions' transcripts are written where the engine writes them, under the person's config home, in the one
// project directory the scratch repository's path names; the teardown retires every seat and removes that directory.
// `claude --bg` launches only in a trusted directory, so the scratch repository is trusted in the person's
// `.claude.json` for the run (again before each spawn, since a running engine can rewrite the file), and its key is
// removed whole at the teardown (support/owner-trust.ts); no other key is touched.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { slugOf } from '../../src/engine-host/fs/paths';
import { createPeersSender, type PeersSender } from '../../src/services/peers/send';
import { atLeast, PEERS_SEND_FLOOR } from '../../src/services/peers/version';
import { boardEnvironment } from '../../src/services/task-board/cli';
import { ownerClaudeJson, trustScratch, untrustScratch } from './support/owner-trust';

const TURN_MS = 300_000; // one Haiku turn of eight calls under a loaded machine
const CALLS = 8;

function realSminos(): { command: string } | { why: string } {
  // macOS: a real sminos and the person's engine login are this Mac's
  if (process.platform !== 'darwin') return { why: 'not macOS' };
  let command = process.env.PEERS_REAL_SMINOS;
  if (command === undefined) {
    try {
      const registry = JSON.parse(readFileSync(join(homedir(), '.claude', 'plugins', 'installed_plugins.json'), 'utf8')) as { plugins?: Record<string, { installPath?: string }[]> };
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
let projectDir = '';
const spawned: string[] = [];

function sminos(...args: string[]): { code: number | null; out: string; err: string } {
  const ran = spawnSync(command, args, { cwd: repo, env, encoding: 'utf8', timeout: 120_000 });
  return { code: ran.status, out: ran.stdout ?? '', err: ran.stderr ?? '' };
}
const rows = (): Row[] => JSON.parse(sminos('list', '--json').out || '[]') as Row[];
const rowOf = (alias: string) => rows().find((row) => row.alias === alias) ?? null;

async function until<T>(read: () => T | null | undefined | false, ms: number, what: string): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value !== null && value !== undefined && value !== false) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(2_000);
  }
}

function spawn(alias: string, task: string): void {
  trustScratch(ownerClaudeJson(env), repo);
  const ran = sminos('spawn', alias, task, '--model', 'haiku');
  if (ran.code !== 0) throw new Error(`sminos spawn ${alias}: exit ${ran.code}: ${ran.err}`);
  spawned.push(alias);
}

const transcriptRows = (session: string): Record<string, unknown>[] => {
  const path = join(projectDir, `${session}.jsonl`);
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
};
const content = (row: Record<string, unknown>): unknown[] => {
  const body = (row.message as { content?: unknown } | undefined)?.content;
  return Array.isArray(body) ? body : [];
};
const toolCalls = (session: string) => transcriptRows(session).flatMap((row) => (row.type === 'assistant' ? content(row).filter((block) => (block as { type?: string }).type === 'tool_use') : []));
const toolResults = (session: string) => transcriptRows(session).flatMap((row) => (row.type === 'user' ? content(row).filter((block) => (block as { type?: string }).type === 'tool_result') : []));

let sender: PeersSender;

beforeAll(() => {
  if (reason !== '') return;
  scratch = realpathSync(mkdtempSync('/tmp/maws-peers-live-'));
  repo = join(scratch, 'work');
  spawnSync('git', ['init', '-q', repo]);
  env = { ...boardEnvironment(process.env), SMINOS_HOME: join(scratch, 'sminos') };
  projectDir = join(homedir(), '.claude', 'projects', slugOf(repo));
  sender = createPeersSender({
    home: Promise.resolve(env.SMINOS_HOME!),
    shell: Promise.resolve(env),
    env: { MAWS_SMINOS_CLI: command },
    configHome: Promise.resolve(join(homedir(), '.claude')),
    locate: { underTest: true },
  });
});

afterAll(() => {
  if (reason !== '') return;
  for (const alias of spawned) sminos('retire', alias);
  if (repo !== '') untrustScratch(ownerClaudeJson(env), repo);
  if (projectDir.includes('maws-peers-live-')) rmSync(projectDir, { recursive: true, force: true });
  rmSync(scratch, { recursive: true, force: true });
});

describe.skipIf(reason !== '')(`the wake against a real sminos and real seats${reason === '' ? '' : ` (skipped: ${reason})`}`, () => {
  it(
    'keeps a long turn the thread started before the send: every call runs to its end, and the message reaches it at a tool round',
    async () => {
      const steps = Array.from({ length: CALLS }, (_, i) => `sleep 4; echo step ${i + 1}`);
      spawn('long', `Run exactly these ${CALLS} Bash commands, one Bash call each, in this order, waiting for each to finish: ${steps.map((step) => `\`${step}\``).join(', ')}. If a note arrives while you work, answer it in one short sentence and carry on with the remaining commands. When all ${CALLS} have run, reply with the single word: done.`);
      const session = await until(() => rowOf('long')?.session, TURN_MS, 'the seat’s session');
      await until(() => toolCalls(session).length >= 1 && rowOf('long')?.state === 'busy', TURN_MS, 'its turn under way');
      const sent = await sender.send(session, 'a note from the person: are you still counting?');
      expect(sent).toMatchObject({ outcome: 'pending', id: expect.stringMatching(/^[0-9a-f]{8}$/) });
      const turnEnded = await until(() => (rowOf('long')?.state === 'idle' ? true : null), TURN_MS, 'its turn’s end');
      expect(turnEnded).toBe(true);
      expect(toolResults(session)).toHaveLength(CALLS); // not stopped: every call ran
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
      await until(() => rowOf('filled')?.state === 'idle', TURN_MS, 'its first turn’s end');
      expect(sminos('retire', 'filled').code).toBe(0);
      const filled = sminos('fill', 'filled', 'Reply with the single word: again.', '--model', 'haiku');
      expect(filled.code, filled.err).toBe(0);
      const second = await until(() => {
        const session = rowOf('filled')?.session;
        return session !== undefined && session !== null && session !== first ? session : null;
      }, TURN_MS, 'the seat filled again');
      const canary = `canary-${Date.now()}`;
      const sent = await sender.send(first, `for the first session only: ${canary}`);
      expect(sent).toMatchObject({ outcome: 'refused', id: null, words: expect.stringMatching(/^no send: session \S+ does not fill seat .*; nothing was recorded$/) });
      await until(() => rowOf('filled')?.state === 'idle', TURN_MS, 'the new session’s turn’s end');
      await sleep(10_000);
      for (const file of readdirSync(projectDir)) {
        if (file.endsWith('.jsonl')) expect(readFileSync(join(projectDir, file), 'utf8'), file).not.toContain(canary);
      }
      expect(second).not.toBe(first);
    },
    TURN_MS * 3,
  );
});
