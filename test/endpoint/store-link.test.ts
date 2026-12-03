// Nothing to a hub that did not say it keeps a store (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md,
// acceptance 5): a started endpoint, enrolled with the stand-in hub (fake-hub.ts), which keeps every frame on its RL1
// socket and every HTTP request its server receives (the endpoint's hub calls go there). A welcome that does not list
// `store` gets no `store-ready` and no request under `/machine/store/`; one that does gets `store-ready`, and still no
// request until a `store-ask` names the link. An endpoint given no kind says in its `hello` what it said before the
// store, and neither frame nor call is made, a `store-ask` sent to it among them.
import { generateSigningKey, keyId, NO_CERTIFICATES, RL1_PROTOCOL, STORE_PATHS, type SignedOrgState } from 'org-protocol';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import { EndpointOrg } from '../../src/endpoint/org-sync';
import { EndpointState } from '../../src/endpoint/state/store';
import { FakeHub, until } from './fake-hub';
import { fakeServices } from './fake-services';
import { genesis, iso, memberId, newDevice, successor } from './org-fixtures';
import { TestKind } from './store-kind';
import { FAST, scratch, sleep } from './store-rig';

const ORG = 'org-store-link';
const STORE = STORE_PATHS.list.slice(0, STORE_PATHS.list.lastIndexOf('/') + 1);

const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

/** An endpoint enrolled with the stand-in hub, listed in its org's state; `kind`: the store's one kind, or none. */
async function world(options: { store: boolean; welcome: string[] }) {
  const owner = memberId();
  const device = await newDevice('a1');
  const recovery = await generateSigningKey();
  const services = fakeServices();
  closers.push(() => services.cleanup());
  const ref = services.machine.ref;
  const key = await generateSigningKey(true);
  const kid = await keyId(key.pub);
  const s1 = await genesis(ORG, owner, device, recovery);
  const s2 = await successor(s1, [device], (s) => {
    s.machines.push({ name: 'studio', ref, pub: key.pub, owners: [owner] });
    s.machineNames.push({ name: 'studio', ref });
  });
  const chain: SignedOrgState[] = [s1, s2];
  const hub = await new FakeHub().start();
  closers.push(() => hub.close());
  hub.welcomeFields = { heartbeat_ms: hub.heartbeatMs, capabilities: options.welcome };
  const state = EndpointState.open(services.machine.stateDir);
  state.setMachineKey({ version: 1, keyId: kid, jwk: (await crypto.subtle.exportKey('jwk', key.privateKey)) as JsonWebKey, created: iso(Date.now()) });
  state.setLedger({ version: 1, heldKeys: [kid], grants: {}, highWater: {} });
  state.setEnrollment({ version: 1, state: 'org-listed', name: 'studio', ref, org: ORG, hub: hub.url, enrollment: 'e'.repeat(32), credentials: { clientId: 'id', clientSecret: 'word' }, at: iso(Date.now()) });
  state.setOrg({ version: 1, org: ORG, pinned: { roots: s1.state.root.keys, recoveryPub: recovery.pub }, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
  await new EndpointOrg(state, { log: () => {} }).adopt(chain, []);
  const kind = new TestKind(join(scratch(closers as Array<() => void>), 'kind'));
  kind.write('t1', { title: 'Review the change', state: 'open', revision: 1 });
  const endpoint: Endpoint = createEndpoint({ env: {}, sleep: (ms) => sleep(Math.min(ms, 50)), ...(options.store ? { store: { kinds: [kind], timing: FAST } } : {}) });
  await endpoint.start(services);
  closers.push(() => endpoint.stop());
  await until(() => endpoint.links.hub.connected, 'the RL1 welcome');
  const storeCalls = () => hub.requests.filter((r) => r.url.startsWith(STORE));
  return { hub, endpoint, kind, ref, storeCalls };
}

describe('the hosted store on the hub link', () => {
  it('says `store` in its hello, and to a welcome that does not list it sends no `store-ready` and calls nothing of the store', async () => {
    const { hub, kind, storeCalls } = await world({ store: true, welcome: ['audience'] });
    expect(hub.frames('hello')[0].frame).toMatchObject({ protocol: RL1_PROTOCOL, capabilities: ['audience', 'store'] });
    kind.changed();
    await sleep(300);
    expect(hub.frames('store-ready')).toEqual([]);
    expect(storeCalls()).toEqual([]);
    expect(kind.reads).toBe(0);
  });

  it('to a welcome that lists it says `store-ready`, calls nothing until a `store-ask` names the link, then sends its list', async () => {
    const { hub, endpoint, kind, storeCalls } = await world({ store: true, welcome: ['audience', 'store'] });
    await until(() => hub.frames('store-ready').length === 1, 'store-ready');
    expect(hub.frames('store-ready')[0].frame).toEqual({ t: 'store-ready' });
    kind.changed();
    await sleep(300);
    expect(storeCalls()).toEqual([]);
    expect(endpoint.store?.link()).toBeNull();
    hub.current.send(JSON.stringify({ t: 'store-ask', link: 1, lists: true, presses: false, sites: [] }));
    await until(() => storeCalls().some((r) => r.method === 'POST' && r.url === STORE_PATHS.list), 'the list');
    expect(endpoint.store?.link()).toMatchObject({ sites: [] });
  });

  it('ignores a `store-ask` out of shape, with one line', async () => {
    const { hub, endpoint, storeCalls } = await world({ store: true, welcome: ['audience', 'store'] });
    await until(() => hub.frames('store-ready').length === 1, 'store-ready');
    hub.current.send(JSON.stringify({ t: 'store-ask', link: 0, lists: true, presses: false, sites: [] }));
    hub.current.send(JSON.stringify({ t: 'store-ask', link: 1, lists: 'yes', presses: false, sites: [] }));
    await sleep(300);
    expect(storeCalls()).toEqual([]);
    expect(endpoint.store?.link()).toBeNull();
  });

  it('given no kind, says in its hello what it said before, and makes neither frame nor call, even when asked', async () => {
    const { hub, endpoint, storeCalls } = await world({ store: false, welcome: ['audience', 'store'] });
    expect(endpoint.store).toBeNull();
    expect(hub.frames('hello')[0].frame.capabilities).toEqual(['audience']);
    hub.current.send(JSON.stringify({ t: 'store-ask', link: 1, lists: true, presses: true, sites: [] }));
    await sleep(300);
    expect(hub.frames('store-ready')).toEqual([]);
    expect(storeCalls()).toEqual([]);
  });
});
