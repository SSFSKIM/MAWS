// The hosted store's link (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, acceptance 11): a welcome says
// `store` where the switch is on; a `store-ready` on such a connection is answered by one `store-ask` that names the
// connection's number, the hub's sites and whether lists and presses are wanted; a reconnect gets another under a
// higher number.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startLocalHub, type LocalHub } from './support/local';
import { TestOrg } from './support/rl1';
import { StoreMachine, wholeRecord, type StoreAsk } from './support/store-machine';

const SITES = ['site.test'];
let hub: LocalHub;
let org: TestOrg;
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
    expect(ask.link).toBe(await hub.relayConn(m.ref));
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

  it('refuses a list until the link said store-ready, and a list naming another link', async () => {
    const m = await machine('link-c');
    // No store-ready yet on this connection: no link is the present one.
    expect(await m.sendList(m.list('task', [], { link: 1 }))).toMatchObject({ status: 409, body: { error: 'stale-link' } });
    const ask = await m.ready();
    expect(await m.sendList(m.list('task', [], { link: ask.link + 1 }))).toMatchObject({ status: 409, body: { error: 'stale-link' } });
    expect((await m.sendList(m.list('task', []))).status).toBe(200);
  });
});
