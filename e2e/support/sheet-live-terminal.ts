// The question sheet's C3 live check, its own part (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md, M6
// and S17; e2e/sheet-live.rig.ts drives it): a real terminal session, a real model and the real `sminos`, set up as C2's
// own live check sets its sessions up (doperpowers' sminos/tests/mods/live-sheet-check.py): one scratch root whose HOME
// holds the engine's config directory, one scratch sminos home, a scratch project, C2's stand-in surface, and the
// terminal's `claude` in a tmux server of this run's own, loading the doperpowers checkout's plugin with function hooks
// and the sheet's setting on. The app the rig starts shares the config directory and the sminos home, so it sees the
// terminal's session and its record. Here: the run's configuration, its scratch, the session's idleness, and the
// record and transcript as the run keeps and reads them; what the live rigs share is e2e/support/sheet-live.ts.
// Nothing here names a machine, an account or a home: every location comes from the run's environment (`liveConfig`).
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, writeFileSync, writeSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { remainingNames, scrubTranscript, type ScrubNames } from '../../test/support/transcript-scrub';
import { REPO_ROOT } from './launch';
import type { ModelStub } from './model-stub';
import {
  blocksOf, capOf, freshOutside, LIVE_MAX_OUTPUT_TOKENS, ping, quote, recordDir, SHEET_TOOL, sminosEnv, textOf, transcriptFile, until,
  type DeliveryBlock, type LiveConfig, type Scratch, type TranscriptRow,
} from './sheet-live';

// C2's live check's GATEWAY_KEYS and BASE_KEYS (live-bridge-check.py): what of the caller's environment the terminal gets.
const GATEWAY_KEYS = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY'] as const;
const BASE_KEYS = ['PATH', 'LANG', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR'] as const;

export function liveConfig(env: NodeJS.ProcessEnv = process.env): LiveConfig {
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`the sheet's live check needs ${name} (the rig's header says what each variable names)`);
    return value;
  };
  const doperpowers = need('SHEET_LIVE_DOPERPOWERS');
  for (const part of ['sminos/bin/sminos', 'sminos/tests/sheet_surface.py', 'sminos/.claude-plugin']) {
    if (!existsSync(join(doperpowers, part))) throw new Error(`SHEET_LIVE_DOPERPOWERS has no ${part}: not a doperpowers checkout with the sheet`);
  }
  const claude = env.SHEET_LIVE_CLAUDE ?? onPath('claude', env.PATH ?? '');
  if (claude === null) throw new Error('no `claude` on PATH: name the terminal’s engine in SHEET_LIVE_CLAUDE');
  const gateway = Object.fromEntries(GATEWAY_KEYS.flatMap((key) => (env[key] ? [[key, env[key]!]] : [])));
  if (!/^http:\/\//.test(gateway.ANTHROPIC_BASE_URL ?? '')) throw new Error('the sheet’s live check needs ANTHROPIC_BASE_URL, the model gateway’s http address, which its guard forwards to');
  return { doperpowers, out: freshOutside(need('SHEET_LIVE_OUT'), REPO_ROOT), claude, model: env.SHEET_LIVE_MODEL ?? 'haiku', gateway, capUsd: capOf(env), keep: env.SHEET_LIVE_KEEP === '1' };
}

/**
 * The terminal's gateway variables with its base address the guard's: the gateway's model list is not the guard's to
 * serve, so the terminal is not told to ask for one; and its answers bounded by the engine's own setting
 * (LIVE_MAX_OUTPUT_TOKENS), which the guard's bound takes as each request's max_tokens.
 */
export function guarded(cfg: LiveConfig, guard: ModelStub): LiveConfig {
  const gateway: Record<string, string> = { ...cfg.gateway, ANTHROPIC_BASE_URL: guard.url, CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(LIVE_MAX_OUTPUT_TOKENS) };
  delete gateway.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY;
  return { ...cfg, gateway };
}

function onPath(name: string, path: string): string | null {
  for (const dir of path.split(delimiter)) if (dir && existsSync(join(dir, name))) return join(dir, name);
  return null;
}

/** README.md of the scratch project: the file the agent's second question references. */
export const README = ['# Harbour timetable', '', 'Imports the ferry timetable and prints the week’s sailings.', '', 'The importer reads one CSV per route.', ''].join('\n');

/**
 * The run's scratch root: short, under /tmp, as C2's (a bridge's socket path under the sminos home must fit 103 bytes);
 * by its real path, the one the engine runs in (macOS's /tmp is a link) and so the one its trust and its transcript's
 * folder are keyed by. Made apart from its contents, so its removal is registered before anything is written in it.
 */
export function scratchRoot(): string {
  return realpathSync(mkdtempSync('/tmp/qsl.'));
}

export function writeScratch(cfg: LiveConfig, root: string): Scratch {
  const home = join(root, 'home');
  const config = join(home, '.claude');
  const sminosHome = join(root, 's');
  const work = join(root, 'work');
  const sminos = join(cfg.doperpowers, 'sminos/bin/sminos');
  mkdirSync(config, { recursive: true });
  mkdirSync(sminosHome, { mode: 0o700 });
  mkdirSync(work);
  writeFileSync(join(work, 'README.md'), README);
  writeFileSync(join(work, 'routes.csv'), 'route,from,to\nR1,North Quay,Isle Pier\n');
  const trusted = { hasTrustDialogAccepted: true };
  writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [work]: trusted } }));
  // the sheet's tool and the reads and listings a "keep working" turn makes run without a prompt, so nothing but the
  // sheet's questions waits on the person while the steps run
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ permissions: { allow: [SHEET_TOOL, 'Bash(ls:*)', 'Read', 'Glob', 'Grep', 'LS'] } }));
  execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', work]);
  const scratch: Scratch = { root, home, config, sminosHome, work, envFile: join(root, 'env'), sminos, plugin: join(cfg.doperpowers, 'sminos') };
  const env: Record<string, string> = {
    ...Object.fromEntries(BASE_KEYS.flatMap((key) => (process.env[key] ? [[key, process.env[key]!]] : []))),
    ...cfg.gateway,
    PATH: [dirname(cfg.claude), process.env.PATH ?? '/usr/bin:/bin'].join(delimiter),
    TERM: 'xterm-256color',
    HOME: home,
    CLAUDE_CONFIG_DIR: config,
    SMINOS_HOME: sminosHome,
    CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1',
    SMINOS_QUESTION_SHEET: '1',
    DISABLE_AUTOUPDATER: '1',
  };
  const fd = openSync(scratch.envFile, 'wx', 0o600);
  writeSync(fd, Object.entries(env).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `export ${k}=${quote(v)}\n`).join(''));
  closeSync(fd);
  const init = sminosRun(scratch, ['project', 'init', '--name', 'qslive'], { cwd: work });
  if (init.status !== 0) throw new Error(`sminos project init failed: ${init.stderr}`);
  return scratch;
}

function sminosRun(s: Scratch, args: string[], opts: { cwd?: string; input?: string } = {}) {
  return spawnSync(s.sminos, args, { cwd: opts.cwd ?? s.work, env: sminosEnv(s), input: opts.input, encoding: 'utf8', timeout: 60_000 });
}

/** The session idle for two seconds running: no main turn, by its bridge. */
export async function idle(s: Scratch, sid: string, ms = 240_000): Promise<void> {
  let calm: number | null = null;
  await until('the session idle', ms, async () => {
    const state = await ping(s, sid);
    if (state === null || state.mainTurn !== null) {
      calm = null;
      return false;
    }
    calm ??= Date.now();
    return Date.now() - calm >= 2_000;
  });
}

/** Whether the session has a sheet record. */
export const hasRecord = (s: Scratch, sid: string) => existsSync(join(recordDir(s, sid), 'state.json'));

/** `sminos sheet show --session <sid> --json`: the model, as the real command computes it. */
export function show(s: Scratch, sid: string): { open: { id: string }[]; pending: { key: string; id: string }[]; closed: Record<string, { how: string }>; sent: { key: string; state: string }[] } {
  const r = sminosRun(s, ['sheet', 'show', '--session', sid, '--json']);
  if (r.status !== 0) throw new Error(`sheet show exited ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout) as ReturnType<typeof show>;
}

/** The record as it stands, kept under `dir`: state.json, inbox.jsonl and `show --json`. */
export function keepRecord(s: Scratch, sid: string, dir: string): void {
  mkdirSync(dir, { recursive: true });
  for (const name of ['state.json', 'inbox.jsonl']) if (existsSync(join(recordDir(s, sid), name))) copyFileSync(join(recordDir(s, sid), name), join(dir, name));
  const r = sminosRun(s, ['sheet', 'show', '--session', sid, '--json']);
  writeFileSync(join(dir, 'show.json'), r.status === 0 ? r.stdout : `exit ${r.status}: ${r.stderr}`);
}

/** The envelopes the transcript holds, as C2's live check reads them: a hook's added context, or the plugin's prompt. */
export function envelopes(rows: TranscriptRow[]): { index: number; parent: string | null; kind: string; text: string; blocks: DeliveryBlock[] }[] {
  return rows.flatMap((row, index) => {
    const texts: { kind: string; text: string }[] = [];
    if (row.type === 'attachment' && row.attachment?.type === 'hook_additional_context') {
      const content = row.attachment.content;
      for (const text of Array.isArray(content) ? content : [content]) if (typeof text === 'string') texts.push({ kind: row.attachment.hookName ?? 'hook', text });
    } else if (row.type === 'user' && JSON.stringify(row.origin) === JSON.stringify({ kind: 'plugin', name: 'sminos' })) {
      texts.push({ kind: 'plugin', text: textOf(row.message?.content) });
    }
    return texts.map(({ kind, text }) => ({ index, parent: row.parentUuid ?? null, kind, text, blocks: blocksOf(text) }));
  });
}

/** Each assistant message after row `since`, its text blocks joined (the engine writes one row per content block). */
export function messagesAfter(rows: TranscriptRow[], since: number): string[] {
  const byMessage = new Map<string, string[]>();
  for (const row of rows.slice(since + 1)) {
    if (row.type !== 'assistant') continue;
    const id = String((row.message as { id?: string } | undefined)?.id ?? row.uuid);
    const text = textOf(row.message?.content);
    if (text !== '') byMessage.set(id, [...(byMessage.get(id) ?? []), text]);
  }
  return [...byMessage.values()].map((texts) => texts.join('\n'));
}

/**
 * The session's transcript kept under `dir`, scrubbed (test/support/transcript-scrub.ts): never the raw rows, so the
 * recording can be committed as it is. A name the scrub left in it fails the recording, naming it.
 */
export function recordTranscript(s: Scratch, sid: string, dir: string): void {
  const file = transcriptFile(s, sid);
  if (file === null) return;
  const names: ScrubNames = { project: s.work, scratch: s.root, home: userInfo().homedir, account: userInfo().username, host: hostname() };
  const rows = readFileSync(file, 'utf8').split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as Record<string, unknown>);
  const text = scrubTranscript(rows, names).map((row) => JSON.stringify(row)).join('\n') + '\n';
  const left = remainingNames(text, names);
  if (left.length > 0) throw new Error(`the recording still names ${left.length} of the account, the machine or the scratch after its scrub; not kept`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'session.jsonl'), text);
  if (existsSync(join(dirname(file), sid, 'subagents'))) writeFileSync(join(dir, 'SUBAGENTS'), 'the session ran subagents, whose rows are not recorded\n');
}
