import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DownFrame } from '../src/protocol/machine';
import { ADMIN, DEPLOY_VARS, ORG, startHub, type Hub } from './support/hub';

const PROJECT = '6f1c0a8e-3b2d-4c5e-9f70-8a1b2c3d4e5f';

let hub: Hub;
beforeAll(async () => {
  hub = await startHub();
});
afterAll(() => hub?.close());

describe('the build', () => {
  it('names the build that answered on every response the Worker makes, `dev` when the deploy named none', async () => {
    expect((await hub.fetch('/api/me')).headers.get('X-Desk-Build')).toBe('dev');
    expect((await hub.fetch('/api/me', { assertion: await hub.human(ADMIN) })).headers.get('X-Desk-Build')).toBe('dev');
  });
});

describe('the Worker admits only what Access signed and the Registry knows', () => {
  it('refuses a request without an assertion', async () => {
    const response = await hub.fetch('/api/me');
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'missing' });
  });

  it("refuses an assertion for another Access application's audience", async () => {
    const response = await hub.fetch('/api/me', { assertion: await hub.assertion({ email: ADMIN, sub: 's', aud: ['another-app'] }) });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'audience' });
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

  it('is refused by the origin it names when it sends no Fetch Metadata, as a Chromium socket and an older Safari do', async () => {
    const assertion = await hub.human(ADMIN);
    for (const origin of ['https://sibling.hub.test', 'https://elsewhere.example', 'null']) {
      for (const [path, method, headers] of [
        ['/api/registry/socket', 'GET', { Upgrade: 'websocket' }],
        ['/api/enrollments', 'POST', {}],
      ] as const) {
        const response = await hub.fetch(path, { assertion, method, headers: { Origin: origin, ...headers } });
        expect([origin, path, response.status]).toEqual([origin, path, 403]);
        expect(await response.json()).toMatchObject({ error: 'foreign-site' });
      }
    }
  });

  it("is served from the hub's own pages and from a typed address, and a native caller that sends neither header is unchanged", async () => {
    const assertion = await hub.human(ADMIN);
    for (const headers of [
      { 'Sec-Fetch-Site': 'same-origin' } as Record<string, string>,
      { 'Sec-Fetch-Site': 'none' },
      { Origin: 'https://hub.test' },
      {},
    ]) {
      const response = await hub.fetch('/api/me', { assertion, headers });
      expect([headers, response.status]).toEqual([headers, 200]);
    }
  });
});

describe("a project's socket", () => {
  it('is refused for a project the registry does not hold', async () => {
    const response = await hub.fetch(`/api/projects/${PROJECT}/socket`, { assertion: await hub.human(ADMIN), headers: { Upgrade: 'websocket' } });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'unknown-project' });
  });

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

  it('is not found for a project id that is not a .smns uuid', async () => {
    expect((await hub.fetch('/api/projects/not-a-uuid/socket', { assertion: await hub.human(ADMIN), headers: { Upgrade: 'websocket' } })).status).toBe(404);
  });
});

describe("a machine's name-addressed Machine object", () => {
  it('answers a frame for a machine with no connection offline at once, and serves no stream since DX2 left the hub', async () => {
    const namespace = await hub.mf.getDurableObjectNamespace('MACHINE');
    const idle = namespace.get(namespace.idFromName(`${ORG}:asleep`));
    expect(await (idle as unknown as { send(frame: DownFrame): Promise<string> }).send({ t: 'have', project: PROJECT, have: {}, archive: false })).toBe('offline');
    expect((await idle.fetch('https://machine/stream', { headers: { 'X-Desk-Org': ORG, 'X-Desk-Machine': 'asleep' } })).status).toBe(404);
  });
});

describe('without its deploy configuration', () => {
  it.each([['ACCESS_AUD'], ['VAPID_KEY']])('refuses everything without %s', async (missing) => {
    const bare = await startHub({ ...DEPLOY_VARS, [missing]: '' });
    try {
      const response = await bare.fetch('/api/me', { assertion: await bare.human(ADMIN) });
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: 'not-configured' });
    } finally {
      await bare.close();
    }
  });
});
