// The context window a session would run a model with: what the engine's own `/context` calls the window, which is where
// auto-compact makes it end, not the most the model could hold (a model of 1M tokens under `autoCompactWindow: 550000` has
// a window of 550,000 and compacts at 517,000). The engine answers it for a running session (`get_context_usage`:
// `maxTokens`, `autoCompactThreshold`); a list of models needs it before any session runs them, so it is worked out here by
// the engine's rule from what the machine sets, and only where that settles it.
//
// The rule, as the last engine whose source is readable has it (2.1.337, `Hg`, `ALn` and `$de`; 2.1.353 to 2.1.356 answer
// the same figures live):
//
//   window    = min(the model's own window, the configured one)
//   configured = CLAUDE_CODE_AUTO_COMPACT_WINDOW, else `modelSettings.<model>.autoCompactWindow`, else `autoCompactWindow`
//   compacts at window - min(the model's output limit, 20,000) - 13,000
//
// with the settings read lowest source first (user, project, local, managed), a source's top-level `autoCompactWindow`
// taking back every per-model one of the sources below it, and `auto` meaning none configured. With auto-compact off the
// window is the model's own.
//
// What is not known here says nothing (null), never a guess: a window nothing configures is the engine's own choice (its
// default for the model, a server's or an experiment's), and a model's own window is known only where the id asks for the
// 1M context (`[1m]`, on the row or on the id a setting maps the alias to), since the engine's model table is its own.
// `CLAUDE_CODE_MAX_CONTEXT_TOKENS` is the window of a model the engine does not recognise, which a gateway may also declare,
// so such a row says nothing either.
import { join } from 'node:path';
import { configFilePath } from '@shared/engine/config-dir';
import { EFFECTIVE_WINDOW } from '@shared/sessions/models';
import { bareModel } from '@shared/sessions/model-label';
import { localSettingsFiles } from './local-store';
import { envOf, layeredEnv, readSettingsFile, type ModelEnvSources, type SettingsFiles } from './models-cache';
import { managedSettings, managedSettingsDir } from './session-start-hooks';

const LONG_CONTEXT = 1_000_000; // what `[1m]` asks for
const SMALLEST = 100_000; // the engine's minimum for a configured window
const WINDOW_ENV = /^(ANTHROPIC_DEFAULT_[A-Z0-9]+_MODEL|CLAUDE_CODE_AUTO_COMPACT_WINDOW|CLAUDE_CODE_DISABLE_1M_CONTEXT|CLAUDE_CODE_RESTRICTED|DISABLE_COMPACT|DISABLE_AUTO_COMPACT)$/;

export interface WindowSources extends ModelEnvSources {
  systemRoot?: string; // the managed settings' root and platform (tests' seams, as effectiveBaseUrl's)
  platform?: NodeJS.Platform;
}
type Row = { value: string; resolvedModel?: unknown };
type Window = number | 'auto';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const on = (value: string | undefined): boolean => value !== undefined && ['1', 'true', 'yes', 'on'].includes(value.toLowerCase().trim());
const windowOf = (value: unknown): Window | undefined => (value === 'auto' ? 'auto' : typeof value === 'number' && Number.isSafeInteger(value) && value >= SMALLEST ? value : undefined);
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
  const { env: spawn, cwd } = sources;
  const files: SettingsFiles = sources.files ?? new Map();
  const readSettings = async (file: string): Promise<unknown> => (await readSettingsFile(file, files)).value ?? null; // missing or malformed: it configures nothing
  const picked = (name: string) => WINDOW_ENV.test(name);
  const directory = sources.systemRoot === undefined ? managedSettingsDir(sources.platform) : join(sources.systemRoot, managedSettingsDir(sources.platform));
  const managed = await managedSettings(directory);
  // the managed settings' environment is over every other, as the engine applies it (effectiveBaseUrl's rule too)
  const env: Record<string, string> = Object.assign({}, (await layeredEnv({ ...sources, files }, picked, () => {})).launch, ...managed.map((settings) => envOf(isRecord(settings) ? settings.env : undefined, picked)));
  if (on(env.DISABLE_COMPACT) || on(env.DISABLE_AUTO_COMPACT) || on(env.CLAUDE_CODE_DISABLE_1M_CONTEXT)) return [...models];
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
      const window = windowOf(isRecord(value) ? value.autoCompactWindow : undefined);
      const model = settingsKey(key);
      if (window !== undefined && (key === model || !own.has(model))) own.set(model, window);
    }
    const top = windowOf(settings.autoCompactWindow);
    if (top !== undefined) general = top;
    perModel = top === undefined ? new Map([...perModel, ...own]) : own;
    if (typeof settings.autoCompactEnabled === 'boolean') enabled = settings.autoCompactEnabled;
  }

  // the ids a setting maps a family alias to with the 1M context, which the engine reports without the tag
  const long = new Set(Object.entries(env).flatMap(([name, id]) => (name.startsWith('ANTHROPIC_DEFAULT_') && /\[1m\]$/i.test(id) ? [bareModel(id)] : [])));
  const fromEnv = envWindow(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW);
  return models.map((model) => {
    const id = typeof model.resolvedModel === 'string' ? model.resolvedModel : model.value;
    const isLong = /\[1m\]$/i.test(id) || /\[1m\]$/i.test(model.value) || (long.has(id) && !model.value.startsWith('claude-'));
    if (!isLong) return model;
    const configured = fromEnv ?? perModel.get(settingsKey(id)) ?? general;
    if (enabled && typeof configured !== 'number') return model;
    return { ...model, [EFFECTIVE_WINDOW]: enabled ? Math.min(LONG_CONTEXT, configured as number) : LONG_CONTEXT };
  });
}

// `/config`'s auto-compact switch as older engines kept it, in the global config file, beneath every settings source.
async function legacyEnabled(env: Record<string, string>, readSettings: (file: string) => Promise<unknown>): Promise<boolean> {
  if (!env.HOME && !env.CLAUDE_CONFIG_DIR) return true;
  const config = await readSettings(configFilePath(env));
  return !(isRecord(config) && config.autoCompactEnabled === false);
}
