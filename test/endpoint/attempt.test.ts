// RW11 H3: an attempt to enroll as a machine lives through it, against desk-hub's local runner. The member's side asks for
// attempts as the app does. What is in force keeps its link until the new key is listed; a cancelled attempt leaves nothing;
// a machine that was off learns either at its next start.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { base64urlEncode, keyId } from 'org-protocol';
import { encodeEnrollmentCodeV2, type AttemptEnd, type AttemptView, type EnrollmentIssued } from 'desk-hub/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import { fakeServices, type FakeServices } from './fake-services';
import { startLocalHub, type IssuedCode, type LocalHub, type Member } from './local-hub';

let hub: LocalHub;
let member: Member;
const running = new Set<Endpoint>();
const all: FakeServices[] = [];

beforeAll(async () => {
  hub = await startLocalHub();
  member = await hub.admin();
}, 120_000);
afterAll(async () => {
  for (const endpoint of running) await endpoint.stop();
  for (const services of all) services.cleanup();
  await hub?.stop();
});

type Machine = { endpoint: Endpoint; services: FakeServices };
/** `cut`: the machine's calls that never leave it, by path. */
async function machine(services = fakeServices(), cut: (path: string) => boolean = () => false): Promise<Machine> {
  if (!all.includes(services)) all.push(services);
  const endpoint = createEndpoint({
    fetch: async (input, init) => {
      if (cut(new URL(String(input)).pathname)) throw new Error('the link is cut');
      return fetch(input, init);
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 50))),
  });
  await endpoint.start(services);
  running.add(endpoint);
  return { endpoint, services };
}
async function stop(m: Machine): Promise<void> {
  running.delete(m.endpoint);
  await m.endpoint.stop();
}
async function code(name: string, replaces = false): Promise<IssuedCode> {
  const issued = await member.person.json<EnrollmentIssued>('/api/enrollments', { body: { attempt: true, ...(replaces ? { machine: name } : { name }) } }, 201);
  expect(issued.attempt).toBe(true);
  const k = crypto.getRandomValues(new Uint8Array(32));
  const { root } = (await member.head()).state;
  return { code: encodeEnrollmentCodeV2({ hub: hub.url, token: issued.token, roots: root.keys, recoveryPub: root.recoveryPub, k: base64urlEncode(k), machine: name }), k, token: issued.token, enrollment: issued.enrollment.id };
}
const end = (id: string) => member.person.json<AttemptEnd>(`/api/enrollments/${id}/end`, { body: {} });
const view = (id: string) => member.person.json<AttemptView>(`/api/enrollments/${id}`);
const file = (m: Machine, name: string) => {
  const path = join(m.services.machine.stateDir, name);
  return fs.existsSync(path) ? (JSON.parse(fs.readFileSync(path, 'utf8')) as Record<string, unknown>) : null;
};
const json = (out: string) => JSON.parse(out) as Record<string, unknown>;
async function until(check: () => boolean, what: string, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`no ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
async function enrolled(name: string): Promise<Machine> {
  const m = await machine();
  const issued = await code(name);
  const enrolling = m.endpoint.cli('enroll', ['--wait', '30', '--json'], issued.code);
  await member.awaitPosted(issued.enrollment);
  await member.list(issued.enrollment, issued.k);
  expect((await enrolling).code).toBe(0);
  await until(() => m.endpoint.hub.connected, 'the hub link');
  return m;
}
/** Every time the link was not up, seen every few ms, from now on. */
function watchLink(m: Machine) {
  let drops = 0;
  let up = true;
  const timer = setInterval(() => {
    if (up && !m.endpoint.hub.connected) drops++;
    up = m.endpoint.hub.connected;
  }, 2);
  return { get drops() { return drops; }, stop: () => clearInterval(timer) };
}

describe('a first enrollment', () => {
  it('the public enrollment route tells even a machine with an expired credential only whether the hub knows attempts', async () => {
    const response = await fetch(`${hub.url}/machine/enroll`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(response.headers.has('X-Desk-Build')).toBe(false);
    expect(await response.json()).toEqual({ features: ['attempts'] });
  });

  it('waits in one file, says so, and is the machine once listed', async () => {
    const m = await machine();
    const issued = await code('first');
    const waiting = await m.endpoint.cli('enroll', ['--json'], issued.code);
    expect(waiting.code).toBe(4);
    expect(json(waiting.out)).toMatchObject({ enrollment: 'hub-confirmed', name: 'first', ref: m.services.machine.ref });
    for (const name of ['machine-key.json', 'grants.json', 'enrollment.json', 'org.json']) expect(file(m, name), name).toBeNull();
    expect(fs.statSync(join(m.services.machine.stateDir, 'attempt.json')).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(join(m.services.machine.stateDir, 'attempt.json'), 'utf8')).not.toContain(base64urlEncode(issued.k));
    const posted = await member.awaitPosted(issued.enrollment, 0);
    expect(json((await m.endpoint.cli('keys', ['--json'])).out)).toMatchObject({ enrollment: 'hub-confirmed', name: 'first', keyId: await keyId(posted!.pub) });
    expect(m.endpoint.status()).toMatchObject({ enrollment: 'hub-confirmed', name: 'first', org: 'local' });
    expect(m.endpoint.enrollment()).toBeNull();
    // The same code again goes on with it.
    expect((await m.endpoint.cli('enroll', ['--json'], issued.code)).code).toBe(4);
    expect(await member.awaitPosted(issued.enrollment, 0)).toEqual(posted);
    await member.list(issued.enrollment, issued.k);
    const synced = await m.endpoint.cli('sync', ['--json']);
    expect(synced.code).toBe(0);
    expect(file(m, 'attempt.json')).toBeNull();
    expect(file(m, 'machine-key.json')).toMatchObject({ keyId: await keyId(posted!.pub) });
    await until(() => m.endpoint.hub.connected, 'the hub link');
  });

  it.each([false, true])('listed and dropped while off: the sheet clears and a new code works immediately (replacement: %s)', async (replace) => {
    const name = replace ? 'drop-replacement' : 'drop-first';
    const m = replace ? await enrolled(name) : await machine();
    const issued = await code(name, replace);
    expect((await m.endpoint.cli('enroll', replace ? ['--replace', '--json'] : ['--json'], issued.code)).code).toBe(4);
    await stop(m);
    const listed = await member.list(issued.enrollment, issued.k);
    const { pub, ref } = listed.state.machines.find((entry) => entry.name === name)!;
    const id = await keyId(pub);
    await member.amend('drop', (s) => {
      s.machines = s.machines.filter((entry) => entry.ref !== ref);
      if (replace) s.revoked.push({ keyId: id, holder: { machine: ref } });
      else s.retired.push({ keyId: id, pub, holder: { machine: ref }, notAfter: s.issued });
    });
    const back = await machine(m.services);
    await back.endpoint.cli('sync', ['--json']);
    expect(json((await back.endpoint.cli('local-enrollment', [])).out)).toEqual({ state: 'empty' });
    expect(file(back, 'attempt.json')).toBeNull();
    const next = await code(name);
    expect(json((await back.endpoint.cli('local-enrollment', ['start'], next.code)).out)).toMatchObject({ state: 'waiting', name, ref });
  });

  it('ended at the hub leaves the machine not enrolled, a command that waits told, and its name free', async () => {
    const m = await machine();
    const issued = await code('ends');
    const waiting = m.endpoint.cli('enroll', ['--wait', '60', '--json'], issued.code);
    await member.awaitPosted(issued.enrollment);
    expect(await end(issued.enrollment)).toEqual({ state: 'ended' });
    const said = await waiting;
    expect(said.code).toBe(1);
    expect(said.out).toMatch(/ended before it was approved/);
    expect(file(m, 'attempt.json')).toBeNull();
    expect(m.endpoint.status().enrollment).toBe('none');
    const again = await code('ends');
    expect((await m.endpoint.cli('enroll', ['--json'], again.code)).code).toBe(4);
    await member.list(again.enrollment, again.k);
    expect((await m.endpoint.cli('sync', ['--json'])).code).toBe(0);
  });

  it('given up where the answer was lost: asked again it is ended, a new code goes on, and the hub is told once it is on disk', async () => {
    const calls: string[] = [];
    let lost = true;
    const services = fakeServices();
    all.push(services);
    const endpoint = createEndpoint({
      fetch: async (input, init) => {
        const { pathname, searchParams } = new URL(String(input));
        const id = pathname.split('/').at(-1)!;
        const path = join(services.machine.stateDir, 'attempt.json');
        const held = fs.existsSync(path) && fs.readFileSync(path, 'utf8').includes(id);
        const response = await fetch(input, init);
        if (init?.method !== 'DELETE') return response;
        calls.push(`${id} ${held ? 'held' : 'gone'}${searchParams.has('heard') ? ' heard' : ''} ${response.status}`);
        if (lost) throw new Error('the answer was lost');
        return response;
      },
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 50))),
    });
    await endpoint.start(services);
    running.add(endpoint);
    const first = await code('unheard');
    expect((await endpoint.cli('enroll', ['--json'], first.code)).code).toBe(4);
    const second = await code('unheard-2');
    expect((await endpoint.cli('enroll', ['--json'], second.code)).code).toBe(1); // the hub ended it and nobody here knows
    lost = false;
    expect((await endpoint.cli('enroll', ['--json'], second.code)).code).toBe(4);
    await until(() => calls.length === 2, 'the end’s receipt');
    expect(calls).toEqual([`${first.enrollment} held 200`, `${first.enrollment} gone heard 200`]);
  });

  it('stopped before its key arrived posts the same key again, by the same code or at its next start', async () => {
    let down = true;
    const services = fakeServices();
    const m = await machine(services, (path) => down && path === '/machine/key');
    const issued = await code('cut');
    expect((await m.endpoint.cli('enroll', ['--json'], issued.code)).code).toBe(1);
    const key = file(m, 'attempt.json')!.machineKey as { keyId: string };
    await stop(m);
    down = false;
    const back = await machine(services);
    const posted = await member.awaitPosted(issued.enrollment);
    expect(await keyId(posted!.pub)).toBe(key.keyId);
    await member.list(issued.enrollment, issued.k);
    expect((await back.endpoint.cli('sync', ['--json'])).code).toBe(0);
  });

  it('another code gives the one before up at the hub; a new name for it needs nothing else', async () => {
    const m = await machine();
    const first = await code('mistyped');
    expect((await m.endpoint.cli('enroll', ['--json'], first.code)).code).toBe(4);
    const second = await code('right');
    expect((await m.endpoint.cli('enroll', ['--json'], second.code)).code).toBe(4);
    expect(await view(first.enrollment)).toMatchObject({ state: 'ended', ended: 'machine' });
    // Listed meanwhile, unseen by the machine: it changes over, and a third code is not used.
    await member.list(second.enrollment, second.k);
    const third = await code('third');
    const said = await m.endpoint.cli('enroll', ['--json'], third.code);
    expect(said.out).toMatch(/approved meanwhile: this machine is right in local/);
    expect(await view(third.enrollment)).toMatchObject({ state: 'open' });
    expect(m.endpoint.status()).toMatchObject({ enrollment: 'org-listed', name: 'right' });
  });

  it('unenrolled, it is given up at the hub and its key destroyed', async () => {
    const m = await machine();
    const issued = await code('leaver');
    await m.endpoint.cli('enroll', ['--json'], issued.code);
    const key = file(m, 'attempt.json')!.machineKey as { keyId: string };
    const out = json((await m.endpoint.cli('unenroll', ['--json'])).out);
    expect(out.destroyed).toEqual([key.keyId]);
    expect(file(m, 'attempt.json')).toBeNull();
    await expect.poll(async () => (await view(issued.enrollment)).state, { timeout: 10_000 }).toBe('ended');
  });
});

describe('a new key for a machine in force', () => {
  it('keeps the link up until it is listed, then drops it once', async () => {
    const m = await enrolled('studio');
    const before = file(m, 'enrollment.json');
    const link = watchLink(m);
    // Cancelled first: the machine never noticed.
    const calm = await code('studio', true);
    expect((await m.endpoint.cli('enroll', ['--json'], calm.code)).code).toBe(1); // listed: --replace says that the person means it
    expect((await m.endpoint.cli('enroll', ['--replace', '--json'], calm.code)).code).toBe(4);
    expect(json((await m.endpoint.cli('keys', ['--json'])).out)).toMatchObject({ enrollment: 'org-listed', keyId: (file(m, 'machine-key.json') as { keyId: string }).keyId, attempt: { name: 'studio' } });
    expect(await end(calm.enrollment)).toEqual({ state: 'ended' });
    await until(() => file(m, 'attempt.json') === null, 'the end heard');
    expect(file(m, 'enrollment.json')).toEqual(before);
    expect(link.drops, m.services.lines.slice(-30).join('\n')).toBe(0);

    const issued = await code('studio', true);
    expect((await m.endpoint.cli('enroll', ['--replace', '--json'], issued.code)).code).toBe(4);
    const posted = await member.awaitPosted(issued.enrollment, 0);
    await new Promise((r) => setTimeout(r, 500));
    expect(link.drops, m.services.lines.slice(-30).join('\n')).toBe(0);
    expect(m.endpoint.status()).toMatchObject({ enrollment: 'org-listed', hub: { connected: true } });
    await member.list(issued.enrollment, issued.k);
    await until(() => file(m, 'attempt.json') === null, 'the change');
    await until(() => m.endpoint.hub.connected, 'the link under the new key');
    expect(link.drops).toBe(1);
    link.stop();
    expect(file(m, 'machine-key.json')).toMatchObject({ keyId: await keyId(posted!.pub) });
    expect(m.endpoint.status()).toMatchObject({ enrollment: 'org-listed', name: 'studio' });
  });

  it('listed, or ended, while the machine is off: it learns at its start, whichever credential the hub still takes', async () => {
    const m = await enrolled('sleeper');
    const issued = await code('sleeper', true);
    await m.endpoint.cli('enroll', ['--replace', '--json'], issued.code);
    await stop(m);
    await member.list(issued.enrollment, issued.k);
    const back = await machine(m.services);
    await until(() => file(back, 'attempt.json') === null && back.endpoint.hub.connected, 'the change after the start');
    expect(file(back, 'enrollment.json')).toMatchObject({ enrollment: issued.enrollment });

    const second = await code('sleeper', true);
    await back.endpoint.cli('enroll', ['--replace', '--json'], second.code);
    await stop(back);
    await end(second.enrollment);
    const again = await machine(m.services);
    await until(() => file(again, 'attempt.json') === null && again.endpoint.hub.connected, 'the end after the start');
    expect(file(again, 'enrollment.json')).toMatchObject({ enrollment: issued.enrollment });
  });
});
