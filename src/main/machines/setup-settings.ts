// Settings are planned from the same rows the window was shown. A mark locates a
// private value on this Mac; no mark, complete command, or private value reaches the
// sheet. Scripts are read again as the person presses, like P4's instructions.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { ItemSchema, type Item } from '@shared/customized/act';
import { SKILL_MAX } from '@shared/customized/act-files';
import { isSettingDo, type SettingDo } from '@shared/customized/act-settings';
import { runPairs } from '@shared/customized/beside';
import type { LookFile } from '@shared/customized/contract';
import type { Listed, Thing } from '@shared/customized/list';
import { firstWord, GLOBAL_SETTINGS, holdsKeyForm, isKeyFile, plainAddress, plainCommand, scriptOf, scriptPath } from '@shared/customized/plain';
import { bytesOf, lookingAt } from '../../engine-host/customization/files';
import { commandOf, fields, foldersOf, object } from '../../engine-host/customization/settings';
import { settingsText } from '../../engine-host/customization/settings-text';
import type { HeldLook } from './customized';
import type { Planned } from './setup-list';

type Detail = NonNullable<Listed['setting']>;
type Plain = Detail['here'];
const empty: Detail = { here: null, there: null, event: null, wider: false, private: false, script: null, replaces: false };
const emptyBundle = { sha256: '0'.repeat(64), from: 0 };
const less = (mode: Plain) => mode !== 'plan' && mode !== 'default';
const opens = (id: string, value: Plain) => {
  if (id === 'permissions.defaultMode' || id === 'autoFallback') return less(value);
  if (id === 'permissions.ask' || id === 'permissions.deny') return false;
  if (id === 'permissions.allow' || id === 'permissions.additionalDirectories' || id === 'sandbox.excludedCommands' || id === 'claudeMdExcludes') return true;
  if (/^sandbox\.(network|filesystem)\.(allow|exclude)/.test(id)) return true;
  if (id.startsWith('sandbox.')) return ['sandbox.enabled', 'sandbox.failIfUnavailable'].includes(id) ? value !== true : value === true;
  if (id.startsWith('permissions.')) return value !== true;
  return /^(skip|autoInstall|enableAllProject|useAutoMode|remoteControlAtStartup|claudeInChrome|autoConnectIde)/.test(id) && value === true;
};
const runs = (id: string, value: Plain) => (['disableAllHooks', 'disableSkillShellExecution', 'disableWorkflows', 'disableBundledSkills'].includes(id) && value !== true) ||
  (['enableAllProjectMcpServers', 'enableWorkflows', 'hooks', 'toHuman'].includes(id) && value === true) || id === 'pluginsOff';

/** Only a simple command, with no private arguments or extra fields, can go by itself. */
function plainRun(value: unknown, script: string | null): boolean {
  const cmd = commandOf(value);
  if (!cmd || !/^[\w./~+@-]+(?: [\w./~+@-]+)*$/.test(cmd) || !plainCommand(cmd.split(' '))) return false;
  // A positional argument can be a password without a flag or telltale spelling.
  if (cmd.includes(' ') && (!script || !cmd.endsWith('/' + script))) return false;
  if (typeof value === 'string') return true;
  if (!object(value)) return false;
  if ('handler' in value && (!object(value.when) || Object.keys(value).length !== 2)) return false;
  const handler = value.handler ?? value;
  if (value.when !== undefined && (!object(value.when) || !Object.entries(value.when).every(([key, match]) => key === 'matcher' && typeof match === 'string' && /^[\w|*.-]*$/.test(match)))) return false;
  return object(handler) && Object.entries(handler).every(([k, v]) => k === 'command' || (k === 'type' && v === 'command') || (['timeout', 'padding'].includes(k) && typeof v === 'number') || (k === 'async' && typeof v === 'boolean'));
}

export async function planSettings({ here, there, key, beside, own }: HeldLook, home: string, of?: Thing): Promise<Planned[]> {
  if (of && !isSettingDo(of.do)) return [];
  const lines: Planned[] = [];
  const mine = here.look.settings;
  const theirs = there.look.settings;
  const folder = here.look.folder;
  const l = await lookingAt({ home, folder, platform: process.platform }, key);
  const text = (mine.entries.length || mine.runs.length || mine.variables.length || mine.values.some((row) => row.value === undefined)) && l && await l.words(join(l.root, 'settings.json'));
  const read = text && typeof text === 'object' ? settingsText(text.text).data : {};
  const ownFields = new Map((l ? fields(l, read) : []).map((row) => [row.mark, row.value]));
  const raw = (word: string) => {
    if (!ownFields.has(word)) throw new Error('changed');
    return ownFields.get(word);
  };
  const asked = (act: SettingDo, id: string) => of?.do === act && of.id === id;
  const offer = (act: SettingDo, id: string, is: string) => of ? asked(act, id) : is === 'different' || is === 'absent';
  const add = (item: Item, details: Partial<Detail>, more: Partial<Listed> = {}, file?: LookFile, name = item.id) => {
    const setting = { ...empty, ...details };
    const no = more.no ?? (ItemSchema.safeParse(item).success ? null : 'form');
    const group = of ? 'asked' : item.was === 'absent' && !setting.replaces ? 'added' : 'otherwise';
    const ticked = no === null && !setting.private && !setting.wider && !more.lacks && (group === 'asked' || group === 'added');
    const listed: Listed = { do: item.do, id: name, at: 0, group, ticked, no, setting, from: null, starts: null, runs: null, needs: [], versions: null, on: false, command: null, options: [], lacks: null, ...more };
    if (file?.key) {
      listed.ticked = false;
      listed.options.push({ name: file.path, title: file.path, is: 'chosen', value: null, required: true });
    }
    if (item.do === 'variable-put') listed.options.push({ name: 'variable', title: item.id, is: 'typed', value: null, required: false });
    lines.push({ listed, item: no ? null : item, own: {}, ...(file && { script: file }) });
  };

  for (const kind of ['values', 'variables'] as const) {
    const variable = kind === 'variables';
    const put = variable ? 'variable-put' : 'setting-put';
    const remove = variable ? 'variable-remove' : 'setting-remove';
    for (const { id, here: h, there: t, is } of beside.settings[kind]) {
      const was = theirs[kind].find((row) => row.key === id)?.mark ?? 'absent';
      if (asked(remove, id) && was !== 'absent' && (variable || !GLOBAL_SETTINGS.has(id))) {
        add({ do: remove, id, was }, { there: t, wider: !variable && (id.startsWith('sandbox.') || id.startsWith('permissions.')) }, { starts: runs(id, null) ? 'hooks or plugins' : null });
      }
      if (!offer(put, id, is)) continue;
      const row = mine[kind].find((each) => each.key === id);
      if (!row) continue;
      if (!variable && GLOBAL_SETTINGS.has(id) && h === null) {
        add({ do: put, id, was, json: 'null' }, {}, { no: 'form' });
        continue;
      }
      const value = h ?? raw(row.mark);
      add({ do: put, id, was, json: JSON.stringify(value), home }, { here: h, there: t, wider: !variable && opens(id, h), private: h === null },
        { starts: !variable && runs(id, h) ? 'hooks or plugins' : null });
    }
  }
  // A folded page row holds one state of a list. Its sorted entries are the
  // individual things in the sheet. Only their positions are window addresses.
  for (const group of beside.settings.entries) {
    const { id, is } = group;
    const targets = is === 'absent' ? mine.entries : theirs.entries;
    const other = is === 'absent' ? theirs.entries : mine.entries;
    const seen = new Set(other.map((row) => row.mark));
    const rows = targets.filter((row) => row.key === id && seen.has(row.mark) === (is === 'same'));
    rows.sort((a, b) => a.entry === null ? b.entry === null ? 0 : 1 : b.entry === null ? -1 : a.entry.localeCompare(b.entry));
    for (const [i, row] of rows.entries()) {
      const name = id + ' ' + is + ' ' + i;
      if (is !== 'absent') {
        if (asked('entry-remove', name)) add({ do: 'entry-remove', id, was: row.mark }, { there: row.entry, wider: !opens(id, null) }, {}, undefined, name);
      } else if (offer('entry-add', name, is)) {
        const value = raw(row.mark);
        const hidden = row.entry === null || row.entry.includes('…');
        add({ do: 'entry-add', id, was: 'absent', json: JSON.stringify(value), home }, { here: row.entry, private: hidden, wider: opens(id, null) }, typeof value !== 'string' ? { no: 'form' } : {}, undefined, name);
      }
    }
  }
  for (const [i, [h, t]] of runPairs(here.look, there.look).entries()) {
    const { id: name, is } = beside.settings.runs[i]!;
    const { key: id, on } = (h ?? t)!;
    if (asked('run-remove', name) && t) add({ do: 'run-remove', id, on, was: t.mark }, { there: t.program, event: on }, {}, undefined, name);
    if (!h || !offer('run-put', name, is)) continue;
    const value = raw(h.mark);
    const probe = there.look.scripts?.find(({ path }) => path === h.script);
    const other = probe?.file ?? (h.script === t?.script ? t.file : null);
    const file = h.file && h.file.mark !== other?.mark ? h.file : undefined;
    const bad = h.why !== undefined || probe?.unread === true || (file && !scriptPath(file.path));
    const script = file ? { path: file.path, size: file.size, was: other?.mark ?? 'absent', program: file.program === true } : undefined;
    const direct = h.byPath === true && h.script !== null && h.file?.program === true && firstWord(commandOf(value) ?? '')?.endsWith('/' + h.script) === true;
    const has = direct || (h.byPath !== true && h.program !== null && there.look.has[h.program] === true);
    const missing = (h.script !== null && h.file === null && !other) || !has;
    add({ do: 'run-put', id, on, was: t?.mark ?? 'absent', json: JSON.stringify(value), home, source: folder, ...(h.script && h.file && { uses: { path: h.script, was: h.file.mark } }), ...(script && { script, ...(script.size && { bundle: emptyBundle }) }) },
      { here: h.program, there: t?.program ?? null, private: !plainRun(value, h.script), event: on, script: file?.path ?? null, replaces: !!(file && other) },
      { starts: h.program ?? 'a program', lacks: missing ? h.program ?? 'its program' : null, ...(bad && { no: 'form' as const }) }, file, name);
  }
  for (const { id, is, here: h, there: t } of beside.maws.rows) {
    if (is !== 'different' || !offer('maws-set', id, is)) continue;
    const was = there.maws.rows.find((row) => row.key === id && row.compared)?.mark;
    const value = h ?? (id === 'pluginsOff' ? own?.settings.engine.launchProfile.plugins.off.slice().sort().join(' ') : id === 'agentModel' ? own?.settings.engine.subagentModel : undefined);
    if (was && value != null) add({ do: 'maws-set', id, was, value }, { here: h, there: t, private: h === null, wider: opens(id, h) || (id.startsWith('tools.') && h === true) }, { starts: runs(id, h) ? 'hooks or plugins' : null });
  }
  for (const row of beside.connectors.rows) {
    const { id, is } = row;
    if (row.of !== 'maws') continue;
    const was = there.maws.connectors.find((each) => each.id === id)?.mark ?? 'absent';
    if (asked('chat-remove', id) && was !== 'absent' && !row.private) add({ do: 'chat-remove', id, was }, { there: row.there?.host ?? null });
    if (!offer('chat-put', id, is) || !row.here) continue;
    const url = own?.settings.engine.mcpServers.find((each) => each.name === id)?.url;
    if (!url) continue;
    const safe = !row.private && plainAddress(url);
    add({ do: 'chat-put', id, was, url }, { here: safe ? url : row.here.host, there: row.there?.host ?? null }, safe ? {} : { no: 'sign-in' });
  }
  // The tools file requires Artifacts while Documents or Dashboards is on.
  const order = (line: Planned) => line.listed.do !== 'maws-set' || line.listed.id !== 'tools.artifacts' ? 0 : line.listed.setting?.here ? -1 : 1;
  return lines.sort((a, b) => order(a) - order(b));
}

/** Read through the same walk again at the press. Return null if the script isn't the one looked at. */
export async function packScript(home: string, folder: string, key: string, file: LookFile, json: string) {
  const l = await lookingAt({ home, folder, platform: process.platform }, key);
  const script = l && scriptOf(commandOf(JSON.parse(json)) ?? '', foldersOf(l));
  if (!l || !script || script.below !== file.path) return null;
  const at = await l.place(script.path.replace(/^~/, l.home), true);
  if (!at || typeof at === 'string') return null;
  const read = await bytesOf(at.real, SKILL_MAX);
  if (!read || (!file.key && (isKeyFile(at.real) || isKeyFile(file.path) || holdsKeyForm(read.bytes.toString('utf8')))) || l.mark(['script', file.path], [read.sha256, read.program]) !== file.mark) return null;
  return { bytes: read.bytes, bundle: { sha256: createHash('sha256').update(read.bytes).digest('hex'), from: 0 } };
}
