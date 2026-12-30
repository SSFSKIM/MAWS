// Claude Code settings, one line at a time (RW10 G11 P5). Every retry makes the
// comparison over the very bytes the edit is to be made on. Only the resulting
// state is reported, never a value, an exception's text, or the program's output.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { SettingsEnd } from '@shared/customized/act';
import type { SettingsItem } from '@shared/customized/act-settings';
import { SKILL_MAX } from '@shared/customized/act-files';
import { GLOBAL_SETTINGS, PLAIN_SETTINGS, scriptOf } from '@shared/customized/plain';
import type { Asked } from './apply-files';
import type { Looking } from './look';
import { absoluteRule, commandOf, fieldMark, fields, foldersOf, hookIdentity, keyPath, object, withScript, type Path } from './settings';
import { available, current, Halt, invalid, location, MAX_SETTINGS, put, readAt, type Place, type Reading } from './settings-file';
import { settingsText, type Edit } from './settings-text';
import { configure, type Config } from './settings-config';

export interface SettingsDeps {
  captureEnv(): Promise<Record<string, string>>;
  platform?: NodeJS.Platform;
  config?: Config;
}

type Run = Extract<SettingsItem, { do: 'run-put' }>;
const changed = () => new Halt({ is: 'changed' });
const already = () => new Halt({ is: 'already' });
const refused = (why: NonNullable<SettingsEnd['why']>): SettingsEnd => ({ is: 'refused', why });

function goal(item: SettingsItem, l: Looking): unknown {
  if (!('json' in item)) return undefined;
  let value: unknown;
  try { value = JSON.parse(item.json); } catch { throw invalid(); }
  if (item.do === 'run-put' && item.id === 'hooks' && (!object(value) || !object(value.when) || Object.hasOwn(value.when, 'hooks') || !object(value.handler))) throw invalid();
  if ((item.do === 'variable-put' || item.do === 'entry-add') && typeof value !== 'string') throw invalid();
  const home = item.home;
  if (!home) return value;
  if (item.do === 'entry-add' && typeof value === 'string') {
    const moved = absoluteRule(item.id, value, home, '/' + l.home);
    if (moved !== null) return moved;
  }
  const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const source = item.do === 'run-put' ? item.source : undefined;
  if (item.do === 'run-put' && (item.script || item.uses)) value = withScript(value, [...(source ? [source] : []), home + '/.claude', '~/.claude'], l.named);
  const match = new RegExp('(?<![\\w.%~/-])(' + (source ? escape(source) + '|' : '') + escape(home) + ')(?=$|[/:;"\'\\s,)])', 'g');
  const move = (v: unknown): unknown => {
    if (typeof v === 'string') return /^[a-z][a-z\d+.-]*:\/\//i.test(v) ? v : v.replace(match, (at) => at === source ? l.named : l.home);
    if (Array.isArray(v)) return v.map(move);
    return object(v) ? Object.fromEntries(Object.entries(v).map(([key, each]) => [key, move(each)])) : v;
  };
  if (item.do === 'run-put' && item.on !== null && object(value)) return { when: value.when, handler: move(value.handler) };
  return move(value);
}

function document(read: Reading) {
  try {
    const text = read === null ? '{}' : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(read.bytes);
    return settingsText(text);
  } catch { throw invalid(); }
}
function at(data: unknown, path: Path) {
  for (const key of path) {
    if (data === undefined) return undefined;
    if ((typeof key === 'string' ? !object(data) : !Array.isArray(data))) throw invalid();
    data = Object.hasOwn(data as object, key) ? (data as Record<string | number, unknown>)[key] : undefined;
  }
  return data;
}
function editOf(l: Looking, data: Record<string, unknown>, item: SettingsItem): Edit {
  const { id, was } = item;
  const kind = 'on' in item ? 'run' : item.do.startsWith('variable-') ? 'variable' : item.do.startsWith('entry-') ? 'entry' : 'setting';
  const on = 'on' in item ? item.on : null;
  const many = on !== null || kind === 'entry';
  const path = on !== null ? ['hooks', on] : kind === 'variable' ? ['env', id] : keyPath(id);
  const now = at(data, path);
  if (many && now !== undefined && !Array.isArray(now)) throw invalid();
  const rows = fields(l, data).filter((field) => field.key === id && field.kind === kind && field.on === on);
  const value = goal(item, l);
  const wanted = fieldMark(l, kind, id, on, value);
  if (value !== undefined && rows.some((row) => row.mark === wanted)) throw already();
  if (!many) {
    if (rows.length > 1 || (rows.length === 0) !== (now === undefined)) throw invalid();
    if (value === undefined && !rows.length) throw already();
    if ((rows[0]?.mark ?? 'absent') !== was) throw changed();
    return { path, value };
  }
  const row = rows.find((each) => each.mark === was);
  if (was !== 'absent' && !row) throw changed();
  if (row && rows.filter((each) => each.mark === was).length !== 1) throw invalid();
  const add = [...path, Array.isArray(now) ? now.length : 0];
  if (on === null) return row ? { path: row.path } : { path: add, value };
  const group = row?.path.slice(0, 3);
  const hooks = group && at(data, [...group, 'hooks']);
  if (value === undefined && row) return { path: Array.isArray(hooks) && hooks.length === 1 ? group! : row.path };
  if (!object(value) || !object(value.when)) throw invalid();
  if (row) {
    const hook = hookIdentity(l, on, value);
    if (!hook || hook !== hookIdentity(l, on, row.value)) throw changed();
    return { path: row.path, value: value.handler };
  }
  return { path: add, value: { ...value.when, hooks: [value.handler] } };
}
function edit(read: Reading, l: Looking, item: SettingsItem): { bytes: Buffer } {
  const doc = document(read);
  const change = editOf(l, doc.data, item);
  try {
    const text = doc.change(change);
    return { bytes: Buffer.from(text) };
  } catch { throw invalid(); }
}

async function script(place: Place, item: Run, bundle: string | undefined, recheck: () => Promise<void>): Promise<SettingsEnd> {
  const l = await current(place);
  const script = item.script!;
  const names = scriptOf(commandOf(goal(item, l)) ?? '', foldersOf(l));
  if (names?.below !== script.path || names.path.replace(/^~/, l.home) !== join(l.named, script.path)) throw new Halt(refused('elsewhere'));
  const distinct = async () => {
    const now = await current(place);
    if (await location(now, script.path) === await location(now, 'settings.json')) throw new Halt(refused('alias'));
    await recheck();
  };
  await distinct();
  const bytes = Buffer.alloc(script.size);
  if (script.size > 0) {
    if (!bundle || !item.bundle) throw invalid();
    const handle = await open(bundle, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if ((await handle.read(bytes, 0, bytes.length, item.bundle.from)).bytesRead !== bytes.length) throw invalid();
    } finally { await handle.close(); }
  }
  const wanted = createHash('sha256').update(bytes).digest('hex');
  return put(place, script.path, SKILL_MAX, (read, now) => {
    const was = read === null ? 'absent' : now.mark(['script', script.path], [read.sha256, read.program]);
    if (read?.sha256 === wanted && read.program === script.program) throw already();
    if (was !== script.was) throw changed();
    return { bytes, program: script.program };
  }, distinct);
}

export async function applySettings(asked: Asked, item: SettingsItem, bundle: string | undefined, deps: SettingsDeps, stopped: () => boolean): Promise<SettingsEnd> {
  let wrote: SettingsEnd | undefined;
  try {
    const env = await deps.captureEnv();
    const home = env.HOME || homedir();
    const folder = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
    if (folder !== asked.folder) throw changed();
    const place = { key: asked.key, where: { home, folder, platform: deps.platform ?? process.platform }, stopped };
    const dual = GLOBAL_SETTINGS.has(item.id) && item.do.startsWith('setting-');
    let inSettings = item.do === 'setting-put' ? item.inSettings : undefined;
    const check = async () => {
      const l = await current(place);
      const read = await readAt(await available(l, 'settings.json'));
      if (dual) {
        const own = Object.hasOwn(document(read).data, item.id);
        inSettings ??= own;
        if (inSettings !== own || (!own && item.do === 'setting-remove')) throw changed();
        if (!own) return;
      }
      edit(read, l, item);
    };
    if (stopped()) throw new Halt({ is: 'stopped' });
    if (item.do === 'setting-put' || item.do === 'setting-remove') {
      await check();
      if (PLAIN_SETTINGS.has(item.id) && !(dual && inSettings)) {
        const outcome = await configure(place, env, item, deps.config, check);
        if (outcome !== null) return outcome;
      }
    }
    if (item.do === 'run-put' && item.script) {
      const still = async () => {
        try { await check(); } catch (error) { if (!(error instanceof Halt && error.end.is === 'already')) throw error; }
      };
      await still();
      try { wrote = await script(place, item, bundle, still); } catch (error) { if (!(error instanceof Halt && error.end.is === 'already')) throw error; }
      if (wrote && wrote.is !== 'done') return wrote;
    }
    const uses = item.do === 'run-put' ? item.uses : undefined;
    const stillUses = async () => {
      if (!uses) return;
      const l = await current(place);
      const path = await available(l, uses.path, 'read');
      if (path === await location(l, 'settings.json')) throw new Halt(refused('alias'));
      const file = await readAt(path, SKILL_MAX);
      if ((file ? l.mark(['script', uses.path], [file.sha256, file.program]) : 'absent') !== uses.was) throw changed();
    };
    await stillUses();
    const end = await put(place, 'settings.json', MAX_SETTINGS, (read, l) => edit(read, l, item), stillUses);
    return { ...wrote, ...end };
  } catch (error) {
    const end = error instanceof Halt ? error.end : refused('disk');
    return !wrote ? end : end.is === 'already' ? wrote : { ...wrote, ...end, part: true };
  }
}
