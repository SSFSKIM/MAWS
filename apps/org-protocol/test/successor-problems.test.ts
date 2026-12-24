// The pre-sign function (P5 O8 M4a, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, "The pre-sign
// function"): `successorProblems` names, before anything is signed, every problem `verifySuccessor` would refuse an
// ordinary successor for (one with no authorizing root transition) but its signatures; `stateProblems` names the
// whole-state rules `stateInvariants` judges, each by its own code. Proved over the package's vectors, whose verdicts
// are the oracle, and by one case for each whole-state rule they do not hold.
import { describe, expect, it } from 'vitest';
import { importSigningKey } from '../src/keys.ts';
import { signOrgState, stateHash, stateInvariants, stateProblems, successorProblems, verifySuccessor, verifyTransition, type ProblemCode } from '../src/org-state.ts';
import { isOrgState } from '../src/shapes.ts';
import type { OrgState, RootTransition, Signed, SignedOrgState } from '../src/types.ts';
import { VECTOR_KEYS, VECTORS, type Case } from '../vectors/index.ts';

/** A vector argument with its `{$signed}`, `{$state}` and `{$fixture}` references resolved, as the replay does. */
function resolve(arg: unknown): unknown {
  if (Array.isArray(arg)) return arg.map(resolve);
  if (typeof arg !== 'object' || arg === null) return arg;
  const ref = arg as Record<string, unknown>;
  const name = ref.$signed ?? ref.$state ?? ref.$fixture;
  if (typeof name !== 'string' || Object.keys(ref).length !== 1) return Object.fromEntries(Object.entries(ref).map(([k, v]) => [k, resolve(v)]));
  const value = VECTORS.fixtures[name];
  return '$state' in ref ? (value as SignedOrgState).state : value;
}

const signedFixture = (name: string) => VECTORS.fixtures[name] as SignedOrgState;
const codes = async (before: OrgState, after: OrgState, opts?: Parameters<typeof successorProblems>[2]) => (await successorProblems(before, after, opts)).map((p) => p.code);

/** The successor of `head` with `edit` applied, as a writer composes one: the link set, `issued` kept. */
async function next(head: OrgState, edit: (s: OrgState) => void): Promise<OrgState> {
  const s = structuredClone(head);
  s.version += 1;
  s.prev = await stateHash(head);
  edit(s);
  return s;
}

/** The verdict codes that judge a signature rather than the state: these are `verifySuccessor`'s, after signing. */
const SIGNATURE_CODES = new Set(['not-root-signed', 'bad-signature', 'unknown-signer']);

type Judged = { name: string; head: SignedOrgState; next: SignedOrgState; expect: Case['expect'] };

/** The vectors' `verifySuccessor` cases of ordinary successors: those no held root transition authorizes. */
async function successorCases(): Promise<Judged[]> {
  const ordinary: Judged[] = [];
  for (const c of VECTORS.cases) {
    if (c.call !== 'verifySuccessor') continue;
    const [head, nextState, transitions] = c.args.map(resolve) as [SignedOrgState, SignedOrgState, unknown];
    // A transitions argument that is no list is a call the verifier refuses outright; the function takes none.
    if (!Array.isArray(transitions)) continue;
    let held = false;
    for (const t of transitions as Signed<RootTransition>[]) {
      if (t.body.fromVersion === head.state.version && (await verifyTransition(head, t, head.state.root.recoveryPub)).ok) held = true;
    }
    if (!held) ordinary.push({ name: c.name, head, next: nextState, expect: c.expect });
  }
  return ordinary;
}

describe('successorProblems over the vectors', () => {
  it('finds nothing in an ordinary successor verifySuccessor accepts, and names a problem in each it refuses for a non-signature reason', async () => {
    const ordinary = await successorCases();
    const accepted = ordinary.filter((c) => 'ok' in c.expect && c.expect.ok);
    const refusedByState = ordinary.filter((c) => 'ok' in c.expect && !c.expect.ok && !SIGNATURE_CODES.has(c.expect.code));
    // Enough of each that a filter gone wrong can't make the proof vacuous.
    expect(accepted.length).toBeGreaterThan(20);
    expect(refusedByState.length).toBeGreaterThan(60);

    const wrong: string[] = [];
    for (const c of accepted) {
      const found = await successorProblems(c.head.state, c.next.state);
      if (found.length > 0) wrong.push(`${c.name}: accepted, yet named ${JSON.stringify(found)}`);
    }
    for (const c of refusedByState) {
      if ((await successorProblems(c.head.state, c.next.state)).length === 0) wrong.push(`${c.name}: refused ${JSON.stringify(c.expect)}, yet named nothing`);
    }
    expect(wrong).toEqual([]);
  });
});

describe('the whole-state rules the vectors do not hold', () => {
  // Composed on v3 (A with a Mac and a phone, B with two Macs, two machines, a delegation, a project).
  const v3 = () => signedFixture('v3').state;
  const composed: Array<[ProblemCode, (s: OrgState) => void]> = [
    ['member-id-taken', (s) => s.members.push({ ...structuredClone(s.members[1]), email: 'c@example.com', devices: [] })],
    ['device-id-taken', (s) => (s.members[1].devices[1] = { ...s.members[1].devices[1], id: s.members[1].devices[0].id })],
    ['machine-name-taken', (s) => (s.machines[1] = { ...s.machines[1], name: s.machines[0].name.toUpperCase() })],
    ['delegation-id-used', (s) => s.delegations.push({ ...s.delegations[0], pub: VECTOR_KEYS.delegationB.pub, prefix: 'zz-' })],
    ['project-id-taken', (s) => s.projects.push({ ...s.projects[0], name: 'again' })],
    ['root-key-twice', (s) => s.root.keys.push(s.root.keys[0])],
    ['revoked-twice', (s) => {
      const entry = { keyId: VECTOR_KEYS.stranger.kid, holder: { machine: 'mref-ghost-000001' } };
      s.revoked.push(entry, structuredClone(entry));
    }],
    ['retired-twice', (s) => {
      const entry = { keyId: VECTOR_KEYS.stranger.kid, pub: VECTOR_KEYS.stranger.pub, notAfter: s.issued, holder: { machine: 'mref-ghost-000001' } };
      s.retired.push(entry, structuredClone(entry));
    }],
    ['owners-unknown', (s) => (s.delegations[0].owners = ['0'.repeat(32)])],
  ];
  for (const [code, edit] of composed) {
    it(`${code}: composed on v3`, async () => {
      const state = structuredClone(v3());
      edit(state);
      expect(isOrgState(state)).toBe(true);
      expect((await stateProblems(state)).map((p) => p.code)).toContain(code);
      expect(await stateInvariants(state)).toBe(false);
      // The same rule, named as a successor's problem.
      expect(await codes(signedFixture('v2').state, await next(signedFixture('v2').state, (s) => Object.assign(s, structuredClone(state), { version: s.version, prev: s.prev })))).toContain(code);
    });
  }
});

describe('endorsing', () => {
  // v2 lists B with one Mac; B's second Mac arrives with no endorsement, as the signer endorses it inside the same
  // Touch ID that signs the state.
  const v2 = () => signedFixture('v2').state;
  const b2 = { id: 'dev-b2', class: 'native-mac' as const, keyStorage: 'software' as const, channelPub: VECTOR_KEYS.b2Channel.pub, stepUpPub: VECTOR_KEYS.b2StepUp.pub };
  const withB2 = () => next(v2(), (s) => s.members.find((m) => m.devices.some((d) => d.id === 'dev-b1'))!.devices.push({ ...b2 }));

  it('counts a named device as endorsed by one of its member\'s own step-up keys', async () => {
    expect(await codes(v2(), await withB2())).toEqual(['endorsement-missing']);
    expect(await codes(v2(), await withB2(), { endorsing: { kid: VECTOR_KEYS.b1StepUp.kid, devices: ['dev-b2'] } })).toEqual([]);
  });
});

describe('email-grammar', () => {
  // v2 lists A and B. An email is judged where a successor writes it, a member's new or changed, and nowhere it is read.
  const v2 = () => signedFixture('v2').state;
  const newcomer = (email: string) => (s: OrgState) => void s.members.push({ id: 'c'.repeat(32), email, role: 'member', devices: [] });

  it("names a new member's email outside it, and a changed one, naming the member and the email", async () => {
    expect(await codes(v2(), await next(v2(), newcomer('c@example.com')))).toEqual([]);
    const added = await successorProblems(v2(), await next(v2(), newcomer('c at example.com')));
    expect(added).toEqual([{ code: 'email-grammar', detail: expect.stringContaining(`member ${'c'.repeat(32)}'s email "c at example.com"`) as string }]);
    expect(await codes(v2(), await next(v2(), (s) => (s.members[1].email = `${s.members[1].email} `)))).toEqual(['email-grammar']);
  });

  it("never judges an unchanged member's: a head holding one is followed, and fixed, without it", async () => {
    const legacy = structuredClone(v2());
    legacy.members[1].email = 'b at example.com';
    expect(await codes(legacy, await next(legacy, (s) => s.projects.push({ id: 'proj-later', name: 'later' })))).toEqual([]);
    expect(await codes(legacy, await next(legacy, (s) => (s.members[1].email = 'b@example.com')))).toEqual([]);
  });

  it("stays the writer's rule: isOrgState and verifySuccessor take the same successor once signed", async () => {
    const head = signedFixture('v2');
    const state = await next(head.state, newcomer('c at example.com'));
    expect(isOrgState(state)).toBe(true);
    const signed = await signOrgState(state, [await importSigningKey(VECTOR_KEYS.a1StepUp.jwk)]);
    expect(await verifySuccessor(head, signed, [])).toEqual({ ok: true });
  });
});

describe('an adversarial state, before any signature is checked', () => {
  // verifySuccessor judges the whole state before the root signature, so what it costs to judge one is open to anyone
  // who can hand a verifier an envelope: the hub, an endpoint and the app alike. Many copies of one delegation make
  // every pairwise rule fire for every pair.
  const N = 120;
  const flooded = async () => {
    const v2 = signedFixture('v2');
    return next(v2.state, (s) => (s.delegations = Array.from({ length: N }, () => structuredClone(s.delegations[0]))));
  };

  it('stops at its first problem, building no detail, when only the verdict is asked for', async () => {
    const state = await flooded();
    let details = 0;
    expect(await stateProblems(state, { first: true, onDetail: () => details++ })).toHaveLength(1);
    expect(details).toBe(0);
    expect(await stateInvariants(state)).toBe(false);
  });
});
