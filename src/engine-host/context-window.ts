// The context window a session would run a model with: what the engine's own `/context` calls the window, which is where
// auto-compact makes it end, not the most the model could hold (a model of 1M tokens under `autoCompactWindow: 550000` has
// a window of 550,000 and compacts at 517,000). The engine answers it for a running session (`get_context_usage`:
// `maxTokens`, `autoCompactThreshold`); a list of models needs it before any session runs them, so it is worked out here by
// the engine's rule from what the machine sets, and only where that settles it.
//
// The rule, as the last engine whose source is readable has it (2.1.337, `Hg`, `ALn` and `$de`), and as 2.1.348 and
// 2.1.357 answer it live (spikes/protocol-probe/findings-context-window.txt):
//
//   window    = min(the model's own window, the configured one)
//   configured = CLAUDE_CODE_AUTO_COMPACT_WINDOW, else `modelSettings.<model>.autoCompactWindow`, else `autoCompactWindow`
//   compacts at window - min(the model's output limit, 20,000) - 13,000
//
// with the settings read lowest source first (user, project, local, managed), a source's top-level `autoCompactWindow`
// taking back every per-model one of the sources below it, and `auto` meaning none configured. With auto-compact off, by
// the setting or by either environment switch, the window is the model's own and nothing compacts it.
//
// A Claude model's own window is 1M, whether or not its id asks for it (`[1m]`), but for the models before those, which
// hold 200,000 unless asked; CLAUDE_CODE_DISABLE_1M_CONTEXT holds every one to 200,000. The engine takes an id it does not
// know for 1M too, unless `CLAUDE_CODE_MAX_CONTEXT_TOKENS` gives such a model's window.
//
// What is not known here says nothing (null), never a guess: a window nothing configures is the engine's own choice (its
// default for the model, a server's or an experiment's), and a gateway's model has the window its gateway declares, known
// only where the id asks for 1M.
import { join } from 'node:path';
import { configFilePath } from '@shared/engine/config-dir';
import { EFFECTIVE_WINDOW } from '@shared/sessions/models';
import { bareModel } from '@shared/sessions/model-label';
import { localSettingsFiles } from './local-store';
import { envOf, layeredEnv, readSettingsFile, type ModelEnvSources, type SettingsFiles } from './models-cache';
import { managedSettings, managedSettingsDir } from './session-start-hooks';

const LONG_CONTEXT = 1_000_000; // what `[1m]` asks for
const SHORT_CONTEXT = 200_000;
// the Claude models that hold 200,000 tokens unless their id asks for 1M; and those known to hold 1M
const SHORT_MODEL = /^claude-(?:3-|haiku-4|(?:opus|sonnet)-4(?:-[0-6])?$)/;
const LONG_MODEL = /^claude-(?:opus-4-[78]|(?:opus|sonnet|haiku|fable)-5(?:-\d)?)$/;
const OUTPUT_RESERVE = 20_000; // what auto-compact leaves for the answer, at most, and what it keeps free besides
const COMPACT_MARGIN = 13_000;
const SMALLEST = 100_000; // the engine's minimum for a configured window
const WINDOW_ENV = /^(ANTHROPIC_DEFAULT_[A-Z0-9]+_MODEL|CLAUDE_CODE_AUTO_COMPACT_WINDOW|CLAUDE_CODE_DISABLE_1M_CONTEXT|CLAUDE_CODE_MAX_CONTEXT_TOKENS|CLAUDE_CODE_MAX_OUTPUT_TOKENS|CLAUDE_CODE_RESTRICTED|DISABLE_COMPACT|DISABLE_AUTO_COMPACT)$/;

export interface WindowSources extends ModelEnvSources {
  systemRoot?: string; // the managed settings' root and platform (tests' seams, as effectiveBaseUrl's)
  platform?: NodeJS.Platform;
}
type Row = { value: string; resolvedModel?: unknown };
type Window = number | 'auto';
/** A context's end, and where auto-compact makes one before it: null where nothing does. */
export type ContextWindow = { maxTokens: number; autoCompactThreshold: number | null };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const on = (value: string | undefined): boolean => value !== undefined && ['1', 'true', 'yes', 'on'].includes(value.toLowerCase().trim());
const configuredWindow = (value: unknown): Window | undefined => (value === 'auto' ? 'auto' : typeof value === 'number' && Number.isSafeInteger(value) && value >= SMALLEST ? value : undefined);
// a model as a `modelSettings` key names it: the context tag and a dated id's date are ignored
const settingsKey = (id: string): string => bareModel(id).replace(/-\d{8}$/, '');

// CLAUDE_CODE_AUTO_COMPACT_WINDOW as the engine reads it: tokens, or a size with `k` or `m`; a bare 100 to 1000 is
// thousands; one under the minimum is the minimum; null for none and for what it ignores.
function envWindow(text: string | undefined): number | null {
  if (text === undefined) return null;
  const match = /^(\d+(?:\.\d+)?)\s*([km]?)$/i.exec(text.trim());
  if (!match) return null;
  const unit = match[2]!.toLowerCase();
  const given = Number(match[1]) * (unit === 'm' ? 1_000_000 : unit === 'k' ? 1000 : 1);
  const tokens = Math.round(unit === '' && given >= 100 && given <= 1000 ? given * 1000 : given);
  return tokens < 1 ? null : Math.max(SMALLEST, tokens);
}

export async function withEffectiveWindows<M extends Row>(models: readonly M[], sources: WindowSources): Promise<M[]> {
  const windowOf = await windowRule(sources);
  return models.map((model) => {
    const window = windowOf(model);
    return window === null ? model : { ...model, [EFFECTIVE_WINDOW]: window.maxTokens };
  });
}

/** Where a context of `model`, an id as a session runs it, ends on this machine; null where that is not known. */
export async function contextWindowOf(model: string, sources: WindowSources): Promise<ContextWindow | null> {
  return (await windowRule(sources))({ value: model });
}

async function windowRule(sources: WindowSources): Promise<(row: Row) => ContextWindow | null> {
  const { env: spawn, cwd } = sources;
  const files: SettingsFiles = sources.files ?? new Map();
  const readSettings = async (file: string): Promise<unknown> => (await readSettingsFile(file, files)).value ?? null; // missing or malformed: it configures nothing
  const picked = (name: string) => WINDOW_ENV.test(name);
  const directory = sources.systemRoot === undefined ? managedSettingsDir(sources.platform) : join(sources.systemRoot, managedSettingsDir(sources.platform));
  const managed = await managedSettings(directory);
  // the managed settings' environment is over every other, as the engine applies it (effectiveBaseUrl's rule too)
  const env: Record<string, string> = Object.assign({}, (await layeredEnv({ ...sources, files }, picked, () => {})).launch, ...managed.map((settings) => envOf(isRecord(settings) ? settings.env : undefined, picked)));
  const home = spawn.HOME || null;
  const configDir = spawn.CLAUDE_CONFIG_DIR || (home === null ? null : join(home, '.claude'));
  const restricted = on(spawn.CLAUDE_CODE_RESTRICTED); // no setting source of the user's or the project's is read
  const paths = restricted ? [] : [...(configDir === null ? [] : [join(configDir, 'settings.json')]), ...(cwd === null ? [] : [join(cwd, '.claude', 'settings.json'), ...(await localSettingsFiles(cwd, home))])];
  const layers = [...(await Promise.all(paths.map(readSettings))), ...managed].filter(isRecord);

  let general: Window | undefined;
  let perModel = new Map<string, Window>();
  let enabled = await legacyEnabled(spawn, readSettings);
  for (const settings of layers) {
    const own = new Map<string, Window>();
    for (const [key, value] of Object.entries(isRecord(settings.modelSettings) ? settings.modelSettings : {})) {
      const window = configuredWindow(isRecord(value) ? value.autoCompactWindow : undefined);
      const model = settingsKey(key);
      if (window !== undefined && (key === model || !own.has(model))) own.set(model, window);
    }
    const top = configuredWindow(settings.autoCompactWindow);
    if (top !== undefined) general = top;
    perModel = top === undefined ? new Map([...perModel, ...own]) : own;
    if (typeof settings.autoCompactEnabled === 'boolean') enabled = settings.autoCompactEnabled;
  }

  if (on(env.DISABLE_COMPACT) || on(env.DISABLE_AUTO_COMPACT)) enabled = false;

  // the ids a setting maps a family alias to with the 1M context, which the engine reports without the tag
  const long = new Set(Object.entries(env).flatMap(([name, id]) => (name.startsWith('ANTHROPIC_DEFAULT_') && /\[1m\]$/i.test(id) ? [bareModel(id)] : [])));
  const ownWindow = (id: string, value: string): number | null => {
    const claude = id.startsWith('claude-');
    if (on(env.CLAUDE_CODE_DISABLE_1M_CONTEXT)) return claude ? SHORT_CONTEXT : null;
    if (/\[1m\]$/i.test(id) || /\[1m\]$/i.test(value)) return LONG_CONTEXT;
    if (!claude) return null;
    const model = settingsKey(id);
    if (LONG_MODEL.test(model)) return LONG_CONTEXT;
    if (SHORT_MODEL.test(model)) return !long.has(id) ? SHORT_CONTEXT : value.startsWith('claude-') ? null : LONG_CONTEXT; // an id mapped with the tag may be reported without it
    return env.CLAUDE_CODE_MAX_CONTEXT_TOKENS ? null : LONG_CONTEXT;
  };
  const fromEnv = envWindow(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW);
  const output = Number(env.CLAUDE_CODE_MAX_OUTPUT_TOKENS);
  const reserve = Number.isSafeInteger(output) && output > 0 ? Math.min(output, OUTPUT_RESERVE) : OUTPUT_RESERVE;
  return (model) => {
    const id = typeof model.resolvedModel === 'string' ? model.resolvedModel : model.value;
    const own = ownWindow(id, model.value);
    if (own === null) return null;
    if (!enabled) return { maxTokens: own, autoCompactThreshold: null };
    const configured = fromEnv ?? perModel.get(settingsKey(id)) ?? general;
    if (typeof configured !== 'number') return null;
    const maxTokens = Math.min(own, configured);
    return { maxTokens, autoCompactThreshold: maxTokens - reserve - COMPACT_MARGIN };
  };
}

// `/config`'s auto-compact switch as older engines kept it, in the global config file, beneath every settings source.
async function legacyEnabled(env: Record<string, string>, readSettings: (file: string) => Promise<unknown>): Promise<boolean> {
  if (!env.HOME && !env.CLAUDE_CONFIG_DIR) return true;
  const config = await readSettings(configFilePath(env));
  return !(isRecord(config) && config.autoCompactEnabled === false);
}
