import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, DEPLOY_VARS, ORG, startHub, type Hub } from './support/hub';

const PROJECT = '6f1c0a8e-3b2d-4c5e-9f70-8a1b2c3d4e5f';

let hub: Hub;
beforeAll(async () => {
  hub = await startHub();
});
afterAll(() => hub?.close());

describe('the Worker admits only what Access signed and the Registry knows', () => {
  it('refuses a request without an assertion', async () => {
    const response = await hub.fetch('/api/me');
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'missing' });
  });

  it('makes the org from deploy configuration, its admin a member with a stable random id', async () => {
    const first = await hub.fetch('/api/me', { assertion: await hub.human(ADMIN) });
    expect(first.status).toBe(200);
    const body = (await first.json()) as { org: { id: string }; member: { id: string; email: string; role: string } };
    expect(body.org.id).toBe(ORG);
    expect(body.member).toMatchObject({ email: ADMIN, role: 'admin' });
    expect(body.member.id).toMatch(/^[0-9a-f]{32}$/);
    const again = (await (await hub.fetch('/api/me', { assertion: await hub.human('Owner@Example.com') })).json()) as typeof body;
    expect(again.member.id).toBe(body.member.id);
  });

  it('refuses a person Access admitted who is not a member', async () => {
    const response = await hub.fetch('/api/me', { assertion: await hub.human('stranger@example.com') });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'not-a-member' });
  });

  it('refuses a service token the Registry never enrolled, though Access admitted it', async () => {
    const response = await hub.fetch('/machine/enrollment', { assertion: await hub.service('0123abcd.access') });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'not-enrolled' });
  });

  it('serves a member no machine path', async () => {
    expect((await hub.fetch('/machine/enrollment', { assertion: await hub.human(ADMIN) })).status).toBe(404);
  });
});

describe('a browser on another site', () => {
  it('is refused the API, writes, reads and sockets alike, before its assertion is read', async () => {
    const assertion = await hub.human(ADMIN);
    for (const site of ['same-site', 'cross-site']) {
      for (const [path, method, headers] of [
        ['/api/enrollments', 'POST', {}],
        ['/api/me', 'GET', {}],
        ['/api/registry/socket', 'GET', { Upgrade: 'websocket' }],
      ] as const) {
        const response = await hub.fetch(path, { assertion, method, headers: { 'Sec-Fetch-Site': site, ...headers } });
        expect([site, path, response.status]).toEqual([site, path, 403]);
        expect(await response.json()).toMatchObject({ error: 'foreign-site' });
      }
    }
  });
});

describe("a project's socket", () => {
  it('reaches the Project object for that project, carrying the member the Worker verified and not one the client named', async () => {
    const me = (await (await hub.fetch('/api/me', { assertion: await hub.human(ADMIN) })).json()) as { member: { id: string } };
    // A machine's hello registers a project (the log suite does it over the wire); here the registry is told directly.
    const registries = await hub.mf.getDurableObjectNamespace('REGISTRY');
    const registry = registries.get(registries.idFromName(ORG)) as unknown as { registerProject(id: string, name: string, machine: string): Promise<unknown> };
    await registry.registerProject(PROJECT, 'demo', 'mini');
    const response = await hub.fetch(`/api/projects/${PROJECT}/socket`, {
      assertion: await hub.human(ADMIN),
      headers: { Upgrade: 'websocket', 'X-Desk-Member': 'f'.repeat(32) },
    });
    expect(response.status).toBe(101);
    const socket = response.webSocket!;
    const first = new Promise<string>((resolve) => socket.addEventListener('message', (event) => resolve(String(event.data))));
    socket.accept();
    expect(JSON.parse(await first)).toEqual({ t: 'welcome', project: PROJECT, member: me.member.id, head: 0 });
    socket.close(1000, 'done');
  });
});

describe('without its deploy configuration', () => {
  it('refuses everything without ACCESS_AUD', async () => {
    const bare = await startHub({ ...DEPLOY_VARS, ACCESS_AUD: '' });
    try {
      const response = await bare.fetch('/api/me', { assertion: await bare.human(ADMIN) });
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: 'not-configured' });
    } finally {
      await bare.close();
    }
  });
});
