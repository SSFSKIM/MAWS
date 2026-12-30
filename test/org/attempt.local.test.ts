// An enrollment that ends (RW11 H3, docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md, Acceptance 1 to 3, 5 and
// 8) against desk-hub's Worker in Miniflare, a real signer and real endpoints, on the local org the O8 suites share
// (./local-org.ts): app A, a root that signs, and app B, another administrator's.
//
// What breaks off is broken off where it would be: a request held back on the way (`Way`), an endpoint stopped and started
// on its profile, app A closed with the hub out of its reach and opened again. Nothing is mended by hand at the hub.
import { readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { decodeEnrollmentCodeV2, encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey } from 'desk-hub/protocol';
import { base64urlEncode, keyId, stateHash, verifyPinnedChain, type SignedOrgState } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readAdminKeys } from '../../apps/desk-hub/deploy/admin-device.ts';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import { createStateSigner } from '../../src/main/device/step-up';
import type { RemoteLink } from '../../src/main/machines/remote/link';
import type { OrgSessionService } from '../../src/main/org/org-session';
import { createRegistryFeed, type RegistryFeed } from '../../src/main/org/registry-feed';
import type { ClientId } from '../../src/shared/ipc/client';
import type { OrgEnrollingStatus } from '../../src/shared/ipc/schema/org';
import type { MachineRef } from '../../src/shared/machine/ref';
import { fakeServices, type FakeServices } from '../endpoint/fake-services';
import { FakeSminos } from '../endpoint/rl10/fake-sminos';
import { pipeTo, type LoopbackPipe } from '../support/loopback-pipe';
import { ADMIN, enrollEndpoint, orgSession, registerThroughPair, registered, relayLink, scratchDir, sleep, startLocalOrg, until, type LocalOrg } from './local-org';

const B_EMAIL = 'b@example.com';
const WINDOW = 'attempt-window' as ClientId;
const scratch = scratchDir('maws-rw11-attempt-');
const logs: string[] = [];
const log = (line: string) => void logs.push(line);

type Which = (method: string, path: string) => boolean;
/** One side's requests to the hub: those `lost` names never leave; those `deaf` names arrive, and their answer doesn't; a posted state waits at `gate` first. */
type Way = { lost: Which; deaf: Which; gate: { opens: Promise<void>; reached: boolean } | null; seen: string[]; fetch: typeof fetch };
function way(): Way {
  const w: Way = {
    lost: () => false,
    deaf: () => false,
    gate: null,
    seen: [],
    async fetch(input, init) {
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      const { pathname } = new URL(input instanceof Request ? input.url : String(input));
      w.seen.push(`${method} ${pathname}`);
      if (w.lost(method, pathname)) throw new TypeError(`${method} ${pathname} is held back`);
      if (w.gate !== null && postsState(method, pathname)) {
        w.gate.reached = true;
        await w.gate.opens;
      }
      const response = await fetch(input, init);
      if (!w.deaf(method, pathname)) return response;
      await response.body?.cancel();
      throw new TypeError(`the answer to ${method} ${pathname} is held back`);
    },
  };
  return w;
}
const nothing = () => false;
let names = 0;
/** A name no case had: a name stays its first machine's for the life of the org. */
const named = () => `broken-${++names}`;
const postsState = (method: string, path: string) => method === 'POST' && path === '/api/org/state';
const postsKey = (method: string, path: string) => method === 'POST' && path === '/machine/key';

let org: LocalOrg;
let a: OrgSessionService;
let b: OrgSessionService;
const aWay = way();
const told: string[] = [];
const feeds = new Map<OrgSessionService, RegistryFeed>();
/** The machines A delivers a signed state to directly, by their links. */
const links = new Map<MachineRef, RemoteLink>();

function openA(): OrgSessionService {
  const session = orgSession({
    userData: scratch.dir('a'),
    build: 'rw11-h3-local',
    log,
    fetch: aWay.fetch,
    timing: { PAIR_POLL_MS: 100, ENROLL_POLL_MS: 100 },
    signing: {
      stateSigner: (keys) => createStateSigner({ key: keys.stepUp, confirm: async () => ({ ok: true }) }),
      focused: () => false,
      onFocus: () => () => {},
      notify: (text) => void told.push(text),
      roster: () => [...links.keys()],
      onRoster: () => () => {},
      link: (ref) => links.get(ref) ?? null,
    },
  });
  follow(session);
  return session;
}
function follow(session: OrgSessionService): void {
  const feed = createRegistryFeed({ session, log });
  session.attach(feed);
  feeds.set(session, feed);
}
async function shut(session: OrgSessionService): Promise<void> {
  feeds.get(session)?.close();
  feeds.delete(session);
  await session.close();
}

const head = async () => (await org.served()).head;
const listedAs = (state: SignedOrgState, ref: string) => state.state.machines.find((m) => m.ref === ref);
async function settled(session: OrgSessionService): Promise<SignedOrgState> {
  const at = await head();
  await until(async () => {
    const held = session.current()?.view.head();
    return held !== undefined && held !== null && (await stateHash(held.state)) === (await stateHash(at.state));
  }, `the app at version ${at.state.version}`);
  return at;
}
const running = () => registered(a)?.enrolling ?? null;
type Candidate = NonNullable<NonNullable<OrgEnrollingStatus>['candidate']>;
const candidate = (): Promise<Candidate> => until(() => running()?.candidate, 'the posted key shown', 30_000);
const attemptAt = (ref: string) => a.enrollPort().attemptsOf(ref);

/** A machine: its profile, and its endpoint as it runs now. */
type Host = { services: FakeServices; endpoint: Endpoint; way: Way; ref: MachineRef; restart(between?: () => Promise<unknown>): Promise<void> };
const hosts: Host[] = [];
async function host(ref?: MachineRef): Promise<Host> {
  const services = fakeServices(ref === undefined ? {} : { ref });
  const made = way();
  const run = async () => {
    const endpoint = createEndpoint({ build: 'rw11-h3-local', sleep: (ms) => sleep(Math.min(ms, 50)), fetch: made.fetch });
    await endpoint.start(services);
    return endpoint;
  };
  const h: Host = {
    services,
    endpoint: await run(),
    way: made,
    ref: services.machine.ref,
    async restart(between) {
      await h.endpoint.stop();
      await between?.();
      h.endpoint = await run();
    },
  };
  hosts.push(h);
  return h;
}
const onDisk = (h: Host, name: string) => (existsSync(join(h.services.machine.stateDir, name)) ? (JSON.parse(readFileSync(join(h.services.machine.stateDir, name), 'utf8')) as Record<string, unknown>) : null);

async function start(input: Parameters<OrgSessionService['enrollStart']>[0]): Promise<string> {
  const started = await a.enrollStart(input, WINDOW);
  if (!started.ok) throw new Error(`enroll start: ${started.reason} ${started.detail ?? ''}`);
  return started.code;
}
/** The code entered on the machine; it doesn't wait there for the approval. */
const enter = (h: Host, code: string, ...args: string[]) => h.endpoint.cli('enroll', ['--json', ...args], code);
async function approve(): Promise<Awaited<ReturnType<OrgSessionService['enrollApprove']>>> {
  const c = await candidate();
  return a.enrollApprove({ generation: running()!.generation, digest: c.digest });
}
/** The whole of it, as nothing breaks off: `name` listed with the machine's new key, and the machine in force under it. */
async function enrollWhole(h: Host, input: Parameters<OrgSessionService['enrollStart']>[0], ...args: string[]): Promise<void> {
  const code = await start(input);
  const entered = await enter(h, code, ...args);
  expect([0, 4], entered.out).toContain(entered.code);
  const approved = await approve();
  if (!approved.ok) throw new Error(`approve: ${approved.reason} ${approved.detail ?? ''}`);
  await inForce(h, input.name);
}
async function inForce(h: Host, name: string): Promise<void> {
  await until(() => h.endpoint.status().enrollment === 'org-listed' && h.endpoint.parts!.state.attempt === null && h.endpoint.status().name === name, `${name} in force`, 30_000);
  expect(listedAs(await head(), h.ref)?.pub).toBe(h.endpoint.key!.pub);
  await until(() => h.endpoint.hub.connected, `${name}’s hub link`, 30_000);
}
const cancel = () => a.enrollCancel({ generation: running()!.generation }, WINDOW);

beforeAll(async () => {
  org = await startLocalOrg(scratch);
  a = openA();
  const { device } = await registerThroughPair(org, a);
  await until(() => registered(a)?.hubAccess === 'connected', 'A’s feed');
  await org.admin('root', 'add', '--yes', '--', device);
  await until(() => registered(a)?.signer?.maySign, 'A a root that may sign');
  await settled(a);
  // B: another administrator, with an app of their own that signs nothing here.
  const shown = await a.preview({ kind: 'member.add', email: B_EMAIL, role: 'admin' });
  if (!shown.ok) throw new Error('preview of B');
  const added = await a.change(shown.change, shown.digest);
  if (!added.ok) throw new Error(`B: ${added.reason} ${added.detail ?? ''}`);
  await settled(a);
  b = orgSession({ userData: scratch.dir('b'), build: 'rw11-h3-local', log, env: { MAWS_DEV_STANDIN_USER: B_EMAIL } });
  await b.loaded;
  const pairing = a.pairStart({ member: (shown.change as { id?: string }).id!, class: 'native-mac' });
  if (!pairing.ok) throw new Error(`pair: ${pairing.reason}`);
  b.register(pairing.code);
  const entry = await until(() => registered(a)?.pairing?.entry && registered(a)!.pairing, 'B’s device to approve');
  const paired = await a.pairApprove({ generation: entry!.generation, digest: entry!.entry!.digest });
  if (!paired.ok) throw new Error(`pairing: ${paired.reason} ${paired.detail ?? ''}`);
  await until(() => b.current(), 'B signed in');
  follow(b);
  await until(() => registered(a)?.pairing === null, 'the pairing over');
  await settled(a);
}, 180_000);

afterAll(async () => {
  for (const link of links.values()) link.close();
  await shut(a);
  await shut(b);
  for (const h of hosts) {
    await h.endpoint.stop();
    h.services.cleanup();
  }
  await org?.stop();
  rmSync(scratch.root, { recursive: true, force: true });
});

describe('an enrollment that ends, on the local hub', { timeout: 180_000 }, () => {
  // A case that failed leaves the next its own beginning.
  afterEach(() => {
    for (const w of [aWay, ...hosts.map((h) => h.way)]) Object.assign(w, { lost: nothing, deaf: nothing, gate: null });
    if (running() !== null) cancel();
  });

  it('the machine shows only the comparison, follows the same key after restart and can end only the one shown', async () => {
    const h = await host();
    const name = named();
    const ask = async (args: string[] = [], code?: string) => {
      const response = await h.endpoint.cli('local-enrollment', args, code);
      expect(response.code).toBe(0);
      return JSON.parse(response.out);
    };
    expect(await ask()).toEqual({ state: 'empty' });
    expect(await ask(['start'], 'bad-secret')).toEqual({ state: 'refused', reason: 'invalid' });
    const code = await start({ name });
    const waiting = await ask(['start'], code);
    const { ref, keyId } = await candidate();
    expect(waiting).toEqual({ state: 'waiting', name, ref, keyId, canEnd: true, org: (await head()).state.org });
    await h.restart();
    expect(await ask()).toEqual(waiting);
    expect(await ask(['end', 'wrong-key'])).toEqual({ state: 'refused', reason: 'changed' });
    expect(await ask(['start'], 'other-code')).toEqual({ state: 'refused', reason: 'changed' });
    expect(await ask()).toEqual(waiting);
    expect(await ask(['end', keyId])).toEqual({ state: 'empty' });
    expect(logs.join('')).not.toContain(code);
    expect(cancel()).toMatchObject({ ok: true });
    const again = await ask(['start'], await start({ name }));
    expect(again.keyId).not.toBe(keyId);
    expect((await approve()).ok).toBe(true);
    await inForce(h, name);
    expect(await ask()).toEqual({ state: 'approved', name, ref, keyId: again.keyId, org: (await head()).state.org });
    expect(await ask(['end', again.keyId])).toEqual({ state: 'refused', reason: 'changed' });
    expect(await ask(['start'], 'other-code')).toEqual({ state: 'refused', reason: 'already' });
  });

  it('the local window distinguishes a copied identity from a bad code or a taken name', async () => {
    const original = await host();
    await enrollWhole(original, { name: named() });
    const copy = await host(original.ref);
    const result = await copy.endpoint.cli('local-enrollment', ['start'], await start({ name: named() }));
    expect(JSON.parse(result.out)).toEqual({ state: 'refused', reason: 'copied' });
    expect(copy.endpoint.parts!.state.attempt).toBeNull();
  });

  it('the local prompt sees a definitive refusal after a lost first post, only for that key', async () => {
    const original = await host();
    await enrollWhole(original, { name: named() });
    const copy = await host(original.ref);
    copy.way.lost = postsKey;
    const claim = JSON.parse((await copy.endpoint.cli('local-enrollment', ['start'], await start({ name: named() }))).out);
    expect(claim.problem).toBe('posting');
    copy.way.lost = nothing;
    await copy.endpoint.enrollContext().attempt.look();
    const watch = async (keyId: string) => JSON.parse((await copy.endpoint.cli('local-enrollment', ['watch', keyId])).out);
    expect(await watch(claim.keyId)).toMatchObject({ state: 'empty', refusal: 'copied' });
    expect(await watch('other')).toEqual({ state: 'empty' });
  });

  it('the local prompt follows a saved key even if its post lost the answer', async () => {
    const h = await host();
    h.way.deaf = postsKey;
    const reply = await h.endpoint.cli('local-enrollment', ['prompt'], await start({ name: named() }));
    const key = await candidate();
    expect(JSON.parse(reply.out)).toMatchObject({ state: 'waiting', keyId: key.keyId, problem: 'posting' });
    h.way.deaf = nothing;
    await h.endpoint.enrollContext().attempt.look();
    expect(JSON.parse((await h.endpoint.cli('local-enrollment', [])).out)).toMatchObject({ state: 'waiting', keyId: key.keyId, canEnd: true });
  });

  it('the local prompt never calls an old key the winner of a replacement whose post returned late', async () => {
    const h = await host();
    const name = named();
    await enrollWhole(h, { name });
    const request = h.way.fetch;
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const ctx = h.endpoint.enrollContext();
    ctx.deps.fetch = async (input, init) => {
      const response = await request(input, init);
      if (init?.method === 'POST' && String(input).endsWith('/machine/key')) await gate;
      return response;
    };
    const sent = h.endpoint.cli('local-enrollment', ['prompt', '--replace'], await start({ name, replace: h.ref }));
    await candidate();
    cancel();
    await until(async () => (await attemptAt(h.ref))?.length === 0, 'the end at the hub');
    // This is the persisted end, as a simultaneous look leaves it before the post returns.
    ctx.attempt.drop();
    release();
    expect(JSON.parse((await sent).out)).toEqual({ state: 'refused', reason: 'ended' });
  });

  it('a refused chain is visible beside the waiting key, which can still be given up', async () => {
    const h = await host();
    const code = decodeEnrollmentCodeV2(await start({ name: named() }));
    const wrong = encodeEnrollmentCodeV2({ ...code, roots: [base64urlEncode(crypto.getRandomValues(new Uint8Array(16)))] });
    const claim = JSON.parse((await h.endpoint.cli('local-enrollment', ['start'], wrong)).out);
    expect(claim.state).toBe('waiting');
    await h.endpoint.enrollContext().attempt.look();
    expect(JSON.parse((await h.endpoint.cli('local-enrollment', [])).out)).toMatchObject({ state: 'waiting', problem: 'verification', keyId: claim.keyId, canEnd: true });
  });

  // Acceptance 1
  describe.each<[string, (h: Host, code: string) => Promise<unknown>]>([
    ['before its code is used', async () => {}],
    [
      'after its code was used and before the key came',
      async (h: Host, code: string) => {
        h.way.lost = postsKey;
        expect((await enter(h, code)).code).toBe(1);
        expect(h.endpoint.parts!.state.attempt).toMatchObject({ name: expect.stringMatching(/^broken-/) });
      },
    ],
    [
      'after the key was shown to compare',
      async (h: Host, code: string) => {
        expect((await enter(h, code)).code).toBe(4);
        await candidate();
      },
    ],
  ] as const)('broken off %s', (_when, reach) => {
    it('by the app: nothing of it is left, on the machine or at the hub, and the name enrolls again', async () => {
      const [h, name] = [await host(), named()];
      const version = (await head()).state.version;
      await reach(h, await start({ name }));
      expect(cancel()).toMatchObject({ ok: true });
      h.way.lost = nothing;
      await until(() => h.endpoint.parts!.state.attempt === null, 'the machine free of it');
      expect(h.endpoint.status()).toMatchObject({ enrollment: 'none' });
      expect((await head()).state.version).toBe(version);
      await enrollWhole(h, { name });
    });

    it('by the app’s end, with the hub out of its reach: the next start of the app ends it', async () => {
      const [h, name] = [await host(), named()];
      await reach(h, await start({ name }));
      aWay.lost = () => true;
      await shut(a);
      aWay.lost = nothing;
      h.way.lost = nothing;
      a = openA();
      await until(() => registered(a)?.signer?.maySign, 'A again');
      await until(() => h.endpoint.parts!.state.attempt === null, 'the machine free of it', 30_000);
      expect(h.endpoint.status()).toMatchObject({ enrollment: 'none' });
      await settled(a);
      await enrollWhole(h, { name });
    });

    it('by the machine’s end: started again it goes on, or enters the next code', async () => {
      const [h, name] = [await host(), named()];
      const code = await start({ name });
      await reach(h, code);
      await h.restart(async () => void (h.way.lost = nothing));
      if (h.endpoint.parts!.state.attempt === null) expect((await enter(h, code)).code).toBe(4);
      const approved = await approve();
      expect(approved).toMatchObject({ ok: true });
      await inForce(h, name);
    });
  });


  // RW11 H2: the add sheet's last step waits for this, and asks the link to try as the sheet does
  it('added isn’t done at the signature: the machine answers this Mac over its link within seconds of it, and one that was off once it is back', async () => {
    const took: number[] = [];
    for (const off of [false, true]) {
      const h = await host();
      const name = named();
      await enter(h, await start({ name }));
      await candidate();
      let signed = 0;
      const sign = async () => {
        expect(await approve()).toMatchObject({ ok: true });
        signed = Date.now();
      };
      if (off) await h.restart(async () => (await sign(), await sleep(3_000)));
      else await sign();
      const link = relayLink({ session: a, machine: { ref: h.ref, name }, profile: scratch.dir('a'), log });
      const asks = setInterval(() => link.carrier() === null && link.probe('person'), 3_000);
      try {
        await until(() => link.carrier() === 'relay', `${name} answers`, 30_000);
        took.push(Date.now() - signed);
      } finally {
        clearInterval(asks);
        link.close();
      }
    }
    console.info(`[ready] signature to answer over the relay: ${took[0]} ms; off for 3 s meanwhile: ${took[1]} ms`);
    expect(took[0]).toBeLessThan(10_000);
  });

  it('the machine is off as its state is signed: started again it changes over by itself', async () => {
    const h = await host();
    await enter(h, await start({ name: 'asleep' }));
    await candidate();
    await h.restart(async () => expect(await approve()).toMatchObject({ ok: true }));
    await inForce(h, 'asleep');
  });

  it('each answer lost on its way: the redemption’s, the key’s, the end’s and the state’s', async () => {
    const h = await host();
    const code = await start({ name: 'unheard' });
    h.way.deaf = (_m, path) => path === '/machine/enroll';
    expect((await enter(h, code)).code).toBe(1);
    h.way.deaf = postsKey;
    expect((await enter(h, code)).code).toBe(1);
    h.way.deaf = nothing;
    await candidate();
    // the end's: asked again until answered
    aWay.deaf = (_m, path) => path.endsWith('/end');
    cancel();
    await until(() => aWay.seen.some((s) => s.endsWith('/end')), 'the end asked');
    await sleep(200);
    aWay.deaf = nothing;
    await a.enrollPort().attemptsOf(h.ref);
    await until(() => h.endpoint.parts!.state.attempt === null, 'the machine told');
    // the state's: the chain says that it was taken
    await enter(h, await start({ name: 'unheard' }));
    await candidate();
    aWay.deaf = postsState;
    const unheard = await approve();
    aWay.deaf = nothing;
    expect(unheard).toMatchObject({ ok: false });
    await inForce(h, 'unheard');
    await shut(a);
    a = openA();
    await until(() => registered(a)?.signer?.maySign, 'A again');
    await settled(a);
    await until(() => registered(a)?.signer?.pending === null, 'nothing waits');
    expect(listedAs(await head(), h.ref)?.pub).toBe(h.endpoint.key!.pub);
  });

  // Acceptance 2, the first of the two of its races
  it('a signed state waits while another administrator ends the enrollment: the state is refused, dropped and said, and no machine has it', async () => {
    const h = await host();
    await enrollWhole(h, { name: 'contested' });
    const before = h.endpoint.key!.pub;
    const link = relayLink({ session: a, machine: { ref: h.ref, name: 'contested' }, profile: scratch.dir('a'), timing: { BACKOFF_MS: [0, 250, 500], SLOW_RETRY_MS: 500 }, log });
    links.set(h.ref, link);
    await until(() => link.carrier() === 'relay', 'A’s link to it', 30_000);
    const version = (await head()).state.version;
    await enter(h, await start({ name: 'contested', replace: h.ref }), '--replace');
    await candidate();
    aWay.lost = postsState;
    expect(await approve()).toMatchObject({ ok: false, reason: 'hub' });
    expect(registered(a)?.signer?.pending).toMatchObject({ version: version + 1 });
    const [open] = (await attemptAt(h.ref))!;
    // B's app ends it; closing A's own sheet doesn't
    cancel();
    await sleep(500);
    expect((await attemptAt(h.ref))!.map((x) => x.id)).toEqual([open.id]);
    expect(await b.enrollEnd({ id: open.id })).toEqual({ ok: true, state: 'ended' });
    await until(() => h.endpoint.parts!.state.attempt === null, 'the machine told');
    expect(h.endpoint.parts!.org.head().state.version, 'the state that waits reached no machine').toBe(version);
    const toldBefore = told.length;
    await shut(a);
    aWay.lost = nothing;
    a = openA();
    await until(() => registered(a)?.signer?.maySign && registered(a)!.signer!.pending === null, 'the waiting state dropped');
    expect(told.slice(toldBefore).join('\n')).toMatch(/contested was not enrolled: its enrollment had ended/);
    expect((await head()).state.version).toBe(version);
    expect(h.endpoint.key!.pub).toBe(before);
    expect(h.endpoint.status()).toMatchObject({ enrollment: 'org-listed' });
    link.close();
    links.delete(h.ref);
    await enrollWhole(h, { name: 'contested', replace: h.ref }, '--replace');
  });

  it('the other way round: the state was taken first, and the end is answered so', async () => {
    const h = await host();
    await enter(h, await start({ name: 'taken' }));
    await candidate();
    const [open] = (await attemptAt(h.ref))!;
    aWay.deaf = postsState;
    await approve();
    aWay.deaf = nothing;
    expect(await b.enrollEnd({ id: open.id })).toEqual({ ok: true, state: 'listed' });
    await inForce(h, 'taken');
    await shut(a);
    a = openA();
    await until(() => registered(a)?.signer?.maySign && registered(a)!.signer!.pending === null, 'nothing waits');
    await settled(a);
  });

  it('a day after its key came the hub ends it: a state signed a minute before that arrives after is refused, one that arrives before is taken, and the Mac says which', async () => {
    const h = await host();
    await enter(h, await start({ name: 'midnight' }));
    await candidate();
    const [open] = (await attemptAt(h.ref))!;
    const day = Date.parse(open.ends!) - Date.now();
    expect(day).toBeGreaterThan(23.9 * 3_600_000);
    expect(day).toBeLessThan(24.1 * 3_600_000);
    // signed at 23:59, and on its way when the day ends
    const version = (await head()).state.version;
    let arrives: () => void = () => {};
    aWay.gate = { opens: new Promise<void>((resolve) => (arrives = resolve)), reached: false };
    const signing = approve();
    await until(() => aWay.gate?.reached, 'the state on its way');
    await org.hub.backdate({ attempt: { id: open.id, ends: new Date(Date.now() - 1000).toISOString() } });
    arrives();
    expect(await signing).toMatchObject({ ok: false, reason: 'enroll-ended', kept: false });
    aWay.gate = null;
    expect(running()).toMatchObject({ problem: 'ended', ended: 'time' });
    expect(registered(a)?.signer?.pending).toBeNull();
    expect((await head()).state.version).toBe(version);
    await until(() => h.endpoint.parts!.state.attempt === null, 'the machine told');
    // and with the day about to end, not over: it is taken
    await enter(h, await start({ name: 'midnight' }));
    await candidate();
    const [next] = (await attemptAt(h.ref))!;
    await org.hub.backdate({ attempt: { id: next.id, ends: new Date(Date.now() + 60_000).toISOString() } });
    expect(await approve()).toMatchObject({ ok: true });
    await inForce(h, 'midnight');
  });

  // Acceptance 3
  it('the same computer with a new key: its link and channel stand until the change and end once; ended before that, nothing ends', async () => {
    const h = await host();
    await enrollWhole(h, { name: 'studio' });
    const link = relayLink({ session: a, machine: { ref: h.ref, name: 'studio' }, profile: scratch.dir('a'), timing: { BACKOFF_MS: [0, 250, 500], SLOW_RETRY_MS: 500 }, log });
    links.set(h.ref, link);
    await until(() => link.carrier() === 'relay', 'A’s link to it', 30_000);
    let ends = 0;
    let up = true;
    const watching = setInterval(() => {
      const now = link.carrier() !== null;
      if (up && !now) ends++;
      up = now;
    }, 5);
    const [key, credentials] = [h.endpoint.key!.pub, JSON.stringify(onDisk(h, 'enrollment.json'))];
    try {
      for (const compared of [false, true]) {
        const code = await start({ name: 'studio', replace: h.ref });
        if (compared) await enter(h, code, '--replace');
        if (compared) await candidate();
        cancel();
        await until(() => h.endpoint.parts!.state.attempt === null, 'the attempt gone');
        await sleep(500);
        expect([ends, h.endpoint.key!.pub, JSON.stringify(onDisk(h, 'enrollment.json'))]).toEqual([0, key, credentials]);
        expect(h.endpoint.hub.connected).toBe(true);
      }
      await enter(h, await start({ name: 'studio', replace: h.ref }), '--replace');
      await candidate();
      await sleep(500);
      expect([ends, h.endpoint.key!.pub]).toEqual([0, key]);
      expect(await approve()).toMatchObject({ ok: true });
      await inForce(h, 'studio');
      expect(h.endpoint.key!.pub).not.toBe(key);
      await until(() => link.carrier() === 'relay', 'the link again', 30_000);
      await sleep(1000);
      expect(ends).toBe(1);
      expect(onDisk(h, 'attempt.json')).toBeNull();
    } finally {
      clearInterval(watching);
      link.close();
      links.delete(h.ref);
    }
  });

  it('what it wrote while it was away from its hub, past the replaced key’s time, is taken by the hub under the new key', async () => {
    const h = await host();
    const pipe: LoopbackPipe = await pipeTo(org.hub.url);
    const signer = await readAdminKeys(org.adminKeys);
    /** An enrollment as another administrator's app makes one, its code naming the pipe as the hub; `listed` signs it in. */
    async function byHand(name: string | null, machine: string | null) {
      const issued = (await (await org.hub.fetchAs(ADMIN, '/api/enrollments', { body: { attempt: true, ...(machine === null ? { name } : { machine }) } })).json()) as EnrollmentIssued;
      const at = await head();
      const code = encodeEnrollmentCodeV2({ hub: pipe.url, token: issued.token, roots: [await keyId(signer.stepUp.pub), ...at.state.root.keys], recoveryPub: at.state.root.recoveryPub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
      const entered = await enter(h, code, '--name', 'away', ...(machine === null ? [] : ['--replace']));
      expect(entered.code, entered.out).toBe(4);
      return (await (await org.hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`)).json()) as EnrollmentKey;
    }
    const sminos: FakeSminos[] = [];
    try {
      const first = await byHand('away', null);
      await org.amend((state) => {
        state.machines.push({ name: 'away', ref: h.ref, pub: first.pub, owners: [org.member] });
        state.machineNames.push({ name: 'away', ref: h.ref });
      });
      await until(() => h.endpoint.status().enrollment === 'org-listed' && h.endpoint.hub.connected && existsSync(join(h.services.machine.stateDir, 'rl10.json')), 'away in force', 30_000);
      const project = crypto.randomUUID();
      const writer = 'away/human';
      const say = (seq: number, text: string) => ({ ts: new Date().toISOString(), writer, seq, kind: 'human', from: 'human', to: '*', text });
      /** sminos on the machine's socket, its log open; `have` is the hub's word on what it holds of it, null while there is no hub. */
      const connect = async (have: Record<string, number>) => {
        const { socket, token } = onDisk(h, 'rl10.json') as { socket: string; token: string };
        const s = await FakeSminos.open(socket);
        sminos.push(s);
        s.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities: ['audience', 'record'], token, sminos: { version: '1.25.0' }, policy: { read_only: false, ceiling: 'settings' } });
        await s.next((f) => f.t === 'welcome', 'the welcome');
        s.send({ t: 'restated' });
        s.send({ t: 'hello', project, name: 'away-log', have });
        return s;
      };
      const atHub = async (have: Record<string, number>) => {
        const s = await connect(have);
        const said = await s.next((f) => f.t === 'have' && f.project === project, 'the hub’s have', 20_000);
        return { s, seq: (said.have as Record<string, number>)[writer] ?? 0 };
      };
      let { s } = await atHub({});
      const [one, two] = [say(1, 'before'), say(2, 'while away')];
      s.send({ t: 'events', project, events: [one] });
      await until(async () => (await atHub({ [writer]: 1 })).seq === 1, 'the hub holding the first');

      // Its key is replaced while it is away: the state is signed and taken, and the old key's time passes.
      const next = await byHand(null, 'away');
      pipe.cut();
      await until(() => !h.endpoint.hub.connected, 'away');
      const old = await keyId(first.pub);
      const over = Date.now();
      await org.amend((state) => {
        state.machines.find((m) => m.ref === h.ref)!.pub = next.pub;
        state.retired.push({ keyId: old, pub: first.pub, notAfter: new Date(over).toISOString(), holder: { machine: h.ref } });
      });
      await sleep(50);
      two.ts = new Date().toISOString();
      s = await connect({ [writer]: 1 });
      s.send({ t: 'events', project, events: [two] });
      const ledger = () => readFileSync(join(h.services.machine.stateDir, 'signatures', `${project}.jsonl`), 'utf8');
      await sleep(500);
      expect(h.endpoint.key!.pub, 'it goes on under the key it has').toBe(first.pub);
      expect(ledger()).toContain(old);
      pipe.restore();
      await until(() => h.endpoint.key!.pub === next.pub, 'changed over', 90_000);
      await until(() => h.endpoint.hub.connected, 'its hub link', 30_000);
      // sminos states its log again at the new link, as it does at every one
      const again = await atHub({ [writer]: 2 });
      if (again.seq < 2) again.s.send({ t: 'events', project, events: [two] });
      await until(async () => (await atHub({ [writer]: 2 })).seq === 2, 'the hub holding what was written while away');
      expect(sminos.flatMap((x) => x.received.filter((f) => f.t === 'refused'))).toEqual([]);
    } finally {
      for (const s of sminos) s.close();
      await h.endpoint.stop();
      await pipe.close();
    }
  });

  // Acceptance 5
  it('another computer asks for a name that was one’s: asked first, and refused before it has a credential; both ends say whose it is', async () => {
    const [first, second] = [await host(), await host()];
    await enrollWhole(first, { name: 'gone' });
    const shown = await a.preview({ kind: 'machine.drop', ref: first.ref, revoke: false });
    if (!shown.ok) throw new Error('preview');
    expect(await a.change(shown.change, shown.digest)).toMatchObject({ ok: true });
    await settled(a);
    expect(await a.enrollStart({ name: 'gone' }, WINDOW)).toMatchObject({ ok: false, reason: 'name-bound', suggest: 'gone-2' });
    // by SSH its ref is known: refused there, before a code
    expect(a.enrollPort().checkName({ name: 'gone', ref: second.ref })).toMatchObject({ reason: 'name-bound' });
    expect(a.enrollPort().checkName({ name: 'gone', ref: first.ref })).toBeNull();
    // the person was mistaken: the other computer uses the code
    const code = await start({ name: 'gone', same: true });
    const entered = await enter(second, code);
    expect(entered.code).toBe(1);
    expect(entered.out).toMatch(/name-retired/);
    expect(second.endpoint.parts!.state.attempt).toBeNull();
    await until(() => running()?.problem, 'the app told');
    expect(running()).toMatchObject({ problem: 'name-retired' });
    await enrollWhole(second, { name: 'gone-2' });
    // The verified removal retires this machine’s own key. It can now use the window again.
    const states = (await org.served()).chain;
    await first.endpoint.parts!.org.adopt(states.filter(s => s.state.version > first.endpoint.parts!.org.head().state.version), []);
    expect(JSON.parse((await first.endpoint.cli('local-enrollment', [])).out)).toEqual({ state: 'empty' });
    const again = await first.endpoint.cli('local-enrollment', ['start'], await start({ name: 'gone', same: true }));
    expect(JSON.parse(again.out)).toMatchObject({ state: 'waiting' });
    expect(await approve()).toMatchObject({ ok: true });
    await inForce(first, 'gone');
  });

  // Acceptance 8, and the owner's Macs on the day the hub is new and the apps are not
  it('an app of today beside this hub and this host: its attempt carries no mark, and its signed state goes through whole, first and with a new key', async () => {
    const h = await host();
    await enrollEndpoint(org, h.endpoint, h.ref, 'of-today');
    await until(() => h.endpoint.hub.connected, 'its hub link');
    expect(h.endpoint.status()).toMatchObject({ enrollment: 'org-listed', name: 'of-today' });
    expect(onDisk(h, 'attempt.json')).toBeNull();
    const old = h.endpoint.key!.pub;
    const ran = org.start('enroll', '--replace', '--yes', '--', 'of-today');
    const code = await until(() => ran.terminal.join('').match(/smns-enroll-v2\.\S+/)?.[0], 'the code of today’s command line');
    const entered = await enter(h, code, '--replace', '--wait', '30');
    expect(entered.code, entered.out).toBe(0);
    expect(await ran.status, ran.err.join(' | ')).toBe(0);
    await until(() => h.endpoint.status().enrollment === 'org-listed' && h.endpoint.key!.pub !== old, 'the new key in force', 30_000);
    expect(listedAs(await head(), h.ref)?.pub).toBe(h.endpoint.key!.pub);
    await settled(a);
  });

  it('a name stuck since before attempts (MAWS #945): shown as another enrollment’s, ended by a press, and the name enrolls again', async () => {
    const h = await host();
    const issued = (await (await org.hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
    const at = await head();
    const code = encodeEnrollmentCodeV2({ hub: org.hub.url, token: issued.token, roots: at.state.root.keys, recoveryPub: at.state.root.recoveryPub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
    expect((await enter(h, code, '--name', 'stuck')).code).toBe(4);
    const refused = await a.enrollStart({ name: 'stuck' }, WINDOW);
    expect(refused).toMatchObject({ ok: false, reason: 'attempt-open', underWay: { mine: true } });
    const { id } = (refused as { underWay: { id: string } }).underWay;
    expect(await a.enrollEnd({ id })).toEqual({ ok: true, state: 'ended' });
    await h.endpoint.unenroll();
    await enrollWhole(h, { name: 'stuck' });
  });

  it('every state the hub took verifies from the org’s beginning', async () => {
    const { chain, transitions } = await org.served();
    const { root } = chain[0].state;
    const verified = await verifyPinnedChain(chain, transitions, { roots: root.keys, recoveryPub: root.recoveryPub });
    if (!verified.ok) throw new Error(verified.code);
    expect(verified.adopted).toHaveLength(chain.length);
  });
});
