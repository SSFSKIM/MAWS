// What Customize › Connectors says and asks (docs/doperpowers/specs/2026-10-24-plugin-aggregator-design.md, Design
// "Adding", "Signing in", "Which session", "My items"). Pure: the sheet, My items and the tests read these.
// - + asks `claude mcp add --transport <http|sse> <name> <url> --scope <scope>`: the directory's name, URL (or the first of
//   its url_options, or an instance URL the person types, held to the server's url_regex as the directory writes it, a
//   pattern JavaScript cannot read refusing every URL) and transport, at user scope by default. A name configured in any
//   scope that applies here is refused with the existing entry; until every scope's configuration is read, nothing is
//   added.
// - Remove asks `claude mcp remove <name> --scope <scope>` at the server's own scope; MAWS's own (`app`) servers are not
//   the engine's to remove.
// - Sign in runs in the attached session, else any ready session whose scope includes the server (Decision Log 14): any
//   session for a user-scope server, a session in the page's directory for a project or local one. UX wave U11a M8: a
//   server of MAWS's own list runs in a ready session whose status lists it (`ownSignInSessionOf`).
// - A server's sign-in state: a sign-in under way or its end first, then the attached session's mcp_status, then the
//   directory's auth posture for the record the server's endpoint matches (main's `catalog.postures`); no words when MAWS
//   observed nothing, though a remote server still offers Sign in. A success yields to a read taken after it that says
//   the server needs a sign-in or failed, save a success for new sessions against its own session's read; a sign-in that
//   did not finish stays said.
import type { CatalogItem } from '@shared/ipc/schema/catalog';
import type { CustomizationServer } from '@shared/ipc/schema/customization';
import { isMcpName, isMcpUrl, PLUGINS_SCOPES, type PluginsScope } from '@shared/plugins/cli';
import { patternCheck } from '@shared/plugins/connector-url';
import { CONNECTOR_ALREADY_CONNECTED } from '@shared/ipc/schema/connectors';
import { usedEntry } from '@shared/plugins/connector-precedence';
import { requestFor, type PluginOpState, type PluginsRequest } from '../../widgets/plugins/present';
import { trustOf } from '../discover/present';
import { CONNECTORS as C } from './copy';
import type { SignInRecord } from './sign-in';

export type AuthPosture = 'auth_required' | 'no_auth';

export function connectorAddOf(item: CatalogItem): PluginsRequest | null {
  const route = item.install;
  if (route.kind !== 'connector' || item.scanBlocked !== null) return null;
  const url = route.url ?? route.urlOptions[0]?.url ?? '';
  return requestFor(
    'mcp-add',
    { name: route.name, url, transport: route.transport, scope: 'user' },
    null,
    { connector: { id: item.id, name: item.name, publisher: item.publisher, trust: trustOf(item).label, urlPattern: route.urlPattern, urlOptions: route.urlOptions, authPosture: route.authPosture } },
  );
}

/** Why the URL cannot be added, or null. A pattern JavaScript cannot read refuses every URL, before one is typed. */
export function urlProblem(url: string, pattern: string | null): string | null {
  const check = pattern === null ? null : patternCheck(url, pattern);
  if (check === 'unreadable') return C.urlUnchecked;
  if (url === '') return C.urlRequired;
  if (!isMcpUrl(url)) return C.urlScheme;
  return check === 'no_match' ? C.urlPattern(pattern!) : null;
}

export const nameProblem = (name: string): string | null => (name === '' ? C.nameRequired : isMcpName(name) ? null : C.nameRule);

/** The entry already configured under this name in a scope that applies in the page's directory (the inventory lists
 * every such scope), or null. */
export const existingOf = (name: string, servers: readonly CustomizationServer[]): CustomizationServer | null => servers.find((server) => server.name === name) ?? null;

/** What is configured in every scope that applies here, as Add needs it: read whole, or why not. A name is free only
 * against a whole read, so nothing is added while it is reading, failed, or read in part (`serversRead` false). */
export type ConfiguredServers =
  | { state: 'reading' }
  | { state: 'failed'; message: string }
  | { state: 'partial' }
  | { state: 'read'; servers: readonly CustomizationServer[] };

export function configuredOf(read: { data: { servers: readonly CustomizationServer[]; serversRead: boolean } | undefined; error: Error | null }): ConfiguredServers {
  if (read.error) return { state: 'failed', message: read.error.message }; // the latest read failed: an older answer vouches for nothing now
  if (read.data) return read.data.serversRead ? { state: 'read', servers: read.data.servers } : { state: 'partial' };
  return { state: 'reading' };
}

/** The scopes the sheet offers: a project's two need a project, so the user configuration offers user alone. */
export const scopesFor = (cwd: string | null): PluginsScope[] => (cwd === null ? ['user'] : [...PLUGINS_SCOPES]);

/** The file `mcp add` and `mcp remove` change at a scope: the engine's global config file (user, and local, which it
 * keeps under the project's entry there), or the project's `.mcp.json`. */
export const writesFor = (scope: PluginsScope, where: { globalConfig: string; cwd: string }): string => (scope === 'project' ? `${where.cwd.replace(/\/$/, '')}/.mcp.json` : where.globalConfig);

const ENGINE_SCOPES: ReadonlySet<string> = new Set(PLUGINS_SCOPES);

/** Where `mcp remove` must run for this entry, or null for the page's directory: a project entry lives in the `.mcp.json`
 * it was read from, which may be a parent directory's (the inventory reads every ancestor's), and the CLI removes from
 * the `.mcp.json` of the directory it runs in. A local entry is the page's project's; a user one is anywhere's. */
export function removalDirectoryOf(server: Pick<CustomizationServer, 'scope' | 'path'>): string | null {
  if (server.scope !== 'project') return null;
  const parent = server.path.slice(0, server.path.lastIndexOf('/'));
  return parent === '' ? '/' : parent;
}
export function removeRequestOf(server: Pick<CustomizationServer, 'name' | 'scope'>): PluginsRequest | null {
  if (!ENGINE_SCOPES.has(server.scope)) return null;
  return requestFor('mcp-remove', { name: server.name, scope: server.scope as PluginsScope }, null);
}

/** The scope of the entry the engine uses instead of this one (`app`: MAWS's own server of the name), or null when this
 * is the one it uses; MAWS's own rows are never shadowed (@shared/plugins/connector-precedence). */
export function shadowedBy(server: Pick<CustomizationServer, 'name' | 'scope' | 'path'>, servers: readonly CustomizationServer[]): CustomizationServer['scope'] | null {
  if (server.scope === 'app') return null;
  const used = usedEntry(server.name, servers);
  return used === null || (used.scope === server.scope && used.path === server.path) ? null : used.scope;
}

/** UX wave U11a (§D "Connectors"): one entry per name, the one the engine will use, in the inventory's order. */
export function usedEntries(servers: readonly CustomizationServer[]): CustomizationServer[] {
  const named = new Set<string>();
  return servers.filter((server) => {
    if (named.has(server.name) || shadowedBy(server, servers) !== null) return false;
    named.add(server.name);
    return true;
  });
}

export const shadowWords = (scope: CustomizationServer['scope'], name: string): string => (scope === 'app' ? C.shadowedByMaws(name) : C.shadowed(scope));

/** The key a configured server's operations run under (Remove): its scope, name and file, since two project files may
 * configure one name. */
export const serverKey = (server: Pick<CustomizationServer, 'name' | 'scope' | 'path'>): string => `connector:${server.scope}:${server.name}:${server.path}`;

/** UX wave U11g (§D): the key a custom add runs under, by the scope and the name it adds; a later add of the same name
 * and scope takes it, and its line with it. */
export const customAddKey = (scope: PluginsScope, name: string): string => `connector:add:${scope}:${name}`;

/** Whether an add's line stands at the head of the list: while it works, or after it failed or could not be sent; a
 * succeeded add's row is its result. */
export const addLineShown = (state: PluginOpState): boolean => state.phase === 'working' || state.phase === 'unsent' || (state.phase === 'done' && state.event.outcome?.ok !== true);

// ---- signing in ------------------------------------------------------------------------------------------------------

export interface ReadySession {
  appSessionId: string;
  cwd: string;
}

/** The session a server signs in from: the attached one, else the first ready session whose scope includes the server,
 * one in the page's directory first (the entries the page shows are the ones it reads); null when none does (Sign in then
 * says to open one). MAWS's own servers are not this one's (`ownSignInSessionOf`, U11a M8). Main refuses a session whose
 * engine uses another entry of the name (scalpel-2#1). */
export function signInSessionOf(scope: CustomizationServer['scope'], ready: readonly ReadySession[], attached: string | null, cwd: string | null): string | null {
  if (scope === 'app') return null;
  if (attached !== null) return attached;
  const here = (session: ReadySession) => (cwd !== null && session.cwd === cwd ? 0 : 1);
  const inScope = ready.filter((session) => scope === 'user' || here(session) === 0).sort((a, b) => here(a) - here(b) || a.appSessionId.localeCompare(b.appSessionId));
  return inScope[0]?.appSessionId ?? null;
}

/** A ready session with the names of the servers its status lists. */
export type HoldingSession = ReadySession & { servers: readonly string[] };

/** UX wave U11a M8 (§A, "Who offers Sign in"): the session a server of MAWS's own list signs in from: the attached one
 * when it is ready and its status lists the name; else the first ready session whose status lists it, one in the page's
 * directory first, then by id; null when none does (Sign in then says to open one). The services' check decides; this
 * only picks whom to ask. */
export function ownSignInSessionOf(name: string, ready: readonly HoldingSession[], attached: string | null, cwd: string | null): string | null {
  const holding = ready.filter((session) => session.servers.includes(name));
  if (attached !== null && holding.some((session) => session.appSessionId === attached)) return attached;
  const here = (session: ReadySession) => (cwd !== null && session.cwd === cwd ? 0 : 1);
  return [...holding].sort((a, b) => here(a) - here(b) || a.appSessionId.localeCompare(b.appSessionId))[0]?.appSessionId ?? null;
}

export interface SignInFacts {
  live: { status: string; error: string | null } | null | undefined; // the attached session's mcp_status entry; null: not listed; undefined: no read
  liveRead: { appSessionId: string; at: number } | null; // the read `live` came from: its session and when (ms)
  posture: AuthPosture | null; // the directory's, for the record the server's endpoint matches
  last: SignInRecord | null; // this server's latest sign-in
  transport: string | null; // the configured transport: a local (stdio) server signs in nowhere
}

export interface SignInView {
  text: string | null; // null: MAWS has observed nothing about it
  tone: 'muted' | 'success' | 'danger';
  signIn: boolean; // Sign in is offered (a second press while one runs cancels it and starts again)
  cancel: boolean;
}

const view = (text: string | null, tone: SignInView['tone'], signIn: boolean, cancel = false): SignInView => ({ text, tone, signIn, cancel });
const REMOTE: ReadonlySet<string | null> = new Set(['http', 'sse', null]);

/** The result a row shows: a sign-in under way always (it is the connector's one operation, and Cancel must reach it);
 * one that ended only for the configuration it was started for, by fingerprint, known on both sides. */
export function resultFor(record: SignInRecord | null, fingerprint: string | null): SignInRecord | null {
  if (record === null) return null;
  const ended = record.event.state === 'done' || record.event.state === 'failed' || record.event.state === 'cancelled';
  return !ended || (fingerprint !== null && record.fingerprint === fingerprint) ? record : null;
}

// A success the session has since contradicted: a read after it lists the server needing a sign-in or failed. A success
// for new sessions never claimed the signing session, so that session's read does not contradict it.
function overtaken({ event, appSessionId, at }: SignInRecord, live: SignInFacts['live'], read: SignInFacts['liveRead']): boolean {
  if (event.state !== 'done' || !live || read === null || read.at <= at) return false;
  if (live.status !== 'needs-auth' && live.status !== 'failed') return false;
  return !(event.where === 'new_sessions' && read.appSessionId === appSessionId);
}

/** What a server's latest sign-in says now, or null where it says nothing (none, or a success a later read contradicts).
 * Its `signIn` is what a configured row offers beside it; a plugin's row takes the words alone (UX wave U11h, ruling E). */
export function recordViewOf(record: SignInRecord | null, live: SignInFacts['live'], liveRead: SignInFacts['liveRead']): SignInView | null {
  if (record === null || overtaken(record, live, liveRead)) return null;
  const last = record.event;
  switch (last.state) {
    case 'done':
      return view(last.message === CONNECTOR_ALREADY_CONNECTED ? C.alreadyConnected : C.signedIn[last.where ?? 'here'], 'success', false);
    case 'cancelled':
      return view(C.didntFinish(C.cancelled), 'danger', true);
    case 'failed': {
      const reason = last.reason ?? 'engine';
      const why = reason === 'engine' || reason === 'other_entry' ? (last.message ?? C.reason[reason]) : reason === 'denied' && last.message ? `${C.reason.denied} (${last.message})` : C.reason[reason];
      return view(C.didntFinish(why), 'danger', true);
    }
    default:
      return view(C.step[last.state], 'muted', true, true);
  }
}

export function signInViewOf({ live, liveRead, posture, last: record, transport }: SignInFacts): SignInView | null {
  const said = recordViewOf(record, live, liveRead);
  if (said !== null) return said;
  if (!REMOTE.has(transport)) return null;
  const authless = posture === 'no_auth';
  if (live) {
    switch (live.status) {
      case 'connected':
        return view(authless ? `${C.connected} · ${C.noneNeeded}` : C.connected, 'success', false);
      case 'needs-auth':
        return view(C.needed, 'muted', true);
      case 'failed':
        return view(C.failed(live.error), 'danger', !authless);
      case 'pending':
        return view(C.connecting, 'muted', false);
      default:
        return view(C.status(live.status), 'muted', false);
    }
  }
  if (authless) return view(C.noneNeeded, 'muted', false);
  if (posture === 'auth_required') return view(C.needed, 'muted', true);
  // a remote server nobody describes and no session lists (one added after the session started, Decision Log 14): no
  // state to claim, but Sign in is offered; an authless server answers it at once
  return view(null, 'muted', true);
}
