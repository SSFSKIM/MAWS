// Words for the settings on a machine's page, before they go and once they went.
import type { SettingDo } from '@shared/customized/act-settings';
import type { Beside } from '@shared/customized/beside';
import type { Listed, Thing } from '@shared/customized/list';
import { mawsEffect, permissionHook, settingEffect, signInHelper } from '@shared/customized/setting-effects';
import { GLOBAL_SETTINGS } from '@shared/customized/plain';
import type { Act } from './change-words';
import { LISTS, MAWS, SETTINGS, valueWords } from './words';

export const SETTINGS_DONE: Record<SettingDo, string> = {
  'setting-put': 'set', 'variable-put': 'set', 'entry-add': 'added', 'run-put': 'set', 'maws-set': 'set', 'chat-put': 'set',
  'setting-remove': 'removed', 'variable-remove': 'removed', 'entry-remove': 'removed', 'run-remove': 'removed', 'chat-remove': 'removed',
};
export function settingActs({ settings, maws, connectors }: Beside): [string, Act[]][] {
  const all: [string, Act[]][] = [];
  const add = (key: string, id: string, is: string, put: SettingDo, remove?: SettingDo) => {
    const acts: Act[] = [];
    if (is === 'absent' || is === 'different') acts.push({ thing: { do: put, id }, label: is === 'absent' ? 'Add…' : 'Use this Mac’s…' });
    if (remove && is !== 'absent' && is !== 'unknown') acts.push({ thing: { do: remove, id }, label: 'Remove…' });
    if (acts.length) all.push([key, acts]);
  };
  for (const { id, is, inSettings } of settings.values) add('setting value ' + id, id, is, 'setting-put', GLOBAL_SETTINGS.has(id) && !inSettings ? undefined : 'setting-remove');
  for (const { id, is } of settings.variables) add('setting env ' + id, id, is, 'variable-put', 'variable-remove');
  for (const { id, is } of settings.runs) add('setting run ' + id, id, is, 'run-put', 'run-remove');
  for (const { id, is, entries } of settings.entries) entries.forEach((_, i) => {
    const name = id + ' ' + is + ' ' + i;
    add('entry ' + name, name, is, 'entry-add', 'entry-remove');
  });
  for (const { id, is } of maws.rows) add('maws ' + id, id, is, 'maws-set');
  for (const row of connectors.rows) if (row.of === 'maws' && !row.private) add('connector maws ' + row.id, row.id, row.is, 'chat-put', 'chat-remove');
  return all;
}

export const anySettings = (beside: Beside) => settingActs(beside).some(([, acts]) => acts.some((act) => !act.thing.do.endsWith('-remove')));

const labels: Record<string, string> = {
  'permissions.allow': 'Allow', 'permissions.ask': 'Ask before', 'permissions.deny': 'Deny', 'permissions.additionalDirectories': 'Further folder',
  'sandbox.excludedCommands': 'Outside the sandbox', 'sandbox.network.allowedDomains': 'Allow connections to', 'sandbox.network.deniedDomains': 'Block connections to',
  'sandbox.network.allowUnixSockets': 'Allow socket', 'sandbox.network.allowMachLookup': 'Allow service',
  'sandbox.filesystem.allowWrite': 'Allow writes to', 'sandbox.filesystem.allowRead': 'Allow reads from',
  'sandbox.filesystem.denyWrite': 'Block writes to', 'sandbox.filesystem.denyRead': 'Block reads from',
  'sandbox.filesystem.ask': 'Ask before using', claudeMdExcludes: 'Skip instructions in',
};
const label = (table: Readonly<Record<string, string>>, id: string) => Object.hasOwn(table, id) ? table[id]! : id;
export function settingName({ do: what, id }: Thing): string {
  if (what === 'maws-set') return label(MAWS, id);
  if (what.startsWith('variable-') || what.startsWith('chat-')) return id;
  if (what.startsWith('setting-')) return label(SETTINGS, id);
  const key = id.split(' ')[0]!;
  if (what.startsWith('entry-')) {
    const name = label(labels, key) === key ? LISTS[key]?.[0] ?? key : label(labels, key);
    return /^\S+ \d+$/.test(id) ? name + ' · ' + id.split(' ')[1] : name;
  }
  if (what.startsWith('run-')) return key === 'hooks' ? 'Hook' : label(SETTINGS, key);
  return label(SETTINGS, id);
}
export function settingLine(thing: Listed, machine: string): { words: string; runs: string | null } {
  if (thing.no === 'linked') return { words: `The script on ${machine} is behind a link. MAWS can read it but won’t replace it.`, runs: null };
  if (thing.no === 'sign-in') return { words: 'Its address may hold a key. MAWS puts it on the command line of each chat, so it stays here.', runs: null };
  if (!thing.setting || thing.no) return { words: `It can’t be copied. Change it on ${machine} itself.`, runs: null };
  const { here, there, wider, private: hidden, event, script, replaces } = thing.setting;
  const remove = thing.do.endsWith('-remove');
  const words: string[] = [];
  if (event) words.push('On ' + event);
  if (thing.do.startsWith('variable-')) words.push(remove ? 'Remove this variable' : 'Use this Mac’s value or type one below');
  else if (thing.do.startsWith('run-')) {
    if (signInHelper(thing.id.split(' ')[0]!)) words.push(`Changes how Claude signs in on ${machine}`);
    if (remove) words.push(`Remove the command${there ? ' for ' + there : ''}. Its files stay`);
    else {
      const permission = permissionHook(event);
      if (permission) words.push(permission);
      if (thing.setting.replacesHook) words.push(`Replace the hook on ${machine}`);
      if (script) words.push((replaces ? 'Replace ' : 'Copy ') + script);
      if (replaces) words.push(`Other commands on ${machine} may use this file`);
    }
    if (event && (remove || replaces || thing.setting.replacesHook)) words.push('The old hook may have blocked actions or asked you first');
  } else {
    const show = (value: NonNullable<typeof here>) => valueWords(thing.id, value);
    if (remove) words.push(there === null ? 'Remove it' : 'Remove ' + show(there));
    else if (here !== null) words.push(show(here) + (there === null ? '' : ' in place of ' + show(there)));
    if (thing.do.startsWith('chat-')) words.push('For MAWS’s chats alone');
  }
  if (hidden) words.push('It may hold a key');
  if (thing.lacks) words.push(`It may not start on ${machine}. Check ${thing.lacks} there`);
  const effect = thing.do === 'maws-set' ? mawsEffect(thing.id, here, there)
    : thing.do.startsWith('setting-') ? settingEffect(thing.id, remove ? undefined : here, there) : null;
  if (effect?.loss) words.push(effect.loss(machine));
  if (wider && !thing.do.startsWith('run-')) words.push(effect?.wider ?? 'Claude may do more without asking');
  return { words: words.join('. ') + (words.length ? '.' : ''), runs: thing.starts };
}
