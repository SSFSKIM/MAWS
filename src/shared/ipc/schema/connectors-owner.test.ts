// P3-HD M3c2: the owner's per-server connector commands (docs/doperpowers/plans/2026-10-17-p3-hd-direct-route.md, M3,
// Decision Log 22, 29, 30 and 33). Trusted owner commands, bridged like H's grant commands (the machine's since P5 O4
// M2); the page's portable API gains nothing. A row selects safe fields only: never a request URL, resource, issuer,
// client or token.
import { describe, expect, it } from 'vitest';
import { validateCommandOutput } from '../validate';

const HANDLE = '22222222-2222-4222-8222-222222222222';
const CONNECTION = '33333333-3333-4333-8333-333333333333';
const source = { kind: 'source', handle: HANDLE, server: 'notes', scope: 'user', transport: 'http', path: '/Users/me/.claude.json', tools: ['search'], needsDiscovery: false } as const;

describe('the owner’s connector server commands', () => {
  it('answers rows of safe fields only', () => {
    const http = { ...source, connection: { state: 'connected', connectionId: CONNECTION, disconnecting: 'unconfirmed' }, last: { action: 'connect', ok: true, tools: 3, credential: 'maws' } };
    const rows = [
      http,
      { kind: 'engineOnly', server: 'files', why: 'engineOnly', tools: ['read'] },
      { kind: 'saved', connectionId: CONNECTION, server: 'notes', scope: 'local', path: '/Users/me/.claude.json' },
      { kind: 'unreadable', connectionId: CONNECTION },
      { kind: 'retiring', connectionId: CONNECTION, disconnecting: 'pending', last: { action: 'disconnect', local: 'forgotten', host: 'unconfirmed', revocation: 'failed' } },
    ];
    expect(validateCommandOutput('connectors.servers', { servers: rows, saved: 'ok', withdrawnUnattributed: false }).ok).toBe(true);
    for (const leak of [{ resourceUrl: 'https://x/mcp' }, { issuer: 'https://as' }, { accessToken: 't' }, { sourceId: HANDLE }, { client: {} }]) {
      expect(validateCommandOutput('connectors.servers', { servers: [{ ...http, ...leak }], saved: 'ok', withdrawnUnattributed: false }).ok, Object.keys(leak)[0]).toBe(false);
    }
    expect(validateCommandOutput('connectors.servers', { servers: [{ ...http, last: { action: 'connect', ok: false, why: 'denied' } }], saved: 'ok', withdrawnUnattributed: false }).ok).toBe(true);
    expect(validateCommandOutput('connectors.servers', { servers: [{ ...http, last: { action: 'connect', ok: false, why: 'the server said 500: <html>' } }], saved: 'ok', withdrawnUnattributed: false }).ok, 'closed words').toBe(false);
  });
});
