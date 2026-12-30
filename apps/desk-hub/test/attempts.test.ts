// Attempts to enroll (RW11 H3): an enrollment that is no machine until a state lists its key. What is in force stays until
// then, and the hub alone decides whether an attempt ends or is listed, in one step.
import { base64urlEncode, enrollmentMac, generateSigningKey, keyId, type OrgState, type SignedOrgState, type SigningKey } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enrollV2, listing, machineFetch, mintRef, type V2Machine } from '../fake-machine/org';
import { encodeEnrollmentCodeV2, machineAttemptPath, type AttemptView, type MachineView } from '../src/protocol/identity';
import { refusal, waitFor } from './support/clients';
import { ADMIN, ORG, startLocalHub, type LocalHub } from './support/local';
import { genesis, newDevice, next, signedBy, type TestDevice } from './support/org';

let hub: LocalHub;
let a1: TestDevice;
let recovery: SigningKey;
let head: SignedOrgState;
let me: string;
const SECOND = 'other-admin@example.com';
const MEMBER = 'member@example.com';

beforeAll(async () => {
  hub = await startLocalHub();
  a1 = await newDevice('a1');
  recovery = await generateSigningKey();
  me = ((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { member: { id: string } }).member.id;
  const first = await genesis(ORG, me, ADMIN, a1, recovery);
  first.members.push({ id: 'b'.repeat(32), email: SECOND, role: 'admin', devices: [] }, { id: 'c'.repeat(32), email: MEMBER, role: 'member', devices: [] });
  head = await signedBy(first, a1);
  expect((await hub.fetchAs(ADMIN, '/api/org/state', { body: head })).status).toBe(201);
});
afterAll(() => hub?.close());

type Made = { id: string; code: string; token: string; k: Uint8Array };
async function attempt(name: string, options: { replaces?: boolean; who?: string; ttl_s?: number } = {}): Promise<Made> {
  const response = await hub.fetchAs(options.who ?? ADMIN, '/api/enrollments', { body: { attempt: true, ...(options.replaces ? { machine: name } : { name }), ...(options.ttl_s === undefined ? {} : { ttl_s: options.ttl_s }) } });
  if (response.status !== 201) throw new Error(await refusal(response));
  const answer = (await response.json()) as { enrollment: { id: string }; token: string; attempt?: true };
  expect(answer.attempt).toBe(true);
  const k = crypto.getRandomValues(new Uint8Array(32));
  const code = encodeEnrollmentCodeV2({ hub: hub.url, token: answer.token, roots: [await keyId(a1.stepUp!.pub)], recoveryPub: recovery.pub, k: base64urlEncode(k), machine: name });
  return { id: answer.enrollment.id, code, token: answer.token, k };
}
const redeem = (token: string, machine: string, ref?: string) => hub.fetchAs(null, '/machine/enroll', { body: { token, machine, ...(ref === undefined ? {} : { ref }) } });
const view = async (id: string, who = ADMIN) => (await (await hub.fetchAs(who, `/api/enrollments/${id}`)).json()) as AttemptView;
const end = (id: string, who = ADMIN) => hub.fetchAs(who, `/api/enrollments/${id}/end`, { body: {} });
const underWay = async (who = ADMIN) => ((await (await hub.fetchAs(who, '/api/enrollments')).json()) as { enrollments: AttemptView[] }).enrollments;
const row = async (name: string) => ((await (await hub.fetchAs(ADMIN, '/api/machines')).json()) as { machines: MachineView[] }).machines.find((m) => m.name === name);
const self = (m: V2Machine) => machineFetch(hub.url, m.credentials, '/machine/enrollment');
const standing = (asker: V2Machine, id: string) => machineFetch(hub.url, asker.credentials, machineAttemptPath(id));

async function signed(edit: (s: OrgState) => void): Promise<SignedOrgState> {
  return signedBy(await next(head, edit), a1);
}
const post = (state: SignedOrgState) => hub.fetchAs(ADMIN, '/api/org/state', { body: state });
async function accept(state: SignedOrgState): Promise<void> {
  const response = await post(state);
  expect(response.status, await response.clone().text()).toBe(201);
  head = state;
}
const adding = (m: V2Machine) => (s: OrgState) => {
  s.machines.push({ name: m.name, ref: m.ref, pub: m.key.pub, owners: [me] });
  if (!s.machineNames.some((n) => n.name === m.name)) s.machineNames.push({ name: m.name, ref: m.ref });
};
/** The state that gives `m`'s ref the new key, the old one retired. */
async function replacing(old: V2Machine, m: V2Machine): Promise<SignedOrgState> {
  const kid = await keyId(old.key.pub);
  return signed((s) => {
    s.machines.find((x) => x.ref === m.ref)!.pub = m.key.pub;
    s.retired.push({ keyId: kid, pub: old.key.pub, notAfter: new Date(Date.now() + 25 * 3_600_000).toISOString(), holder: { machine: m.ref } });
  });
}
async function enrolled(name: string): Promise<V2Machine> {
  const m = await enrollV2((await attempt(name)).code, name);
  await accept(await signed(adding(m)));
  expect((await self(m)).status).toBe(200);
  return m;
}

describe('a first enrollment', () => {
  it('is no machine until a state lists its key: it posts, reads the state and asks how it stands, and no more', async () => {
    expect(((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { features: string[] }).features).toContain('attempts');
    const made = await attempt('first');
    expect(await view(made.id)).toMatchObject({ state: 'open', name: 'first', replaces: false, by: me });
    const m = await enrollV2(made.code, 'first');
    expect(await view(made.id)).toMatchObject({ state: 'posted', key: { ref: m.ref, pub: m.key.pub, mac: expect.any(String) } });
    expect(await row('first')).toBeUndefined();
    expect((await machineFetch(hub.url, m.credentials, '/machine/org/state?since=0')).status).toBe(200);
    expect(await (await standing(m, made.id)).json()).toEqual({ state: 'open' });
    for (const path of ['/machine/enrollment', '/machine/socket', '/machine/history/inventory', `/machine/peer/${mintRef()}`]) expect(await refusal(await machineFetch(hub.url, m.credentials, path)), path).toBe('403 not-listed');
    expect(await refusal(await machineFetch(hub.url, m.credentials, '/machine/cert', {}))).toBe('403 not-listed');

    await accept(await signed(adding(m)));
    expect(await view(made.id)).toMatchObject({ state: 'listed' });
    expect(await row('first')).toMatchObject({ state: 'active', enrollment: made.id, key: { ref: m.ref, listed: true } });
    expect((await self(m)).status).toBe(200);
    expect(((await (await hub.fetchAs(ADMIN, '/api/projects')).json()) as { projects: Array<{ name: string; kind: string }> }).projects).toContainEqual(expect.objectContaining({ name: 'first', kind: 'machine' }));
    // Listed is final: its end says so and touches nothing.
    expect(await (await end(made.id)).json()).toEqual({ state: 'listed' });
    expect((await self(m)).status).toBe(200);
  });

  it('ended after its key came frees the name, and the state that lists it is refused by name, whole, for good', async () => {
    const made = await attempt('waits');
    const m = await enrollV2(made.code, 'waits');
    const waiting = await signed(adding(m));
    expect(await (await end(made.id)).json()).toEqual({ state: 'ended' });
    expect(await (await end(made.id)).json()).toEqual({ state: 'ended' });
    expect(await (await standing(m, made.id)).json()).toEqual({ state: 'ended' });
    expect(await refusal(await machineFetch(hub.url, m.credentials, '/machine/org/state?since=0'))).toBe('403 attempt-ended');
    expect(await refusal(await post(waiting))).toBe('409 attempt-ended');
    expect(((await (await hub.fetchAs(ADMIN, '/api/org/state')).json()) as { head: SignedOrgState }).head.state.version).toBe(head.state.version);

    // The same name, the same computer, a new code.
    const again = await enrollV2((await attempt('waits')).code, 'waits', { ref: m.ref });
    await accept(await signed(adding(again)));
    expect(await row('waits')).toMatchObject({ enrollment: again.enrollment, key: { listed: true } });
    // The ended one's key isn't listed beside it, and isn't posted for another attempt.
    expect(await refusal(await post(await signed((s) => void (s.machines.find((x) => x.ref === m.ref)!.pub = m.key.pub))))).toMatch(/^409 /);
    const third = await attempt('third');
    const redeemed = (await (await redeem(third.token, 'third')).json()) as { client_id: string; client_secret: string; enrollment: string };
    const mac = await enrollmentMac(third.k, { name: 'third', machinePub: m.key.pub, ref: m.ref, tokenId: redeemed.enrollment });
    const reused = await machineFetch(hub.url, { clientId: redeemed.client_id, clientSecret: redeemed.client_secret }, '/machine/key', { pub: m.key.pub, ref: mintRef(), mac });
    expect(await refusal(reused)).toBe('409 key-held');
    await end(third.id);
  });

  it('is ended by who made it or an admin, and holds its name against another meanwhile', async () => {
    const made = await attempt('held', { who: SECOND });
    const m = await enrollV2(made.code, 'held');
    await expect(attempt('held')).rejects.toThrow('409 attempt-open');
    expect(await underWay()).toContainEqual(expect.objectContaining({ id: made.id, by: 'b'.repeat(32), state: 'posted' }));
    expect((await underWay()).find((a) => a.id === made.id)!.key!.mac).toBeUndefined();
    expect(await underWay(MEMBER)).toEqual([]);
    expect(await refusal(await end(made.id, MEMBER))).toBe('403 not-yours');
    expect(await refusal(await end('0'.repeat(32)))).toBe('404 unknown-enrollment');
    expect(await (await end(made.id)).json()).toEqual({ state: 'ended' });
    expect(await view(made.id, SECOND)).toMatchObject({ state: 'ended', ended: 'member', ender: expect.stringMatching(/^[0-9a-f]{32}$/) });
    await end((await attempt('held')).id);
    // The machine has heard: its credential is nobody's from then.
    expect(await (await machineFetch(hub.url, m.credentials, machineAttemptPath(made.id), undefined, 'DELETE')).json()).toEqual({ state: 'ended' });
    expect((await standing(m, made.id)).status).toBeGreaterThanOrEqual(401);
  });

  it('two codes for one name: the first used holds it', async () => {
    const [a, b] = [await attempt('twice'), await attempt('twice')];
    await enrollV2(a.code, 'twice');
    expect(await refusal(await redeem(b.token, 'twice'))).toBe('409 attempt-open');
    await end(a.id);
    expect((await redeem(b.token, 'twice')).status).toBe(200);
    await end(b.id);
  });

  it("is refused another machine's name before a credential is made, and another's ref when it posts", async () => {
    const old = await enrolled('reinstalled');
    const kid = await keyId(old.key.pub);
    await accept(
      await signed((s) => {
        s.machines = s.machines.filter((m) => m.ref !== old.ref);
        s.retired.push({ keyId: kid, pub: old.key.pub, notAfter: new Date().toISOString(), holder: { machine: old.ref } });
      }),
    );
    expect((await hub.fetchAs(ADMIN, '/api/machines/reinstalled', { method: 'DELETE' })).status).toBe(200);
    const made = await attempt('reinstalled');
    expect(await refusal(await redeem(made.token, 'reinstalled', mintRef()))).toBe('409 name-retired');
    expect(await view(made.id)).toMatchObject({ state: 'open', problem: { code: 'name-retired' } });
    // An older host doesn't say its ref; its key is refused.
    await expect(enrollV2(made.code, 'reinstalled')).rejects.toThrow('name-retired');
    await end(made.id);
    // The same computer has its name back.
    const back = await attempt('reinstalled');
    expect((await redeem(back.token, 'reinstalled', old.ref)).status).toBe(200);
    await end(back.id);

    const copy = await attempt('copy');
    const first = (await row('first'))!;
    await expect(enrollV2(copy.code, 'copy', { ref: first.key!.ref })).rejects.toThrow('ref-taken');
    expect(await view(copy.id)).toMatchObject({ state: 'redeemed', problem: { code: 'ref-taken', holder: 'first' } });
    await end(copy.id);
  });

  it('listed by a hub rolled back, which knows no attempts, it is listed once the hub knows them again', async () => {
    const m = await enrolled('rolled');
    await hub.backdate({ attempt: { id: m.enrollment, unlisted: true, ends: new Date(Date.now() - 1).toISOString() } });
    await hub.evict('Registry', ORG);
    expect(await row('rolled')).toMatchObject({ state: 'active', enrollment: m.enrollment, key: { listed: true } });
    expect(await view(m.enrollment)).toMatchObject({ state: 'listed' });
    expect((await self(m)).status).toBe(200);
  });

  it('ends by its own time, exactly, and only then', async () => {
    const made = await attempt('late');
    const m = await enrollV2(made.code, 'late');
    const ends = Date.parse((await view(made.id)).ends!);
    expect(ends - Date.now()).toBeGreaterThan(23.9 * 3_600_000);
    const waiting = await signed(adding(m));
    // Past its time, with no sweep since: the state is refused all the same.
    await hub.backdate({ attempt: { id: made.id, ends: new Date(Date.now() - 1).toISOString() }, clearAlarm: true });
    expect(await refusal(await post(waiting))).toBe('409 attempt-ended');
    expect(await view(made.id)).toMatchObject({ state: 'ended', ended: 'time' });
    // A code never used, by the alarm.
    const unused = await attempt('late', { ttl_s: 1 });
    await waitFor(async () => (await view(unused.id)).state === 'ended', 10_000);
  });
});

describe('a new key for a machine in force', () => {
  it('leaves the machine as it is until the key is listed, then takes its place in one step', async () => {
    const old = await enrolled('studio');
    const made = await attempt('studio', { replaces: true });
    const m = await enrollV2(made.code, 'studio', { ref: old.ref });
    // Both hold: the old one is the machine, the new one an attempt.
    expect((await self(old)).status).toBe(200);
    expect(await row('studio')).toMatchObject({ enrollment: old.enrollment, key: { pub: old.key.pub, listed: true } });
    expect(await (await standing(old, made.id)).json()).toEqual({ state: 'open' });
    expect((await hub.fetchAs({ clientId: old.credentials.clientId, clientSecret: old.credentials.clientSecret }, '/machine/org/state?since=0')).status).toBe(200);

    await accept(await replacing(old, m));
    expect(await row('studio')).toMatchObject({ enrollment: made.id, key: { pub: m.key.pub, listed: true } });
    expect((await self(m)).status).toBe(200);
    await waitFor(async () => (await self(old)).status !== 200);
    // Its own old credential may be gone at Access or refused by the hub; either is a refusal, never an answer.
    expect([401, 403]).toContain((await self(old)).status);
  });

  it('cancelled leaves nothing behind: the machine never noticed', async () => {
    const old = await enrolled('calm');
    const made = await attempt('calm', { replaces: true });
    const m = await enrollV2(made.code, 'calm', { ref: old.ref });
    const waiting = await replacing(old, m);
    await end(made.id);
    expect(await refusal(await post(waiting))).toBe('409 attempt-ended');
    expect((await self(old)).status).toBe(200);
    expect(await (await standing(old, made.id)).json()).toEqual({ state: 'ended' });
    // The machine gives one up itself.
    const second = await attempt('calm', { replaces: true });
    const n = await enrollV2(second.code, 'calm', { ref: old.ref });
    expect(await (await machineFetch(hub.url, n.credentials, machineAttemptPath(second.id), undefined, 'DELETE')).json()).toEqual({ state: 'ended' });
    expect(await view(second.id)).toMatchObject({ state: 'ended', ended: 'machine' });
    expect((await self(old)).status).toBe(200);
    // Another machine's attempt is not its to ask about.
    expect(await refusal(await standing((await enrolled('nosy')) as V2Machine, second.id))).toBe('404 unknown-enrollment');
  });

  it('racing an end and a state has one winner, and both say the same', async () => {
    const old = await enrolled('race');
    let current = old;
    for (let i = 0; i < 6; i++) {
      const made = await attempt('race', { replaces: true });
      const m = await enrollV2(made.code, 'race', { ref: old.ref });
      const state = await replacing(current, m);
      const [ended, posted] = await Promise.all(i % 2 === 0 ? [end(made.id), post(state)] : [post(state), end(made.id)].reverse());
      const said = ((await ended.json()) as { state: string }).state;
      expect(said === 'listed' ? 201 : 409).toBe(posted.status);
      if (posted.status === 201) {
        head = state;
        current = m;
      }
      expect((await self(current)).status).toBe(200);
      expect(await row('race')).toMatchObject({ enrollment: current.enrollment, key: { listed: true } });
    }
  });

  it('ends with the machine when that is removed', async () => {
    const old = await enrolled('leaves');
    const made = await attempt('leaves', { replaces: true });
    await enrollV2(made.code, 'leaves', { ref: old.ref });
    expect((await hub.fetchAs(ADMIN, '/api/machines/leaves', { method: 'DELETE' })).status).toBe(200);
    expect(await view(made.id)).toMatchObject({ state: 'ended' });
  });
});

describe('what was made before attempts', () => {
  const older = async (name: string) => {
    const response = await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} });
    const { token, attempt } = (await response.json()) as { token: string; attempt?: true };
    expect(attempt).toBeUndefined();
    return enrollV2(encodeEnrollmentCodeV2({ hub: hub.url, token, roots: [await keyId(a1.stepUp!.pub)], recoveryPub: recovery.pub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) }), name);
  };
  it('an enrollment never listed can be ended by hand, and its name is free (MAWS 945)', async () => {
    const stuck = await older('stuck');
    expect(await row('stuck')).toMatchObject({ state: 'active' });
    await expect(attempt('stuck')).rejects.toThrow('409 attempt-open');
    expect(await underWay()).toContainEqual(expect.objectContaining({ id: stuck.enrollment, older: true, ends: null }));
    const waiting = await signed(adding(stuck));
    expect(await (await end(stuck.enrollment)).json()).toEqual({ state: 'ended' });
    expect(await row('stuck')).toBeUndefined();
    expect(await refusal(await post(waiting))).toBe('409 attempt-ended');
    const again = await enrollV2((await attempt('stuck')).code, 'stuck', { ref: stuck.ref });
    await accept(await signed(adding(again)));
    expect(await row('stuck')).toMatchObject({ enrollment: again.enrollment });
  });
  it('a machine that is listed is never ended', async () => {
    const m = await older('older-listed');
    await accept(await signed(adding(m)));
    expect(await (await end(m.enrollment)).json()).toEqual({ state: 'listed' });
    expect((await self(m)).status).toBe(200);
    expect((await underWay()).some((a) => a.id === m.enrollment)).toBe(false);
    expect(listing).toBeTypeOf('function');
  });
});
