// One reading for the look, for this Mac's copy and for X's last comparison. A path
// goes through named objects only; in particular a dot in a variable isn't a step.
import { GLOBAL_SETTINGS, LIST_SETTINGS, NESTED_SETTINGS, OTHER_SETTINGS, RUN_SETTINGS, scriptOf } from '@shared/customized/plain';
import type { Looking } from './look';

export const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
export type Path = (string | number)[];
export interface Field {
  kind: 'setting' | 'variable' | 'entry' | 'run';
  key: string;
  on: string | null;
  value: unknown;
  mark: string;
  path: Path;
}

export function keyPath(key: string): string[] {
  const parent = [...NESTED_SETTINGS].filter((part) => key.startsWith(part + '.')).sort((a, b) => b.length - a.length)[0];
  return parent === undefined ? [key] : [...parent.split('.'), key.slice(parent.length + 1)];
}
export const commandOf = (value: unknown): string | null => {
  const handler = object(value) && object(value.handler) ? value.handler : value;
  return typeof handler === 'string' ? handler : object(handler) && typeof handler.command === 'string' ? handler.command : null;
};
export const foldersOf = (l: Looking): string[] => [l.named, l.root, l.home + '/.claude', '~/.claude'];

/** Only the word that actually names a script moves with Claude's folder.
 * Nothing in a header, matcher or other argument is a script path. */
export function withScript(value: unknown, folders: string[], target: string): unknown {
  const line = commandOf(value);
  if (!line) return value;
  const named = scriptOf(line, folders);
  if (!named) return value;
  const word = named.path.startsWith('~/') ? ['~', '$HOME', '${HOME}'].map((prefix) => prefix + named.path.slice(1)).find((path) => line.includes(path)) : named.path;
  if (!word) return value;
  const command = line.replace(word, () => target + '/' + named.below);
  if (!object(value)) return command;
  if (object(value.handler)) return { ...value, handler: { ...value.handler, command } };
  return { ...value, command };
}

/** In a permission rule or sandbox list, Claude Code can spell an absolute path with two slashes.
 * Match only the home at the start of the argument, never part of a URL or another user's name. */
export function absoluteRule(key: string, rule: string, home: string, target: string): string | null {
  if (key.startsWith('sandbox.filesystem.')) {
    const prefix = '/' + home;
    return rule === prefix || rule.startsWith(prefix + '/') ? target + rule.slice(prefix.length) : null;
  }
  if (!['permissions.allow', 'permissions.ask', 'permissions.deny'].includes(key)) return null;
  const tool = /^[\w*-]+\(/.exec(rule)?.[0];
  if (!tool || !rule.startsWith(tool + '/' + home)) return null;
  const rest = rule.slice(tool.length + 1 + home.length);
  return rest.startsWith('/') || rest === ')' ? tool + target + rest : null;
}
export const entryHere = (l: Looking, key: string, value: string) => absoluteRule(key, value, l.home, '~') ?? l.tilde(value);

/** Only a script below Claude's folder and the same conditions identify a hook across edits.
 * The matcher can be private. It is not a path to rewrite. */
export function hookIdentity(l: Looking, on: string, value: unknown): string | undefined {
  const script = scriptOf(commandOf(value) ?? '', foldersOf(l));
  if (!script || !object(value) || !object(value.when)) return undefined;
  return l.mark(['hook', on, script.below], value.when);
}

/** Keep the original look's word for standard hook groups. Unknown group
 * fields and a handler's own matcher must remain distinct. */
export function fieldMark(l: Looking, kind: Field['kind'], key: string, on: string | null, value: unknown) {
  if (kind === 'run') value = withScript(value, foldersOf(l), '~/.claude');
  const place = kind === 'run' ? [kind, key, on ?? ''] : [kind, key];
  if (on !== null && object(value) && object(value.when) && object(value.handler)) {
    const handler = l.tilde(value.handler);
    if (Object.keys(value.when).every((name) => name === 'matcher') && !Object.hasOwn(handler, 'matcher')) return l.mark(place, { ...value.when, ...handler });
    return l.mark(place, { when: value.when, handler });
  }
  return l.mark(place, kind === 'entry' && typeof value === 'string' ? entryHere(l, key, value) : l.tilde(value));
}

export function fields(l: Looking, own: Record<string, unknown>, global: Record<string, unknown> = {}): Field[] {
  const rows: Field[] = [];
  const add = (kind: Field['kind'], key: string, value: unknown, path: Path, on: string | null = null) => {
    if (!key || key.length > 256 || value === undefined) return;
    rows.push({ kind, key, value, on, path, mark: fieldMark(l, kind, key, on, value) });
  };
  const take = (key: string, value: unknown, path: Path) => {
    if (OTHER_SETTINGS.has(key)) return;
    if (NESTED_SETTINGS.has(key) && object(value)) {
      for (const [part, each] of Object.entries(value)) take(key + '.' + part, each, [...path, part]);
    } else if (LIST_SETTINGS.has(key) && Array.isArray(value)) {
      value.forEach((each, i) => add('entry', key, each, [...path, i]));
    } else add(RUN_SETTINGS.has(key) ? 'run' : 'setting', key, value, path);
  };
  for (const [key, value] of Object.entries(own)) take(key, value, [key]);
  for (const key of GLOBAL_SETTINGS) if (!Object.hasOwn(own, key) && Object.hasOwn(global, key)) add('setting', key, global[key], [key]);
  if (object(own.env)) for (const [key, value] of Object.entries(own.env)) add('variable', key, value, ['env', key]);
  if (object(own.hooks)) for (const [on, groups] of Object.entries(own.hooks)) {
    if (!Array.isArray(groups) || !on || on.length > 256) continue;
    groups.forEach((group, i) => {
      if (!object(group)) return;
      const { hooks, ...when } = group;
      if (Array.isArray(hooks)) hooks.forEach((handler, j) => add('run', 'hooks', { when, handler }, ['hooks', on, i, 'hooks', j], on));
    });
  }
  return rows;
}
