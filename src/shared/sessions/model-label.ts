// The model's name (UX wave U4, l3-input-14; charter §5.4 as amended by the wave's U4 record, after Claude Desktop's
// control): the catalogue row's display name without a parenthesised qualifier at its end ("Opus 5.5 (1M context)" reads
// "Opus 5.5"), then "Fast" while fast mode is on and the effort in words: "Opus 5.5 High", "Opus 5.5 Fast High". A row
// whose display name is its own value, or empty (every row of a terminal session's catalogue), keeps the alias, the row's
// value without its `claude/` prefix, unless the id it runs names the model with its version (`claudeName`: a session on a
// model the machine's list no longer names, or one read with no list at all); never "Default", "Default model" or "Default (recommended)". The catalogue's
// `default` row shares Opus's resolved id and comes first (reads.jsonl seq 3), so a resolved id is named by the first row
// that is not `default`, and `default` itself by the row its resolved model names. Pure. W9 (H4): here, not in the
// composer's frame, since the panel's summary and Session info name the model by it too (beside Settings, the widgets
// and the Direct model sheet).
import type { Effort } from '../engine/launch-spec';

interface Row {
  value: string;
  displayName: string;
  resolvedModel?: string;
}

export const DEFAULT_ROW = 'default';

// What the `default` row runs: the named row sharing its resolved model.
export function defaultTarget<R extends Row>(rows: readonly R[]): R | undefined {
  const resolved = rows.find((r) => r.value === DEFAULT_ROW)?.resolvedModel;
  return resolved === undefined ? undefined : rows.find((r) => r.value !== DEFAULT_ROW && (r.resolvedModel === resolved || r.value === resolved));
}

// The row a model id names: its alias, else the first named row resolving to it; `default` is the row it runs.
export function rowFor<R extends Row>(rows: readonly R[], id: string | null): R | undefined {
  if (id === null) return undefined;
  if (id === DEFAULT_ROW) return defaultTarget(rows);
  const named = rows.filter((r) => r.value !== DEFAULT_ROW);
  return named.find((r) => r.value === id) ?? named.find((r) => r.resolvedModel === id);
}

// A value as the chip says it: `claude/astra` → astra, an OpenRouter `claude/<vendor>/<model>[1m]` → its model, a full
// Claude id with no row to name it → its family (`claude-opus-5-5[1m]` → opus).
export function shortAlias(value: string): string {
  const bare = value.startsWith('claude/') ? value.slice('claude/'.length) : value;
  const family = /^claude-(opus|sonnet|fable|haiku)(?:-|$)/.exec(bare)?.[1];
  if (family) return family;
  return (bare.split('/').pop() ?? bare).replace(/\[1m\]$/, '');
}

// A full Claude id's name with its version, as the engine titles the model: `claude-opus-5-6[1m]` → "Opus 5.6",
// `claude-haiku-4-5-20251001` → "Haiku 4.5", `claude-3-5-haiku-20241022` → "Haiku 3.5"; null for an alias or any other id.
export function claudeName(id: string): string | null {
  const bare = bareModel(id);
  const now = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(bare);
  const old = now ? null : /^claude-(\d{1,2})(?:-(\d{1,2}))?-([a-z]+)(?:-\d{8})?$/.exec(bare);
  const [family, major, minor] = now ? [now[1], now[2], now[3]] : old ? [old[3], old[1], old[2]] : [];
  if (family === undefined || major === undefined) return null;
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}${minor === undefined ? '' : `.${minor}`}`;
}

// A model id without its context tag: one engine reports `claude-opus-5-6[1m]` where another says `claude-opus-5-6`.
export const bareModel = (id: string): string => id.replace(/\[1m\]$/i, '');

// The alias for a model id over a catalogue; null when there is no id at all.
export function aliasOf(id: string | null, rows: readonly Row[]): string | null {
  if (id === null) return null;
  const row = rowFor(rows, id);
  return shortAlias(row?.value ?? (id === DEFAULT_ROW ? (rows.find((r) => r.value === DEFAULT_ROW)?.resolvedModel ?? id) : id));
}

// Whether the engine's report `resolved` is the model `requested` runs: the same id, or the id the catalogue resolves
// the request to (an alias or `default` by its row, a resolved id as itself). Exact ids, never aliases: the alias is for
// display only, and "haiku" names Haiku 4.5 and 5.5 alike, "glm" two providers' models. Null when the catalogue cannot
// say what the request runs (an alias it does not list, a row with no resolved id).
export function reportsRequested(requested: string, resolved: string, rows: readonly Row[]): boolean | null {
  if (requested === resolved) return true;
  const row = rows.find((r) => r.value === requested);
  const runs = row ? row.resolvedModel : rows.some((r) => r.resolvedModel === requested) ? requested : undefined;
  return runs === undefined ? null : runs === resolved;
}

// The model a session asked for and whether the engine has acknowledged it: one rule for the model chip and the
// selector (P2-F wave S, the review of S-chip). `held` is the request this renderer made and the engine has not reported
// since (widgets/model.ts), `value` null for Default; it wins over the status, whose null `requested` cannot tell an
// explicit Default from no request. A request is pending until the engine reports running it (`reportsRequested`),
// and while nothing is reported at all; one the catalogue cannot resolve is pending only while held, since a report
// after the ask is all the acknowledgement there is to see. A request held while its session starts (`starting`) is
// pending whatever is reported: the report is the cached one from before the ask, so even one naming the model asked
// for acknowledges nothing until the start and its set_model have gone through.
export interface ModelAsk {
  asked: string | null; // the model asked for; null: none, or Default when `explicit`
  explicit: boolean;
  pending: boolean;
}
export interface HeldAsk {
  value: string | null;
  starting?: boolean;
}
export function modelAsk(held: HeldAsk | undefined, model: { requested: string | null; resolved: string | null }, rows: readonly Row[]): ModelAsk {
  const asked = held ? held.value : model.requested;
  const explicit = held !== undefined || asked !== null;
  if (!explicit) return { asked, explicit, pending: false };
  if (held?.starting || model.resolved === null) return { asked, explicit, pending: true };
  const reported = reportsRequested(asked ?? DEFAULT_ROW, model.resolved, rows);
  return { asked, explicit, pending: reported === null ? held !== undefined : !reported };
}

// The model's name in its parts (UX wave U4a, decision 19): `name`, whether "Fast" shows, the effort in words (a value
// outside EFFORT_WORDS as it is), `text` the parts joined ("Opus 5.5 Fast High"), `display` the row's whole display name
// and `alias` for the tooltip. Null while nothing names a model: no id, or `default` where the catalogue cannot say
// what it runs (the chip then reads "Model"). `fast` is the engine's status alone (`fastMode.state === 'on'`), so a
// place that reads only the record says none.
export interface ModelName {
  name: string;
  fast: boolean;
  effort: string | null;
  text: string;
  display: string;
  alias: string | null;
}

// What the chip reads while nothing names a model.
export const NO_MODEL = 'Model';

// The engine's older words for a model's own maximum, "(1M context)", which is not the window a session runs it with
// (`effectiveWindowOf`): a name says nothing of it.
export const unsized = (title: string): string => title.replace(/\s*\(1M context\)$/i, '') || title;

// A row's title as every place names it: without those words, and a Claude model's with its version where the engine's own
// title is the family alone ("Opus", which it runs as `claude-opus-5-6`) or the id itself.
export function titleOf(row: Row): string {
  const title = unsized(row.displayName);
  const runs = claudeName(row.resolvedModel ?? '');
  return claudeName(title) ?? (runs?.startsWith(`${title} `) ? runs : title);
}

const QUALIFIER = /\s*\([^()]*\)$/; // one parenthesised qualifier at the end: "(1M context)", "(OpenRouter)"

export function modelName(id: string | null, rows: readonly Row[], state: { effort?: string | null; fast?: boolean } = {}): ModelName | null {
  const alias = aliasOf(id, rows);
  if (alias === null || alias === DEFAULT_ROW) return null;
  const row = rowFor(rows, id);
  const titled = row !== undefined && row.displayName !== '' && row.displayName !== row.value;
  const display = titled ? titleOf(row) : (claudeName(row?.resolvedModel ?? row?.value ?? id ?? '') ?? alias);
  const name = titled ? display.replace(QUALIFIER, '') || display : display;
  const effort = state.effort ? ((EFFORT_WORDS as Record<string, string>)[state.effort] ?? state.effort) : null;
  const fast = state.fast === true;
  const text = [name, fast ? 'Fast' : null, effort].filter((part) => part !== null).join(' ');
  return { name, fast, effort, text, display, alias };
}

// A catalogue row's name in a list: `default` is named by the model it runs (its own display name is the engine's
// "Default (recommended)", which MAWS never shows), and the list marks it with the Default badge.
export function listName(row: Row, rows: readonly Row[]): string {
  // "(1M context)" stays only where it tells the row from another of the same title; `default` is always one row's twin
  if (row.value !== DEFAULT_ROW) return row.displayName !== unsized(row.displayName) && rows.some((other) => other !== row && other.value !== DEFAULT_ROW && titleOf(other) === titleOf(row)) ? row.displayName : titleOf(row);
  const target = defaultTarget(rows);
  return (target && titleOf(target)) ?? aliasOf(DEFAULT_ROW, rows) ?? row.value;
}

// The effort levels in words (Claude Desktop's labels), for the selector's title.
export const EFFORT_WORDS: Record<Effort, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
