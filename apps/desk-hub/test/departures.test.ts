// A machine's removal (RW11 H3, docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md, "Removal"): a state that
// lists a ref no more takes its row and credential with it, whatever app signed it, and that credential can still read the
// chain up to that state, to learn of it.
import { base64urlEncode, generateSigningKey, keyId, type OrgState, type SignedOrgState, type SigningKey } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enrollV2, machineFetch, type V2Machine } from '../fake-machine/org';
import { encodeEnrollmentCodeV2, MACHINE_DEPARTURE_PATH, type MachineView, type OrgStateView } from '../src/protocol/identity';
import { refusal, waitFor } from './support/clients';
import { ADMIN, ORG, startLocalHub, type LocalHub } from './support/local';
import { genesis, newDevice, next, signedBy, type TestDevice } from './support/org';

let hub: LocalHub;
let a1: TestDevice;
let recovery: SigningKey;
let head: SignedOrgState;
let me: string;

beforeAll(async () => {
  hub = await startLocalHub();
  a1 = await newDevice('a1');
  recovery = await generateSigningKey();
  me = ((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { member: { id: string } }).member.id;
  head = await signedBy(await genesis(ORG, me, ADMIN, a1, recovery), a1);
  expect((await hub.fetchAs(ADMIN, '/api/org/state', { body: head })).status).toBe(201);
});
afterAll(() => hub?.close());

async function accept(edit: (s: OrgState) => void | Promise<void>): Promise<void> {
  const state = await next(head, edit as (s: OrgState) => void);
  const signed = await signedBy(state, a1);
  const response = await hub.fetchAs(ADMIN, '/api/org/state', { body: signed });
  expect(response.status, await response.clone().text()).toBe(201);
  head = signed;
}
/** `attempt`: as an app that knows attempts enrolls it; else as today's. */
async function enrolled(name: string, options: { attempt?: boolean; ref?: string } = {}): Promise<V2Machine> {
  const minted = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: options.attempt === false ? {} : { attempt: true, name } })).json()) as { token: string };
  const code = encodeEnrollmentCodeV2({ hub: hub.url, token: minted.token, roots: [await keyId(a1.stepUp!.pub)], recoveryPub: recovery.pub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))), machine: name });
  const m = await enrollV2(code, name, options.ref === undefined ? {} : { ref: options.ref });
  await accept((s) => {
    s.machines.push({ name, ref: m.ref, pub: m.key.pub, owners: [me] });
    if (!s.machineNames.some((n) => n.ref === m.ref)) s.machineNames.push({ name, ref: m.ref });
  });
  return m;
}
const removed = async (m: V2Machine) => {
  const kid = await keyId(m.key.pub);
  await accept((s) => {
    s.machines = s.machines.filter((x) => x.ref !== m.ref);
    s.retired.push({ keyId: kid, pub: m.key.pub, notAfter: new Date().toISOString(), holder: { machine: m.ref } });
  });
  return head.state.version;
};
const row = async (name: string) => ((await (await hub.fetchAs(ADMIN, '/api/machines')).json()) as { machines: MachineView[] }).machines.find((m) => m.name === name);
const read = (m: V2Machine, since?: number) => machineFetch(hub.url, m.credentials, `/machine/org/state${since === undefined ? '' : `?since=${since}`}`);
const said = (m: V2Machine) => machineFetch(hub.url, m.credentials, MACHINE_DEPARTURE_PATH, undefined, 'DELETE');

describe.each([true, false])('a state that lists a machine no more (made as an attempt: %s)', (attempt) => {
  const name = attempt ? 'marked' : 'unmarked';

  it('takes its row and its credential with it, though no app asks for either', async () => {
    const m = await enrolled(name, { attempt });
    expect(await row(name)).toBeDefined();
    const token = hub.standin.tokens().length;
    const at = await removed(m);
    await waitFor(async () => (await row(name)) === undefined || undefined);
    expect(await refusal(await machineFetch(hub.url, m.credentials, '/machine/enrollment'))).toBe('403 not-enrolled');
    // what is left to it: the chain up to its removal, and nothing after
    await accept((s) => void (s.issued = new Date().toISOString()));
    const view = (await (await read(m, at - 2)).json()) as OrgStateView;
    expect(view.head?.state.version).toBe(at);
    expect(view.chain?.map((s) => s.state.version)).toEqual([at - 1, at]);
    expect(view).toMatchObject({ more: false, certificates: { certs: [] } });
    expect(((await (await read(m)).json()) as OrgStateView).head?.state.version).toBe(at);
    expect(hub.standin.tokens().length, 'its token lives while it may still ask').toBe(token);
    // until it says that it has it
    expect((await said(m)).status).toBe(200);
    expect(await refusal(await read(m))).toBe('401 access');
    expect(hub.standin.tokens().length).toBe(token - 1);
  });
});

it('ends after 30 days unheard', async () => {
  const m = await enrolled('away');
  await removed(m);
  await waitFor(async () => (await row('away')) === undefined || undefined);
  await hub.backdate({ departure: { ref: m.ref, at: new Date(Date.now() - 29.9 * 86_400_000).toISOString() } });
  await hub.registrySweep();
  expect((await read(m)).status).toBe(200);
  await hub.backdate({ departure: { ref: m.ref, at: new Date(Date.now() - 30.1 * 86_400_000).toISOString() } });
  await hub.registrySweep();
  expect(await refusal(await read(m)), 'its token is gone too').toBe('401 access');
});

it('a revocation whose object did not answer is tried again until it is done, and its credential is no machine’s meanwhile', async () => {
  const m = await enrolled('stubborn');
  await hub.faultNextRevoke('stubborn', 'fail');
  await removed(m);
  expect(await refusal(await machineFetch(hub.url, m.credentials, '/machine/enrollment'))).toBe('403 not-enrolled');
  expect(await row('stubborn')).toBeDefined();
  expect(await refusal(await said(m)), 'heard only once its row can go').toBe('409 busy');
  await hub.backdate({ departure: { ref: m.ref, due: 0 } });
  await hub.registrySweep();
  expect(await row('stubborn')).toBeUndefined();
});

it('a machine whose key was replaced has not left; one of its ref added again has let the old credential go', async () => {
  const m = await enrolled('again');
  const old = await keyId(m.key.pub);
  const minted = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: { attempt: true, machine: 'again' } })).json()) as { token: string };
  const code = encodeEnrollmentCodeV2({ hub: hub.url, token: minted.token, roots: [await keyId(a1.stepUp!.pub)], recoveryPub: recovery.pub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))), machine: 'again' });
  const next = await enrollV2(code, 'again', { ref: m.ref });
  await accept((s) => {
    s.machines.find((x) => x.ref === m.ref)!.pub = next.key.pub;
    s.retired.push({ keyId: old, pub: m.key.pub, notAfter: new Date().toISOString(), holder: { machine: m.ref } });
  });
  expect((await machineFetch(hub.url, next.credentials, '/machine/enrollment')).status).toBe(200);
  expect(await refusal(await read(m))).toBe('403 not-enrolled');
  await removed(next);
  await waitFor(async () => (await row('again')) === undefined || undefined);
  expect((await read(next)).status).toBe(200);
  const third = await enrolled('again', { ref: m.ref });
  expect(await refusal(await read(next))).toBe('403 not-enrolled');
  expect((await machineFetch(hub.url, third.credentials, '/machine/enrollment')).status).toBe(200);
});

it('only a machine that was removed says so: one that is listed keeps everything', async () => {
  const m = await enrolled('stays');
  expect(await refusal(await said(m))).toBe('404 not-found');
  expect((await machineFetch(hub.url, m.credentials, '/machine/enrollment')).status).toBe(200);
});
