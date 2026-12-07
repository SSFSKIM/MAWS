// The local stand-in for Access (local/): what DC4 and DC5 meet in front of the local hub. It admits what Access would
// admit, as Access would (a signed assertion added, anything a client sent in its place dropped), and refuses what
// production Access refuses, as it does.
import { request as httpRequest } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enroll, refusal } from './support/clients';
import { ADMIN, startLocalHub, type LocalHub } from './support/local';

let hub: LocalHub;
beforeAll(async () => {
  hub = await startLocalHub();
});
afterAll(() => hub?.close());

describe('the stand-in for Access', () => {
  it('refuses a request that carries no identity, as Access does, telling how to sign in', async () => {
    const response = await hub.fetchAs(null, '/api/me');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'access-denied', message: expect.stringContaining('/standin/login') });
  });

  it('drops an assertion a client forged, and signs its own for the identity it admits', async () => {
    const forged = await hub.fetchAs(null, '/api/me', { headers: { 'Cf-Access-Jwt-Assertion': 'a.forged.assertion' } });
    expect(forged.status).toBe(403);
    expect((await hub.fetchAs(ADMIN, '/api/me', { headers: { 'Cf-Access-Jwt-Assertion': 'a.forged.assertion' } })).status).toBe(200);
  });

  it("refuses a service token it does not hold, or one with the wrong secret, as production Access does: 401 and its own page (the deploy probe's A4)", async () => {
    const bogus = await hub.fetchAs({ clientId: 'nobody.access', clientSecret: 'x' }, '/machine/enrollment');
    expect(bogus.headers.get('content-type')).toMatch(/^text\/html/);
    expect(await refusal(bogus)).toBe('401 access');
    const held = await enroll(hub, ADMIN, 'standin-1');
    expect(await refusal(await hub.fetchAs({ clientId: held.clientId, clientSecret: 'wrong' }, '/machine/enrollment'))).toBe('401 access');
    // A WebSocket's upgrade is refused the same.
    const url = new URL('/api/registry/socket', hub.url);
    const upgrade = await new Promise<{ status: number; type: string; body: string }>((resolve, reject) => {
      const request = httpRequest({
        host: url.hostname,
        port: url.port,
        path: url.pathname,
        headers: { 'CF-Access-Client-Id': 'nobody.access', 'CF-Access-Client-Secret': 'x', Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' },
      });
      request.on('response', (response) => {
        let body = '';
        response.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, type: response.headers['content-type'] ?? '', body }));
      });
      request.on('upgrade', () => reject(new Error('the upgrade was admitted')));
      request.on('error', reject);
      request.end();
    });
    expect(upgrade.status).toBe(401);
    expect(upgrade.type).toMatch(/^text\/html/);
    expect(upgrade.body).toContain('Cloudflare Access');
  });
});
