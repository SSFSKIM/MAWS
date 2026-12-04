// The hosted store's link (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, acceptance 11): a welcome says
// `store` only where the switch is on and the Registry answers `keepsStore`; a `store-ready` on such a connection is
// answered by one `store-ask` that names the connection's number, the hub's sites and whether lists and presses are
// wanted; a reconnect gets another under a higher number. With the switch off no welcome says it and every store route
// answers as a path the hub does not serve.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startLocalHub, type LocalHub } from './support/local';
import { TestOrg } from './support/rl1';
import { StoreMachine, wholeRecord, type StoreAsk } from './support/store-machine';
import { StoreMember } from './support/store-member';
import { storeRouteAnswers } from './support/store-off';

const SITES = ['site.test'];
let hub: LocalHub;
let org: TestOrg;
let member: StoreMember;
const machines: StoreMachine[] = [];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function machine(name: string): Promise<StoreMachine> {
  const m = await StoreMachine.listed(org, name);
  machines.push(m);
  return m;
}

beforeAll(async () => {
  hub = await startLocalHub({ store: { sites: SITES } });
  org = await TestOrg.root(hub);
  member = await StoreMember.owner(org);
  await member.signIn();
});
afterAll(async () => {
  for (const m of machines) m.close();
  await hub?.close();
});

describe('the store’s link', () => {
  it('is said in the welcome, and a store-ready is answered by one store-ask naming the connection', async () => {
    const m = await machine('link-a');
    expect(m.welcome.capabilities).toContain('store');
    const ask = await m.ready();
    expect(ask).toEqual({ t: 'store-ask', link: expect.any(Number), lists: true, presses: false, sites: SITES } satisfies StoreAsk);
    expect(ask.link).toBeGreaterThanOrEqual(1);
    expect(ask.link).toBe((await hub.relaySnapshot(m.ref))!.conn);
    await sleep(200);
    expect(m.asks).toHaveLength(1);
  });

  it('gives a reconnect a store-ask of its own under a higher link, and asks for no lists once one is held', async () => {
    const m = await machine('link-b');
    const first = await m.ready();
    const list = m.list('task', [wholeRecord('task', 't-1', { title: 'one' })]);
    expect((await m.sendList(list)).status).toBe(200);
    const again = await m.reconnect();
    expect(again.link).toBeGreaterThan(first.link);
    expect(again).toMatchObject({ lists: false, presses: false, sites: SITES });
    // The list of the link before is the link before's: refused once the new link is the present one.
    expect((await m.sendList({ ...list, list: list.list + 1 })).body).toMatchObject({ error: 'stale-link' });
  });

  it('answers a store-ready only on the connection that said it', async () => {
    const m = await machine('link-late');
    await m.ready();
    // A second store-ready on this connection waits on the Store while the machine connects again and is answered there.
    await hub.storeHold(m.ref, 'holds');
    m.rl1.send([{ t: 'store-ready' } as never]);
    await hub.storeHeld(m.ref, 'holds');
    await m.reconnect();
    const from = m.asks.length;
    await hub.storeRelease(m.ref, 'holds');
    await sleep(200);
    expect(m.asks.slice(from)).toEqual([]);
    expect((await m.sendList(m.list('task', []))).status).toBe(200);
  });

  it('refuses a link until its store-ask is sent', async () => {
    const m = await machine('link-early');
    const first = await m.ready();
    m.rl1.drop();
    await m.rl1.connect();
    await hub.storeHold(m.ref, 'holds');
    const from = m.rl1.frames.length;
    m.rl1.send([{ t: 'store-ready' } as never]);
    await hub.storeHeld(m.ref, 'holds');
    // The relay numbers each connection of a ref one above the last.
    const link = first.link + 1;
    expect(await m.sendList(m.list('task', [], { link, list: 1 }))).toMatchObject({ status: 409, body: { error: 'stale-link' } });
    await hub.storeRelease(m.ref, 'holds');
    expect(await m.rl1.next((f) => (f.t as string) === 'store-ask', 'store-ask', from)).toMatchObject({ link });
    expect((await m.sendList(m.list('task', [], { link, list: 1 }))).status).toBe(200);
  });

  it('refuses a list until the link said store-ready, and a list naming another link', async () => {
    const m = await machine('link-c');
    // No store-ready yet on this connection: no link is the present one.
    expect(await m.sendList(m.list('task', [], { link: 1 }))).toMatchObject({ status: 409, body: { error: 'stale-link' } });
    const ask = await m.ready();
    expect(await m.sendList(m.list('task', [], { link: ask.link + 1 }))).toMatchObject({ status: 409, body: { error: 'stale-link' } });
    expect((await m.sendList(m.list('task', []))).status).toBe(200);
  });

  it('is not said where the Registry is of the build before the store, and a store-ready there is a frame RL1 lacks', async () => {
    await hub.registryLacks('keepsStore');
    try {
      const m = await machine('link-older');
      expect(m.welcome.capabilities).not.toContain('store');
      const from = m.rl1.frames.length;
      m.rl1.send([{ t: 'store-ready' } as never]);
      expect(await m.rl1.next((f) => (f.t as string) === 'refusal', 'the refusal', from)).toMatchObject({ frame: 'store-ready', status: 400, error: 'bad-shape' });
      expect(m.asks).toHaveLength(0);
    } finally {
      await hub.registryLacks(null);
    }
  });

  it('is said nowhere with the switch off, and every store route answers not-found', async () => {
    const m = await machine('link-off');
    await m.ready();
    await hub.restart({ store: null });
    try {
      await m.rl1.connect();
      expect(m.welcome.capabilities).not.toContain('store');
      expect(await m.sendList(m.list('task', []))).toEqual({ status: 404, body: { error: 'not-found' } });
      expect(await m.sendRecordsCall({ v: 1, link: 1, list: 1, kind: 'task', records: [wholeRecord('task', 't-1', {})] })).toEqual({ status: 404, body: { error: 'not-found' } });
      // The machine's routes and a member's by either way in, the member signed in before the switch went off.
      for (const [route, answer] of await storeRouteAnswers(m, member)) expect(answer, route).toEqual({ status: 404, error: 'not-found' });
    } finally {
      await hub.restart({ store: { sites: SITES } });
    }
  });
});
