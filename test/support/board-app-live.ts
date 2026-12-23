// What the Task Board's MAWS-app live run (e2e/board-live.rig.ts; docs/doperpowers/plans/2026-11-29-task-board-b3-
// maws-app.md, M5) decides without the app, an engine or a daemon: its variables, the engine MAWS launches inside the
// run's scratch, what a process the app started must carry to count as the run's, what the door was handed, and what of
// a log may go into evidence a public repository's gate uploads. Pure but for the wrapper's text;
// board-app-live.test.ts holds the launch's scratch and what the evidence may name. B2's run's equivalents, which this reuses, are board-live.ts's.
import { commandOf } from './board-live-lifecycle';
import { DOPERPOWERS_SOURCE, engineOf, envHas, envValue, freshEvidence, partialOf, PINNED_MODEL, RELAY_TOKEN, type ConfigDeps, type Row } from './board-live';
import { readNotice } from './task-notice';

/**
 * The rig's last step that a run may stop after (BOARD_APP_UNTIL): Concrete Steps' M5 list to step 8, the switch, then
 * the Task Board's B6 steps 9 to 14 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, M6), its B7
 * steps 15 to 22 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M8) and its B8 steps 23 to 30
 * (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, M3) and 31 to 38 (the same document's M6), its B10 step 39
 * (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md, M2), and its B9 steps 40 to 48
 * (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md, M3), the dry run's alone.
 */
export const APP_LAST_STEP = 48;
/** A paid run's last step: B6's steps (9 to 14), B7's (15 to 22), B8's (23 to 38), B10's (39) and B9's (40 to 48) never run in one (each one's M6, M8, M3 and M6, M2, and M3), so a paid run that reaches 8 is whole. */
export const APP_LIVE_LAST_STEP = 8;
/** The variable of a dry run, which spends nothing: never `MAWS_*LIVE*`, which the gate tool refuses without --live. */
export const APP_DRY = 'BOARD_APP_DRY';

/** What the run is given, every field with a default but the evidence's freshness. */
export interface BoardAppConfig {
  doperpowers: string; // BOARD_APP_DOPERPOWERS: a git source (URL or path) the run clones; DOPERPOWERS_SOURCE
  ref: string; // BOARD_APP_DOPERPOWERS_REF: the branch or commit checked out; main
  out: string; // BOARD_APP_OUT: a new directory for the evidence; <checkout>/test-results/board-app-live
  claude: string; // BOARD_APP_CLAUDE: the engine every session runs; `claude` on PATH, else ~/.local/bin/claude
  model: string; // PINNED_MODEL, always
  budget: number; // BOARD_APP_BUDGET: US$, the run's own cap on the sessions' spend, watched while they run; 1
  until: number; // BOARD_APP_UNTIL: the last step to run; APP_LAST_STEP
  partial: boolean; // until short of the kind's last step (partialOf): the evidence says so and the run fails its acceptance
  dry: boolean; // BOARD_APP_DRY=1: every step as the paid run takes it, the model's replies scripted (dryReply), nothing forwarded; never an acceptance
}

/**
 * The run's variables. The model is reached as MAWS reaches it for a session on the gateway route, through the run's
 * model stand-in (which, in a paid run alone, forwards to ClaudeUsage's relay): the app's launch drops the runner's
 * ANTHROPIC_* variables, so there is no other route to name.
 */
export function boardAppConfig(env: Record<string, string | undefined>, deps: ConfigDeps): BoardAppConfig {
  const budget = Number(env.BOARD_APP_BUDGET ?? 1);
  if (!Number.isFinite(budget) || budget <= 0) throw new Error('BOARD_APP_BUDGET is the run’s cap in US$, a positive number');
  const until = Number(env.BOARD_APP_UNTIL ?? APP_LAST_STEP);
  if (!Number.isInteger(until) || until < 0 || until > APP_LAST_STEP) throw new Error(`BOARD_APP_UNTIL is the last step to run, a whole number from 0 to ${APP_LAST_STEP}`);
  if (env[APP_DRY] && env[APP_DRY] !== '1') throw new Error(`${APP_DRY} is 1 for a dry run, or unset`);
  // e2e/support/launch.ts would launch that app instead of out/, and a packaged app's engine host passes its own tell mod
  if (env.MAWS_E2E_EXECUTABLE) throw new Error('MAWS_E2E_EXECUTABLE names a packaged app: the run is of the app built from this checkout, so it is unset');
  const claude = engineOf('BOARD_APP_CLAUDE', env.BOARD_APP_CLAUDE, deps);
  const out = freshEvidence('BOARD_APP_OUT', env.BOARD_APP_OUT, 'test-results/board-app-live', deps);
  const dry = env[APP_DRY] === '1';
  return { doperpowers: env.BOARD_APP_DOPERPOWERS || DOPERPOWERS_SOURCE, ref: env.BOARD_APP_DOPERPOWERS_REF || 'main', out, claude, model: PINNED_MODEL, budget, until, partial: partialOf(until, dry, { live: APP_LIVE_LAST_STEP, dry: APP_LAST_STEP }), dry };
}

// ---- the engine MAWS launches ------------------------------------------------------------------------------------------
/** The scratch an engine of the run must run in, and the engine itself. */
export interface EngineWant {
  engine: string; // the engine's real path, which the wrapper runs by `exec`
  root: string; // the scratch root: every session's work folder lies under it
  home: string; // HOME, as MAWS hands it on from its own environment
  config: string; // CLAUDE_CONFIG_DIR, likewise
  sminosHome: string; // SMINOS_HOME, which MAWS names to a session only for a question-sheet launch, so the wrapper sets it
  model: string; // the run's model: a launch may name only it (any id that names it), and subagents run on it
  relay: string; // the run's model stand-in, the only ANTHROPIC_BASE_URL a launch may carry (MAWS_RELAY_URL)
  tellMods: string[]; // MAWS's built-in tell mod (launch.ts's tellModDir) by each path it may be named by: the one --plugin-dir a launch may carry
  shell: string; // SHELL as the app was launched with it, which MAWS hands a session on: the scratch's capture, no login profile
  bin: string; // the scratch's engine directory, first on the PATH MAWS hands a session on
}

const q = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/**
 * The engine MAWS_E2E_ENGINE_BIN names, and the scratch's `claude`: every engine a process of the run finds. It runs
 * the engine by `exec` (so a session's engine's parent is still MAWS's host, which sminos's membership reads) for the
 * forms it approves, and refuses every other, exit 64, before the engine runs (round 8: a headless `-p`, which sminos's
 * forks start with the stand-in's variables stripped, would have reached a model outside the cap):
 * - a version or help probe;
 * - the plugin, MCP and agents commands, which run no model, on the scratch's configuration alone;
 * - a session's launch on the stream-json wire (`-p --input-format stream-json`), only inside the run's scratch: a work
 *   folder under its root, HOME and the configuration the scratch's as MAWS passed them, the sminos home the
 *   scratch's, the model reached through the run's own stand-in, no --plugin-dir but MAWS's own tell mod (the plugins
 *   are the configuration's own, as the owner's are) and no model but the run's. It turns function hooks on (sminos's
 *   bridge is one) and pins the model for subagents too.
 */
export function engineWrapper(w: EngineWant): string {
  return `#!/bin/sh
# The Task Board MAWS-app live run's engine (test/support/board-app-live.ts, engineWrapper): a session's launch runs the
# engine inside the run's scratch, or not at all.
engine=${q(w.engine)}
refuse() { echo "the board's live run refuses this launch: $1" >&2; exit 64; }
case "\${1:-}" in
  --version|-v|-V|--help|-h) exec "$engine" "$@" ;;
  plugin|plugins|mcp|agents)
    [ "$CLAUDE_CONFIG_DIR" = ${q(w.config)} ] || refuse "CLAUDE_CONFIG_DIR is not the scratch's"
    exec "$engine" "$@" ;;
esac
case " $* " in
  *" --input-format stream-json "*) ;;
  *) refuse "it is no session's launch on the stream-json wire, nor a probe or a command that runs no model" ;;
esac
case " $* " in
  *" -p "*|*" --print "*) ;;
  *) refuse "it is no session's launch on the stream-json wire, nor a probe or a command that runs no model" ;;
esac
case "$PWD/" in
  ${q(`${w.root}/`)}*) ;;
  *) refuse "its work folder is outside the run's scratch" ;;
esac
[ "$HOME" = ${q(w.home)} ] || refuse "HOME is not the scratch's"
[ "$CLAUDE_CONFIG_DIR" = ${q(w.config)} ] || refuse "CLAUDE_CONFIG_DIR is not the scratch's"
[ -z "$SMINOS_HOME" ] || [ "$SMINOS_HOME" = ${q(w.sminosHome)} ] || refuse "SMINOS_HOME is not the scratch's"
[ "$ANTHROPIC_BASE_URL" = ${q(w.relay)} ] || refuse "ANTHROPIC_BASE_URL is not the run's model stand-in"
tellmod() {
  case "$1" in
    ${w.tellMods.length === 0 ? "''" : w.tellMods.map(q).join('|')}) return 0 ;;
  esac
  return 1
}
prev=
for arg in "$@"; do
  if [ "$prev" = --plugin-dir ]; then
    tellmod "$arg" || refuse "it names a --plugin-dir that is not MAWS's tell mod"
  fi
  case "$arg" in
    --plugin-dir=*) tellmod "\${arg#--plugin-dir=}" || refuse "it names a --plugin-dir that is not MAWS's tell mod" ;;
    --model=*${w.model}*) ;;
    --model=*) refuse "it names a model that is not the run's" ;;
  esac
  if [ "$prev" = --model ]; then
    case "$arg" in
      *${w.model}*) ;;
      *) refuse "it names a model that is not the run's" ;;
    esac
  fi
  prev=$arg
done
export SMINOS_HOME=${q(w.sminosHome)} CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1 ANTHROPIC_MODEL=${q(w.model)} CLAUDE_CODE_SUBAGENT_MODEL=${q(w.model)}
exec "$engine" "$@"
`;
}

/**
 * What is wrong with a session's process MAWS started, read from the process itself (its `ps -E -ww -o command=` line:
 * the command, then the environment it was started with): it is the engine, it ran with the scratch's HOME,
 * configuration and sminos home, the scratch's SHELL and its engine directory first on PATH, and with function hooks on,
 * MAWS launched it on lane B, and it reaches the model by
 * MAWS's gateway route (ClaudeUsage's relay, `relay`, with MAWS's marker token) on the run's model. Names keys, never
 * values: a value may be a credential.
 */
export function startedProcessProblems(line: string | null, want: EngineWant): string[] {
  if (line === null) return ['the process does not run, or its environment cannot be read'];
  const problems = commandOf(line) === want.engine ? [] : ['its command is not the run’s engine'];
  const expected: [string, string][] = [
    ['HOME', want.home], ['CLAUDE_CONFIG_DIR', want.config], ['SMINOS_HOME', want.sminosHome], ['CLAUDE_CODE_ENABLE_FUNCTION_HOOKS', '1'],
    ['MAWS_LANE', 'B'], ['ANTHROPIC_BASE_URL', want.relay], ['ANTHROPIC_AUTH_TOKEN', RELAY_TOKEN], ['ANTHROPIC_MODEL', want.model], ['CLAUDE_CODE_SUBAGENT_MODEL', want.model],
    ['SHELL', want.shell],
  ];
  const path = envValue(line, 'PATH');
  return [
    ...problems,
    ...expected.filter(([key, value]) => !envHas(line, key, value)).map(([key]) => `${key} is not the run’s`),
    ...(path?.split(':')[0] === want.bin ? [] : ['PATH’s first entry is not the scratch’s engine directory']),
  ];
}

/** The scratch the app's own processes (main, mawsd, its hosts) must run in, and the switches the run set. */
export interface AppWant {
  home: string;
  config: string;
  sminosHome: string;
  profile: string; // MAWS_USER_DATA
  shell: string; // the run's SHELL, whose capture is the process's own environment with no login profile
  wake: '1' | '0'; // MAWS_TASK_BOARD_WAKE, as the run launched the app
}

/**
 * What is wrong with one of the app's processes, from its `ps -E` line: the scratch's homes, profile and SHELL, the
 * board on and the wake switch as the run set it. Keys only.
 */
export function appProcessProblems(line: string | null, want: AppWant): string[] {
  if (line === null) return ['the process does not run, or its environment cannot be read'];
  const expected: [string, string][] = [
    ['HOME', want.home], ['CLAUDE_CONFIG_DIR', want.config], ['SMINOS_HOME', want.sminosHome], ['MAWS_USER_DATA', want.profile], ['SHELL', want.shell],
    ['MAWS_TASK_BOARD', '1'], ['MAWS_TASK_BOARD_WAKE', want.wake],
  ];
  return expected.filter(([key, value]) => !envHas(line, key, value)).map(([key]) => `${key} is not the run’s`);
}

// ---- what the door was handed -----------------------------------------------------------------------------------------
/** One line the door was handed, as much of it as the evidence keeps: never a note's text. */
export interface DoorAct {
  call: number; // the call it came in, by the order the run read the calls
  act: string;
  task: string | null;
  key: string | null;
  session?: string;
  keys?: string[];
  wake?: boolean | null;
  revision?: number;
  text: string; // the line as handed, byte for byte, for the run alone (it may hold a note): never written to evidence
}

/** Each line of each door call (one text a call, in order), parsed; a line that is no JSON object is kept as `act: '?'`. */
export function doorActs(calls: readonly string[]): DoorAct[] {
  return calls.flatMap((text, call) =>
    text.split('\n').filter((line) => line.trim() !== '').map((line): DoorAct => {
      let parsed: Record<string, unknown> | null = null;
      try {
        const value = JSON.parse(line) as unknown;
        if (value !== null && typeof value === 'object' && !Array.isArray(value)) parsed = value as Record<string, unknown>;
      } catch {
        // kept as an unreadable line
      }
      const str = (key: string) => (typeof parsed?.[key] === 'string' ? (parsed[key] as string) : null);
      return {
        call,
        act: str('act') ?? '?',
        task: str('task'),
        key: str('key'),
        ...(typeof parsed?.session === 'string' && { session: parsed.session }),
        ...(Array.isArray(parsed?.keys) && { keys: (parsed.keys as unknown[]).map(String) }),
        ...(parsed !== null && 'wake' in parsed && { wake: parsed.wake === null ? null : parsed.wake === true }),
        ...(typeof parsed?.revision === 'number' && { revision: parsed.revision }),
        text: line,
      };
    }),
  );
}

/** A verdict the door answered an act with, as much of it as the evidence keeps: never a note's text. */
export interface DoorVerdict {
  key: string;
  act: string | null;
  verdict: string | null;
  task: string | null;
  told: string | null; // an applied act's: now, wake, next-start, ended or maws
  outcome: string | null;
  reason: string | null; // a refusal's: a tell's not-target, not-running or not-addressable; key-reused
}

/** The verdict of the act keyed `key` in a door call's answer (the barrier's record of it), or null: none recorded, or none of that key. */
export function verdictOf(answer: string | null, key: string): DoorVerdict | null {
  for (const line of (answer ?? '').split('\n')) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== 'object' || parsed.key !== key) continue;
    const str = (name: string) => (typeof parsed[name] === 'string' ? (parsed[name] as string) : null);
    return { key, act: str('act'), verdict: str('verdict'), task: str('task'), told: str('told'), outcome: str('outcome'), reason: str('reason') };
  }
  return null;
}

/** A door line for the evidence: everything but its text. */
export const actEvidence = (a: DoorAct): Omit<DoorAct, 'text'> => Object.fromEntries(Object.entries(a).filter(([key]) => key !== 'text')) as Omit<DoorAct, 'text'>;

/** The `tell` lines among the door's acts. */
export const tellsOf = (acts: readonly DoorAct[]) => acts.filter((a) => a.act === 'tell');

/**
 * What is wrong with the `tell` lines a telling handed the door (steps 6 and 7): at least one, and each for `task`,
 * naming `session` and exactly `keys`. A telling may hand the door more than one: a line resent after an answer it did
 * not hear (the same bytes, under the same key), and a fresh line after a refusal the door kept (`not-running`,
 * `not-addressable`), which changed nothing; that the outcome was told once is the store's `retold`, read beside this.
 */
export function tellProblems(tells: readonly DoorAct[], want: { task: string; session: string; keys: string[] }): string[] {
  if (tells.length === 0) return ['the door was handed no tell line'];
  const keys = JSON.stringify([...want.keys].sort());
  return tells.flatMap((t) => {
    const problems: string[] = [];
    if (t.task !== want.task) problems.push(`a tell names ${t.task}, not ${want.task}`);
    if (t.session !== want.session) problems.push(`a tell names the session ${t.session ?? 'none'}, not the asker’s`);
    if (JSON.stringify([...(t.keys ?? [])].sort()) !== keys) problems.push(`a tell names the keys ${JSON.stringify(t.keys ?? [])}, not ${JSON.stringify(want.keys)}`);
    return problems;
  });
}

/**
 * What is wrong with a telling the door answered (step 7, a launch with no hook): each tell answered on record, and by
 * one of a tell's own answers alone (applied, told now; or refused as not-running or not-addressable, which a telling
 * of the asker meets); the outcome retold once a tell applied, and not retold only when every tell was so refused; and
 * shown to no session, since no start line ran.
 */
export function tellOutcomeProblems(verdicts: readonly (DoorVerdict | null)[], outcome: { retold?: string | null; shown: unknown }): string[] {
  if (verdicts.length === 0) return ['the door was handed no tell line'];
  const problems: string[] = [];
  const unanswered = verdicts.filter((v) => v === null).length;
  if (unanswered > 0) problems.push(`${unanswered} tell${unanswered === 1 ? ' has' : 's have'} no answer from the door on record`);
  let applied = false;
  for (const v of verdicts) {
    if (v === null) continue;
    if (v.act !== 'tell') problems.push(`an answer of ${v.act} under a tell’s key`);
    else if (v.verdict === 'applied') {
      applied = true;
      if (v.told !== 'now') problems.push(`a tell applied with told ${v.told}, not now`);
    } else if (v.verdict === 'refused') {
      if (v.reason !== 'not-running' && v.reason !== 'not-addressable') problems.push(`a tell was refused as ${v.reason}, which no telling of the asker should meet`);
    } else problems.push(`a tell was answered ${v.verdict}, neither applied nor refused`);
  }
  if (applied && !outcome.retold) problems.push('a tell applied, yet the outcome is not retold');
  if (!applied && problems.length === 0 && outcome.retold) problems.push('every tell was refused, yet the outcome is retold');
  if (outcome.shown !== null && outcome.shown !== undefined) problems.push('the outcome is shown, with no start line to show it');
  return problems;
}

/**
 * What is wrong with the first request a started session sent the model (step 6): for each act, the start context's
 * own line naming it (`context`, the SessionStart hook's output as the transcript kept it) is among the request's
 * texts. The notice names its own act too, so a line is the start context's only where it is not a notice (the pinned
 * grammar's, ./task-notice.ts), and the notice in the request satisfies nothing here.
 */
export function startContextProblems(requestTexts: readonly string[], context: string, acts: readonly string[]): string[] {
  const lines = context.split('\n').map((line) => line.trim()).filter(Boolean);
  const all = requestTexts.join('\n');
  return acts.flatMap((act) => {
    const line = lines.find((l) => l.includes(act));
    if (line === undefined) return [`the start context names no ${act}`];
    if (readNotice(line) !== null) return [`the start context’s line for ${act} is the notice’s`];
    return all.includes(line) ? [] : [`the request does not carry the start context’s line for ${act}`];
  });
}

// ---- the dry run's model -----------------------------------------------------------------------------------------------
/** A step's prompt for one Bash call: what a session is asked to run, and what to reply with once it has run. */
export const oneCall = (command: string, reply: string) => `Run exactly this in one Bash call, changing nothing, then reply with only ${reply}: ${command}`;
const ONE_CALL = /Run exactly this in one Bash call, changing nothing, then reply with only [^:\n]*: ([^\n]+)/;

/**
 * The dry run's model, as the model stand-in's script answers a session's main request (C5's): when the request's last
 * message is a person's prompt that `oneCall` wrote, the one Bash call it gives, as it gives it; to anything else (the
 * call's result, a notice's turn, any other prompt) the text "OK". The engine's messages of role `system` (its
 * environment block, sent after the person's message) are no turn and are read past. Only the replies differ from a paid
 * run: the session, its tools, its hooks and everything it runs are the engine's own.
 */
export function dryReply(body: Record<string, unknown>): { bash: string } | { text: string } {
  const messages = Array.isArray(body.messages) ? (body.messages as { role?: unknown; content?: unknown }[]) : [];
  const last = messages.filter((message) => message?.role !== 'system').at(-1);
  if (last?.role !== 'user') return { text: 'OK' };
  const blocks = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : Array.isArray(last.content) ? (last.content as { type?: unknown; text?: unknown }[]) : [];
  if (blocks.some((block) => block?.type === 'tool_result')) return { text: 'OK' };
  for (const block of blocks) {
    const found = block?.type === 'text' && typeof block.text === 'string' ? ONE_CALL.exec(block.text) : null;
    if (found) return { bash: found[1]!.trim() };
  }
  return { text: 'OK' };
}

/** What the evidence keeps of a model request's shape: its tools' names, its messages' roles, the last message's block types. */
export function requestShape(body: Record<string, unknown>): { tools: string[]; roles: string[]; lastBlocks: string[] } {
  const tools = Array.isArray(body.tools) ? (body.tools as { name?: unknown; type?: unknown }[]).map((t) => String(t?.name ?? t?.type ?? '?')) : [];
  const messages = Array.isArray(body.messages) ? (body.messages as { role?: unknown; content?: unknown }[]) : [];
  const content = messages.at(-1)?.content;
  const lastBlocks = content === undefined ? [] : Array.isArray(content) ? (content as { type?: unknown }[]).map((b) => String(b?.type ?? '?')) : [typeof content];
  return { tools, roles: messages.map((m) => String(m?.role ?? '?')), lastBlocks };
}

// ---- what a started session's transcript shows ---------------------------------------------------------------------
/**
 * The installed plugins as a session's transcript shows them loaded: the skills its skill listings name
 * (`<plugin>:<skill>`, from the listing's names or, without them, its lines), `listed` once any listing was written, and
 * each of `plugins` with no skill among them. A plugin's start hooks may say nothing (sminos's says nothing to an
 * unenrolled machine), so its skills are the proof that the engine loaded it.
 */
export function pluginSkills(rows: Row[], plugins: readonly string[]): { listed: boolean; skills: string[]; missing: string[] } {
  const listings = rows.flatMap((row) => (row.type === 'attachment' && row.attachment?.type === 'skill_listing' ? [row.attachment as { content?: unknown; names?: unknown }] : []));
  const names = listings.flatMap((a) => (Array.isArray(a.names) ? a.names.filter((n): n is string => typeof n === 'string') : typeof a.content === 'string' ? [...a.content.matchAll(/^- ([^\s:]+:[^\s:]+):/gm)].map((m) => m[1]!) : []));
  const skills = [...new Set(names.filter((name) => plugins.some((plugin) => name.startsWith(`${plugin}:`))))];
  return { listed: listings.length > 0, skills, missing: plugins.filter((plugin) => !skills.some((name) => name.startsWith(`${plugin}:`))) };
}

/**
 * A dry run's model calls that the stand-in did not answer: each billed call (its usage given, the engine's synthetic
 * turns apart) whose message id is not one the stand-in issues (`msg_stub_<n>`), once each. A dry run has none.
 */
export function unscriptedCalls(rows: Row[]): string[] {
  const ids = rows.flatMap((row) => (row.type === 'assistant' && row.message?.usage && row.message.model !== '<synthetic>' && typeof row.message.id === 'string' && !row.message.id.startsWith('msg_stub_') ? [row.message.id] : []));
  return [...new Set(ids)];
}

/**
 * What is wrong with the run's own sminos daemon (`sminos daemon run`), by its process line and the scratch's run lock
 * (`$SMINOS_HOME/daemon/run.lock`, `pid <n> since <at>`): the scratch's sminos home and HOME, derivation off (its
 * forks would start the engine outside the model stand-in), and the lock naming this process. A sender nudges the
 * daemon by a file under its own SMINOS_HOME, so the lock is what makes this daemon the one a scratch's call reaches.
 */
export function scratchDaemonProblems(line: string, lock: string | null, want: { pid: number; sminosHome: string; home: string }): string[] {
  const problems: string[] = [];
  if (!/ daemon run\b/.test(` ${processWords(line, 6)}`)) problems.push('it is no `sminos daemon run`');
  if (envValue(line, 'SMINOS_HOME') !== want.sminosHome) problems.push('its SMINOS_HOME is not the scratch’s');
  if (envValue(line, 'HOME') !== want.home) problems.push('its HOME is not the scratch’s');
  if (envValue(line, 'SMINOS_DERIVE_EVERY') !== '0') problems.push('its derivation is on, which forks the engine outside the model stand-in');
  const held = lock === null ? null : /^pid (\d+) /.exec(lock.trim() + ' ');
  if (held === null) problems.push('the scratch’s daemon lock names no process');
  else if (Number(held[1]) !== want.pid) problems.push(`the scratch’s daemon lock names another process (pid ${held[1]} since …)`);
  return problems;
}

/**
 * Who pushed a notice to a session, read from what sminos keeps: the time its receipt's attempt was pushed, against the
 * door call that applied the tell (from its sending to its answer). sminos records no deliverer, so this is the
 * reading: within the call, the call's own delivery (board_notice's deliver_next); after it, a later pass, which in
 * the scratch is its sminos daemon's; before it, another tell's. Null where either time is not on record.
 */
export function deliveredBy(pushedAt: string | null, door: { sentAt: string | null; answeredAt: string | null }): string | null {
  if (pushedAt === null || door.sentAt === null) return null;
  const at = Date.parse(pushedAt);
  if (at < Date.parse(door.sentAt)) return 'before the door’s call: not this tell’s';
  if (door.answeredAt === null || at <= Date.parse(door.answeredAt)) return 'the door’s call (board_notice’s deliver_next)';
  return 'a later pass (the scratch’s sminos daemon)';
}

/**
 * What a session of the run may run unasked (its mode, dontAsk, refuses the rest): the exact forms the steps prompt
 * (`command -v sminos task`, `task assign-human …`) and the read the board's notice names (`sminos task show <id>`).
 * No command is granted whole (round 8: `sminos:*` let a session run `sminos find`, whose fork starts a headless engine).
 */
export const SESSION_ALLOW: readonly string[] = ['Bash(command -v sminos task)', 'Bash(task assign-human:*)', 'Bash(sminos task show:*)', 'Read', 'Glob', 'Grep'];

/**
 * A process the run spawned, in one look: the scan's line and start for its pid, taken while the child had not exited
 * before the look nor after it (an unreaped child's pid is not another process's), so the identity kept for its end is
 * the very process whose line was checked. Null when it exited, or the look did not show it whole.
 */
export function childSnapshot(pid: number, running: () => boolean, scan: () => { pid: number; line: string; start?: string }[] | null): { line: string; start: string } | null {
  if (!running()) return null;
  const seen = scan()?.find((p) => p.pid === pid);
  if (seen === undefined || seen.start === undefined || !running()) return null;
  return { line: seen.line, start: seen.start };
}

/** The names of the machine a run's evidence must not carry (sminos's notice writer is `tasks@<host>`): its host name and, when it says something, its first label. */
export function machineNames(host: string): string[] {
  const first = host.split('.')[0] ?? '';
  return [...new Set([host, ...(first.length >= 4 ? [first] : [])])].filter((name) => name !== '');
}

/** A board read for a failure's evidence: every `text` and `body` string (a note, a comment, a task's body) kept as its length alone. */
export function notesHidden(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(notesHidden);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, (key === 'text' || key === 'body') && typeof field === 'string' ? `[${field.length} chars]` : notesHidden(field)]));
}

/** What a process is, for the evidence: its program and the first `count` words of its command line (three for the sweep's line), each by its last part, up to its environment. */
export function processWords(line: string, count = 3): string {
  const words = line.trim().split(/\s+/);
  const end = words.findIndex((word, i) => i > 0 && word.includes('='));
  const upTo = Math.min(end < 0 ? words.length : end, count + 1);
  return words.slice(0, upTo).map((word) => word.split('/').at(-1)).join(' ');
}

// ---- the board's words as the run reads them ---------------------------------------------------------------------------
// The board's notice (X6) is read by the pinned grammar's own pattern, on decoded text: ./task-notice.ts.

/** What is wrong with a start line's context: each act named (`marked t1 done`), and none of `forbidden` (titles, notes) in it. */
export function startLineProblems(context: string, named: readonly string[], forbidden: readonly string[]): string[] {
  return [...named.filter((act) => !context.includes(act)).map((act) => `it does not name “${act}”`), ...forbidden.filter((text) => context.includes(text)).map((text) => `it holds “${text}”`)];
}

// ---- evidence a public repository's gate uploads ---------------------------------------------------------------------
/**
 * `text` fit for the evidence: each of `secrets` (non-empty, the longest first) and each of `homes` (an account's home
 * directory, by path) replaced, and every dotted version (`2.1.312`, an address's four numbers) replaced, since neither
 * the software installed on the runner nor where it lives belongs in a public artifact.
 */
export function publicText(text: string, hide: { secrets: readonly string[]; homes: readonly string[] }): string {
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const all = [...new Set([...hide.secrets, ...hide.homes].filter((value) => value !== ''))].sort((a, b) => b.length - a.length);
  const named = all.length === 0 ? text : text.replace(new RegExp(all.map(escape).join('|'), 'g'), (found) => (hide.homes.includes(found) ? '[home]' : '[redacted]'));
  return named.replace(/\b\d+\.\d+\.\d+(?:\.\d+)*\b/g, '[version]');
}
