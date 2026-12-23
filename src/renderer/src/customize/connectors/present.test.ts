// Customize › Connectors' presenters (docs/doperpowers/specs/2026-10-24-plugin-aggregator-design.md, Design "Adding",
// "Signing in", "Which session", "My items", "Failure handling").
import { describe, expect, it } from 'vitest';
import type { CatalogItem } from '@shared/ipc/schema/catalog';
import type { ConnectorSignInChanged } from '@shared/ipc/schema/connectors';
import type { SignInRecord } from './sign-in';
import type { CustomizationServer } from '@shared/ipc/schema/customization';
import { item } from '../discover/test-items';
import { argvOf } from '../../widgets/plugins/present';
import { configuredOf, connectorAddOf, resultFor, removeRequestOf, removalDirectoryOf, ownSignInSessionOf, signInSessionOf, signInViewOf, urlProblem } from './present';

const linear = (over: Partial<CatalogItem['install']> = {}, item_: Partial<CatalogItem> = {}): CatalogItem =>
  item({
    id: 'fa50c30c',
    kind: 'connector',
    name: 'Linear',
    installName: 'linear',
    publisher: 'Linear (Linear Orbit, Inc.)',
    reviewTier: 'partner',
    rank: 14,
    components: { skills: [], mcpServers: [{ name: 'linear', transport: 'http' }], hooks: false, commands: 0, agents: 0, cli: false },
    install: { kind: 'connector', name: 'linear', url: 'https://mcp.linear.app/mcp', urlPattern: null, urlOptions: [], transport: 'http', authPosture: 'auth_required', ...over } as CatalogItem['install'],
    ...item_,
  });

const server = (over: Partial<CustomizationServer> = {}): CustomizationServer => ({ name: 'linear', scope: 'user', path: '/cfg/.claude.json', transport: 'http', ...over });
const event = (over: Partial<ConnectorSignInChanged>, at = 1_000, appSessionId = 's1', fingerprint: string | null = 'print'): SignInRecord => ({ event: { opId: 'op', name: 'linear', state: 'starting', reason: null, message: null, where: null, ...over }, appSessionId, at, fingerprint });

describe('adding a connector', () => {
  it('offers nothing for a plugin route or a failed scan', () => {
    expect(connectorAddOf(item())).toBeNull();
    expect(connectorAddOf(linear({}, { scanBlocked: 'failed' }))).toBeNull();
  });

  it('refuses a URL against a pattern JavaScript cannot read: being unable to check is never a pass', () => {
    expect(urlProblem('https://x.example.com/mcp', '([')).toBe('This server’s URL pattern can’t be checked.');
    expect(urlProblem('', '([')).toBe('This server’s URL pattern can’t be checked.'); // said before anything is typed
  });

  it('holds what is configured here as Add needs it: read whole, partial, failed, or still reading', () => {
    const servers = [server()];
    expect(configuredOf({ data: { servers, serversRead: true }, error: null })).toEqual({ state: 'read', servers });
    expect(configuredOf({ data: { servers, serversRead: false }, error: null })).toEqual({ state: 'partial' });
    expect(configuredOf({ data: undefined, error: new Error('the engine host is not running') })).toEqual({ state: 'failed', message: 'the engine host is not running' });
    expect(configuredOf({ data: undefined, error: null })).toEqual({ state: 'reading' });
    // a refresh that failed: the answer kept from before vouches for nothing now
    expect(configuredOf({ data: { servers: [], serversRead: true }, error: new Error('configuration is unreadable now') })).toEqual({ state: 'failed', message: 'configuration is unreadable now' });
  });
});

describe('removing a connector', () => {
  it('asks claude mcp remove at the server’s own scope; MAWS’s own servers are not the engine’s to remove', () => {
    const request = removeRequestOf(server({ scope: 'local' }))!;
    expect(argvOf(request)).toEqual(['mcp', 'remove', 'linear', '--scope', 'local']);
    expect(removeRequestOf(server({ scope: 'app' }))).toBeNull();
  });

  it('runs a removal where the entry lives: a project entry in the directory of its own .mcp.json, others where the page is (sweep#2)', () => {
    expect(removalDirectoryOf(server({ scope: 'project', path: '/repo/.mcp.json' }))).toBe('/repo');
    expect(removalDirectoryOf(server({ scope: 'project', path: '/.mcp.json' }))).toBe('/');
    expect(removalDirectoryOf(server({ scope: 'local' }))).toBeNull(); // the page's project key
    expect(removalDirectoryOf(server({ scope: 'user' }))).toBeNull();
  });
});

// UX wave U11a M8 (§A, "Who offers Sign in"): a row of MAWS's own list signs in through a session that holds the server:
// the attached one when it is ready and its status lists the name; else the first ready session that lists it, one in
// the page's directory first, then by id. The services' check decides; this only picks whom to ask.
describe('which session signs in a server of MAWS’s own list', () => {
  const holding = (appSessionId: string, cwd: string, servers: string[]) => ({ appSessionId, cwd, servers });
  const ready = [holding('c', '/elsewhere', ['fx-own']), holding('b', '/elsewhere', ['fx-own']), holding('a', '/p', ['fx-own']), holding('z', '/p', ['other'])];
  it('takes the attached session when it is ready and lists the name', () => {
    expect(ownSignInSessionOf('fx-own', ready, 'b', '/p')).toBe('b');
  });
  it('else the first ready session that lists it, the page’s directory first, then by id', () => {
    expect(ownSignInSessionOf('fx-own', ready, 'z', '/p')).toBe('a'); // the attached one does not list it
    expect(ownSignInSessionOf('fx-own', ready, 'gone', '/p')).toBe('a'); // the attached one is not ready
    expect(ownSignInSessionOf('fx-own', ready, null, '/elsewhere')).toBe('b');
    expect(ownSignInSessionOf('fx-own', ready, null, '/q')).toBe('a');
    expect(ownSignInSessionOf('fx-own', ready, null, null)).toBe('a');
  });
});

describe('which session signs in', () => {
  const ready = [
    { appSessionId: 'b', cwd: '/elsewhere' },
    { appSessionId: 'a', cwd: '/p' },
  ];
  it('takes the attached session first', () => {
    expect(signInSessionOf('project', ready, 'a', '/p')).toBe('a');
    expect(signInSessionOf('user', ready, 'a', '/p')).toBe('a');
  });
  it('signs a user-scope server in from a ready session in the page’s directory first, whose entries the page shows (scalpel-2#1)', () => {
    const sessions = [{ appSessionId: 'a', cwd: '/p' }, { appSessionId: 'b', cwd: '/q' }];
    expect(signInSessionOf('user', sessions, null, '/q')).toBe('b');
    expect(signInSessionOf('user', sessions, null, null)).toBe('a'); // the user configuration's page: main checks the session's own entries
  });

  it('signs a user-scope server in from any ready session, and a project or local one only from a session in that directory', () => {
    expect(signInSessionOf('user', ready, null, null)).toBe('a');
    expect(signInSessionOf('local', ready, null, '/p')).toBe('a');
    expect(signInSessionOf('project', ready, null, '/q')).toBeNull();
    expect(signInSessionOf('user', [], null, null)).toBeNull();
    expect(signInSessionOf('app', ready, null, '/p')).toBeNull(); // MAWS's own servers sign in through Connections, not here
  });
});

describe('a server’s sign-in state', () => {
  const none = { live: undefined, liveRead: null, posture: null, last: null, transport: 'http' };
  it('reads the attached session’s mcp_status first', () => {
    expect(signInViewOf({ ...none, live: { status: 'connected', error: null } })).toEqual({ text: 'Connected', tone: 'success', signIn: false, cancel: false });
    expect(signInViewOf({ ...none, live: { status: 'needs-auth', error: null } })).toEqual({ text: 'Sign in needed', tone: 'muted', signIn: true, cancel: false });
    expect(signInViewOf({ ...none, live: { status: 'failed', error: 'HTTP 500' } })).toEqual({ text: 'Failed: HTTP 500', tone: 'danger', signIn: true, cancel: false });
    expect(signInViewOf({ ...none, live: { status: 'pending', error: null } })).toMatchObject({ text: 'Connecting…', signIn: false });
  });

  it('without a session listing it, the directory’s posture: Sign in needed, or No sign-in needed', () => {
    expect(signInViewOf({ ...none, posture: 'auth_required' })).toEqual({ text: 'Sign in needed', tone: 'muted', signIn: true, cancel: false });
    expect(signInViewOf({ ...none, live: null, posture: 'no_auth' })).toEqual({ text: 'No sign-in needed', tone: 'muted', signIn: false, cancel: false });
    expect(signInViewOf({ ...none, live: { status: 'connected', error: null }, posture: 'no_auth' })).toMatchObject({ text: 'Connected · No sign-in needed', signIn: false });
    expect(signInViewOf(none)).toEqual({ text: null, tone: 'muted', signIn: true, cancel: false }); // nothing observed: no words, Sign in offered
    expect(signInViewOf({ ...none, transport: 'stdio', posture: 'auth_required' })).toBeNull(); // a local server signs in nowhere
  });

  it('a sign-in under way: its step, Cancel, and Sign in again (a second press cancels the first)', () => {
    expect(signInViewOf({ ...none, posture: 'auth_required', last: event({ state: 'waiting_callback' }) })).toEqual({ text: 'Finish signing in in your browser…', tone: 'muted', signIn: true, cancel: true });
  });
});

describe('a finished sign-in against what the session reports now', () => {
  const needsAuth = { status: 'needs-auth', error: null };
  const facts = (last: SignInRecord, live: { status: string; error: string | null } | null, liveRead: { appSessionId: string; at: number } | null) => ({ live, liveRead, last, posture: 'auth_required' as const, transport: 'http' });

  it('a read newer than a success that says the server needs a sign-in, or failed, is what the row says, with Sign in', () => {
    const done = event({ state: 'done', where: 'here' }, 1_000, 's1');
    expect(signInViewOf(facts(done, needsAuth, { appSessionId: 's1', at: 2_000 }))).toEqual({ text: 'Sign in needed', tone: 'muted', signIn: true, cancel: false });
    expect(signInViewOf(facts(done, needsAuth, { appSessionId: 's2', at: 2_000 }))).toMatchObject({ text: 'Sign in needed', signIn: true }); // the attached session is another
    expect(signInViewOf(facts(done, { status: 'failed', error: 'HTTP 401' }, { appSessionId: 's1', at: 2_000 }))).toMatchObject({ text: 'Failed: HTTP 401', signIn: true });
  });

  it('a read from before the success, one that lists it connected, or one that does not list it leaves the success', () => {
    const done = event({ state: 'done', where: 'here' }, 1_000, 's1');
    expect(signInViewOf(facts(done, needsAuth, { appSessionId: 's1', at: 900 }))).toMatchObject({ text: 'Signed in · connected here', signIn: false });
    expect(signInViewOf(facts(done, { status: 'connected', error: null }, { appSessionId: 's1', at: 2_000 }))).toMatchObject({ text: 'Signed in · connected here' });
    expect(signInViewOf(facts(done, null, { appSessionId: 's2', at: 2_000 }))).toMatchObject({ text: 'Signed in · connected here' });
  });

  it('a success for new sessions stands against the signing session’s own read, which it never claimed', () => {
    const later = event({ state: 'done', where: 'new_sessions' }, 1_000, 's1');
    expect(signInViewOf(facts(later, needsAuth, { appSessionId: 's1', at: 2_000 }))).toMatchObject({ text: 'Signed in · available in new sessions', signIn: false });
    expect(signInViewOf(facts(later, needsAuth, { appSessionId: 's2', at: 2_000 }))).toMatchObject({ text: 'Sign in needed', signIn: true });
  });

  it('a sign-in that did not finish stays said, with Sign in, whatever the session reads after it', () => {
    const failed = event({ state: 'failed', reason: 'timeout' }, 1_000);
    expect(signInViewOf(facts(failed, needsAuth, { appSessionId: 's1', at: 2_000 }))).toEqual({ text: 'Sign-in didn’t finish: the browser didn’t return within 5 minutes', tone: 'danger', signIn: true, cancel: false });
  });
});

describe('which result a row shows', () => {
  it('a finished sign-in only for the configuration it was for: its fingerprint, known on both sides', () => {
    const done = event({ state: 'done', where: 'here' }, 1_000, 's1', 'print-1');
    expect(resultFor(done, 'print-1')).toBe(done);
    expect(resultFor(done, 'print-2')).toBeNull(); // removed, and another endpoint added under the name and scope
    expect(resultFor(done, null)).toBeNull(); // the configuration's fingerprint is not read: nothing is vouched for
    expect(resultFor(event({ state: 'failed', reason: 'timeout' }, 1_000, 's1', null), null)).toBeNull();
    expect(resultFor(null, 'print-1')).toBeNull();
  });

  it('a sign-in under way, whatever the fingerprints say: it is this slot’s one operation, and Cancel must reach it', () => {
    const running = event({ state: 'waiting_callback' }, 1_000, 's1', null);
    expect(resultFor(running, 'print-1')).toBe(running);
  });
});
