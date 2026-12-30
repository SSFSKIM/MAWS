// One reading for the look, for this Mac's copy and for X's last comparison. A path
// goes through named objects only; in particular a dot in a variable isn't a step.
import { GLOBAL_SETTINGS, LIST_SETTINGS, NESTED_SETTINGS, OTHER_SETTINGS, RUN_SETTINGS } from '@shared/customized/plain';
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

export function fields(l: Looking, own: Record<string, unknown>, global: Record<string, unknown> = {}): Field[] {
  const rows: Field[] = [];
  const add = (kind: Field['kind'], key: string, value: unknown, path: Path, on: string | null = null) => {
    if (!key || key.length > 256 || value === undefined) return;
    const place = kind === 'run' ? [kind, key, on ?? ''] : [kind, key];
    rows.push({ kind, key, value, on, path, mark: l.mark(place, l.tilde(value)) });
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
  for (const key of GLOBAL_SETTINGS) if (Object.hasOwn(global, key)) add('setting', key, global[key], [key]);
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
