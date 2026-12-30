// The keys and exceptional spellings seen with Claude Code 2.1.358. /config lists
// *accepted* keys and choices, not what is set, and even refusals exit zero. Read
// back the file. For settings.json have Claude Code make the entry in private,
// so publishing it never rewrites a sibling or loses a concurrent writer's file.
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { SettingsEnd } from '@shared/customized/act';
import type { SettingsItem } from '@shared/customized/act-settings';
import { GLOBAL_SETTINGS, plainSetting } from '@shared/customized/plain';
import { configFileOf, legacyConfigFileOf, nodeSourceFiles } from '../connectors/source-entry';
import { current, Halt, invalid, location, readAt, type Place } from './settings-file';
import { fields } from './settings';
import { settingsText } from './settings-text';

export type Config = (line: string, cwd: string, check: () => Promise<void>, stage?: string) => Promise<string | null>;
type Item = Extract<SettingsItem, { do: 'setting-put' | 'setting-remove' }>;
const unknown: SettingsEnd = { is: 'refused', why: 'unknown-setting' };
const refused: SettingsEnd = { is: 'refused', why: 'claude' };
const alias = new Map(Object.entries({
  autoCompactEnabled: 'autoCompact', autoScrollEnabled: 'autoScroll', fileCheckpointingEnabled: 'checkpoints',
  editorMode: 'editor', respectGitignore: 'gitignore', preferredNotifChannel: 'notifChannel', prStatusFooterEnabled: 'prStatus',
  terminalProgressBarEnabled: 'progressBar', awaySummaryEnabled: 'recap', prefersReducedMotion: 'reduceMotion',
  alwaysThinkingEnabled: 'thinking', spinnerTipsEnabled: 'tips', showTurnDuration: 'turnDuration',
  enableWorkflows: 'workflows', 'worktree.baseRef': 'worktreeBaseRef',
}));
const sameName = new Set('idleCompaction language model outputStyle switchModelsOnFlag theme timeFormat useAutoModeDuringPlan verbose workflowKeywordTriggerEnabled workflowSizeGuideline'.split(' '));
// A successful choice that the CLI represents by dropping its entry.
const implicit = new Map<string, unknown>(Object.entries({
  autoConnectIde: false, copyFullResponse: false, externalEditorContext: false, respectGitignore: true,
  model: 'default', outputStyle: 'default', awaySummaryEnabled: true, alwaysThinkingEnabled: true, workflowKeywordTriggerEnabled: true, enableWorkflows: true,
}));

export async function configure(place: Place, env: Record<string, string>, item: Item, config: Config | undefined, check: () => Promise<void>): Promise<SettingsEnd | null> {
  const { id } = item;
  const global = GLOBAL_SETTINGS.has(id);
  if (item.do === 'setting-remove') return global ? unknown : null;
  const value = plainSetting(id, JSON.parse(item.json));
  // In print mode the CLI explicitly directs the person to the file for these.
  if (id === 'permissions.defaultMode' || (value === false && (id === 'useAutoModeDuringPlan' || id === 'alwaysThinkingEnabled'))) return null;
  if (!global && !alias.has(id) && !sameName.has(id)) return null;
  if (value === undefined) return unknown;
  if (!config) return { is: 'refused', why: 'no-claude' };
  const field = alias.get(id) ?? id;
  const l = await current(place);
  const configured = { ...env, HOME: l.home };
  const own = configFileOf(configured);
  const old = legacyConfigFileOf(configured);
  async function read(name: string) {
    const file = await readAt(name);
    try { return file === null ? {} : settingsText(new TextDecoder('utf8', { fatal: true }).decode(file.bytes)).data; } catch { throw invalid(); }
  }
  async function globalRow() {
    if (!own || !old || await nodeSourceFiles.exists(old)) throw invalid();
    const now = await current(place);
    const where = await now.place(own, true);
    if (typeof where === 'string' || (where !== null && where.real !== own) || await location(now, 'settings.json') !== join(now.root, 'settings.json')) throw new Halt({ is: 'refused', why: 'elsewhere' });
    return fields(now, {}, await read(own)).find((r) => r.key === id);
  }
  const still = async () => {
    await check();
    if (global && ((await globalRow())?.mark ?? 'absent') !== item.was) throw new Halt({ is: 'changed' });
    if ((await current(place)).root !== l.root) throw new Halt({ is: 'changed' });
    if (place.stopped()) throw new Halt({ is: 'stopped' });
  };
  await mkdir(l.root, { recursive: true, mode: 0o700 });
  const stage = global ? undefined : await mkdtemp(join(l.root, '.maws-config-'));
  try {
    const ask = (line: string) => config(line, stage ?? l.home, still, stage);
    const list = await ask('/config');
    if (list === null) return place.stopped() ? { is: 'stopped' } : { is: 'refused', why: 'no-claude' };
    const names = list.split('\n').map((line) => /^\s*([\w.]+)\s*=/.exec(line)?.[1]);
    if (!names.includes(field)) return unknown;
    const choice = id === 'switchModelsOnFlag' ? value ? 'Switch automatically' : 'Ask each time' : value;
    const result = await ask('/config ' + field + '=' + choice);
    if (global) await check(); // A setting in settings.json now would win over the choice we just made.
    const row = stage === undefined ? await globalRow() : fields(l, await read(join(stage, 'settings.json'))).find((each) => each.key === id);
    if (row?.value === value || (row === undefined && implicit.get(id) === value && /^Set /m.test(result ?? ''))) return global ? { is: 'done' } : null;
    if (place.stopped()) return { is: 'stopped' };
    if (global && (row?.mark ?? 'absent') !== item.was) return { is: 'changed' };
    return /isn't a \/config setting|unknown (?:setting|key)/i.test(result ?? '') ? unknown : refused;
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true });
  }
}
