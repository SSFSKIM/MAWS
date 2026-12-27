// One model call for "What changes", or for "Where the work stands" (../fleet/write.ts), through the engine a session would run (charter D-1): the same binary, account and
// inference route, with nothing of a session around it. It starts in an empty folder of its own and is offered no tool,
// no MCP server, no skill, no hook, no plugin, no project's or person's instructions, and writes no transcript; the
// material goes in on its input. What it may do is answer, once, in a bounded number of words. The person's own settings
// file is still read, since the machine route's account and address come from it, and what else it says is switched off
// here. The engine also reads files its input mentions (`@path`) by itself, tools or none: that is off here, and the
// material holds no mention (account-text.ts). Checked against 2.1.357 by reading the request it makes: one, with an empty
// tool list, holding this prompt, this material and the engine's own note on the empty folder.
import type { ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OWN_ENTRYPOINT } from '@shared/engine/entrypoint';
import { readRoute, type Route } from '@shared/engine/route';
import type { CommandInput, CommandOutput, CommandResult } from '@shared/ipc/schema';
import { capturedEnvironment, directSettings, routeEnvironment } from '../../engine-host/engine-env';
import { record } from './gh';
import { killGroup, runProgram, type KillFn, type SpawnFn } from './run';

export const MODEL = 'sonnet'; // the engine's alias, so a person's own choice for it holds
export const TIMEOUT_MS = 180_000;
// An answer is ended by the size of what the engine prints of it, about 40 bytes a token: one that reached the model's own
// bound would have the engine ask for the rest, a second call.
export const ANSWER_BYTES = 400 * 1024;
const ANSWER_TOKENS = 32_000; // never reached first

/** The engine of this Mac and the way its sessions reach a model. */
export interface Engine { bin: string; route: Route; relayUrl: string }
export type EngineFound = { ok: true; engine: Engine } | { ok: false; why: 'engine_missing' | 'relay'; detail: string | null };
export type Asked = { ok: true; answer: string } | { ok: false; why: 'engine' | 'timeout' | 'stopped'; detail: string | null };

export interface AskDeps { captured(): Promise<Record<string, string>>; spawn?: SpawnFn | undefined; kill?: KillFn | undefined }

// In the environment and in the settings, which come after a person's own
const ALONE = { CLAUDE_CODE_DISABLE_ATTACHMENTS: '1', CLAUDE_CODE_PLUGIN_DIRS: '', CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '0', CLAUDE_CODE_MAX_RETRIES: '2' };

/** `model`: the engine's alias. `name`: what the call is named by. */
export interface Question { system: string; text: string; model?: string; name?: string }

export const argumentsOf = (system: string, route: Route, { model = MODEL, name = 'What changes' }: Pick<Question, 'model' | 'name'> = {}): string[] => [
  '-p',
  '--output-format', 'stream-json', '--verbose', '--include-partial-messages', // its events as they come, whose size bounds the answer
  '--model', model,
  '--effort', 'low',
  '--max-turns', '1',
  '--tools', '',
  '--strict-mcp-config',
  '--safe-mode',
  '--disable-slash-commands',
  '--setting-sources', 'user',
  '--permission-mode', 'dontAsk',
  '--no-session-persistence',
  '--name', name, // unnamed, the engine makes a second call to name it from the material
  '--system-prompt', system,
  '--settings', JSON.stringify({
    disableAllHooks: true,
    outputStyle: 'default',
    crossSessionInbound: 'refuse', // while it runs, other sessions of this Mac could write to it
    env: {
      ...ALONE,
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(ANSWER_TOKENS),
      DISABLE_PROMPT_CACHING: '1', // nothing reads it a second time, and writing a cache costs more
      ...(route === 'direct' && directSettings()),
    },
  }),
];

export async function ask(engine: Engine, { system, text, model, name }: Question, deps: AskDeps, stop: AbortSignal): Promise<Asked> {
  const stopped: Asked = { ok: false, why: 'stopped', detail: null };
  const env = capturedEnvironment(await deps.captured());
  routeEnvironment(env, engine.route, engine.relayUrl);
  Object.assign(env, ALONE, { CLAUDE_CODE_ENTRYPOINT: OWN_ENTRYPOINT, TERM: 'dumb', DISABLE_AUTOUPDATER: '1' });
  const cwd = await mkdtemp(join(tmpdir(), 'maws-account-'));
  const children = new Set<ChildProcess>();
  const end = () => { for (const { pid } of children) if (pid !== undefined) (deps.kill ?? killGroup)(pid, 'SIGTERM'); };
  stop.addEventListener('abort', end);
  try {
    if (stop.aborted) return stopped;
    const run = await runProgram({ program: engine.bin, argv: argumentsOf(system, engine.route, { ...(model !== undefined && { model }), ...(name !== undefined && { name }) }), cwd, env, input: text, timeoutMs: TIMEOUT_MS, bytes: ANSWER_BYTES, keep: 'all', children, spawn: deps.spawn, kill: deps.kill });
    if (stop.aborted) return stopped;
    if (run.failure === 'overflow') return { ok: false, why: 'engine', detail: 'The answer ran too long' };
    if (run.failure === 'timeout') return { ok: false, why: 'timeout', detail: null };
    const said = resultOf(run.stdout.toString('utf8'));
    if (said !== null && said.is_error !== true && said.subtype === 'success' && typeof said.result === 'string') return { ok: true, answer: said.result };
    const words = [said?.result, Array.isArray(said?.errors) ? said.errors[0] : null, run.failure, run.stderr.trim().split('\n')[0]].find((each) => typeof each === 'string' && each !== '');
    return { ok: false, why: 'engine', detail: typeof words === 'string' ? words : null };
  } finally {
    stop.removeEventListener('abort', end);
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

// The last event says how it ended.
function resultOf(out: string): Record<string, unknown> | null {
  try {
    const last = record(JSON.parse(out.trimEnd().split('\n').at(-1)!));
    return last?.type === 'result' ? last : null;
  } catch {
    return null;
  }
}

type Names = 'engine.binaryInfo' | 'engine.relayHealth' | 'machineSettings.get';
/** This Mac's hosts, as the app reaches them. */
export type HostCall = <N extends Names>(host: 'engine-host' | 'machine', name: N, input: CommandInput<N>) => Promise<CommandResult<N>>;

/** Why no engine can be started on this Mac; null when one can. */
export async function missingEngine(call: HostCall): Promise<string | null> {
  const found = await call('engine-host', 'engine.binaryInfo', undefined);
  if (!found.ok) return found.error.message;
  return found.value.ok ? null : (found.value.error ?? 'Claude Code was not found');
}

/** The engine a session started here would run, by the route its settings choose. Another route is never taken instead. */
export async function findEngine(call: HostCall): Promise<EngineFound> {
  const [binary, settings] = await Promise.all([call('engine-host', 'engine.binaryInfo', undefined), call('machine', 'machineSettings.get', undefined)]);
  if (!binary.ok) return { ok: false, why: 'engine_missing', detail: binary.error.message };
  if (!binary.value.ok) return { ok: false, why: 'engine_missing', detail: binary.value.error };
  if (!settings.ok) return { ok: false, why: 'engine_missing', detail: settings.error.message };
  const route = routeOf(settings.value);
  if (route !== 'gateway') return { ok: true, engine: { bin: binary.value.path, route, relayUrl: '' } };
  const relay = await call('engine-host', 'engine.relayHealth', { force: true });
  if (!relay.ok) return { ok: false, why: 'relay', detail: relay.error.message };
  return relay.value.ok ? { ok: true, engine: { bin: binary.value.path, route, relayUrl: relay.value.url } } : { ok: false, why: 'relay', detail: relay.value.error };
}

const routeOf = ({ defaultRoute, settings }: CommandOutput<'machineSettings.get'>): Route =>
  readRoute({ ...(defaultRoute !== undefined && { route: defaultRoute }), gateway: settings.gateway.defaultRoute });
