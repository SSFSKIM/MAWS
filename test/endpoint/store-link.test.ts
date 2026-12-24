// Nothing to a hub that did not say it keeps a store (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md,
// acceptance 5): a started endpoint, enrolled with the stand-in hub (fake-hub.ts), which keeps every frame on its RL1
// socket and every HTTP request its server receives (the endpoint's hub calls go there). A welcome that does not list
// `store` gets no `store-ready` and no request under `/machine/store/`; one that does gets `store-ready`, and still no
// request until a `store-ask` names the link. An endpoint given no kind says in its `hello` what it said before the
// store, and neither frame nor call is made, a `store-ask` sent to it among them.
import { generateSigningKey, keyId, NO_CERTIFICATES, RL1_PROTOCOL, signPress, STORE_PATHS, type OrgState, type PressFate, type SignedOrgState, type SigningKey } from 'org-protocol';
import type { EnrollmentFile } from '../../src/endpoint/state/store';
import { MACHINE_ORG_STATE_PATH } from 'desk-hub/protocol';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createEndpoint, type Endpoint, type EndpointOptions } from '../../src/endpoint';
import { fleetExtras } from '../../src/mawsd/fleet-seam';
import { questionExtras } from '../../src/mawsd/question-seam';
import { MESSAGE_STORE_MARKER, messageExtras } from '../../src/mawsd/message-seam';
import { STORE_TASKS_MARKER, taskExtras } from '../../src/mawsd/task-store-seam';
import { delegationLapsed, writeEnrollment } from '../../src/endpoint/enroll';
import { EndpointOrg } from '../../src/endpoint/org-sync';
import { EndpointState } from '../../src/endpoint/state/store';
import { FakeHub, until } from './fake-hub';
import { StoreHub } from './store-hub';
import { fakeServices } from './fake-services';
import { genesis, iso, memberId, newDevice, successor } from './org-fixtures';
import { TestKind } from './store-kind';
import { FakeSminos } from './rl10/fake-sminos';
import { FAST, scratch, sleep } from './store-rig';

const ORG = 'org-store-link';
const STORE = STORE_PATHS.list.slice(0, STORE_PATHS.list.lastIndexOf('/') + 1);

const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

/** An endpoint enrolled with the stand-in hub, listed in its org's state; `kind`: the store's one kind, or none. */
async function world(options: { store: boolean; welcome: string[]; fetch?: typeof fetch; extras?: Pick<EndpointOptions, 'fleet' | 'tasks' | 'question' | 'message'>; before?: (stateDir: string) => void }) {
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
  options.before?.(services.machine.stateDir);
  const endpoint: Endpoint = createEndpoint({ env: {}, sleep: (ms) => sleep(Math.min(ms, 50)), ...(options.fetch === undefined ? {} : { fetch: options.fetch }), ...(options.store ? { store: { kinds: [kind], timing: FAST } } : {}), ...options.extras });
  await endpoint.start(services);
  closers.push(() => endpoint.stop());
  await until(() => endpoint.links.hub.connected, 'the RL1 welcome');
  const storeCalls = () => hub.requests.filter((r) => r.url.startsWith(STORE));
  return { hub, endpoint, kind, ref, storeCalls, owner, device, chain, stateDir: services.machine.stateDir };
}

describe('the hosted store on the hub link', () => {
  it('says `store` in its hello, and to a welcome that does not list it sends no `store-ready` and calls nothing of the store', async () => {
    const { hub, kind, storeCalls } = await world({ store: true, welcome: ['audience'] });
    expect(hub.frames('hello')[0].frame).toMatchObject({ protocol: RL1_PROTOCOL, capabilities: ['audience', 'peers', 'store'] });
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

  // Fleet View FV2's switch (F2): unset, as at landing, the daemon's extras hold nothing of it and the endpoint is today's
  it('with MAWS_FLEET_STORE unset, builds no store engine and says in its hello what it said before', async () => {
    const spine = { ensure: () => Promise.reject(new Error('no spine in this suite')) };
    const { hub, endpoint, storeCalls } = await world({ store: false, welcome: ['audience', 'store'], extras: fleetExtras(spine, {}, () => {}) });
    expect(endpoint.store).toBeNull();
    expect(hub.frames('hello')[0].frame.capabilities).toEqual(['audience', 'peers']);
    hub.current.send(JSON.stringify({ t: 'store-ask', link: 1, lists: true, presses: true, sites: [] }));
    await sleep(300);
    expect(hub.frames('store-ready')).toEqual([]);
    expect(storeCalls()).toEqual([]);
  });

  it('with MAWS_FLEET_STORE at 1 or 0, builds the store engine with the two kinds, and says `store`', async () => {
    const spine = { ensure: () => Promise.reject(new Error('no spine in this suite')) };
    for (const value of ['1', '0']) {
      const { hub, endpoint } = await world({ store: false, welcome: ['audience', 'store'], extras: fleetExtras(spine, { MAWS_FLEET_STORE: value }, () => {}) });
      expect(endpoint.store).not.toBeNull();
      expect(hub.frames('hello')[0].frame.capabilities).toEqual(['audience', 'peers', 'store']);
    }
  });

  // The hosted store's H3 switch (T2): unset where it was never on, as at landing, the daemon's extras hold nothing of the
  // board and the endpoint is today's; at 1 or 0 the board's kind is in the engine, and at 0 it says it is off
  it('with MAWS_STORE_TASKS unset where it was never on, builds no store engine and says in its hello what it said before', async () => {
    const spine = { ensure: () => Promise.reject(new Error('no spine in this suite')) };
    const profile = scratch(closers as Array<() => void>);
    const own = { home: async () => null, boardOn: async () => true, wakeOn: async () => true, profile };
    const { hub, endpoint, storeCalls } = await world({ store: false, welcome: ['audience', 'store'], extras: taskExtras(spine, own, {}, () => {}) });
    expect(endpoint.store).toBeNull();
    expect(hub.frames('hello')[0].frame.capabilities).toEqual(['audience', 'peers']);
    hub.current.send(JSON.stringify({ t: 'store-ask', link: 1, lists: true, presses: true, sites: [] }));
    await sleep(300);
    expect(hub.frames('store-ready')).toEqual([]);
    expect(storeCalls()).toEqual([]);
    expect(fs.existsSync(join(profile, STORE_TASKS_MARKER))).toBe(false);
  });

  it('with MAWS_STORE_TASKS at 1 or 0, builds the store engine with the board’s kind, which at 0 sends the list that says off', async () => {
    const spine = { ensure: () => Promise.reject(new Error('no spine in this suite')) };
    for (const value of ['1', '0']) {
      const own = { home: async () => null, boardOn: async () => true, wakeOn: async () => true, profile: scratch(closers as Array<() => void>) };
      const { hub, endpoint, storeCalls } = await world({ store: false, welcome: ['audience', 'store'], extras: taskExtras(spine, own, { MAWS_STORE_TASKS: value }, () => {}) });
      expect(endpoint.store).not.toBeNull();
      expect(hub.frames('hello')[0].frame.capabilities).toEqual(['audience', 'peers', 'store']);
      if (value === '1') continue; // on, it sends nothing before sminos restated its sessions, which this suite's sminos never does
      await until(() => hub.frames('store-ready').length === 1, 'store-ready');
      hub.current.send(JSON.stringify({ t: 'store-ask', link: 1, lists: true, presses: false, sites: [] }));
      await until(() => storeCalls().some((r) => r.url === STORE_PATHS.list), 'the list');
      const list = JSON.parse(storeCalls().find((r) => r.url === STORE_PATHS.list)!.body.toString('utf8')) as { kind: string; status: { on: boolean }; entries: unknown[] };
      expect(list).toMatchObject({ kind: 'task', status: { on: false }, entries: [] });
    }
  });

  // The hosted store's H4 switch (QS2; acceptance 16): unset, as at landing, the endpoint is today's
  it('with MAWS_QUESTION_STORE unset, builds no store engine and says in its hello what it said before', async () => {
    const spine = { ensure: () => Promise.reject(new Error('no spine in this suite')) };
    const { hub, endpoint, storeCalls } = await world({ store: false, welcome: ['audience', 'store'], extras: questionExtras(spine, { home: async () => null, profile: scratch(closers as Array<() => void>) }, {}, () => {}) });
    expect(endpoint.store).toBeNull();
    expect(hub.frames('hello')[0].frame.capabilities).toEqual(['audience', 'peers']);
    hub.current.send(JSON.stringify({ t: 'store-ask', link: 1, lists: true, presses: true, sites: [] }));
    await sleep(300);
    expect(hub.frames('store-ready')).toEqual([]);
    expect(storeCalls()).toEqual([]);
  });

  it('with MAWS_QUESTION_STORE at 1 or 0, builds the store engine with the question kind, and says `store`', async () => {
    const spine = { ensure: () => Promise.reject(new Error('no spine in this suite')) };
    for (const value of ['1', '0']) {
      const { hub, endpoint } = await world({ store: false, welcome: ['audience', 'store'], extras: questionExtras(spine, { home: async () => null, profile: scratch(closers as Array<() => void>) }, { MAWS_QUESTION_STORE: value }, () => {}) });
      expect(endpoint.store).not.toBeNull();
      expect(hub.frames('hello')[0].frame.capabilities).toEqual(['audience', 'peers', 'store']);
    }
  });

  // The hosted store's H5 switch (MS2; acceptance 16): unset where it was never on, as at landing, the endpoint is
  // today's and keeps no journal; at 1 or 0 the message kind is in the engine, and at 0 it says it is off and empties
  // the journal once the state is open
  it('with MAWS_MESSAGE_STORE unset where it was never on, builds no store engine, keeps no journal, and says in its hello what it said before', async () => {
    const profile = scratch(closers as Array<() => void>);
    const { hub, endpoint, storeCalls, stateDir } = await world({ store: false, welcome: ['audience', 'store', 'store-waits'], extras: messageExtras({ profile, spine: { ensure: () => Promise.reject(new Error('no spine in this suite')) } }, {}, () => {}) });
    expect(endpoint.store).toBeNull();
    expect(hub.frames('hello')[0].frame.capabilities).toEqual(['audience', 'peers']);
    hub.current.send(JSON.stringify({ t: 'store-ask', link: 1, lists: true, presses: true, sites: [] }));
    await sleep(300);
    expect(hub.frames('store-ready')).toEqual([]);
    expect(storeCalls()).toEqual([]);
    expect(fs.existsSync(join(profile, MESSAGE_STORE_MARKER))).toBe(false);
    expect(fs.existsSync(join(stateDir, 'messages'))).toBe(false);
  });

  it('with MAWS_MESSAGE_STORE at 1 or 0, builds the store engine with the message kind, which at 0 empties its journal and sends the list that says off', async () => {
    for (const value of ['1', '0']) {
      const profile = scratch(closers as Array<() => void>);
      // a journal an earlier run left, under an enrollment of its own
      const left = (stateDir: string) => {
        fs.mkdirSync(join(stateDir, 'messages', 'f'.repeat(32)), { recursive: true, mode: 0o700 });
        fs.writeFileSync(join(stateDir, 'messages', 'f'.repeat(32), `p-${'0'.repeat(32)}.jsonl`), '', { mode: 0o600 });
      };
      const { hub, endpoint, storeCalls, stateDir } = await world({ store: false, welcome: ['audience', 'store', 'store-waits'], extras: messageExtras({ profile, spine: { ensure: () => Promise.reject(new Error('no spine in this suite')) } }, { MAWS_MESSAGE_STORE: value }, () => {}), before: left });
      expect(endpoint.store).not.toBeNull();
      expect(hub.frames('hello')[0].frame.capabilities).toEqual(['audience', 'peers', 'store']);
      if (value === '1') {
        // on, it keeps the journal, and sends nothing before sminos restated its sessions, which this suite's sminos never does
        expect(fs.existsSync(join(stateDir, 'messages'))).toBe(true);
        continue;
      }
      expect(fs.existsSync(join(stateDir, 'messages'))).toBe(false);
      await until(() => hub.frames('store-ready').length === 1, 'store-ready');
      hub.current.send(JSON.stringify({ t: 'store-ask', link: 1, lists: true, presses: false, sites: [] }));
      await until(() => storeCalls().some((r) => r.url === STORE_PATHS.list), 'the list');
      const list = JSON.parse(storeCalls().find((r) => r.url === STORE_PATHS.list)!.body.toString('utf8')) as { kind: string; status: { on: boolean }; streams: unknown[] };
      expect(list).toMatchObject({ kind: 'message', form: 'streams', status: { on: false }, streams: [] });
    }
  });

  // H5 (MS13, acceptance 16): RL10's welcome lists `press` exactly where the message kind is built and on
  it('lists `press` in RL10’s welcome with MAWS_MESSAGE_STORE at 1, and not at 0 nor unset', async () => {
    for (const value of ['1', '0', undefined]) {
      const profile = scratch(closers as Array<() => void>);
      const env = value === undefined ? {} : { MAWS_MESSAGE_STORE: value };
      const { stateDir } = await world({ store: false, welcome: ['audience', 'store', 'store-waits'], extras: messageExtras({ profile, spine: { ensure: () => Promise.reject(new Error('no spine in this suite')) } }, env, () => {}) });
      await until(() => fs.existsSync(join(stateDir, 'rl10.json')), 'rl10.json');
      const info = JSON.parse(fs.readFileSync(join(stateDir, 'rl10.json'), 'utf8')) as { socket: string; token: string };
      const sminos = await FakeSminos.open(info.socket);
      closers.push(() => sminos.close());
      sminos.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities: [], token: info.token, sminos: { version: 'store-link' }, policy: { read_only: false, ceiling: 'settings' } });
      const welcome = await sminos.next((f) => f.t === 'welcome', 'the welcome');
      expect((welcome.capabilities as string[]).includes('press'), String(value)).toBe(value === '1');
    }
  });

  it('given no kind, says in its hello what it said before, and makes neither frame nor call, even when asked', async () => {
    const { hub, endpoint, storeCalls } = await world({ store: false, welcome: ['audience', 'store'] });
    expect(endpoint.store).toBeNull();
    expect(hub.frames('hello')[0].frame.capabilities).toEqual(['audience', 'peers']);
    hub.current.send(JSON.stringify({ t: 'store-ask', link: 1, lists: true, presses: true, sites: [] }));
    await sleep(300);
    expect(hub.frames('store-ready')).toEqual([]);
    expect(storeCalls()).toEqual([]);
  });
});

// The review of M3: one press through a started endpoint, so the press check's context it builds (its org, its policy,
// its authorizer's ranks, the engine's link, its scratch) and its read of the org's state (`#syncAfter`, `caughtUp`) are the ones
// judged. The endpoint's HTTP goes through its `fetch` option: the store's calls to the hub's double, the org's state to
// a stand-in that serves a view that stops short and then the whole of it. The socket is the stand-in hub's. The press
// brings one file, so the endpoint's own scratch directory is the one its file is fetched into.
describe('a press through a started endpoint', () => {
  it('holds a press back while the org read stops short, and applies it once the read catches up', async () => {
    let whole = false;
    let served: SignedOrgState[] = [];
    let orgReads = 0;
    const orgState = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      // every other call goes on to the stand-in hub, as it would without the option
      if (url.pathname !== MACHINE_ORG_STATE_PATH) return fetch(input, init);
      orgReads += 1;
      // short: an empty view, which no sync can call caught up; whole: the head the machine holds, nothing after it
      if (!whole) return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
      const since = Number(url.searchParams.get('since') ?? 0);
      const view = { head: served.at(-1), transitions: [], certificates: NO_CERTIFICATES, chain: served.filter((s) => s.state.version > since), more: false };
      return new Response(JSON.stringify(view), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const store = new StoreHub({ fallback: orgState });
    const { hub, kind, ref, owner, device, chain, stateDir } = await world({ store: true, welcome: ['audience', 'store'], fetch: store.fetch });
    served = chain;
    await until(() => hub.frames('store-ready').length === 1, 'store-ready');
    const key = 'press-key-endpoint';
    const sha = store.upload('a picture'); // one file, fetched into the endpoint's own scratch and staged
    const press = await signPress(
      { v: 1, key, org: ORG, machine: ref, member: owner, device: 'a1', kind: kind.name, record: 't1', bound: null, lines: [{ key: 'line-key-endpoint', act: 'done', revision: 1 }], bytes: [sha], signed: new Date().toISOString() },
      device.channel,
    );
    // without sminos's link whole no press is asked for at all (H8), so one is linked, its restatement done
    await until(() => fs.existsSync(join(stateDir, 'rl10.json')), 'rl10.json');
    const info = JSON.parse(fs.readFileSync(join(stateDir, 'rl10.json'), 'utf8')) as { socket: string; token: string };
    const sminos = await FakeSminos.open(info.socket);
    closers.push(() => sminos.close());
    sminos.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities: [], token: info.token, sminos: { version: 'store-link' }, policy: { read_only: false, ceiling: 'settings' } });
    await sminos.next((f) => f.t === 'welcome', 'the welcome');
    sminos.send({ t: 'restated' });
    store.connect();
    store.record({ press, recorded: new Date().toISOString() });
    const fate = (): PressFate | undefined => store.fates().find((f) => f.key === key);
    hub.current.send(JSON.stringify({ t: 'store-ask', link: 1, lists: true, presses: true, sites: [] }));
    const reads = orgReads;
    await until(() => orgReads >= reads + 3, 'the org’s state read again while it stops short');
    expect(store.calls('presses')).toEqual([]);
    expect(fate()).toEqual({ key, state: 'waiting' });
    whole = true;
    await until(() => fate()?.state === 'answered', 'the press answered');
    expect(fate()).toMatchObject({ receipt: { verdict: 'applied', revision: 2 } });
    expect(kind.calls.filter((c) => c === 'stage' || c === 'door')).toEqual(['stage', 'door']);
    expect(fs.readFileSync(join(kind.dir, 'staged', sha), 'utf8')).toBe('a picture');
    await until(() => fs.readdirSync(join(stateDir, 'store-presses')).length === 0, 'the attempt’s files removed');
  });
});

// The review of M3, fourth round: an enrollment replaced is written and the endpoint's key, link and store changed in one
// step (enroll.ts, `writeEnrollment`), so nothing that awaits, a first `store-ask` after `store-ready` among it, finds
// the new enrollment written with the old link and record still in place.
describe('an enrollment replaced under a store that said it is ready', () => {
  it('tells the store in the step that writes it: a first `store-ask` after it names no link, and nothing is called', async () => {
    const { hub, endpoint } = await world({ store: true, welcome: ['audience', 'store'] });
    await until(() => hub.frames('store-ready').length === 1, 'store-ready');
    const given = endpoint.enrollContext();
    const { state } = given;
    let told = 0;
    const ctx = { ...given, keyChanged: (key: SigningKey) => (told++, given.keyChanged(key)) };
    // the first thing to run after the enrollment is written: the hub's first ask, had it come then
    const seen: Array<{ told: number; link: unknown }> = [];
    const write = state.setEnrollment.bind(state);
    let first = true;
    state.setEnrollment = (value) => {
      write(value);
      if (!first) return;
      first = false;
      queueMicrotask(() => {
        seen.push({ told, link: endpoint.store?.link() ?? null });
        endpoint.store?.asked({ t: 'store-ask', link: 1, lists: true, presses: true, sites: [] });
      });
    };
    const before = state.enrollment!;
    const pins = { roots: state.org!.pinned.roots, recoveryPub: state.org!.pinned.recoveryPub };
    const calls = hub.requests.length;
    await writeEnrollment(ctx, await generateSigningKey(true), true, { ...before, state: 'hub-confirmed', enrollment: 'f'.repeat(32), credentials: { clientId: 'id-two', clientSecret: 'word-two' } }, pins);
    await sleep(300);
    expect(seen).toEqual([{ told: 1, link: null }]);
    expect(endpoint.store?.link()).toBeNull();
    expect(hub.requests.slice(calls).filter((r) => r.url.startsWith(STORE))).toEqual([]);
  });
});

// The branch review of M3: what reads the store's link as not listed now, with no await.
describe('the store’s link while the endpoint stops, or its delegation lapses', () => {
  it('reads as gone from the moment the endpoint begins to stop', async () => {
    const { hub, endpoint } = await world({ store: true, welcome: ['audience', 'store'] });
    await until(() => hub.frames('store-ready').length === 1, 'store-ready');
    hub.current.send(JSON.stringify({ t: 'store-ask', link: 1, lists: true, presses: true, sites: [] }));
    await until(() => endpoint.store?.link() !== null, 'the link named');
    const stopping = endpoint.stop();
    expect(endpoint.store?.link()).toBeNull();
    await stopping;
  });

  it('takes a delegated enrollment’s standing as lapsed once its delegation is gone or past its `expires`', () => {
    const now = Date.parse('2026-12-04T12:00:00.000Z');
    const enrollment = (cert: boolean) => ({ ...(cert ? { cert: { body: { delegation: 'dlg-1' } } } : {}) }) as unknown as EnrollmentFile;
    const head = (expires: string | null) => ({ delegations: expires === null ? [] : [{ id: 'dlg-1', expires }] }) as unknown as OrgState;
    // attended: no deadline of its own
    expect(delegationLapsed(enrollment(false), null, now)).toBe(false);
    expect(delegationLapsed(enrollment(true), head('2026-12-05T00:00:00.000Z'), now)).toBe(false);
    expect(delegationLapsed(enrollment(true), head('2026-12-04T12:00:00.000Z'), now)).toBe(true);
    expect(delegationLapsed(enrollment(true), head(null), now)).toBe(true);
    expect(delegationLapsed(enrollment(true), null, now)).toBe(true);
  });
});
