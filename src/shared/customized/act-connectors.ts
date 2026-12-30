// Connectors in a list of changes (RW10 G11, P3; ./act.ts has the act). Claude Code there is given an entry whole, on
// standard input, and takes no change to one, so to change one is to take it away and give it anew.
//
// A header, a variable, and an address or arguments that aren't plain can each be a key. They are in the act, sealed over
// the link, and in no record, log, answer or command line.
import * as z from 'zod';
import { isMcpName, mcpEntryProblem, type McpEntry } from '../plugins/cli';
import type { Look, Marks } from './contract';
import { hostOf } from './plain';

/** The machine takes the items below, and answers for a sign-in's browser through `machine.customizing`; asked of none that didn't list it. */
export const MACHINE_CONNECTORS_CAPABILITY = 'rl2.machine-customize-connectors';

const Name = z.string().refine(isMcpName);
const Word = z.string().regex(/^[\w-]{22}$/);
/** The asker's home folder: a path below it is the same place below this machine's. */
const Home = z.string().min(2).max(1024).refine((path) => path.startsWith('/')).optional();
const Pairs = z.array(z.strictObject({ name: z.string(), value: z.string() }));
/** The variables that were typed for this machine: no path of the asker's home is meant in them. */
const Literal = z.array(z.string().max(256)).max(128).optional();
export const EntrySchema = z.union([z.strictObject({ type: z.enum(['http', 'sse']), url: z.string(), headers: Pairs }), z.strictObject({ type: z.literal('stdio'), command: z.string(), args: z.array(z.string()), env: Pairs })])
  .refine((entry) => mcpEntryProblem(entry as McpEntry) === null);

export const CONNECTOR_ITEMS = [
  z.strictObject({ do: z.literal('connector-add'), id: Name, was: z.literal('absent'), entry: EntrySchema, home: Home, literal: Literal }),
  // in place of the one there; `keep`: its headers or variables whose value there stays, for it leads to the same place (`sameServer`)
  z.strictObject({ do: z.literal('connector-put'), id: Name, was: Word, entry: EntrySchema, home: Home, literal: Literal, keep: z.array(z.string().max(256)).max(128).optional() }),
  z.strictObject({ do: z.literal('connector-set'), id: Name, was: Word, values: Pairs.min(1).max(128), home: Home, literal: Literal }), // headers or variables of the one there, whatever else it has kept
  z.strictObject({ do: z.literal('connector-remove'), id: Name, was: Word }),
  z.strictObject({ do: z.literal('connector-signin'), id: Name, was: Word }), // the person's consent, in the browser of who asked
] as const;
export const ConnectorItemSchema = z.discriminatedUnion('do', CONNECTOR_ITEMS);
export type ConnectorItem = z.infer<typeof ConnectorItemSchema>;
export const isConnectorItem = (item: { do: string }): item is ConnectorItem => item.do.startsWith('connector-');
export const CONNECTOR_DOS = ['connector-add', 'connector-put', 'connector-set', 'connector-remove', 'connector-signin'] as const;
export type ConnectorDo = (typeof CONNECTOR_DOS)[number];

export const WHY_CONNECTORS = [
  'no-page', // the sign-in gave no page to open
  'no-state', // nothing in the page tells its own answer from another's, so it isn't waited for
  'denied', // the page said no
  'old-claude', // Claude Code there is too old for it
  'gone', // it was taken away to be given anew, and Claude Code took neither the new one nor the old one back
] as const;

/** Where a sign-in waits for its person: `url` is theirs to open, and the browser comes back to this address of their own machine. */
export const VisitSchema = z.strictObject({ url: z.string().max(8192), back: z.string().max(256) });
export type Visit = z.infer<typeof VisitSchema>;
/** With what the browser came back, whole. */
export const CameSchema = z.string().max(8192).refine((url) => backOf(url) !== null);

type Row = Look['connectors']['rows'][number];
export const connectorWord = (mark: Marks, row: Row | undefined): string => (row === undefined ? 'absent' : mark(['word', 'connector', row.id], [row.mark, row.headers, row.variables]));

/** A header's name is one whatever its letters; a variable's isn't. */
export const sameName = (field: 'header' | 'variable', a: string, b: string): boolean => a === b || (field === 'header' && a.toLowerCase() === b.toLowerCase());
/** Whether what is set for a server at `was` (its host, and its scheme where that is known) may go to `address`: the same host, and in clear only where it already did or where it doesn't leave the machine. */
export function sameServer(address: string, was: { host: string | null; protocol?: string }): boolean {
  if (was.host === null || hostOf(address) !== was.host) return false;
  const { protocol, hostname } = new URL(address);
  return protocol === 'https:' || protocol === was.protocol || (was.protocol === undefined && /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(hostname));
}

/** The one value of `name`; null: there is none, or more than one. */
const only = (params: URLSearchParams, name: string): string | null => (params.getAll(name).length === 1 ? params.get(name) || null : null);
/** A sign-in's page, by the address its browser comes back to: Claude Code's own listener, on the machine it runs on. `named`: its answer can be told from another's. */
export function pageOf(url: string): (Visit & { named: boolean }) | null {
  try {
    const { protocol, searchParams } = new URL(url);
    const back = backOf(only(searchParams, 'redirect_uri') ?? '');
    return back === null || (protocol !== 'https:' && protocol !== 'http:') ? null : { url, back, named: only(searchParams, 'state') !== null };
  } catch {
    return null;
  }
}
export function visitOf(url: string): Visit | null {
  const page = pageOf(url);
  return page?.named === true ? { url, back: page.back } : null;
}
/** What the browser came back with, on both machines alike: the answer to that very page, or null. */
export function answerTo(visit: Visit, came: string): 'code' | 'denied' | null {
  if (backOf(came) !== visit.back || came.includes('#')) return null;
  const [asked, { searchParams }] = [new URL(visit.url).searchParams, new URL(came)];
  const state = only(asked, 'state');
  if (state === null || only(searchParams, 'state') !== state) return null;
  return searchParams.has('error') ? 'denied' : only(searchParams, 'code') === null ? null : 'code';
}
/** `http://localhost:<port>/<path>` of such an address; null for any other. */
export function backOf(url: string): string | null {
  try {
    const { protocol, hostname, port, pathname, username, password, origin } = new URL(url);
    return protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1') && port !== '' && username === '' && password === '' ? `${origin}${pathname}` : null;
  } catch {
    return null;
  }
}

/** An entry as Claude Code's file has it, where all of it can be given to another; null: it is of a form that isn't. */
export function entryOf(value: Record<string, unknown>): McpEntry | null {
  const { type, url, headers, command, args, env, ...more } = value;
  if (Object.keys(more).length > 0) return null; // a field this doesn't know can change what it does
  const pairs = (from: unknown): { name: string; value: string }[] | null => {
    if (from === undefined) return [];
    if (typeof from !== 'object' || from === null || Array.isArray(from)) return null;
    const all = Object.entries(from);
    return all.every((each): each is [string, string] => typeof each[1] === 'string') ? all.map(([name, value]) => ({ name, value })) : null;
  };
  const [head, vars] = [pairs(headers), pairs(env)];
  if (head === null || vars === null) return null;
  const entry = typeof url === 'string' && command === undefined && args === undefined && env === undefined && (type === 'http' || type === 'sse' || type === 'streamable-http') ? { type: type === 'sse' ? 'sse' as const : 'http' as const, url, headers: head }
    : typeof command === 'string' && url === undefined && headers === undefined && (type === undefined || type === 'stdio') && (args === undefined || (Array.isArray(args) && args.every((each) => typeof each === 'string'))) ? { type: 'stdio' as const, command, args: (args ?? []) as string[], env: vars }
      : null;
  return entry !== null && mcpEntryProblem(entry) === null ? entry : null;
}
